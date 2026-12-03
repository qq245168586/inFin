import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, mkdir, readFile, writeFile, rm, readdir, lstat } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { collections } from '../../apps/server/scripts/migration/audit-snapshot.mjs';
import { prepareResources, OSS_ORIGIN, openOssResponse } from './postgres-prepare-resources.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
async function fixture(t, count = 1) {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'infini-prepare-resources-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceRoot = path.join(root, 'source'); await mkdir(sourceRoot);
  for (const directory of ['media', 'app-packages']) await mkdir(path.join(sourceRoot, directory));
  await writeFile(path.join(sourceRoot, 'media/local.mp4'), 'local');
  await writeFile(path.join(sourceRoot, 'app-packages/tv.apk'), 'apk');
  const snapshot = Object.fromEntries(collections.map(name => [name, []]));
  snapshot.media = [{ id: 1, filename: 'local.mp4', url: '/api/media/local.mp4', storage: 'local', checksum: sha('local'), sizeBytes: 5 },
    ...Array.from({ length: count }, (_, i) => ({ id: i + 2, filename: `remote${i}.mp4`, url: `${OSS_ORIGIN}/videos/${i}.mp4`,
      storage: 'oss', checksum: sha(`remote${i}`), sizeBytes: 7 }))];
  snapshot.appPackages = [{ id: 1, filename: 'tv.apk', checksum: sha('apk'), sizeBytes: 3 }];
  snapshot.actions = [{ id: 1, media: { ...snapshot.media[1] } }];
  const snapshotPath = path.join(root, 'captured.json');
  const save = () => writeFile(snapshotPath, JSON.stringify(snapshot, null, 2), { mode: 0o600 }); await save();
  return { root, sourceRoot, snapshot, snapshotPath, save, outputDirectory: path.join(root, 'prepared'), allowOrigin: OSS_ORIGIN };
}
function response(body, statusCode = 200, headers = {}) {
  const stream = Readable.from([Buffer.from(body)]); stream.statusCode = statusCode; stream.headers = headers; return stream;
}
const remote = async url => response(`remote${new URL(url).pathname.match(/(\d+)\.mp4$/)[1]}`);

test('copy local plus explicit OSS bytes; preserve exact metadata and satisfy real acceptance validator', async t => {
  const f = await fixture(t), original = await readFile(f.snapshotPath);
  const report = await prepareResources(f, { openResponse: remote });
  assert.equal(report.status, 'passed'); assert.equal(report.localFiles, 2); assert.equal(report.remoteFiles, 1);
  assert.equal(report.bytes, 15); assert.equal(report.productionEligible, false); assert.equal(report.consistentCut, false);
  const manifest = JSON.parse(await readFile(path.join(f.outputDirectory, 'resource-manifest.json')));
  const { verifyResourceManifest } = await import('./postgres-acceptance.mjs');
  assert.equal((await verifyResourceManifest({ snapshot: f.snapshot, manifest, root: path.join(f.outputDirectory, 'resources') })).verified, true);
  assert.deepEqual(await readFile(path.join(f.outputDirectory, 'db.json')), original);
  assert.deepEqual(await readFile(f.snapshotPath), original);
  assert.equal((await lstat(f.outputDirectory)).mode & 0o777, 0o700);
  for (const file of manifest.files) assert.equal((await lstat(path.join(f.outputDirectory, 'resources', file.path))).mode & 0o777, 0o600);
  assert.equal(JSON.parse(original).media[1].storage, 'oss');
  await assert.rejects(prepareResources(f), /EEXIST/);
});

test('origin must be explicitly exact; credentialed URL and redirects never followed', async t => {
  const f = await fixture(t); let calls = 0;
  await assert.rejects(prepareResources({ ...f, allowOrigin: undefined }), /EXPLICIT_OSS_ORIGIN/);
  f.snapshot.media[1].url = 'https://user:password@console-background.oss-cn-shanghai.aliyuncs.com/a'; await f.save();
  const report = await prepareResources(f, { openResponse: async () => { calls++; return response('bad'); } });
  assert.equal(report.status, 'failed'); assert.equal(calls, 0);
  const other = await fixture(t); calls = 0;
  const redirected = await prepareResources(other, { openResponse: async () => { calls++; return response('', 302, { location: 'http://127.0.0.1/secret' }); } });
  assert.equal(redirected.status, 'failed'); assert.equal(redirected.error, 'OSS_REDIRECT_FORBIDDEN'); assert.equal(calls, 1);
});

test('GET transport is HTTPS verified, has no authorization/cookies/proxy agent, and no redirect logic', async () => {
  let options;
  const request = (_url, input, callback) => {
    options = input; const req = new EventEmitter(); req.end = () => callback(response('ok')); return req;
  };
  const res = await openOssResponse(`${OSS_ORIGIN}/a`, new AbortController().signal, request);
  res.destroy(); assert.equal(options.method, 'GET'); assert.equal(options.rejectUnauthorized, true); assert.equal(options.agent, false);
  assert.deepEqual(options.headers, { Accept: 'application/octet-stream', 'Accept-Encoding': 'identity', 'User-Agent': 'infini-isolated-resource-rehearsal/1' });
});

