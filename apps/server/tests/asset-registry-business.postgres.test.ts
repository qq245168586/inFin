import { beforeAll, afterAll, beforeEach, afterEach, test, expect, vi } from 'vitest';
import { Client } from 'pg';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { createPgUnitOfWork } from '../src/data/postgres/index.js';
import { AssetRegistryRepository, AssetRegistryApplication, assetRegistryRequestListener, assetRegistryHandler, AssetThumbnailFiles,
  createAssetInternalHandler, createAssetOwner, ASSET_RPC, ASSET_DEPENDENCY_RPC } from '../src/services/asset-registry/index.js';
import { TvDiagnosticFiles } from '../src/services/tv-diagnostic-files.js';
import { authenticateDiagnosticDevice } from '../src/services/tv-diagnostic-schema.js';
import { InternalRpcClient, requireInternalCredential } from '../src/services/service-runtime/internal.js';
import { createOwnerServer } from '../src/services/service-runtime/host.js';
import type { OwnerContext } from '../src/services/service-runtime/context.js';
import { discoverPackages, publishFile } from '../src/services/asset-registry/files.js';
import type { IdentityPort } from '../src/services/service-runtime/identity.js';

let admin: Client, owner: Client, uow: ReturnType<typeof createPgUnitOfWork>, repo: AssetRegistryRepository;
let database: string, role: string, dbCreated = false, roleCreated = false;
let root: string, mediaRoot: string, appPackageRoot: string, app: AssetRegistryApplication;
const servers: Server[] = [];
beforeAll(async () => {
  expect(process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE).toBe('1');
  const host = process.env.INFINI_POSTGRES_HOST;
  expect(Boolean(host && (host.startsWith('/') || ['127.0.0.1', '::1'].includes(host)))).toBe(true);
  const base = { host, port: Number(process.env.INFINI_POSTGRES_PORT), user: process.env.INFINI_POSTGRES_USER,
    password: process.env.INFINI_POSTGRES_PASSWORD, database: process.env.INFINI_POSTGRES_DATABASE || 'postgres',
    connectionTimeoutMillis: 3000, query_timeout: 5000, options: '-c timezone=UTC', ssl: false };
  const suffix = randomBytes(10).toString('hex');
  database = `infini_rehearsal_assets_${suffix}`; role = `asset_business_${suffix}`;
  const password = randomBytes(24).toString('hex');
  admin = new Client(base); await admin.connect();
  await admin.query(`CREATE DATABASE "${database}"`); dbCreated = true;
  await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE`); roleCreated = true;
  owner = new Client({ ...base, database }); await owner.connect();
  await owner.query(await fsp.readFile(new URL('../src/services/asset-registry/schema.sql', import.meta.url), 'utf8'));
  await owner.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
  await owner.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
  await owner.query(`GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
  uow = createPgUnitOfWork({ host: host!, port: base.port, database, user: role, password, allowInsecureLoopback: true, connectionLimit: 12 });
  repo = new AssetRegistryRepository(uow);
}, 20000);
afterAll(async () => {
  try { await uow?.close(); } finally {
    try { await owner?.end(); } finally {
      try { if (dbCreated) await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`); }
      finally { try { if (roleCreated) await admin.query(`DROP ROLE "${role}"`); } finally { await admin?.end(); } }
    }
  }
});
beforeEach(async () => {
  await owner.query('TRUNCATE media_assets, app_packages RESTART IDENTITY');
  await owner.query('UPDATE asset_registry_generation SET revision=revision+1');
  root = await fsp.mkdtemp(path.join(os.tmpdir(), 'asset-business-'));
  mediaRoot = path.join(root, 'media'); appPackageRoot = path.join(root, 'apk');
  await fsp.mkdir(mediaRoot); await fsp.mkdir(appPackageRoot);
  app = new AssetRegistryApplication(repo, { mediaRoot, appPackageRoot });
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  if (root) await fsp.rm(root, { recursive: true, force: true });
});
const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const uploaded = (filename: string, extra: Record<string, unknown> = {}) => app.registerUploadedAppPackage({ filename, ...extra });

test('streamed local media upload normalizes metadata and preserves duplicate lookup order', async () => {
  const data = Buffer.alloc(2 * 1024 * 1024, 9);
  const record = await app.uploadMedia(Readable.from([data.subarray(0, 777), data.subarray(777)]), { originalName: 'Video Clip.MP4', mimeType: 'video/mp4', kind: 'video' });
  expect(record).toMatchObject({ type: 'video/mp4', storage: 'local', originalName: 'Video Clip.MP4', sizeBytes: data.length, checksum: sha(data) });
  expect(record.url).toBe(`/api/media/${record.filename}`);
  const stored = await fsp.readFile(path.join(mediaRoot, record.filename));
  expect(stored.length).toBe(data.length);
  // Compare every byte without the assertion library enumerating millions of Buffer properties.
  expect(stored.equals(data)).toBe(true);
  const duplicate = await app.createUploadedMedia({ filename: record.filename, originalName: 'second' });
  expect(duplicate.id).not.toBe(record.id);
  expect(await app.getMediaRecord(record.filename)).toEqual(record);
  expect(await app.getMediaRecord('missing')).toBeNull();
  const rows = await owner.query('SELECT * FROM media_assets ORDER BY id');
  expect(JSON.stringify(rows.rows).length).toBeLessThan(5000);
});

test('OSS port receives a stream and failures do not insert media metadata', async () => {
  let count = 0;
  const remote = new AssetRegistryApplication(repo, { mediaRoot, appPackageRoot, oss: { async put({ filename, body }) {
    for await (const chunk of body) count += chunk.length;
    return { storage: 'oss', filename: `media/${filename}`, url: `https://fixture.invalid/media/${filename}` };
  } } });
  const record = await remote.uploadMedia(Readable.from(['abc', 'def']), { originalName: 'a.png', mimeType: 'image/png', kind: 'image' });
  expect(count).toBe(6); expect(record.checksum).toBe(sha('abcdef')); expect(record.storage).toBe('oss');
  expect(record.filename).toMatch(/^media\//); expect(await fsp.readdir(mediaRoot)).toEqual([]);
  const failing = new AssetRegistryApplication(repo, { mediaRoot, appPackageRoot, oss: { async put() { throw new Error('oss unavailable'); } } });
  await expect(failing.uploadMedia(Readable.from(['new']), { originalName: 'b.png', mimeType: 'image/png', kind: 'image' })).rejects.toThrow('oss unavailable');
  expect((await owner.query('SELECT count(*)::int AS count FROM media_assets')).rows[0].count).toBe(1);
});

