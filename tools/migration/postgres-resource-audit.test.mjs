import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, mkdir, writeFile, readFile, lstat, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collections } from '../../apps/server/scripts/migration/audit-snapshot.mjs';
import { auditResources } from './postgres-resource-audit.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function fixture(t) {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'infini-resource-audit-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const sourceRoot = path.join(root, 'source'); await mkdir(sourceRoot);
  for (const dir of ['media', 'app-packages']) await mkdir(path.join(sourceRoot, dir));
  const snapshot = Object.fromEntries(collections.map(name => [name, []]));
  const snapshotPath = path.join(root, 'snapshot.json');
  const save = () => writeFile(snapshotPath, JSON.stringify(snapshot, null, 2), { mode: 0o600 });
  const put = (relative, bytes = 'resource') => writeFile(path.join(sourceRoot, relative), bytes);
  const outputDirectory = path.join(root, 'report');
  return { root, sourceRoot, snapshot, snapshotPath, outputDirectory, save, put };
}
const json = async name => JSON.parse(await readFile(name, 'utf8'));

test('exact catalog names and nested URLs produce an acceptance-compatible manifest without mutating snapshot', async t => {
  const f = await fixture(t); await f.put('media/clip space.mp4'); await f.put('app-packages/tv.apk', 'apk');
  f.snapshot.media = [{ id: 1, filename: 'clip space.mp4', url: '/api/media/clip%20space.mp4', checksum: hash('resource'), sizeBytes: 8 }];
  f.snapshot.appPackages = [{ id: 2, filename: 'tv.apk', url: '/api/app-packages/files/tv.apk', sizeBytes: 3 }];
  f.snapshot.courses = [{ id: 4, script: { content: [{ url: '/api/media/clip%20space.mp4' }] } }];
  f.snapshot.actions = [{ id: 5, media: { filename: 'clip space.mp4', url: '/infini/api/media/clip%20space.mp4' } }];
  await f.save(); const original = await readFile(f.snapshotPath), stat = await lstat(f.snapshotPath);
  const report = await auditResources(f);
  assert.equal(report.complete, true); assert.equal(report.mappedPointers, 7); assert.equal(report.files, 2);
  const manifest = await json(path.join(f.outputDirectory, 'resource-manifest.json'));
  const { verifyResourceManifest } = await import('./postgres-acceptance.mjs');
  assert.equal((await verifyResourceManifest({ snapshot: f.snapshot, manifest, root: f.sourceRoot })).verified, true);
  assert.deepEqual(await readFile(f.snapshotPath), original);
  assert.equal((await lstat(f.snapshotPath)).mtimeMs, stat.mtimeMs);
  assert.equal((await lstat(f.outputDirectory)).mode & 0o777, 0o700);
  assert.equal((await lstat(path.join(f.outputDirectory, 'unresolved.json'))).mode & 0o777, 0o600);
  await assert.rejects(auditResources(f), /EEXIST/);
});

test('missing files, no catalog anchor and remote/OSS references stay unresolved', async t => {
  const f = await fixture(t);
  f.snapshot.media = [{ id: 1, filename: 'missing.mp4' }, { id: 2, filename: 'oss.mp4', storage: 'oss', url: 'https://oss.invalid/oss.mp4?secret=TOKEN' }];
  f.snapshot.actions = [{ id: 3, media: { url: '/api/media/unregistered.mp4' } }];
  await f.put('media/oss.mp4'); await f.put('media/unregistered.mp4'); await f.save();
  const report = await auditResources(f); assert.equal(report.complete, false); assert.equal(report.unresolvedPointers, 4);
  const rows = (await json(path.join(f.outputDirectory, 'unresolved.json'))).items;
  assert.ok(rows.some(r => r.reason === 'LOCAL_FILE_MISSING'));
  assert.ok(rows.some(r => r.reason === 'NONLOCAL_STORAGE'));
  assert.ok(rows.some(r => r.reason === 'NO_CATALOG_MATCH'));
});

test('metadata checksum and size conflicts poison the path including nested references', async t => {
  const f = await fixture(t); await f.put('media/a'); await f.put('media/b');
  f.snapshot.media = [{ id: 1, filename: 'a', checksum: '0'.repeat(64) }, { id: 2, filename: 'b', sizeBytes: 100 }];
  f.snapshot.actions = [{ id: 3, media: { url: '/api/media/a' } }]; await f.save();
  const report = await auditResources(f); assert.equal(report.files, 0); assert.equal(report.unresolvedPointers, 3);
  const reasons = (await json(path.join(f.outputDirectory, 'unresolved.json'))).items.map(r => r.reason);
  assert.ok(reasons.includes('CHECKSUM_MISMATCH')); assert.ok(reasons.includes('SIZE_MISMATCH'));
});

