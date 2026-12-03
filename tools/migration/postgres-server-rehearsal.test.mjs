import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, readdir, lstat, realpath, rm, rename, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { collections, assessRehearsal, historyEvidence } from '../../apps/server/scripts/migration/audit-snapshot.mjs';
import { prepareServerRehearsal, readStableFile, resourceReferences } from './postgres-server-rehearsal.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const cutoff = Date.parse('2026-01-01T00:00:00Z');
async function fixture(t) {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'infini-source-capture-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceRoot = path.join(root, 'source');
  await mkdir(sourceRoot);
  for (const name of ['media', 'app-packages', 'backups']) await mkdir(path.join(sourceRoot, name));
  const snapshot = Object.fromEntries(collections.map(name => [name, []]));
  const save = () => writeFile(path.join(sourceRoot, 'db.json'), JSON.stringify(snapshot, null, 2), { mode: 0o640 });
  await save();
  return { root, sourceRoot, snapshot, save, outputDirectory: path.join(root, 'output'), cutoff };
}
const json = async file => JSON.parse(await readFile(file, 'utf8'));

test('online mode retains atomically saved snapshot while live heartbeats replace the source', async t => {
  const f = await fixture(t), original = await readFile(path.join(f.sourceRoot, 'db.json'));
  const report = await prepareServerRehearsal({ ...f, mode: 'online-snapshot-rehearsal' }, {
    afterSnapshotCaptured: async () => {
      assert.deepEqual(await readFile(path.join(f.outputDirectory, 'db.json')), original);
      assert.ok(!(await readdir(f.outputDirectory)).includes('.db.json.pending'));
      const next = structuredClone(f.snapshot); next.users = [{ id: 1, username: 'LATER_HEARTBEAT_VALUE' }];
      await writeFile(path.join(f.sourceRoot, 'heartbeat.tmp'), JSON.stringify(next));
      await rename(path.join(f.sourceRoot, 'heartbeat.tmp'), path.join(f.sourceRoot, 'db.json'));
    },
  });
  assert.equal(report.preparationReady, true); assert.equal(report.counts.users, 0);
  assert.equal(report.consistentCut, false); assert.equal(report.productionEligible, false);
  assert.deepEqual(report.sourceObservation, { status: 'observed', samples: 1, observedHashChanges: 1 });
  assert.equal(report.sourceRawSha256, hash(original));
  assert.deepEqual(await readFile(path.join(f.outputDirectory, 'db.json')), original);
  assert.doesNotMatch(JSON.stringify(report), /LATER_HEARTBEAT_VALUE/);
  const input = await json(path.join(f.outputDirectory, 'acceptance-input.json'));
  assert.equal(input.snapshotPath, path.join(f.outputDirectory, 'db.json'));
  assert.equal(input.expectedSourceSha256, hash(JSON.stringify(f.snapshot)));
});

test('default freeze still refuses a live replacement after capture', async t => {
  const f = await fixture(t);
  await assert.rejects(prepareServerRehearsal(f, { afterSnapshotCaptured: async () => {
    await writeFile(path.join(f.sourceRoot, 'next'), JSON.stringify({ ...f.snapshot, users: [{ id: 1 }] }));
    await rename(path.join(f.sourceRoot, 'next'), path.join(f.sourceRoot, 'db.json'));
  } }), /SOURCE_CHANGED_DURING_CAPTURE/);
  assert.ok(!(await readdir(f.outputDirectory)).includes('acceptance-input.json'));
});