test('APK upload, scan, platform filter and normalization preserve metadata and sorting', async () => {
  const first = await app.uploadAppPackage(Readable.from(['APK-one']), { platform: 'coach', version: '1.2', label: 'Custom', notes: 'Keep', originalName: 'coach-release.apk' });
  const second = await app.uploadAppPackage(Readable.from(['APK-two']), { platform: 'tv', version: '3.0', originalName: 'tv.apk' });
  const t1 = new Date('2024-01-01'), t2 = new Date('2025-01-01');
  await fsp.utimes(path.join(appPackageRoot, first.filename), t1, t1);
  await fsp.utimes(path.join(appPackageRoot, second.filename), t2, t2);
  const listed = await app.listAppPackages();
  expect(listed.map(row => row.id)).toEqual([second.id, first.id]);
  expect((await app.listAppPackages('coach'))[0]).toMatchObject({ id: first.id, label: 'Custom', notes: 'Keep', version: '1.2', originalName: 'coach-release.apk', source: 'upload', checksum: sha('APK-one') });
  expect((await app.listAppPackages('garbage')).map(row => row.id)).toEqual([second.id]);
  expect((await app.getAppPackageById(first.id))?.downloadPath).toBe(`/api/app-packages/files/${encodeURIComponent(first.filename)}`);
  expect(await app.getAppPackageById('bad')).toBeNull();
  const file = await app.findAppPackageFile(first.id);
  expect(file?.record.id).toBe(first.id); if (file) fs.closeSync(file.fd);
  await expect(uploaded('')).rejects.toThrow();
  await expect(app.uploadAppPackage(Readable.from(['x']), { platform: 'other', version: '1' })).rejects.toThrow();
});

test('disk withdrawal is invisible but never loses imported identity or unknown metadata', async () => {
  const original = { id: 900, filename: 'legacy coach-v1.2.apk', originalName: 'original.apk', platform: 'coach',
    version: 'named-version', label: 'Release label', notes: 'History', createTime: '2020-01-01', custom: { preserve: true } };
  await repo.importRecords([], [original]);
  await fsp.writeFile(path.join(appPackageRoot, original.filename), 'old');
  expect((await app.listAppPackages())[0]).toMatchObject(original);
  await fsp.unlink(path.join(appPackageRoot, original.filename));
  expect(await app.listAppPackages()).toEqual([]); expect(await app.getAppPackageById(900)).toBeNull();
  expect((await owner.query('SELECT id,visible FROM app_packages')).rows).toEqual([{ id: '900', visible: false }]);
  await fsp.writeFile(path.join(appPackageRoot, original.filename), 'NEW');
  expect((await app.rescanAppPackages())[0]).toMatchObject({ ...original, checksum: sha('NEW') });
  const newPackage = await app.uploadAppPackage(Readable.from(['next']), { platform: 'tv', version: '2' });
  expect(newPackage.id).toBeGreaterThan(900);
});

test('stale scans cannot overwrite upload metadata or withdraw uploads absent in their snapshot', async () => {
  await fsp.writeFile(path.join(appPackageRoot, 'race.apk'), 'old');
  const old = await uploaded('race.apk', { version: '1', label: 'old' });
  const token = await repo.beginPackageScan(), snapshot = await discoverPackages(appPackageRoot);
  await fsp.writeFile(path.join(appPackageRoot, 'race.apk'), 'new-content');
  await uploaded('race.apk', { version: '2', label: 'new', checksum: sha('new-content'), sizeBytes: 11 });
  const next = await app.uploadAppPackage(Readable.from(['new-file']), { platform: 'tv', version: '5' });
  expect(await repo.reconcilePackageScan(token, snapshot)).toBe(false);
  expect(await repo.getAppPackageById(old.id)).toMatchObject({ version: '2', label: 'new', checksum: sha('new-content') });
  expect(await repo.getAppPackageById(next.id)).not.toBeNull();
  const list = await app.rescanAppPackages();
  expect(list.find(row => row.id === old.id)).toMatchObject({ version: '2', label: 'new', checksum: sha('new-content') });
  const revision = await repo.beginPackageScan();
  const files = await discoverPackages(appPackageRoot);
  expect(await repo.reconcilePackageScan(revision, files)).toBe(true);
  expect(await repo.reconcilePackageScan(revision, [])).toBe(false);
  expect(await repo.listAppPackages()).toHaveLength(2);
});

