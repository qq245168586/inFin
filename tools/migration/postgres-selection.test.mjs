import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, stat, readdir, rm, symlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { collections } from '../../apps/server/scripts/migration/audit-snapshot.mjs';
import { selectPostgresSource, EXCLUSION_POLICY, DELETED_COURSE_HISTORY_POLICY } from './postgres-selection.mjs';

const cutoff = Date.parse('2026-01-01T00:00:00Z');
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fixture() {
  const source = Object.fromEntries(collections.map(k => [k, []]));
  source.courses = [{ id: 1 }, { id: 2 }];
  source.schedules = [{ id: 7, courseId: 2 }];
  source.venues = [{ id: 'v', accountNamespace: 'venue' }];
  const row = { id: 'history', state: 'ENDED', accountNamespace: 'venue', scheduleId: 7, courseId: 1,
    endedAtMs: 2000, createdAtMs: 1000, updatedAtMs: 2000, unknown: { a: [null, false, 'private-value'] } };
  source.playbackSessions = [{ ...row, id: 123, courseId: 2 }, row, { ...row, id: 'last', courseId: 2 }];
  return source;
}
function options(source, ordinal = 1) {
  const row = source.playbackSessions[ordinal];
  return { cutoff, policy: EXCLUSION_POLICY, expectedSourceSha256: sha(source), exclusions: [
    { ordinal, sourceId: row.id, sourceRecordSha256: sha(row) }
  ] };
}
test('default dry-run retains everything, reports candidates privately and generates no approval', () => {
  const source = fixture(), before = JSON.stringify(source);
  const { selectedSource, receipt } = selectPostgresSource(source, { cutoff });
  assert.deepEqual(selectedSource, source);
  assert.equal(JSON.stringify(source), before);
  assert.equal(receipt.removed.length, 0);
  assert.equal(receipt.decisions[0].eligible, true);
  assert.equal(receipt.classificationPolicy, 'terminal-snapshot-v3');
  assert.equal(receipt.originalSourceSha256, sha(source));
  assert.equal(receipt.selectedSourceSha256, sha(source));
  assert.equal(receipt.approvalsGenerated, false);
  assert.equal(receipt.databaseAccessed, false);
  assert.equal(receipt.productionEligible, false);
});
test('explicit exact selection preserves all other fields, IDs and order without shared mutable references', () => {
  const source = fixture(), before = JSON.stringify(source), opts = options(source);
  const result = selectPostgresSource(source, opts);
  assert.deepEqual(result, selectPostgresSource(source, opts));
  const expected = structuredClone(source); expected.playbackSessions.splice(1, 1);
  assert.equal(JSON.stringify(result.selectedSource), JSON.stringify(expected));
  assert.equal(JSON.stringify(source), before);
  assert.equal(result.receipt.selectedSourceSha256, sha(expected));
  assert.equal(result.receipt.originalSourceSha256, sha(source));
  assert.deepEqual(result.receipt.removed, opts.exclusions.map(r => ({ collection: 'playbackSessions', ...r,
    reason: 'EXPLICIT_ELIGIBLE_TERMINAL_ANOMALY' })));
  result.selectedSource.playbackSessions[0].unknown.a.push(5);
  assert.equal(JSON.stringify(source), before);
});
test('exclusion requires explicit policy, source binding and exact per-record identity', () => {
  const source = fixture();
  for (const mutate of [o => { delete o.policy; }, o => { delete o.expectedSourceSha256; },
    o => { o.expectedSourceSha256 = '0'.repeat(64); }, o => { o.policy = 'terminal-snapshot-v3'; },
    o => { delete o.exclusions; }, o => { o.exclusions = []; },
    o => { o.exclusions[0].sourceId = 'other'; }, o => { o.exclusions[0].sourceRecordSha256 = '0'.repeat(64); },
    o => { o.exclusions[0].ordinal = -1; }, o => { o.exclusions.push(o.exclusions[0]); },
    o => { o.exclusions[0].approvedBy = 'auto'; }]) {
    const opts = options(source); mutate(opts);
    assert.throws(() => selectPostgresSource(source, opts));
  }
  const opts = options(source); source.courses[0].name = 'changed';
  assert.throws(() => selectPostgresSource(source, opts), /SOURCE_HASH/);
});
test('active, current-referenced, nonterminal, malformed and nonpast rows refuse exclusion atomically', () => {
  for (const mutate of [s => { s.playbackSessions[1].state = 'RUNNING'; },
    s => { s.playbackSessions[1].state = 'PREVIEW'; },
    s => { s.venues[0].currentSessionId = 'history'; },
    s => { s.playbackSessions[1].endedAtMs = cutoff; },
    s => { s.playbackSessions[1].endedAtMs = '2000'; },
    s => { s.playbackSessions[1].endTime = 'invalid'; },
    s => { s.playbackSessions[1].terminatedAtMs = 2000; },
    s => { s.playbackSessions[1].id = ''; },
    s => { s.playbackSessions[1].createdAtMs = 3000; }]) {
    const source = fixture(); mutate(source); const before = JSON.stringify(source);
    assert.throws(() => selectPostgresSource(source, options(source)), /INELIGIBLE/);
    assert.equal(JSON.stringify(source), before);
  }
  const source = fixture(); source.venues[0].currentSessionId = 123;
  source.playbackSessions[0].courseId = 1;
  assert.throws(() => selectPostgresSource(source, options(source, 0)), /INELIGIBLE/);
});
test('healthy terminal records and duplicate normalized IDs cannot be excluded', () => {
  const source = fixture();
  assert.throws(() => selectPostgresSource(source, options(source, 0)), /INELIGIBLE/);
  source.playbackSessions[1].id = '123';
  assert.throws(() => selectPostgresSource(source, options(source)), /AMBIGUOUS/);
});
test('eligible unrequested anomalies remain untouched; refused requests do not partially select', () => {
  const source = fixture(); source.playbackSessions[2].courseId = 999;
  const result = selectPostgresSource(source, options(source));
  assert.deepEqual(result.selectedSource.playbackSessions[1], source.playbackSessions[2]);
  const opts = options(source); opts.exclusions.push(options(source, 0).exclusions[0]);
  assert.throws(() => selectPostgresSource(source, opts), /INELIGIBLE/);
});
test('multiple removals use original ordinals and receipt order is independent of request order', () => {
  const source = fixture(); source.playbackSessions[2].courseId = 999;
  const opts = options(source); opts.exclusions.push(options(source, 2).exclusions[0]);
  const result = selectPostgresSource(source, opts);
  opts.exclusions.reverse();
  assert.deepEqual(selectPostgresSource(source, opts), result);
  assert.deepEqual(result.selectedSource.playbackSessions, [source.playbackSessions[0]]);
  assert.deepEqual(result.receipt.removed.map(r => r.ordinal), [1, 2]);
});
test('v3 separately sampled terminal clocks are reused; orphan terminal rows can qualify', () => {
  const source = fixture(), row = source.playbackSessions[1];
  row.endTime = new Date(2007).toISOString(); row.updateTime = new Date(2014).toISOString();
  row.courseId = 999; row.scheduleId = 999; row.accountNamespace = 'missing';
  const result = selectPostgresSource(source, options(source));
  assert.equal(result.receipt.decisions[0].temporalEvidence.separateClockSamples, true);
  assert.equal(result.receipt.removed.length, 1);
});
test('requires explicit past cutoff and lossless JSON collections', () => {
  for (const cutoffValue of [undefined, null, 0, '123', Date.now() + 86400000]) {
    assert.throws(() => selectPostgresSource(fixture(), { cutoff: cutoffValue }), /CUTOFF/);
  }
  for (const mutate of [s => { delete s.venues; }, s => { s.venues = null; },
    s => { s.courses[0].bad = undefined; }, s => { s.courses[0].bad = NaN; },
    s => { s.courses[0].bad = new Date(); }, s => { s.playbackSessions[1] = null; }]) {
    const source = fixture(); mutate(source);
    assert.throws(() => selectPostgresSource(source, { cutoff }));
  }
});