test('online mode never relaxes inode stability or resource hash rechecks', async t => {
  const f = await fixture(t), source = path.join(f.sourceRoot, 'db.json');
  await assert.rejects(readStableFile(source, { json: true, requireSamePath: false,
    afterRead: () => writeFile(source, '{}') }), /SOURCE_CHANGED_DURING_READ/);
  f.snapshot.media = [{ id: 1, filename: 'a' }]; await f.save();
  await writeFile(path.join(f.sourceRoot, 'media/a'), 'original');
  await assert.rejects(prepareServerRehearsal({ ...f, mode: 'online-snapshot-rehearsal',
    resourceMappings: [{ path: 'media/a', pointers: ['/media/0/filename'] }] }, {
    afterResourcesScanned: () => writeFile(path.join(f.sourceRoot, 'media/a'), 'changed'),
  }), /RESOURCE_CHANGED_DURING_CAPTURE/);
});

test('unavailable later observation is explicit, never reported as zero source changes', async t => {
  const f = await fixture(t);
  const report = await prepareServerRehearsal({ ...f, mode: 'online-snapshot-rehearsal' }, {
    afterSnapshotCaptured: () => writeFile(path.join(f.sourceRoot, 'db.json'), '{invalid later sample'),
  });
  assert.deepEqual(report.sourceObservation, { status: 'unavailable', samples: 0, observedHashChanges: null });
  assert.equal(report.preparationReady, true); assert.equal(report.consistentCut, false);
  await assert.rejects(prepareServerRehearsal({ ...f, mode: 'unknown' }), /INVALID_CAPTURE_MODE/);
});

test('stable JSON capture preserves bytes, hashes, counts and permissions without touching source', async t => {
  const f = await fixture(t), before = await lstat(path.join(f.sourceRoot, 'db.json'));
  const raw = await readFile(path.join(f.sourceRoot, 'db.json'));
  const report = await prepareServerRehearsal(f);
  assert.equal(report.preparationReady, true); assert.equal(report.productionEligible, false); assert.equal(report.consistentCut, false);
  assert.equal(report.sourceRawSha256, hash(raw)); assert.equal(report.sourceSnapshotSha256, hash(JSON.stringify(f.snapshot)));
  assert.deepEqual(await readFile(path.join(f.outputDirectory, 'db.json')), raw);
  const after = await lstat(path.join(f.sourceRoot, 'db.json'));
  for (const field of ['ino', 'size', 'mtimeMs', 'ctimeMs', 'mode']) assert.equal(after[field], before[field]);
  assert.equal((await lstat(f.outputDirectory)).mode & 0o777, 0o700);
  for (const name of await readdir(f.outputDirectory)) {
    const stat = await lstat(path.join(f.outputDirectory, name));
    assert.equal(stat.mode & 0o777, stat.isDirectory() ? 0o700 : 0o600);
  }
  const input = await json(path.join(f.outputDirectory, 'acceptance-input.json'));
  assert.equal(input.resourceRoot, f.sourceRoot); assert.equal(input.expectedSourceSha256, report.sourceSnapshotSha256);
  assert.deepEqual((await json(input.exceptionManifestPath)).approvals, []);
  await assert.rejects(prepareServerRehearsal(f), /EEXIST/);
});

test('historical evidence matches only deleted referenced id/name/version; approval remains empty', async t => {
  const f = await fixture(t);
  f.snapshot.courses = [{ id: 1, name: 'Live', version: 'v1', script: {} }];
  f.snapshot.schedules = [{ id: 5, courseId: 9, courseName: 'Deleted', version: 'v3', beginTime: '2025-01-01T00:00:00Z' }];
  const match = { id: 9, name: 'Deleted', version: 'v3', script: {}, unknown: [null, false] };
  await writeFile(path.join(f.sourceRoot, 'backups/db.one.json'), JSON.stringify({ courses: [match,
    { ...match, version: 'v2' }, { ...match, id: 10 }, ...f.snapshot.courses], users: [{ password: 'NEVER_COPY_BACKUP_SECRET' }] }));
  await f.save();
  const report = await prepareServerRehearsal(f);
  const historical = await json(path.join(f.outputDirectory, 'historical-courses.json'));
  assert.deepEqual(historical, [match]); assert.equal(report.historicalReferences[0].matchingRecordHashes.length, 1);
  assert.equal(report.preparationReady, false); assert.equal(report.audit.issues['orphan.schedules.courseId'], 1);
  const input = await json(path.join(f.outputDirectory, 'acceptance-input.pending.json'));
  const exception = await json(input.exceptionManifestPath);
  assert.deepEqual(exception.approvals, []);
  assert.equal(assessRehearsal(f.snapshot, historyEvidence(historical), cutoff, exception).eligible, false);
  assert.doesNotMatch(await readFile(path.join(f.outputDirectory, 'backup-evidence.json'), 'utf8'), /NEVER_COPY/);
});