test('APK polling shares scans and caches complete fingerprints, invalidating same-size writes and replacements', async () => {
  const filename = 'cached.apk', target = path.join(appPackageRoot, filename);
  await fsp.writeFile(target, 'first-content');
  const hashing = vi.spyOn(fs, 'createReadStream');
  const scans = vi.spyOn(repo, 'beginPackageScan');
  const lists = await Promise.all(Array.from({ length: 12 }, () => app.listAppPackages()));
  expect(scans).toHaveBeenCalledTimes(1);
  expect(hashing).toHaveBeenCalledTimes(1);
  const original = lists[0][0];
  expect(lists.every(list => list[0].id === original.id)).toBe(true);
  for (let index = 0; index < 4; index++) expect((await app.getAppPackageById(original.id))?.checksum).toBe(sha('first-content'));
  expect(hashing).toHaveBeenCalledTimes(1);
  const old = await fsp.stat(target);
  await fsp.writeFile(target, 'other-content');
  await fsp.utimes(target, old.atime, old.mtime);
  expect((await app.getAppPackageById(original.id))?.checksum).toBe(sha('other-content'));
  expect(hashing).toHaveBeenCalledTimes(2);
  const replacement = path.join(appPackageRoot, 'replacement.part');
  await fsp.writeFile(replacement, 'third-content');
  await fsp.utimes(replacement, old.atime, old.mtime);
  await fsp.rename(replacement, target);
  expect((await app.getAppPackageById(original.id))?.checksum).toBe(sha('third-content'));
  expect(hashing).toHaveBeenCalledTimes(3);
  await fsp.unlink(target);
  expect(await app.listAppPackages()).toEqual([]);
  await fsp.writeFile(target, 'first-content');
  expect((await app.getAppPackageById(original.id))?.id).toBe(original.id);
  expect(hashing).toHaveBeenCalledTimes(4);
});

test('singleflight cached scan retries a changed database generation without withdrawing a new upload', async () => {
  await fsp.writeFile(path.join(appPackageRoot, 'old.apk'), 'old');
  const previous = (await app.listAppPackages())[0];
  let discovered!: () => void, proceed!: () => void;
  const snapshotReady = new Promise<void>(resolve => { discovered = resolve; });
  const barrier = new Promise<void>(resolve => { proceed = resolve; });
  const original = repo.reconcilePackageScan.bind(repo);
  const reconcile = vi.spyOn(repo, 'reconcilePackageScan').mockImplementationOnce(async (revision, files) => {
    discovered(); await barrier; return original(revision, files);
  });
  const scanning = app.listAppPackages();
  await snapshotReady;
  let uploaded: Record<string, any>;
  try {
    uploaded = await app.uploadAppPackage(Readable.from(['new']), { platform: 'tv', version: 'new' });
    await app.registerUploadedAppPackage({ filename: previous.filename, label: 'new label' });
  } finally { proceed(); }
  const result = await scanning;
  expect(reconcile).toHaveBeenCalledTimes(2);
  expect(result.find(row => row.id === previous.id)?.label).toBe('new label');
  expect(result.some(row => row.id === uploaded!.id)).toBe(true);
});

test('concurrent same-name registration preserves one historical ID and unique names allocate safely', async () => {
  const results = await Promise.all(Array.from({ length: 8 }, (_, index) => uploaded('one.apk', { version: String(index) })));
  expect(new Set(results.map(item => item.id)).size).toBe(1);
  const other = await Promise.all(Array.from({ length: 8 }, (_, index) => uploaded(`${index}.apk`)));
  expect(new Set(other.map(item => item.id)).size).toBe(8);
  expect(other.every(item => item.id > results[0].id)).toBe(true);
});

test('scan failure rolls back withdrawals and inserts together, and equal-time imports keep order', async () => {
  const timestamp = '2025-01-01T00:00:00.000Z';
  await repo.importRecords([], [{ id: 80, filename: 'b.apk', updateTime: timestamp }, { id: 10, filename: 'a.apk', updateTime: timestamp }]);
  const revision = await repo.beginPackageScan();
  const broken = new AssetRegistryRepository({ transaction: work => uow.transaction(tx => work({
    async query(sql, values) {
      const result = await tx.query(sql, values);
      if (sql.startsWith('INSERT INTO app_packages')) throw new Error('injected scan failure');
      return result as any;
    }
  })) });
  await expect(broken.reconcilePackageScan(revision, [{ filename: 'new.apk', sizeBytes: 1, checksum: sha('x') }])).rejects.toThrow('injected');
  expect((await repo.listAppPackages()).map(row => row.id)).toEqual([80, 10]);
  expect(await repo.beginPackageScan()).toBe(revision);
  for (const filename of ['a.apk', 'b.apk']) {
    await fsp.writeFile(path.join(appPackageRoot, filename), 'apk');
    await fsp.utimes(path.join(appPackageRoot, filename), new Date(timestamp), new Date(timestamp));
  }
  expect((await app.rescanAppPackages()).map(row => row.id)).toEqual([80, 10]);
});