function deletedFixture() {
  const source = fixture();
  source.schedules.push({ id: 'deleted-schedule', courseId: 999, beginTime: '2025-12-31T15:59:59Z' });
  source.schedules.push({ id: 'future-live', courseId: 1, beginTime: '2027-01-01T12:00:00+08:00' });
  source.playbackSessions.push({ ...source.playbackSessions[0], id: 'deleted-playback', courseId: 999,
    scheduleId: 'deleted-schedule' });
  source.playbackSessions.push({ ...source.playbackSessions[0], id: 'schedule-dependent', courseId: 1,
    scheduleId: 'deleted-schedule' });
  source.playbackSessions.push({ ...source.playbackSessions[0], id: 'namespace-only', accountNamespace: 'missing' });
  source.playbackSessions.push({ ...source.playbackSessions[0], id: 'schedule-only', scheduleId: 'unrelated-missing' });
  return source;
}
const deletedOptions = source => ({ cutoff, policy: DELETED_COURSE_HISTORY_POLICY, expectedSourceSha256: sha(source) });

test('deleted-course policy removes only dependent history, retains live/future and unrelated anomalies exactly', () => {
  const source = deletedFixture(), before = JSON.stringify(source);
  const result = selectPostgresSource(source, deletedOptions(source));
  const expected = structuredClone(source);
  expected.schedules.splice(1, 1); expected.playbackSessions.splice(3, 2);
  assert.equal(JSON.stringify(result.selectedSource), JSON.stringify(expected));
  assert.equal(JSON.stringify(source), before);
  assert.deepEqual(result, selectPostgresSource(source, deletedOptions(source)));
  assert.equal(result.receipt.beijingDayStartMs, Date.parse('2025-12-31T16:00:00Z'));
  assert.deepEqual(result.receipt.removed, [
    { collection: 'schedules', ordinal: 1, sourceId: 'deleted-schedule', sourceRecordSha256: sha(source.schedules[1]), reason: 'PAST_BEIJING_DAY_DELETED_COURSE' },
    { collection: 'playbackSessions', ordinal: 3, sourceId: 'deleted-playback', sourceRecordSha256: sha(source.playbackSessions[3]), reason: 'TERMINAL_DELETED_COURSE' },
    { collection: 'playbackSessions', ordinal: 4, sourceId: 'schedule-dependent', sourceRecordSha256: sha(source.playbackSessions[4]), reason: 'TERMINAL_REMOVED_SCHEDULE' }
  ]);
  assert.equal(result.receipt.referenceAudit, 'passed-known-names-recursive-v1');
  assert.equal(result.receipt.selectedSourceSha256, sha(expected));
  assert.equal(result.receipt.counts.courses.removed, 0);
});

