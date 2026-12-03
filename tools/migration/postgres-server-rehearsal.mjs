import { constants, createReadStream } from 'node:fs';
import { open, lstat, readdir, mkdir, writeFile, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { collections, assessRehearsal, historyEvidence, key, versionFingerprint } from '../../apps/server/scripts/migration/audit-snapshot.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const fail = code => { throw new Error(code); };
const within = (parent, child) => child === parent || child.startsWith(parent + path.sep);
const MAX_JSON = 128 * 1024 * 1024;

async function noSymlinks(file) {
  if (!path.isAbsolute(file) || path.resolve(file) !== file) fail('ABSOLUTE_NORMALIZED_PATH_REQUIRED');
  let current = path.parse(file).root;
  for (const component of file.slice(current.length).split('/').filter(Boolean)) {
    current = path.join(current, component);
    if ((await lstat(current)).isSymbolicLink()) fail('SYMLINK_FORBIDDEN');
  }
}
const same = (a, b) => ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(field => a[field] === b[field]);

/** Read one inode; optionally require that the path still points to it.
 * This is not a writer lock or a multi-file point-in-time snapshot. */
export async function readStableFile(file, { json = false, requireSamePath = true, afterRead } = {}) {
  await noSymlinks(file);
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await fd.stat({ bigint: true });
    if (!before.isFile() || before.size > BigInt(Number.MAX_SAFE_INTEGER)) fail('REGULAR_FILE_REQUIRED');
    if (json && before.size > BigInt(MAX_JSON)) fail('JSON_SIZE_LIMIT');
    const chunks = [], digest = createHash('sha256'); let size = 0;
    for await (const bytes of createReadStream('', { fd: fd.fd, autoClose: false, start: 0 })) {
      size += bytes.length;
      if (json && size > MAX_JSON) fail('JSON_SIZE_LIMIT');
      digest.update(bytes); if (json) chunks.push(bytes);
    }
    if (afterRead) await afterRead();
    const after = await fd.stat({ bigint: true });
    if (!same(before, after) || BigInt(size) !== before.size) fail('SOURCE_CHANGED_DURING_READ');
    if (requireSamePath) {
      await noSymlinks(file);
      if (!same(before, await lstat(file, { bigint: true }))) fail('SOURCE_CHANGED_DURING_READ');
    }
    const sha256 = digest.digest('hex');
    if (!json) return { sha256, sizeBytes: size };
    const bytes = Buffer.concat(chunks);
    let value;
    try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { fail('INVALID_JSON'); }
    return { sha256, sizeBytes: size, bytes, value };
  } finally { await fd.close(); }
}

// Matches acceptance.resourcePointers; the contract test checks both implementations.
export function resourceReferences(snapshot) {
  const refs = [];
  function visit(value, pointer, field) {
    if (typeof value === 'string' && value && /(?:url|uri|filename|path|src|thumbnail|cover|avatar|logo|image)$/i.test(field)) {
      refs.push({ pointer, valueSha256: hash(value), remote: /^[a-z][a-z0-9+.-]*:\/\//i.test(value) });
    } else if (value && typeof value === 'object') {
      for (const [name, child] of Object.entries(value)) visit(child, `${pointer}/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`, name);
    }
  }
  visit(snapshot, '', ''); return refs.sort((a, b) => a.pointer.localeCompare(b.pointer));
}

async function resourceManifest(snapshot, sourceRoot, mappings, sourceSha256) {
  if (!Array.isArray(mappings)) fail('EXPLICIT_RESOURCE_MAPPINGS_REQUIRED');
  const references = resourceReferences(snapshot), expected = new Set(references.map(r => r.pointer)), seen = new Set(), paths = new Set(), files = [];
  for (const mapping of mappings) {
    const relative = mapping?.path;
    if (typeof relative !== 'string' || !/^(media|app-packages)\//.test(relative) || relative.includes('\\')
      || relative.split('/').some(part => !part || part === '.' || part === '..') || paths.has(relative)) fail('INVALID_RESOURCE_PATH');
    if (!Array.isArray(mapping.pointers) || !mapping.pointers.length) fail('INVALID_RESOURCE_POINTERS');
    for (const pointer of mapping.pointers) {
      if (!expected.has(pointer) || seen.has(pointer)) fail('RESOURCE_POINTER_DUPLICATE_OR_UNKNOWN');
      seen.add(pointer);
    }
    const actual = await readStableFile(path.join(sourceRoot, relative));
    for (const pointer of mapping.pointers) {
      const match = /^\/(media|appPackages)\/(\d+)\/(filename|url)$/.exec(pointer);
      if (!match) continue;
      const record = snapshot[match[1]][Number(match[2])];
      if (record.checksum && String(record.checksum).toLowerCase() !== actual.sha256) fail('SOURCE_RESOURCE_CHECKSUM_MISMATCH');
      if (record.sizeBytes != null && Number(record.sizeBytes) !== actual.sizeBytes) fail('SOURCE_RESOURCE_SIZE_MISMATCH');
    }
    paths.add(relative); files.push({ path: relative, ...actual, pointers: [...mapping.pointers] });
  }
  return { manifest: { schemaVersion: 1, sourceSha256, files }, references,
    unresolved: references.filter(row => !seen.has(row.pointer)) };
}

async function historicalEvidence(snapshot, sourceRoot) {
  const current = new Set((snapshot.courses || []).map(row => key(row?.id)));
  const missing = (snapshot.schedules || []).filter(row => row && !current.has(key(row.courseId)));
  const wanted = new Set(missing.map(row => versionFingerprint(row.courseId, row.courseName, row.version)).filter(Boolean));
  const records = new Map(), matches = new Map(), backups = [], directory = path.join(sourceRoot, 'backups');
  await noSymlinks(directory);
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!/^db\..+\.json$/.test(entry.name)) continue;
    if (!entry.isFile()) fail('BACKUP_NOT_REGULAR');
    const backup = await readStableFile(path.join(directory, entry.name), { json: true });
    if (!Array.isArray(backup.value?.courses)) fail('INVALID_BACKUP_COURSES');
    const evidence = [];
    for (const record of backup.value.courses) {
      const fingerprint = versionFingerprint(record?.id, record?.name, record?.version);
      if (!wanted.has(fingerprint) || current.has(key(record?.id))) continue;
      const recordSha256 = hash(JSON.stringify(record));
      records.set(recordSha256, record);
      if (!matches.has(fingerprint)) matches.set(fingerprint, new Set());
      matches.get(fingerprint).add(recordSha256);
      evidence.push({ fingerprint, recordSha256 });
    }
    backups.push({ path: `backups/${entry.name}`, sha256: backup.sha256, sizeBytes: backup.sizeBytes, evidence });
  }
  return { records: [...records.values()], backups,
    references: missing.map(row => {
      const fingerprint = versionFingerprint(row.courseId, row.courseName, row.version);
      return { kind: 'orphan.schedules.courseId', sourceId: row.id, courseId: row.courseId, fingerprint,
        matchingRecordHashes: [...(matches.get(fingerprint) || [])], requiresHumanReview: true };
    }) };
}