test('safe discovery excludes symlinks and directories, rejects traversal and fails closed on missing roots', async () => {
  const outside = path.join(root, 'outside.apk'); await fsp.writeFile(outside, 'secret');
  await fsp.symlink(outside, path.join(appPackageRoot, 'linked.apk'));
  await fsp.mkdir(path.join(appPackageRoot, 'folder.apk'));
  await fsp.writeFile(path.join(appPackageRoot, 'notes.txt'), 'ignore');
  await fsp.writeFile(path.join(appPackageRoot, 'coach-v2.3.APK'), 'valid');
  const found = await app.rescanAppPackages();
  expect(found).toHaveLength(1); expect(found[0]).toMatchObject({ platform: 'coach', version: '2.3', checksum: sha('valid') });
  for (const filename of ['../outside.apk', '/outside.apk', 'a\\b.apk']) await expect(uploaded(filename)).rejects.toThrow('Unsafe');
  await fsp.rename(appPackageRoot, `${appPackageRoot}-gone`);
  await expect(app.listAppPackages()).rejects.toThrow();
  expect(await repo.listAppPackages()).toHaveLength(1);
  await fsp.symlink(`${appPackageRoot}-gone`, appPackageRoot);
  await expect(discoverPackages(appPackageRoot)).rejects.toThrow('non-symlink');
});

test('uploads use exclusive publication and clean partial files after limit or stream failures', async () => {
  await fsp.writeFile(path.join(appPackageRoot, 'same.apk'), 'first');
  await expect(publishFile(appPackageRoot, 'same.apk', Readable.from(['second']), 100)).rejects.toThrow();
  expect(await fsp.readFile(path.join(appPackageRoot, 'same.apk'), 'utf8')).toBe('first');
  const limited = new AssetRegistryApplication(repo, { mediaRoot, appPackageRoot, maxUploadBytes: 2 });
  await expect(limited.uploadMedia(Readable.from(['long']), { originalName: 'a', mimeType: '', kind: 'video' })).rejects.toThrow('too large');
  const broken = Readable.from((async function* () { yield Buffer.from('a'); throw new Error('input failed'); })());
  await expect(app.uploadMedia(broken, { originalName: 'b', mimeType: '', kind: 'video' })).rejects.toThrow('input failed');
  expect(await fsp.readdir(mediaRoot)).toEqual([]);
  expect(await fsp.readdir(appPackageRoot)).toEqual(['same.apk']);
  expect((await owner.query('SELECT count(*)::int AS count FROM media_assets')).rows[0].count).toBe(0);
});

test('HTTP identity, upload envelopes, legacy download URLs, HEAD/Range/cache and dependency failures', async () => {
  const actor = { id: 1, username: 'fixture', role: 'superadmin' };
  const identity: IdentityPort = { login: async () => null, resolve: async () => ({ error: 'SESSION_EXPIRED' }), logout: async () => {},
    resolveBearer: async token => { if (token === 'unavailable') throw new Error('identity unavailable'); return token === 'valid' ? actor : null; } };
  const server = createServer(assetRegistryRequestListener(app, identity)); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const request = (url: string, init: RequestInit = {}) => fetch(base + url, { ...init, signal: AbortSignal.timeout(3000), redirect: 'error' });
  expect((await request('/api/app-packages/scan', { method: 'POST' })).status).toBe(403);
  expect((await request('/api/app-packages/scan', { method: 'POST', headers: { authorization: 'Bearer unavailable' } })).status).toBe(503);
  const response = await request('/api/app-packages/upload?platform=tv&version=1.2&filename=old.apk', { method: 'POST', headers: { authorization: 'Bearer valid' }, body: '0123456789' });
  expect(response.status).toBe(201); const apk = (await response.json()).data;
  expect((await request('/api/app-packages')).status).toBe(200);
  const range = await request(apk.downloadPath, { headers: { range: 'bytes=2-5' } });
  expect(range.status).toBe(206); expect(range.headers.get('content-range')).toBe('bytes 2-5/10'); expect(await range.text()).toBe('2345');
  expect((await request(apk.downloadPath, { method: 'HEAD' })).headers.get('content-length')).toBe('10');
  expect((await request(apk.downloadPath, { headers: { range: 'bytes=99-' } })).status).toBe(416);
  const mediaResponse = await request('/api/upload/video?filename=a.mp4', { method: 'POST', headers: { authorization: 'Bearer valid', 'content-type': 'video/mp4' }, body: 'abcdefghij' });
  expect(mediaResponse.status).toBe(201); const media = (await mediaResponse.json()).data;
  const suffix = await request(media.url, { headers: { range: 'bytes=-3' } });
  expect(suffix.status).toBe(206); expect(await suffix.text()).toBe('hij');
  expect((await request(media.url, { headers: { 'if-none-match': suffix.headers.get('etag')! } })).status).toBe(304);
  expect((await request(media.url, { method: 'HEAD' })).headers.get('content-type')).toBe('video/mp4');
  const stale = await request(media.url, { headers: { range: 'bytes=0-2', 'if-range': '"different"' } });
  expect(stale.status).toBe(200); expect(await stale.text()).toBe('abcdefghij');
  const current = await request(media.url, { headers: { range: 'bytes=0-2', 'if-range': suffix.headers.get('etag')! } });
  expect(current.status).toBe(206); expect(await current.text()).toBe('abc');
  const weak = await request(media.url, { headers: { range: 'bytes=0-2', 'if-range': `W/${suffix.headers.get('etag')}` } });
  expect(weak.status).toBe(200); expect(await weak.text()).toBe('abcdefghij');
  const dated = await request(media.url, { headers: { range: 'bytes=0-2', 'if-range': suffix.headers.get('last-modified')! } });
  expect(dated.status).toBe(206); expect(await dated.text()).toBe('abc');
  expect((await request('/api/media/%2e%2e%2foutside')).status).toBe(404);
  await fsp.writeFile(path.join(root, 'outside'), 'private'); await fsp.symlink(path.join(root, 'outside'), path.join(appPackageRoot, 'escape.apk'));
  expect((await request('/api/app-packages/files/escape.apk')).status).toBe(404);
});