test('deleted-course policy requires exact hash and cutoff; cannot combine manual exclusions', () => {
  const source = deletedFixture();
  for (const mutate of [o => { delete o.expectedSourceSha256; }, o => { delete o.cutoff; },
    o => { o.expectedSourceSha256 = '0'.repeat(64); }, o => { o.exclusions = options(source).exclusions; }]) {
    const opts = deletedOptions(source); mutate(opts);
    assert.throws(() => selectPostgresSource(source, opts));
  }
  const result = selectPostgresSource(fixture(), deletedOptions(fixture()));
  assert.deepEqual(result.selectedSource, fixture());
  assert.deepEqual(result.receipt.removed, []);
});

test('orphan schedule day boundary uses Beijing, not UTC or elapsed hours', () => {
  for (const beginTime of ['2025-12-31T16:00:00Z', '2026-01-01T00:00:00+08:00',
    '2026-01-01T07:59:59+08:00', '2026-01-02T00:00:00+08:00',
    '2025-02-30T00:00:00+08:00', '2025-12-30', '2025-12-30T12:00:00', '', null, 123]) {
    const source = deletedFixture(); source.schedules[1].beginTime = beginTime;
    const before = JSON.stringify(source);
    assert.throws(() => selectPostgresSource(source, deletedOptions(source)), /NONPAST_OR_INVALID_ORPHAN_SCHEDULE/);
    assert.equal(JSON.stringify(source), before);
  }
});