function reviewLocations(snapshot, issues) {
  const result = [];
  for (const [kind, count] of Object.entries(issues)) {
    const collection = kind.split('.')[1];
    result.push({ kind, count, collectionPointer: collections.includes(collection) ? `/${collection}` : '', requiresHumanReview: true });
  }
  const duplicateGroups = [];
  for (const collection of ['actionTypes', 'lessonTypes', 'actions']) {
    const groups = new Map();
    for (const row of snapshot[collection]) {
      if (!row || !Array.isArray(row.coursePackageIds)) continue;
      let nameKey = String(row.name ?? '').trim().toLowerCase();
      if (collection !== 'actions') nameKey = nameKey.replace(/(?:\s*\.(?:mp4|mov|m4v|webm|avi|mkv|mpeg|mpg|wmv))+$/i, '').trim();
      for (const packageId of row.coursePackageIds) {
        const groupKey = JSON.stringify([key(packageId), nameKey]);
        if (!groups.has(groupKey)) groups.set(groupKey, { kind: `duplicate.${collection}.packageName`, packageId, nameKey, sourceIds: [] });
        groups.get(groupKey).sourceIds.push(row.id);
      }
    }
    duplicateGroups.push(...[...groups.values()].filter(group => group.sourceIds.length > 1));
  }
  return { issues: result, duplicateGroups, approvalsGenerated: false };
}