test('resource manifest matches actual acceptance contract; explicit local mapping only', async t => {
  const f = await fixture(t), bytes = Buffer.from('media-fixture');
  f.snapshot.media = [{ id: 1, filename: 'clip.mp4', url: 'https://example.invalid/signed?secret=NOT_LOGGED', checksum: hash(bytes), sizeBytes: bytes.length }];
  await writeFile(path.join(f.sourceRoot, 'media/clip.mp4'), bytes); await f.save();
  const resourceMappings = [{ path: 'media/clip.mp4', pointers: ['/media/0/filename', '/media/0/url'] }];
  const report = await prepareServerRehearsal({ ...f, resourceMappings });
  assert.equal(report.preparationReady, true);
  const { resourcePointers, verifyResourceManifest } = await import('./postgres-acceptance.mjs');
  assert.deepEqual(resourceReferences(f.snapshot).map(r => r.pointer).sort(), resourcePointers(f.snapshot));
  const manifest = await json(path.join(f.outputDirectory, 'resource-manifest.json'));
  assert.equal((await verifyResourceManifest({ snapshot: f.snapshot, root: f.sourceRoot, manifest })).verified, true);
  assert.doesNotMatch(await readFile(path.join(f.outputDirectory, 'resource-review.json'), 'utf8'), /NOT_LOGGED/);
});

test('unmapped remote URLs remain unresolved without fetching or guessing', async t => {
  const f = await fixture(t); f.snapshot.media = [{ id: 1, url: 'https://127.0.0.1:1/never-fetch' }]; await f.save();
  const report = await prepareServerRehearsal(f);
  assert.equal(report.unresolvedResources, 1); assert.equal(report.preparationReady, false);
  assert.deepEqual((await json(path.join(f.outputDirectory, 'resource-manifest.json'))).files, []);
});

test('missing evidence, future orphan schedules and duplicate names remain review blockers', async t => {
  const f = await fixture(t);
  f.snapshot.coursePackages = [{ id: 1, name: 'Package' }];
  f.snapshot.actions = [{ id: 2, name: 'Same', coursePackageIds: [1] }, { id: 3, name: 'same', coursePackageIds: [1] }];
  f.snapshot.schedules = [{ id: 7, courseId: 9, courseName: 'Missing', version: 'v1', beginTime: '2099-01-01T00:00:00Z' }];
  await f.save(); const report = await prepareServerRehearsal(f);
  assert.equal(report.preparationReady, false); assert.deepEqual(report.historicalReferences[0].matchingRecordHashes, []);
  assert.deepEqual(await json(path.join(f.outputDirectory, 'historical-courses.json')), []);
  const review = await json(path.join(f.outputDirectory, 'audit-review.json'));
  assert.deepEqual(review.duplicateGroups, [{ kind: 'duplicate.actions.packageName', packageId: 1, nameKey: 'same', sourceIds: [2, 3] }]);
  assert.equal(review.approvalsGenerated, false);
});