test('checksum, short/oversize body and content encoding mismatches never emit a manifest', async t => {
  for (const [body, headers, error] of [['WRONG00', {}, 'OSS_CHECKSUM_MISMATCH'], ['short', {}, 'OSS_SIZE_MISMATCH'],
    ['too-long-body', {}, 'OBJECT_SIZE_LIMIT'], ['remote0', { 'content-encoding': 'gzip' }, 'OSS_CONTENT_ENCODING']]) {
    const f = await fixture(t);
    const report = await prepareResources(f, { openResponse: async () => response(body, 200, headers) });
    assert.equal(report.status, 'failed'); assert.equal(report.error, error);
    assert.ok(!(await readdir(f.outputDirectory)).includes('resource-manifest.json'));
    assert.ok(!(await readdir(path.join(f.outputDirectory, 'resources/oss'))).some(file => file.endsWith('.part')));
  }
});

test('at most two retries for transient reads and attempt timeout; no retries for integrity failures', async t => {
  const f = await fixture(t); let calls = 0;
  const report = await prepareResources(f, { openResponse: async () => ++calls < 3 ? response('', 503) : response('remote0') });
  assert.equal(report.status, 'passed'); assert.equal(calls, 3);
  const timed = await fixture(t); calls = 0;
  const failed = await prepareResources({ ...timed, timeoutMs: 10 }, { openResponse: (_url, signal) => new Promise((_, reject) => {
    calls++; signal.addEventListener('abort', () => reject(new Error('abort')), { once: true });
  }) });
  assert.equal(failed.error, 'OSS_TIMEOUT'); assert.equal(calls, 3);
});

test('concurrency never exceeds two and shared byte budget includes failed download attempts', async t => {
  const f = await fixture(t, 5); let active = 0, peak = 0;
  const report = await prepareResources(f, { openResponse: async url => {
    active++; peak = Math.max(peak, active); await new Promise(resolve => setTimeout(resolve, 5)); active--; return remote(url);
  } });
  assert.equal(report.status, 'passed'); assert.equal(peak, 2);
  const budget = await fixture(t); let calls = 0;
  const exhausted = await prepareResources({ ...budget, totalByteLimit: 16 }, { openResponse: async () => {
    calls++; if (calls > 1) return response('remote0');
    const broken = new Readable({ read() { this.push(Buffer.from('rem')); this.destroy(new Error('network')); } });
    broken.statusCode = 200; broken.headers = {}; return broken;
  } });
  assert.equal(exhausted.status, 'failed'); assert.equal(exhausted.error, 'TOTAL_BYTE_LIMIT');
});

test('preflight limits, unresolved pointers and ambiguous catalog identity refuse before any HTTP', async t => {
  for (const kind of ['limit', 'unresolved', 'conflict']) {
    const f = await fixture(t); let calls = 0;
    if (kind === 'unresolved') f.snapshot.users = [{ id: 1, avatar: 'https://unapproved.invalid/a' }];
    if (kind === 'conflict') f.snapshot.media.push({ ...f.snapshot.media[1], id: 99, checksum: sha('otherxx') });
    await f.save();
    const report = await prepareResources({ ...f, ...(kind === 'limit' ? { totalByteLimit: 10 } : {}) }, {
      openResponse: async () => { calls++; return response('remote0'); },
    });
    assert.equal(report.status, 'failed'); assert.equal(calls, 0);
  }
});

test('stalled response bodies time out and bad content-length/foreign origin are not retried', async t => {
  const f = await fixture(t); let calls = 0;
  const stalled = await prepareResources({ ...f, timeoutMs: 10, retries: 0 }, { openResponse: async () => {
    calls++; const stream = new Readable({ read() {} }); stream.statusCode = 200; stream.headers = {}; return stream;
  } });
  assert.equal(stalled.error, 'OSS_TIMEOUT'); assert.equal(calls, 1);
  const length = await fixture(t); calls = 0;
  const badLength = await prepareResources(length, { openResponse: async () => { calls++; return response('remote0', 200, { 'content-length': '100' }); } });
  assert.equal(badLength.error, 'OSS_CONTENT_LENGTH_MISMATCH'); assert.equal(calls, 1);
  const foreign = await fixture(t); foreign.snapshot.media[1].url = 'https://other.invalid/0.mp4'; await foreign.save();
  const badOrigin = await prepareResources(foreign, { openResponse: async () => { throw new Error('must not run'); } });
  assert.equal(badOrigin.error, 'OSS_URL_REJECTED');
});

test('nested checksum contradictions and concurrency/retry/budget relaxation are rejected', async t => {
  const f = await fixture(t); f.snapshot.actions[0].media.checksum = sha('WRONG00'); await f.save();
  const conflict = await prepareResources(f, { openResponse: async () => { throw new Error('must not run'); } });
  assert.equal(conflict.error, 'NESTED_OSS_METADATA_CONFLICT');
  for (const limits of [{ concurrency: 3 }, { retries: 3 }, { totalByteLimit: 1024 ** 3 + 1 }]) {
    await assert.rejects(prepareResources({ ...f, ...limits }), /INVALID_RESOURCE_LIMITS/);
  }
});