/** Only writes a new private output tree. No database, service, shell or network calls. */
export async function prepareServerRehearsal({ sourceRoot = '/var/lib/infini', outputDirectory, resourceMappings = [], cutoff = Date.now(), mode = 'freeze' }, hooks = {}) {
  if (!['freeze', 'online-snapshot-rehearsal'].includes(mode)) fail('INVALID_CAPTURE_MODE');
  const online = mode === 'online-snapshot-rehearsal';
  await noSymlinks(sourceRoot);
  if (!path.isAbsolute(outputDirectory || '') || path.resolve(outputDirectory) !== outputDirectory
    || within(sourceRoot, outputDirectory) || within(outputDirectory, sourceRoot)) fail('OUTPUT_MUST_BE_SEPARATE');
  if (!Number.isSafeInteger(cutoff) || cutoff <= 0 || cutoff > Date.now()) fail('INVALID_CUTOFF');
  await noSymlinks(path.dirname(outputDirectory));
  await mkdir(outputDirectory, { mode: 0o700 }); // EEXIST: never reuse or chmod someone else's directory.
  const write = (name, value) => writeFile(path.join(outputDirectory, name), typeof value === 'string' || Buffer.isBuffer(value)
    ? value : JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  const captured = await readStableFile(path.join(sourceRoot, 'db.json'), { json: true, requireSamePath: !online }), snapshot = captured.value;
  if (!snapshot || Array.isArray(snapshot) || Object.keys(snapshot).length !== collections.length
    || collections.some(name => !Array.isArray(snapshot[name]))) fail('EXPLICIT_FOURTEEN_COLLECTIONS_REQUIRED');
  const sourceSha256 = hash(JSON.stringify(snapshot));
  // Publish only complete bytes; subsequent audit never switches to the live file.
  const pending = path.join(outputDirectory, '.db.json.pending');
  const privateFile = await open(pending, 'wx', 0o600);
  try { await privateFile.writeFile(captured.bytes); await privateFile.sync(); } finally { await privateFile.close(); }
  await rename(pending, path.join(outputDirectory, 'db.json'));
  if (hooks.afterSnapshotCaptured) await hooks.afterSnapshotCaptured();
  const history = await historicalEvidence(snapshot, sourceRoot);
  const resources = await resourceManifest(snapshot, sourceRoot, resourceMappings, sourceSha256);
  const audit = assessRehearsal(snapshot, historyEvidence(history.records), cutoff);
  if (hooks.afterResourcesScanned) await hooks.afterResourcesScanned();
  for (const entry of resources.manifest.files) {
    const checked = await readStableFile(path.join(sourceRoot, entry.path));
    if (checked.sha256 !== entry.sha256 || checked.sizeBytes !== entry.sizeBytes) fail('RESOURCE_CHANGED_DURING_CAPTURE');
  }
  let sourceObservation;
  try {
    const final = await readStableFile(path.join(sourceRoot, 'db.json'), { json: true, requireSamePath: !online });
    sourceObservation = { status: 'observed', samples: 1, observedHashChanges: Number(final.sha256 !== captured.sha256) };
  } catch (error) {
    if (!online) throw error;
    // This optional later sample cannot invalidate the already captured inode.
    // Do not treat a failed observation as an unchanged source.
    sourceObservation = { status: 'unavailable', samples: 0, observedHashChanges: null };
  }
  if (!online && sourceObservation.observedHashChanges) fail('SOURCE_CHANGED_DURING_CAPTURE');
  await write('historical-courses.json', history.records);
  await write('backup-evidence.json', history.backups);
  await write('resource-manifest.json', resources.manifest);
  await write('resource-review.json', { references: resources.references, unresolved: resources.unresolved });
  await write('audit-review.json', reviewLocations(snapshot, audit.issues));
  await write('exceptions.review.json', { schemaVersion: 1, purpose: 'offline-rehearsal', snapshotSha256: sourceSha256,
    cutoff: new Date(cutoff).toISOString(), approvals: [] });
  const ready = audit.eligible && resources.unresolved.length === 0;
  const report = { schemaVersion: 1, scope: 'server-local-source-preparation', mode, sourceObservation, sourceRawSha256: captured.sha256,
    sourceSnapshotSha256: sourceSha256, sourceHashEncoding: 'JSON.stringify(parsedSnapshot)', sourceSizeBytes: captured.sizeBytes,
    counts: Object.fromEntries(collections.map(name => [name, snapshot[name].length])), cutoff,
    audit: { eligible: audit.eligible, issues: audit.issues, preserved: audit.preserved },
    historicalReferences: history.references, resourceFiles: resources.manifest.files.length, unresolvedResources: resources.unresolved.length,
    preparationReady: ready, productionEligible: false, consistentCut: false, approvalsGenerated: false,
    remainingGates: ['source-consistent-cut', 'production-source-provenance', 'production-authorization',
      ...(!audit.eligible ? ['source-audit-human-review'] : []), ...(resources.unresolved.length ? ['resource-mapping-review'] : [])] };
  await write('report.json', report);
  await mkdir(path.join(outputDirectory, 'artifacts'), { mode: 0o700 });
  const input = { snapshotPath: path.join(outputDirectory, 'db.json'), expectedSourceSha256: sourceSha256,
    resourceRoot: sourceRoot, resourceManifestPath: path.join(outputDirectory, 'resource-manifest.json'),
    historicalCoursesPath: path.join(outputDirectory, 'historical-courses.json'),
    exceptionManifestPath: path.join(outputDirectory, 'exceptions.review.json'), artifactDirectory: path.join(outputDirectory, 'artifacts'), cutoff };
  await write(ready ? 'acceptance-input.json' : 'acceptance-input.pending.json', input);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== 'prepare') fail('USAGE');
    const config = await readStableFile(path.resolve(process.argv[3]), { json: true });
    const report = await prepareServerRehearsal(config.value);
    // Never print source values, paths, identities, exception details or credentials.
    console.log(JSON.stringify({ scope: report.scope, mode: report.mode, sourceObservation: report.sourceObservation, consistentCut: false, preparationReady: report.preparationReady,
      sourceRawSha256: report.sourceRawSha256, sourceSnapshotSha256: report.sourceSnapshotSha256,
      counts: report.counts, unresolvedResources: report.unresolvedResources, productionEligible: false }));
    process.exitCode = report.preparationReady ? 0 : 1;
  } catch { console.error('Source preparation refused. Review private inputs; no source values logged.'); process.exitCode = 2; }
}