test('supplied schedule end must be valid, ordered and strictly before cutoff', () => {
  for (const endTime of [null, '', 'invalid', '2025-12-31T15:59:58Z',
    '2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z']) {
    const source = deletedFixture(); source.schedules[1].endTime = endTime;
    assert.throws(() => selectPostgresSource(source, deletedOptions(source)), /ORPHAN_SCHEDULE_END/);
  }
  const source = deletedFixture(); source.schedules[1].endTime = '2025-12-31T23:00:00Z';
  assert.equal(selectPostgresSource(source, deletedOptions(source)).receipt.removed.length, 3);
});

test('dependent playback must pass v3 including active, current, terminal and clock guards', () => {
  for (const mutate of [s => { s.playbackSessions[3].state = 'RUNNING'; },
    s => { s.playbackSessions[4].state = 'PREVIEW'; },
    s => { s.venues[0].currentSessionId = 'deleted-playback'; },
    s => { s.playbackSessions[3].endedAtMs = cutoff; },
    s => { s.playbackSessions[3].endTime = 'invalid'; },
    s => { s.playbackSessions[3].createdAtMs = 3000; }]) {
    const source = deletedFixture(); mutate(source);
    assert.throws(() => selectPostgresSource(source, deletedOptions(source)), /INELIGIBLE_DELETED_COURSE_PLAYBACK/);
  }
});

test('missing-course playback without a schedule qualifies; unknown schedule alone does not', () => {
  const source = deletedFixture(); source.playbackSessions[3].scheduleId = 'absent';
  assert.equal(selectPostgresSource(source, deletedOptions(source)).receipt.removed.length, 3);
});

test('ambiguous course, schedule and playback identities block deletion', () => {
  for (const mutate of [s => { s.courses.push({ id: '1' }); }, s => { s.courses[0].id = ''; },
    s => { s.schedules.push({ ...s.schedules[1] }); }, s => { s.schedules[1].id = ''; },
    s => { s.playbackSessions[3].id = 123; }, s => { delete s.schedules[1].courseId; }]) {
    const source = deletedFixture(); mutate(source);
    assert.throws(() => selectPostgresSource(source, deletedOptions(source)), /AMBIGUOUS|INVALID_SCHEDULE_COURSE/);
  }
});

test('recursive known references in every retained collection fail closed without rewriting', () => {
  const refs = [
    { scheduleId: 'deleted-schedule' }, { previous_schedule_ids: ['deleted-schedule'] },
    { currentPlaybackSessionId: 'deleted-playback' }, { session_ids: ['schedule-dependent'] },
    { courseIds: [999] }, { source_course_id: '999' }, { course: { id: 999 } },
    { schedules: [{ id: 'deleted-schedule' }] }, { sessionRefs: { old: 'deleted-playback' } },
    { courseReferences: { 999: true } }
  ];
  for (const collection of collections) for (const ref of refs) {
    const source = deletedFixture();
    source[collection][0] ??= { id: 'retained' };
    source[collection][0].nested = [{ deep: ref }];
    const before = JSON.stringify(source);
    assert.throws(() => selectPostgresSource(source, deletedOptions(source)), /RETAINED_REFERENCE_TO_REMOVED_HISTORY/);
    assert.equal(JSON.stringify(source), before);
  }
});

test('nested references between removed rows are harmless; unrelated retained IDs stay intact', () => {
  const source = deletedFixture();
  source.schedules[1].nested = { sessionId: 'deleted-playback' };
  source.playbackSessions[3].nested = { courseIds: [999] };
  source.users = [{ id: 'deleted-playback', unknown: 'deleted-schedule', courseId: 1 }];
  assert.deepEqual(selectPostgresSource(source, deletedOptions(source)).selectedSource.users, source.users);
});