test('filename/url disagreement and ambiguous bare nested filenames cannot choose a candidate', async t => {
  const f = await fixture(t); await f.put('media/a'); await f.put('media/b'); await f.put('app-packages/a');
  f.snapshot.media = [{ id: 1, filename: 'a' }, { id: 2, filename: 'b', url: '/api/media/a' }];
  f.snapshot.appPackages = [{ id: 3, filename: 'a' }];
  f.snapshot.actions = [{ id: 4, media: { filename: 'a' } }]; await f.save();
  await auditResources(f);
  const rows = (await json(path.join(f.outputDirectory, 'unresolved.json'))).items;
  assert.ok(rows.some(r => r.reason === 'FILENAME_URL_CONFLICT'));
  assert.ok(rows.some(r => r.reason === 'AMBIGUOUS_REFERENCE' && r.pointer === '/actions/0/media/filename'));
});

test('only explicitly allowed origins may use known local routes; never fetches URLs', async t => {
  const f = await fixture(t); await f.put('media/a');
  f.snapshot.media = [{ id: 1, filename: 'a', url: 'https://infini.example/api/media/a' }];
  f.snapshot.actions = [{ id: 2, media: { url: 'https://other.example/api/media/a' } }]; await f.save();
  const report = await auditResources({ ...f, localOrigins: ['https://infini.example'] });
  assert.equal(report.mappedPointers, 2); assert.equal(report.unresolvedPointers, 1);
  assert.equal((await json(path.join(f.outputDirectory, 'unresolved.json'))).items[0].reason, 'ORIGIN_NOT_ALLOWED');
});

test('encoded traversal, unsafe names, symlinks and absolute paths never escape source directories', async t => {
  const f = await fixture(t); await symlink(f.snapshotPath, path.join(f.sourceRoot, 'media/link'));
  f.snapshot.media = [{ id: 1, filename: 'link' }, { id: 2, filename: '../snapshot.json' }];
  f.snapshot.actions = [{ id: 3, media: { url: '/api/media/%2e%2e%2fsecret', path: '/etc/passwd' } }]; await f.save();
  const report = await auditResources(f); assert.equal(report.files, 0); assert.equal(report.unresolvedPointers, 4);
  const reasons = (await json(path.join(f.outputDirectory, 'unresolved.json'))).items.map(r => r.reason);
  assert.ok(reasons.includes('SYMLINK_FORBIDDEN')); assert.ok(reasons.includes('UNSAFE_FILENAME'));
  await assert.rejects(auditResources({ ...f, outputDirectory: path.join(f.sourceRoot, 'new') }), /OUTPUT/);
});

test('resource changes between initial hash and final verification are unresolved, not accepted', async t => {
  const f = await fixture(t); await f.put('media/a'); f.snapshot.media = [{ id: 1, filename: 'a' }]; await f.save();
  const report = await auditResources(f, { afterInitialHashes: () => f.put('media/a', 'changed') });
  assert.equal(report.complete, false); assert.equal(report.files, 0);
  assert.equal((await json(path.join(f.outputDirectory, 'unresolved.json'))).items[0].reason, 'RESOURCE_CHANGED_DURING_AUDIT');
});

test('live source JSON is refused and a changing captured snapshot never yields a manifest', async t => {
  const f = await fixture(t); await f.save();
  await assert.rejects(auditResources({ ...f, snapshotPath: path.join(f.sourceRoot, 'db.json') }), /CAPTURED_SNAPSHOT_REQUIRED/);
  await assert.rejects(auditResources(f, { afterInitialHashes: () => writeFile(f.snapshotPath,
    JSON.stringify({ ...f.snapshot, users: [{ id: 7 }] })) }), /CAPTURED_SNAPSHOT_CHANGED/);
  await assert.rejects(readFile(path.join(f.outputDirectory, 'resource-manifest.json')), /ENOENT/);
});

test('URL-only catalog records still require a known local route and the correct domain directory', async t => {
  const f = await fixture(t); await f.put('media/a');
  f.snapshot.media = [{ id: 1, url: '/api/media/a' }];
  f.snapshot.appPackages = [{ id: 2, url: '/api/media/a' }]; await f.save();
  const report = await auditResources(f); assert.equal(report.mappedPointers, 1); assert.equal(report.unresolvedPointers, 1);
  assert.equal((await json(path.join(f.outputDirectory, 'unresolved.json'))).items[0].reason, 'CATALOG_DIRECTORY_CONFLICT');
});

test('CLI stdout/stderr contain summaries only, not signed URL values or private paths', async t => {
  const f = await fixture(t); f.snapshot.media = [{ id: 1, url: 'https://oss.invalid/private?key=NEVER_PRINT' }]; await f.save();
  const config = path.join(f.root, 'config.json'); await writeFile(config, JSON.stringify(f));
  const cli = fileURLToPath(new URL('./postgres-resource-audit.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'audit', config], { encoding: 'utf8' });
  assert.equal(result.status, 1); assert.equal(JSON.parse(result.stdout).unresolvedPointers, 1);
  assert.doesNotMatch(result.stdout + result.stderr, /NEVER_PRINT|oss.invalid|private|source\//);
});