test('resource symlinks and malformed backup JSON never produce acceptance input', async t => {
  const f = await fixture(t); f.snapshot.media = [{ id: 1, filename: 'a' }]; await f.save();
  await symlink(path.join(f.sourceRoot, 'db.json'), path.join(f.sourceRoot, 'media/a'));
  await assert.rejects(prepareServerRehearsal({ ...f, resourceMappings: [{ path: 'media/a', pointers: ['/media/0/filename'] }] }), /SYMLINK/);
  assert.ok(!(await readdir(f.outputDirectory)).includes('acceptance-input.json'));
  await writeFile(path.join(f.sourceRoot, 'backups/db.bad.json'), 'not json');
  await assert.rejects(prepareServerRehearsal({ ...f, outputDirectory: path.join(f.root, 'bad-backup') }), /INVALID_JSON/);
});

test('successful CLI emits hashes/counts only, never source secrets', async t => {
  const f = await fixture(t); f.snapshot.users = [{ id: 1, username: 'admin', passwordDigest: 'NEVER_LOG_DIGEST' }]; await f.save();
  const config = path.join(f.root, 'config.json'); await writeFile(config, JSON.stringify(f));
  const cli = fileURLToPath(new URL('./postgres-server-rehearsal.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'prepare', config], { encoding: 'utf8' });
  assert.equal(result.status, 0); assert.equal(JSON.parse(result.stdout).counts.users, 1);
  assert.doesNotMatch(result.stdout + result.stderr, /NEVER_LOG_DIGEST|username|admin/);
});

test('path traversal, out-of-scope resources, duplicate pointers and checksum mismatches fail closed', async t => {
  const f = await fixture(t); f.snapshot.media = [{ id: 1, filename: 'a', checksum: '0'.repeat(64) }]; await f.save();
  await writeFile(path.join(f.sourceRoot, 'media/a'), 'x');
  for (const [i, relative] of ['media/../db.json', '/etc/passwd', 'db.json', 'backups/db.one.json', 'https://example.invalid/a', 'media/./a'].entries()) {
    await assert.rejects(prepareServerRehearsal({ ...f, outputDirectory: path.join(f.root, `bad${i}`),
      resourceMappings: [{ path: relative, pointers: ['/media/0/filename'] }] }), /INVALID_RESOURCE_PATH/);
  }
  await assert.rejects(prepareServerRehearsal({ ...f, resourceMappings: [{ path: 'media/a', pointers: ['/media/0/filename'] }] }), /CHECKSUM/);
  await assert.rejects(prepareServerRehearsal({ ...f, outputDirectory: path.join(f.root, 'duplicates'),
    resourceMappings: [{ path: 'media/a', pointers: ['/media/0/filename', '/media/0/filename'] }] }), /DUPLICATE/);
});

test('symlinked source/resources and changing inode/in-place bytes are rejected', async t => {
  const f = await fixture(t), source = path.join(f.sourceRoot, 'db.json');
  await assert.rejects(readStableFile(source, { json: true, afterRead: () => writeFile(source, '{}') }), /CHANGED/);
  await f.save(); await writeFile(path.join(f.sourceRoot, 'replacement'), '{}');
  await assert.rejects(readStableFile(source, { json: true, afterRead: () => rename(path.join(f.sourceRoot, 'replacement'), source) }), /CHANGED/);
  await rm(source); await symlink('/etc/hosts', source);
  await assert.rejects(prepareServerRehearsal(f), /SYMLINK/);
  await assert.rejects(prepareServerRehearsal({ ...f, outputDirectory: path.join(f.sourceRoot, 'output') }), /SEPARATE/);
});

test('CLI prints no raw source values or credentials even on malformed JSON', async t => {
  const f = await fixture(t), config = path.join(f.root, 'config.json');
  await writeFile(path.join(f.sourceRoot, 'db.json'), '{"secret":"NEVER_LOG_CREDENTIAL"');
  await writeFile(config, JSON.stringify(f));
  const cli = fileURLToPath(new URL('./postgres-server-rehearsal.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'prepare', config], { encoding: 'utf8' });
  assert.equal(result.status, 2); assert.equal(result.stdout, ''); assert.doesNotMatch(result.stderr, /NEVER_LOG|secret|source\/db/);
});