test('explicit legacy removal also refuses dangling nested references', () => {
  const source = fixture(); source.users = [{ id: 'u', payload: { sessionId: 'history' } }];
  assert.throws(() => selectPostgresSource(source, options(source)), /RETAINED_REFERENCE_TO_REMOVED_HISTORY/);
});
test('CLI writes only private receipt by default, with raw byte hash and sanitized stdout', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'postgres-selection-'));
  try {
    const source = fixture(), raw = JSON.stringify(source, null, 2);
    const sourcePath = path.join(dir, 'source.json'), inputPath = path.join(dir, 'input.json');
    const receiptPath = path.join(dir, 'receipt.json');
    await writeFile(sourcePath, raw);
    await writeFile(inputPath, JSON.stringify({ snapshotPath: sourcePath, cutoff }));
    const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./postgres-selection.mjs', import.meta.url)), inputPath, ...args], { encoding: 'utf8' });
    const result = run(receiptPath);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.includes('history'), false);
    assert.equal(result.stdout.includes('private-value'), false);
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
    assert.equal(receipt.rawSnapshotSha256, createHash('sha256').update(raw).digest('hex'));
    assert.equal((await stat(receiptPath)).mode & 0o777, 0o600);
    assert.deepEqual((await readdir(dir)).sort(), ['input.json', 'receipt.json', 'source.json']);
    assert.notEqual(run(receiptPath).status, 0);
    assert.notEqual(run(sourcePath).status, 0);
    assert.equal(await readFile(sourcePath, 'utf8'), raw);
    await writeFile(inputPath, JSON.stringify({ snapshotPath: sourcePath, ...options(source) }));
    const outputPath = path.join(dir, 'selected.json');
    assert.equal(run(path.join(dir, 'selected-receipt.json'), '--selected-output', outputPath).status, 0);
    assert.equal(JSON.parse(await readFile(outputPath, 'utf8')).playbackSessions.length, 2);
    assert.equal((await stat(outputPath)).mode & 0o777, 0o600);
    assert.equal(await readFile(sourcePath, 'utf8'), raw);
    const deleted = deletedFixture(), deletedPath = path.join(dir, 'deleted-source.json');
    await writeFile(deletedPath, JSON.stringify(deleted));
    await writeFile(inputPath, JSON.stringify({ snapshotPath: deletedPath, ...deletedOptions(deleted) }));
    const deletedOutput = path.join(dir, 'deleted-selected.json');
    const deletedRun = run(path.join(dir, 'deleted-receipt.json'), '--selected-output', deletedOutput);
    assert.equal(deletedRun.status, 0, deletedRun.stderr);
    assert.equal(JSON.parse(deletedRun.stdout).removed, 3);
    assert.deepEqual(JSON.parse(await readFile(deletedOutput, 'utf8')),
      selectPostgresSource(deleted, deletedOptions(deleted)).selectedSource);
    deleted.users = [{ id: 'u', nested: { scheduleId: 'deleted-schedule' } }];
    await writeFile(deletedPath, JSON.stringify(deleted));
    await writeFile(inputPath, JSON.stringify({ snapshotPath: deletedPath, ...deletedOptions(deleted) }));
    const beforeBlocked = await readdir(dir);
    assert.notEqual(run(path.join(dir, 'blocked-receipt.json'), '--selected-output', path.join(dir, 'blocked-source.json')).status, 0);
    assert.deepEqual(await readdir(dir), beforeBlocked);
    await writeFile(inputPath, JSON.stringify({ snapshotPath: sourcePath, ...options(source) }));
    const alias = path.join(dir, 'source-alias.json'); await symlink(sourcePath, alias);
    assert.notEqual(run(alias).status, 0);
    assert.notEqual(run(path.join(dir, 'alias-receipt.json'), '--selected-output', alias).status, 0);
    assert.equal(await readFile(sourcePath, 'utf8'), raw);
    const invalid = options(source); invalid.exclusions[0].sourceId = 'not-authorized';
    await writeFile(inputPath, JSON.stringify({ snapshotPath: sourcePath, ...invalid }));
    const before = await readdir(dir);
    assert.notEqual(run(path.join(dir, 'refused-receipt.json'), '--selected-output', path.join(dir, 'refused-source.json')).status, 0);
    assert.deepEqual(await readdir(dir), before);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
