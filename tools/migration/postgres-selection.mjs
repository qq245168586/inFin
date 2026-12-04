import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { collections, key } from '../../apps/server/scripts/migration/audit-snapshot.mjs';
import { classifyPlaybackHistory, strictHistoryTime, TERMINAL_HISTORY_POLICY_V3 } from './postgres-history-policy.mjs';

export const EXCLUSION_POLICY = 'exclude-eligible-terminal-anomalies-v1';
export const DELETED_COURSE_HISTORY_POLICY = 'exclude-deleted-course-history-v1';
const PRESERVE_POLICY = 'preserve-all';
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = code => { throw new Error(code); };
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function validateJSON(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' ||
    typeof value === 'number' && Number.isFinite(value)) return;
  if (!value || typeof value !== 'object' || ancestors.has(value) ||
    !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('INVALID_SOURCE_JSON');
  ancestors.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some(k => typeof k === 'symbol')) fail('INVALID_SOURCE_JSON');
  if (Array.isArray(value) && Object.keys(value).length !== value.length) fail('INVALID_SOURCE_JSON');
  for (const [name, descriptor] of Object.entries(descriptors)) {
    if (Array.isArray(value) && name === 'length') continue;
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value') ||
      Array.isArray(value) && !/^(0|[1-9][0-9]*)$/.test(name)) fail('INVALID_SOURCE_JSON');
    validateJSON(descriptor.value, ancestors);
  }
  ancestors.delete(value);
}

function removal(snapshot, collection, ordinal, reason) {
  const row = snapshot[collection][ordinal], id = key(row.id);
  if (!id || snapshot[collection].filter(r => key(r.id) === id).length !== 1) fail('AMBIGUOUS_REMOVAL_ID');
  return { collection, ordinal, sourceId: row.id, sourceRecordSha256: sha(row), reason };
}