test('X-Accel returns legacy metadata without Node streaming, validates caches and refuses unsafe files', async () => {
  const media = await app.uploadMedia(Readable.from(['0123456789']), { originalName: 'space name.mp4', mimeType: 'video/mp4', kind: 'video' });
  const identity: IdentityPort = { login: async () => null, resolve: async () => ({ error: 'SESSION_EXPIRED' }),
    logout: async () => {}, resolveBearer: async () => null };
  const logs: Record<string, unknown>[] = [];
  const server = createServer(assetRegistryRequestListener(app, identity, {
    mediaDelivery: { xAccelPrefix: '/_infini_media/', log: item => logs.push(item) }
  })); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const reads = vi.spyOn(fs, 'createReadStream');
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const req = httpRequest(base + media.url, { headers: { range: 'bytes=2-4', 'x-infini-media-intent': 'cache',
      'x-infini-device-id': 'test-tv', 'x-infini-screen-number': '1' } }, res => { resolve(res); res.destroy(); });
    req.on('error', reject); req.setTimeout(3000, () => req.destroy(new Error('metadata timeout'))); req.end();
  });
  expect(response.statusCode).toBe(200);
  expect(response.headers['x-accel-redirect']).toBe(`/_infini_media/${encodeURIComponent(media.filename)}`);
  expect(response.headers['content-length']).toBe('10');
  expect(response.headers['accept-ranges']).toBe('bytes');
  expect(response.headers['etag']).toBe(`"sha256-${sha('0123456789')}"`);
  expect(logs[0]).toMatchObject({ deliveryMode: 'x-accel', intent: 'cache', deviceId: 'test-tv', screenNumber: '1' });
  const cached = await fetch(base + media.url, { headers: { 'if-none-match': response.headers.etag! } });
  expect(cached.status).toBe(304); expect(cached.headers.has('x-accel-redirect')).toBe(false);
  const dated = await fetch(base + media.url, { headers: { 'if-modified-since': String(response.headers['last-modified']) } });
  expect(dated.status).toBe(304);
  expect(reads).not.toHaveBeenCalled();
  await fsp.unlink(path.join(mediaRoot, media.filename));
  await fsp.writeFile(path.join(root, 'outside'), 'secret');
  await fsp.symlink(path.join(root, 'outside'), path.join(mediaRoot, media.filename));
  const unsafe = await fetch(base + media.url);
  expect(unsafe.status).toBe(404); expect(unsafe.headers.has('x-accel-redirect')).toBe(false);
  expect(() => assetRegistryRequestListener(app, identity, { mediaDelivery: { xAccelPrefix: '/../../private/' } })).toThrow('prefix');
});

test('Node fallback limits duplicate TV cache transfers without blocking playback and releases aborted downloads', async () => {
  const filename = 'large.mp4';
  const handle = await fsp.open(path.join(mediaRoot, filename), 'wx');
  try { await handle.truncate(32 * 1024 * 1024); } finally { await handle.close(); }
  await app.createUploadedMedia({ filename, mimeType: 'video/mp4' });
  const logs: Record<string, unknown>[] = [];
  const identity: IdentityPort = { login: async () => null, resolve: async () => ({ error: 'SESSION_EXPIRED' }),
    logout: async () => {}, resolveBearer: async () => null };
  const server = createServer(assetRegistryRequestListener(app, identity, { mediaDelivery: { log: item => logs.push(item) } })); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/media/${filename}`;
  const headers = { 'x-infini-media-intent': 'cache', 'x-infini-device-id': 'bounded-tv', 'x-infini-screen-number': '1' };
  const first = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const req = httpRequest(url, { headers }, resolve); req.on('error', reject); req.end();
  });
  try {
    expect(first.statusCode).toBe(200);
    const duplicate = await fetch(url, { headers, signal: AbortSignal.timeout(3000) });
    expect(duplicate.status).toBe(429); expect(duplicate.headers.get('retry-after')).toBe('5');
    const playback = await fetch(url, { headers: { ...headers, 'x-infini-media-intent': 'play', range: 'bytes=0-2' } });
    expect(playback.status).toBe(206); expect((await playback.arrayBuffer()).byteLength).toBe(3);
    const other = await fetch(url, { headers: { ...headers, 'x-infini-screen-number': '2', range: 'bytes=0-2' } });
    expect(other.status).toBe(206); expect((await other.arrayBuffer()).byteLength).toBe(3);
  } finally { first.destroy(); }
  await vi.waitFor(async () => {
    const released = await fetch(url, { headers: { ...headers, range: 'bytes=0-2' }, signal: AbortSignal.timeout(1000) });
    await released.arrayBuffer(); expect(released.status).toBe(206);
  });
  expect(logs.some(item => item.deliveryMode === 'download-limit' && item.status === 429)).toBe(true);
});

test('diagnostic HTTP uses authenticated device/course ports, preserves JSONL DTOs and denies missing dependencies', async () => {
  const identity: IdentityPort = { login: async () => null, resolve: async () => ({ error: 'SESSION_EXPIRED' }), logout: async () => {},
    resolveBearer: async token => token === 'valid' ? { id: 1, username: 'fixture', role: 'superadmin' } : null };
  const diagnostics = new TvDiagnosticFiles(path.join(root, 'diagnostics'));
  const binding = { deviceId: 'device-fixture', accountNamespace: 'venue-fixture', screenNumber: 1, pairToken: 'pair-secret' };
  const server = createServer(assetRegistryRequestListener(app, identity, { diagnostics, device: {
    async authenticateDiagnosticUpload(headers) {
      if (headers['x-infini-pair-token'] === 'unavailable') throw new Error('device unavailable');
      return authenticateDiagnosticDevice(headers, [binding]);
    }
  } })); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const logId = randomUUID();
  const body = JSON.stringify({ id: randomUUID(), occurredAt: new Date().toISOString(), type: 'NETWORK_ERROR', code: 'fixture', message: 'password=private' });
  const headers = { 'content-type': 'application/x-ndjson', 'x-infini-log-id': logId, 'x-infini-device-id': binding.deviceId,
    'x-infini-namespace': binding.accountNamespace, 'x-infini-screen-number': '1', 'x-infini-app-version': '1.2',
    'x-infini-pair-token': binding.pairToken, 'x-infini-client': 'tv-android' };
  const post = (route: string, h: Record<string, string>, data = body) => fetch(base + route, { method: 'POST', headers: h, body: data, signal: AbortSignal.timeout(3000) });
  const first = await post('/api/tv/diagnostics', headers);
  expect(first.status).toBe(201); expect((await first.json()).data).toMatchObject({ duplicate: false, logId });
  const duplicate = await post('/api/tv/diagnostics', headers);
  expect(duplicate.status).toBe(200); expect((await duplicate.json()).data.duplicate).toBe(true);
  expect((await post('/api/tv/diagnostics', { ...headers, 'x-infini-pair-token': 'wrong' })).status).toBe(403);
  expect((await post('/api/tv/diagnostics', { ...headers, 'x-infini-pair-token': 'unavailable' })).status).toBe(503);
  expect((await post('/api/tv/diagnostics', headers, 'x'.repeat(65537))).status).toBe(413);
  const web = await post('/api/websimulator/diagnostics', { 'content-type': 'application/x-ndjson', 'x-infini-log-id': randomUUID(), authorization: 'Bearer valid' });
  expect(web.status).toBe(201);
  const saved = await diagnostics.query();
  expect(saved.items).toHaveLength(2); expect(JSON.stringify(saved)).not.toContain('private');
  expect(saved.items.some(item => item.deviceId === 'websimulator-user-1')).toBe(true);
  const missing = createServer(assetRegistryRequestListener(app, identity)); servers.push(missing);
  await new Promise<void>(resolve => missing.listen(0, '127.0.0.1', resolve));
  expect((await fetch(`http://127.0.0.1:${(missing.address() as any).port}/api/tv/diagnostics`, { method: 'POST', headers, body })).status).toBe(503);
  const handled = await assetRegistryHandler(app, identity)({ method: 'GET' } as any, {} as any, new URL('http://fixture/unowned'));
  expect(handled).toBe(false);
});

test('thumbnail HTTP uses typed course scope, bounded ffmpeg descriptor input and safe cached Range output', async () => {
  const filename = 'thumbnail-input.mp4';
  execFileSync(process.env.INFINI_TEST_FFMPEG || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
    'color=c=red:s=32x32:d=0.1', '-c:v', 'mpeg4', '-movflags', '+faststart', path.join(mediaRoot, filename)], { timeout: 10000, stdio: 'ignore' });
  const identity: IdentityPort = { login: async () => null, resolve: async () => ({ error: 'SESSION_EXPIRED' }), logout: async () => {},
    resolveBearer: async token => token === 'valid' ? { id: 1, username: 'fixture', role: 'superadmin' } : null };
  const action = { id: 5, updateTime: '2025-01-01', media: { filename, url: `/api/media/${filename}`, checksum: 'test' } };
  let calls = 0;
  const renderer = new AssetThumbnailFiles({ mediaRoot, ffmpegPath: process.env.INFINI_TEST_FFMPEG || 'ffmpeg' });
  const server = createServer(assetRegistryRequestListener(app, identity, { thumbnails: renderer, course: {
    async getActionForThumbnail(input) { calls++; expect(input.actor.id).toBe(1);
      if (input.actionId === 9) throw new Error('course unavailable');
      return input.coursePackageId === 42 && input.actionId === 5 ? action : null;
    }
  } })); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const request = (route: string, init: RequestInit = {}) => fetch(base + route, { ...init, headers: { authorization: 'Bearer valid', ...init.headers }, signal: AbortSignal.timeout(10000) });
  expect((await fetch(base + '/api/actions/5/thumbnail')).status).toBe(403); expect(calls).toBe(0);
  expect((await request('/api/actions/5/thumbnail')).status).toBe(404);
  const thumbnail = await request('/api/actions/5/thumbnail?coursePackageId=42');
  expect(thumbnail.status).toBe(200); expect(thumbnail.headers.get('content-type')).toBe('image/jpeg');
  expect((await thumbnail.arrayBuffer()).byteLength).toBeGreaterThan(100);
  const partial = await request('/api/actions/5/thumbnail', { headers: { 'x-course-package-id': '42', range: 'bytes=0-2' } });
  expect(partial.status).toBe(206); expect((await partial.arrayBuffer()).byteLength).toBe(3);
  expect((await request('/api/actions/5/thumbnail?coursePackageId=42', { method: 'HEAD' })).status).toBe(200);
  expect((await request('/api/actions/9/thumbnail?coursePackageId=42')).status).toBe(503);
  expect(await renderer.getOrCreate({ id: 55, media: { url: 'http://127.0.0.1/private', filename: '../private' } })).toBeNull();
});