function deletedCourseHistory(snapshot, cutoff, byOrdinal) {
  const courses = new Set(snapshot.courses.map(row => key(row.id)));
  if (courses.has('') || courses.size !== snapshot.courses.length) fail('AMBIGUOUS_COURSE_ID');
  const deletedCourses = new Set(), removedSchedules = new Set(), removed = [];
  const missing = id => key(id) && !courses.has(key(id));
  const dayStart = Math.floor((cutoff + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;
  snapshot.schedules.forEach((row, ordinal) => {
    if (!key(row.courseId)) fail('INVALID_SCHEDULE_COURSE_REFERENCE');
    if (!missing(row.courseId)) return;
    const begin = strictHistoryTime(row.beginTime);
    if (!Number.isFinite(begin) || begin >= dayStart) fail('NONPAST_OR_INVALID_ORPHAN_SCHEDULE');
    if (Object.hasOwn(row, 'endTime')) {
      const end = strictHistoryTime(row.endTime);
      if (!Number.isFinite(end) || end < begin || end >= cutoff) fail('ONGOING_OR_INVALID_ORPHAN_SCHEDULE_END');
    }
    removed.push(removal(snapshot, 'schedules', ordinal, 'PAST_BEIJING_DAY_DELETED_COURSE'));
    removedSchedules.add(key(row.id));
    deletedCourses.add(key(row.courseId));
  });
  snapshot.playbackSessions.forEach((row, ordinal) => {
    const deletedCourse = missing(row.courseId), removedSchedule = removedSchedules.has(key(row.scheduleId));
    if (!deletedCourse && !removedSchedule) return;
    if (!byOrdinal.get(ordinal)?.eligible) fail('INELIGIBLE_DELETED_COURSE_PLAYBACK');
    removed.push(removal(snapshot, 'playbackSessions', ordinal,
      deletedCourse ? 'TERMINAL_DELETED_COURSE' : 'TERMINAL_REMOVED_SCHEDULE'));
    if (deletedCourse) deletedCourses.add(key(row.courseId));
  });
  return { removed, deletedCourses, dayStart };
}

// Inspect nested snapshots/log payloads too; never rewrite a retained reference.
function auditRetainedReferences(source, removed, deletedCourses) {
  const targets = { course: deletedCourses, schedule: new Set(), session: new Set() };
  for (const item of removed) targets[item.collection === 'schedules' ? 'schedule' : 'session'].add(key(item.sourceId));
  function check(value, ids) {
    if (Array.isArray(value)) value.forEach(item => check(item, ids));
    else if (isRecord(value)) {
      if (Object.hasOwn(value, 'id')) check(value.id, ids);
      for (const [name, child] of Object.entries(value)) {
        if (ids.has(key(name))) fail('RETAINED_REFERENCE_TO_REMOVED_HISTORY');
        check(child, ids);
      }
    } else if (ids.has(key(value))) fail('RETAINED_REFERENCE_TO_REMOVED_HISTORY');
  }
  function visit(value) {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!isRecord(value)) return;
    for (const [name, child] of Object.entries(value)) {
      const normalized = name.replace(/[_-]/g, '').toLowerCase();
      // Suffix matching includes current/active/previous/source/target variants.
      const kind = /(?:course)(?:ids?|s|refs?|references?)?$/.test(normalized) ? 'course'
        : /(?:schedule)(?:ids?|s|refs?|references?)?$/.test(normalized) ? 'schedule'
          : /(?:session)(?:ids?|s|refs?|references?)?$/.test(normalized) ? 'session' : null;
      if (kind) check(child, targets[kind]);
      visit(child);
    }
  }
  for (const rows of Object.values(source)) rows.forEach(visit);
}

/** Pure pre-import selection. No filesystem, database, source repair or approval creation. */
export function selectPostgresSource(snapshot, options = {}) {
  validateJSON(snapshot);
  if (!isRecord(snapshot) || Object.keys(snapshot).length !== collections.length ||
    collections.some(name => !Array.isArray(snapshot[name]) || snapshot[name].some(row => !isRecord(row)))) {
    fail('EXPLICIT_FOURTEEN_RECORD_COLLECTIONS_REQUIRED');
  }
  if (!isRecord(options) || Object.keys(options).some(k => !['cutoff', 'policy', 'expectedSourceSha256', 'exclusions'].includes(k))) fail('INVALID_SELECTION_OPTIONS');
  const { cutoff, policy = PRESERVE_POLICY, exclusions = [], expectedSourceSha256 } = options;
  if (!Number.isSafeInteger(cutoff) || cutoff <= 0 || cutoff > Date.now()) fail('EXPLICIT_PAST_CUTOFF_REQUIRED');
  if (![PRESERVE_POLICY, EXCLUSION_POLICY, DELETED_COURSE_HISTORY_POLICY].includes(policy)) fail('UNKNOWN_SELECTION_POLICY');
  if (!Array.isArray(exclusions)) fail('EXPLICIT_EXCLUSIONS_REQUIRED');
  const originalSourceSha256 = sha(snapshot);
  if (expectedSourceSha256 !== undefined && expectedSourceSha256 !== originalSourceSha256) fail('SOURCE_HASH_MISMATCH');
  if (policy === PRESERVE_POLICY && exclusions.length) fail('EXPLICIT_EXCLUSION_POLICY_REQUIRED');
  if (policy === EXCLUSION_POLICY && (expectedSourceSha256 !== originalSourceSha256 || !exclusions.length)) fail('SOURCE_HASH_AND_EXPLICIT_EXCLUSIONS_REQUIRED');
  if (policy === DELETED_COURSE_HISTORY_POLICY &&
    (expectedSourceSha256 !== originalSourceSha256 || exclusions.length)) fail('SOURCE_HASH_AND_NO_EXPLICIT_EXCLUSIONS_REQUIRED');

  const decisions = classifyPlaybackHistory(snapshot, cutoff, TERMINAL_HISTORY_POLICY_V3);
  const byOrdinal = new Map(decisions.map(d => [d.ordinal, d]));
  const idCounts = new Map();
  for (const row of snapshot.playbackSessions) idCounts.set(key(row.id), (idCounts.get(key(row.id)) ?? 0) + 1);
  const removedOrdinals = new Set();
  for (const request of exclusions) {
    if (!isRecord(request) || Object.keys(request).sort().join(',') !== 'ordinal,sourceId,sourceRecordSha256' ||
      !Number.isSafeInteger(request.ordinal) || request.ordinal < 0 || removedOrdinals.has(request.ordinal)) fail('INVALID_EXCLUSION_IDENTITY');
    const row = snapshot.playbackSessions[request.ordinal], decision = byOrdinal.get(request.ordinal);
    if (!row || request.sourceId !== row.id || request.sourceRecordSha256 !== sha(row)) fail('EXCLUSION_IDENTITY_MISMATCH');
    if (!decision?.eligible) fail('INELIGIBLE_EXCLUSION');
    if (idCounts.get(key(row.id)) !== 1) fail('AMBIGUOUS_EXCLUSION_ID');
    removedOrdinals.add(request.ordinal);
  }
  const selection = policy === DELETED_COURSE_HISTORY_POLICY ? deletedCourseHistory(snapshot, cutoff, byOrdinal) : null;
  const removed = selection?.removed ?? decisions.filter(d => removedOrdinals.has(d.ordinal))
    .map(d => removal(snapshot, 'playbackSessions', d.ordinal, 'EXPLICIT_ELIGIBLE_TERMINAL_ANOMALY'));
  const selectedSource = structuredClone(snapshot);
  for (const name of collections) {
    const ordinals = new Set(removed.filter(r => r.collection === name).map(r => r.ordinal));
    selectedSource[name] = selectedSource[name].filter((_, ordinal) => !ordinals.has(ordinal));
  }
  auditRetainedReferences(selectedSource, removed, selection?.deletedCourses ?? new Set());
  const receipt = {
    schemaVersion: 1, backend: 'postgresql', mode: 'pre-import-selection-dry-run', policy,
    classificationPolicy: TERMINAL_HISTORY_POLICY_V3, cutoff,
    ...(selection ? { beijingDayStartMs: selection.dayStart, referenceAudit: 'passed-known-names-recursive-v1' } : {}),
    sourceHashEncoding: 'JSON.stringify(parsedSnapshot)', originalSourceSha256,
    selectedSourceSha256: sha(selectedSource), removed, decisions,
    counts: Object.fromEntries(collections.map(name => [name, {
      original: snapshot[name].length, selected: selectedSource[name].length,
      removed: snapshot[name].length - selectedSource[name].length
    }])),
    approvalsGenerated: false, databaseAccessed: false, productionEligible: false,
    sourceProvenanceAuthenticated: false, requiresIndependentImportValidation: true
  };
  return { selectedSource, receipt };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [inputPath, receiptPath, flag, outputPath] = process.argv.slice(2);
    if (!inputPath || !receiptPath || !([4, 6].includes(process.argv.length)) ||
      process.argv.length === 6 && (flag !== '--selected-output' || !outputPath)) fail('USAGE');
    const input = JSON.parse(await readFile(inputPath, 'utf8'));
    if (!isRecord(input) || typeof input.snapshotPath !== 'string') fail('SNAPSHOT_PATH_REQUIRED');
    const { snapshotPath, ...options } = input;
    const paths = [inputPath, snapshotPath, receiptPath, ...(outputPath ? [outputPath] : [])].map(p => path.resolve(p));
    if (new Set(paths).size !== paths.length) fail('DISTINCT_PATHS_REQUIRED');
    const bytes = await readFile(snapshotPath);
    const { selectedSource, receipt } = selectPostgresSource(JSON.parse(bytes.toString('utf8')), options);
    receipt.rawSnapshotSha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2), { flag: 'wx', mode: 0o600 });
    if (outputPath) await writeFile(outputPath, JSON.stringify(selectedSource), { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ mode: receipt.mode, original: receipt.counts.playbackSessions.original,
      selected: receipt.counts.playbackSessions.selected, removed: receipt.removed.length,
      candidates: receipt.decisions.length, eligible: receipt.decisions.filter(d => d.eligible).length,
      selectedSourceWritten: !!outputPath, approvalsGenerated: false, databaseAccessed: false }));
  } catch {
    console.error('Selection failed. No database access or approval generation. Check explicit input and new private output paths; a receipt may already exist.');
    process.exitCode = 2;
  }
}