test('private media subset preserves source-order duplicates and package RPC retains download DTO and withdrawal', async () => {
  const url = '/api/media/shared.mp4';
  const first = { id: 90, filename: 'first.mp4', url, checksum: 'old', extra: { keep: true } };
  const last = { id: 3, filename: 'last.mp4', url, checksum: 'new' };
  await repo.importRecords([first, { id: 100, filename: 'private.mp4', url: '/not-requested' }, last], []);
  expect(await repo.getMediaByUrls([url, url])).toEqual([first, last]);
  expect(await repo.getMediaByUrls([])).toEqual([]);
  expect(await repo.getMediaByUrls(['/unknown'])).toEqual([]);
  expect(new Map((await repo.getMediaByUrls([url])).map(row => [row.url, row])).get(url)).toEqual(last);
  const token = randomBytes(32).toString('hex');
  let authorizedCalls = 0;
  const handler = createAssetInternalHandler(app, req => { authorizedCalls++; return requireInternalCredential(req, token); });
  const server = createServer((req, res) => { void handler(req, res, new URL(req.url!, 'http://fixture')).then(handled => {
    if (!handled) res.writeHead(404).end();
  }); }); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const rpc = new InternalRpcClient({ origin, token });
  expect(await rpc.call(ASSET_RPC.mediaByUrls, { urls: [url] })).toEqual([first, last]);
  const unauth = await fetch(origin + ASSET_RPC.mediaByUrls, { method: 'POST', body: '{' });
  expect(unauth.status).toBe(403); expect(unauth.headers.get('access-control-allow-origin')).toBeNull();
  expect(unauth.headers.get('cache-control')).toBe('no-store');
  const invalid = await fetch(origin + ASSET_RPC.mediaByUrls, { method: 'POST', headers: { 'x-infini-service-token': token }, body: JSON.stringify({ urls: [null] }) });
  expect(invalid.status).toBe(400);
  const wrongMethod = await fetch(origin + ASSET_RPC.mediaByUrls, { headers: { 'x-infini-service-token': token } });
  expect(wrongMethod.status).toBe(405); expect(wrongMethod.headers.get('allow')).toBe('POST');
  const pkg = await app.uploadAppPackage(Readable.from(['apk']), { platform: 'tv', version: '3' });
  expect(await rpc.call(ASSET_RPC.package, { id: pkg.id })).toMatchObject({ id: pkg.id, downloadPath: pkg.downloadPath });
  await fsp.unlink(path.join(appPackageRoot, pkg.filename));
  expect(await rpc.call(ASSET_RPC.package, { id: pkg.id })).toBeNull();
  expect(await rpc.call(ASSET_RPC.package, { id: 999999 })).toBeNull();
  await fsp.rename(appPackageRoot, `${appPackageRoot}-gone`);
  const unavailable = await fetch(origin + ASSET_RPC.package, { method: 'POST', headers: { 'x-infini-service-token': token }, body: JSON.stringify({ id: pkg.id }) });
  expect(unavailable.status).toBe(503);
  expect(authorizedCalls).toBeGreaterThan(5);
  expect(() => createAssetInternalHandler(app, undefined as any)).toThrow('authorization');
});

test('asset owner composes real PostgreSQL/public/private handlers with explicit roots and authenticated remote RPC', async () => {
  const token = randomBytes(32).toString('hex');
  const seen: Array<{ path: string; input: any }> = [];
  const remote = createServer((req, res) => { void (async () => {
    if (!requireInternalCredential(req, token)) { res.writeHead(403).end(); return; }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString()); seen.push({ path: req.url!, input });
    const data = req.url === ASSET_DEPENDENCY_RPC.diagnosticAuth ? {
      deviceId: 'device-fixture', accountNamespace: 'venue-fixture', screenNumber: 1, appVersion: '1'
    } : null;
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data }));
  })().catch(() => res.destroy()); }); servers.push(remote);
  await new Promise<void>(resolve => remote.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(remote.address() as any).port}`;
  const diagnosticRoot = path.join(root, 'owner-diagnostics'); await fsp.mkdir(diagnosticRoot);
  const identity: IdentityPort = { login: async () => null, resolve: async () => ({ error: 'SESSION_EXPIRED' }), logout: async () => {},
    resolveBearer: async value => value === 'valid' ? { id: 1, username: 'fixture', role: 'superadmin' } : null };
  const ctx: OwnerContext = { uow, identity, rpc: () => new InternalRpcClient({ origin, token }), config: {
    name: 'asset', host: '127.0.0.1', port: 0, publicOrigin: 'http://127.0.0.1', internalToken: token,
    env: { INFINI_ASSET_MEDIA_ROOT: mediaRoot, INFINI_ASSET_PACKAGE_ROOT: appPackageRoot, INFINI_DIAGNOSTIC_ROOT: diagnosticRoot,
      INFINI_ASSET_STORAGE: 'local', INFINI_MEDIA_X_ACCEL_PREFIX: '/_infini_media/',
      INFINI_ASSET_FFMPEG_PATH: process.env.INFINI_TEST_FFMPEG || execFileSync('which', ['ffmpeg'], { encoding: 'utf8' }).trim() }
  } };
  await expect(createAssetOwner({ ...ctx, uow: undefined })).rejects.toThrow('unit of work');
  await expect(createAssetOwner({ ...ctx, config: { ...ctx.config, env: {} } })).rejects.toThrow('INFINI_ASSET_MEDIA_ROOT');
  const ownerApp = await createAssetOwner(ctx);
  try {
    await ownerApp.readiness();
    const server = createOwnerServer({ name: 'asset', publicOrigin: ctx.config.publicOrigin, internalToken: token,
      handlers: ownerApp.handlers, readiness: ownerApp.readiness }); servers.push(server);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    const rpc = new InternalRpcClient({ origin: base, token });
    const uploaded = await fetch(base + '/api/upload/image?filename=a.png', { method: 'POST', headers: { authorization: 'Bearer valid' }, body: 'image' });
    expect(uploaded.status).toBe(201); const media = (await uploaded.json()).data;
    const delivery = await fetch(base + media.url, { method: 'HEAD' });
    expect(delivery.headers.get('x-accel-redirect')).toBe(`/_infini_media/${encodeURIComponent(media.filename)}`);
    expect(await rpc.call(ASSET_RPC.mediaByUrls, { urls: [media.url] })).toEqual([media]);
    const packageResponse = await fetch(base + '/api/app-packages/upload?platform=tv&version=1&filename=ops.apk', {
      method: 'POST', headers: { authorization: 'Bearer valid' }, body: 'ops-package'
    });
    expect(packageResponse.status).toBe(201);
    const pkg = (await packageResponse.json()).data;
    const packagesPath = '/internal/asset/ops/packages', databasePath = '/internal/asset/ops/database-status';
    expect(await rpc.call(packagesPath, { platform: 'tv', limit: 8 })).toMatchObject({
      mediaStorage: 'local', items: [{ id: pkg.id, downloadPath: pkg.downloadPath }]
    });
    const databaseStatus = await rpc.call<{ owner: string; backend: string; databaseSizeBytes: number }>(databasePath, {});
    expect(databaseStatus).toMatchObject({ owner: 'asset', backend: 'postgresql' });
    expect(Number.isSafeInteger(databaseStatus.databaseSizeBytes)).toBe(true);
    expect(databaseStatus.databaseSizeBytes).toBeGreaterThan(0);
    for (const pathname of [packagesPath, databasePath]) {
      const forbidden = await fetch(base + pathname, { method: 'POST', body: '{}' });
      expect(forbidden.status).toBe(403);
    }
    const invalidSelector = await fetch(base + packagesPath, { method: 'POST', headers: { 'x-infini-service-token': token },
      body: JSON.stringify({ platform: 'tv', limit: 9 }) });
    expect(invalidSelector.status).toBe(400);
    await fsp.unlink(path.join(appPackageRoot, pkg.filename));
    expect(await rpc.call(packagesPath, { platform: 'tv', limit: 8 })).toEqual({ mediaStorage: 'local', items: [] });
    const thumb = await fetch(base + '/api/actions/9/thumbnail?coursePackageId=42', { headers: { authorization: 'Bearer valid' } });
    expect(thumb.status).toBe(404);
    expect(seen.find(call => call.path === ASSET_DEPENDENCY_RPC.action)?.input).toMatchObject({ actionId: 9, coursePackageId: 42, actor: { id: 1 } });
    const log = await fetch(base + '/api/tv/diagnostics', { method: 'POST', headers: { 'content-type': 'application/x-ndjson',
      'x-infini-log-id': randomUUID(), 'x-infini-device-id': 'device-fixture', 'x-infini-pair-token': 'pair-secret' },
      body: JSON.stringify({ id: randomUUID(), occurredAt: new Date().toISOString(), type: 'NETWORK_ERROR', code: 'fixture', message: 'safe' }) });
    expect(log.status).toBe(201);
    expect(seen.find(call => call.path === ASSET_DEPENDENCY_RPC.diagnosticAuth)?.input.headers['x-infini-pair-token']).toBe('pair-secret');
    const denied = await fetch(base + ASSET_RPC.mediaByUrls, { method: 'POST', body: JSON.stringify({ urls: [] }) });
    expect(denied.status).toBe(403);
  } finally { await ownerApp.close?.(); }
});
