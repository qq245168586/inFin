import { randomBytes, createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { Client } from 'pg';
import { describe, it, expect, vi } from 'vitest';
import { createPgUnitOfWork } from '../src/data/postgres/index.js';
import { createOwnerServer } from '../src/services/service-runtime/host.js';
import { InternalRpcClient } from '../src/services/service-runtime/internal.js';
import { RemoteIdentityPort } from '../src/services/service-runtime/platform-client.js';
import type { OwnerApplication, OwnerContext } from '../src/services/service-runtime/context.js';
import { DATABASE_OWNERS, type ServiceName } from '../src/services/service-runtime/config.js';
import { createPlatformOwner } from '../src/services/platform-auth/owner.js';
import { createCourseOwner } from '../src/services/course-catalog/owner.js';
import { createCoachOwner } from '../src/services/coach-control/owner.js';
import { createDeviceOwner } from '../src/services/device-registry/owner.js';
import { createAssetOwner } from '../src/services/asset-registry/owner.js';
import { AssetRegistryApplication } from '../src/services/asset-registry/application.js';
import { AssetRegistryRepository } from '../src/services/asset-registry/repository.js';
import { DeviceCredentialProtection, PostgresDeviceImporter } from '../src/services/device-registry/index.js';

const broker = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock('mqtt', () => ({ default: broker }));
const enabled = process.env.CI === 'true' || ['HOST','PORT','USER','PASSWORD','DATABASE','TEST_ALLOW_CREATE'].some(key => process.env[`INFINI_POSTGRES_${key}`] !== undefined);
const ddlFiles: Record<string, string[]> = {
  platform: ['platform-auth/schema.sql'],
  course: ['course-catalog/001-course-packages.sql', 'course-content/001-course-content.sql', 'course-schedules/001-course-schedules.sql', 'course-catalog/002-course-package-references.sql'],
  coach: ['outbox/001-outbox.sql','coach-control/001-coach-control.sql'],
  device: ['device-registry/schema.sql'], asset: ['asset-registry/schema.sql'],
};

describe.runIf(enabled)('ops with five real PostgreSQL owners over authenticated HTTP', () => {
  it('aggregates actual screens/packages/PG sizes/verified dump evidence; local readiness, restart and dependency failure', async () => {
    const env = process.env;
    expect(env.INFINI_POSTGRES_TEST_ALLOW_CREATE).toBe('1');
    expect(env.INFINI_POSTGRES_HOST).toBeTruthy(); expect(env.INFINI_POSTGRES_PASSWORD).not.toBeUndefined();
    const base = { host: env.INFINI_POSTGRES_HOST!, port: Number(env.INFINI_POSTGRES_PORT), user: env.INFINI_POSTGRES_USER,
      password: env.INFINI_POSTGRES_PASSWORD, database: env.INFINI_POSTGRES_DATABASE || 'postgres', connectionTimeoutMillis: 5000 };
    const admin = new Client(base); await admin.connect();
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'infini-ops-joint-')));
    const originalRoot = process.env.INFINI_DATA_ROOT; process.env.INFINI_DATA_ROOT = root;
    const suffix = randomBytes(7).toString('hex'), token = randomBytes(32).toString('hex');
    const apps = new Map<ServiceName, OwnerApplication>();
    const units = new Map<ServiceName, ReturnType<typeof createPgUnitOfWork>>();
    const configs = new Map<ServiceName, any>();
    const databases: string[] = [], roles: string[] = [], admins: Client[] = [];
    const servers: ReturnType<typeof createOwnerServer>[] = [];
    const origins = new Map<ServiceName, string>();
    const seen: string[] = [];
    const transports: any[] = [];
    broker.connect.mockImplementation(() => {
      const transport: any = new EventEmitter(); transports.push(transport);
      transport.subscribe = (topics: string[], _opts: unknown, callback: Function) => callback(null, topics.map(topic => ({ topic, qos: 0 })));
      transport.end = (_force: boolean, _opts: unknown, callback: Function) => { transport.emit('close'); callback(); };
      queueMicrotask(() => transport.emit('connect')); return transport;
    });
    const directories = { media: path.join(root, 'media'), apk: path.join(root, 'apk'), diagnostics: path.join(root, 'diagnostics'), backups: path.join(root, 'backups') };
    try {
      for (const dir of Object.values(directories)) await mkdir(dir, { mode: 0o700 });
      for (const owner of DATABASE_OWNERS) await mkdir(path.join(directories.backups, owner), { mode: 0o700 });
      await writeFile(path.join(directories.backups, 'manifest.json'), JSON.stringify({ version: 1, backups: [] }), { mode: 0o600 });
      for (const owner of DATABASE_OWNERS) {
        const database = `infini_rehearsal_ops_${suffix}_${owner}`, role = `ops_${suffix}_${owner}`, password = randomBytes(24).toString('hex');
        await admin.query(`CREATE DATABASE "${database}"`); databases.push(database);
        await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE`); roles.push(role);
        const ddl = new Client({ ...base, database }); await ddl.connect(); admins.push(ddl);
        for (const file of ddlFiles[owner]) await ddl.query(await readFile(new URL(`../src/services/${file}`, import.meta.url), 'utf8'));
        await ddl.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
        await ddl.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
        await ddl.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
        await ddl.query(`GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
        const config = { host: base.host, port: base.port, database, user: role, password, allowInsecureLoopback: true };
        configs.set(owner, config); units.set(owner, createPgUnitOfWork(config));
      }
      await units.get('platform')!.transaction(async tx => {
        await tx.query("INSERT INTO users(id,username,nickname,role,user_type,account_namespace) VALUES(1,'ops-fixture','Ops','superadmin','CONSOLE','ops-venue')");
        await tx.query('INSERT INTO user_credentials(user_id,password_digest) VALUES(1,$1)', [createHash('md5').update('synthetic-ops-password').digest('hex')]);
        await tx.query("INSERT INTO user_client_grants(user_id,client,ordinal) VALUES(1,'editor-web',0),(1,'coach-web',1)");
        await tx.query("INSERT INTO venues(id,name,account_namespace) VALUES('ops-v','Ops venue','ops-venue')");
      });
      const protection = new DeviceCredentialProtection(Buffer.alloc(32, 1), 'ops-test-device');
      const maintenance = Symbol('explicit-fixture-import');
      await new PostgresDeviceImporter(units.get('device')!, { async authorize(actor, action) { return actor === maintenance && action === 'import'; } }, protection)
        .importSnapshot(maintenance, [{ deviceId: 'OPS-TV-1', accountNamespace: 'ops-venue', screenNumber: 1, pairToken: 'SYNTHETIC_SECRET', appVersion: '2.0',
          playbackState: 'RUNNING', lastSeenAt: new Date().toISOString() }]);
      const asset = new AssetRegistryApplication(new AssetRegistryRepository(units.get('asset')!), { mediaRoot: directories.media, appPackageRoot: directories.apk });
      const uploaded = await asset.uploadAppPackage(Readable.from([Buffer.from('synthetic APK test bytes')]), { platform: 'tv', version: '2.0', originalName: 'ops.apk' });
      const archive = path.join(directories.backups, 'asset', 'actual.dump');
      execFileSync(env.INFINI_PG_DUMP_PATH || 'pg_dump', ['--host', base.host, '--port', String(base.port), '--username', base.user!, '--dbname', configs.get('asset').database, '--format=custom', '--file', archive],
        { env: { ...env, PGPASSWORD: base.password || '' }, timeout: 20000, stdio: 'pipe' });
      const bytes = await readFile(archive);
      const evidence = { owner: 'asset', file: 'actual.dump', sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), createdAt: new Date().toISOString() };
      await writeFile(path.join(directories.backups, 'manifest.json'), JSON.stringify({ version: 1, backups: [evidence] }), { mode: 0o600 });
      for (const owner of [...DATABASE_OWNERS, 'ops'] as ServiceName[]) {
        const server = createOwnerServer({ name: owner, publicOrigin: 'http://localhost', internalToken: token, observe: event => { seen.push(owner + event.pathname); },
          handlers: [async (...args) => { const app = apps.get(owner); if (!app) throw new Error('Owner not started'); for (const handler of app.handlers) if (await handler(...args)) return true; return false; }],
          readiness: async () => { const app = apps.get(owner); if (!app) throw new Error('Owner not started'); await app.readiness(); } });
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); servers.push(server);
        origins.set(owner, `http://127.0.0.1:${(server.address() as { port: number }).port}`);
      }
      const common = { INFINI_DATA_ROOT: root, INFINI_DIAGNOSTIC_ROOT: directories.diagnostics, INFINI_POSTGRES_BACKUP_ROOT: directories.backups,
        INFINI_ASSET_MEDIA_ROOT: directories.media, INFINI_ASSET_PACKAGE_ROOT: directories.apk,
        INFINI_ASSET_FFMPEG_PATH: process.env.INFINI_TEST_FFMPEG || execFileSync('which', ['ffmpeg'], { encoding: 'utf8' }).trim(),
        INFINI_THUMBNAIL_LOCAL_INPUT: 'dev-fd', INFINI_ASSET_STORAGE: 'local',
        INFINI_PRESERVATION_KEY_HEX: '02'.repeat(32), INFINI_PRESERVATION_KEY_ID: 'ops-test-platform',
        INFINI_DEVICE_CREDENTIAL_KEY_HEX: '01'.repeat(32), INFINI_DEVICE_CREDENTIAL_KEY_ID: 'ops-test-device',
        MQTT_URL: 'mqtt://127.0.0.1:1883', MQTT_ALLOW_ANONYMOUS: '1', MQTT_CLIENT_FALLBACK_DIRECT: '0' };
      const context = (name: ServiceName): OwnerContext => ({ config: { name, host: '127.0.0.1', port: 0, publicOrigin: origins.get(name)!, internalToken: token, env: common },
        uow: units.get(name), identity: new RemoteIdentityPort(new InternalRpcClient({ origin: origins.get('platform')!, token })),
        rpc: owner => new InternalRpcClient({ origin: origins.get(owner)!, token, timeoutMs: 1500 }) });
      const factories = { platform: createPlatformOwner, course: createCourseOwner, coach: createCoachOwner, device: createDeviceOwner, asset: createAssetOwner };
      for (const owner of DATABASE_OWNERS) { const app = await factories[owner](context(owner)); await app.readiness(); apps.set(owner, app); }
      // Dynamic import follows explicit env installation because the reused legacy log helper captures it.
      const { createOpsOwner } = await import('../src/services/ops-api/owner.js');
      const invalid = context('ops'); invalid.config.env = { ...common, MQTT_CLIENT_FALLBACK_DIRECT: '1' };
      await expect(createOpsOwner(invalid)).rejects.toThrow('disabled direct MQTT fallback');
      const ops = await createOpsOwner(context('ops')); apps.set('ops', ops); await ops.readiness();
      expect(seen).toEqual([]);
      const login = await context('ops').identity.login('ops-web', 'ops-fixture', 'synthetic-ops-password');
      if (!login || 'denied' in login) throw new Error('Real platform login failed');
      const headers = { origin: origins.get('ops')!, 'x-infini-client': 'ops-web', cookie: `infini-session-ops-web=${login.token}`, 'x-infini-session': login.data.access_token };
      const call = async (route: string) => { const response = await fetch(origins.get('ops')! + route, { headers }); return { status: response.status, body: await response.json() as any }; };
      // Native EventSource cannot send X-Infini-Client or X-Infini-Session.
      const streamUrl = origins.get('ops')! + '/api/ops/mqtt/stream?browserClient=ops-web';
      const eventSourceHeaders = { referer: origins.get('ops')! + '/infini/ops/', cookie: headers.cookie, accept: 'text/event-stream' };
      const streamController = new AbortController();
      try {
        const stream = await fetch(streamUrl, { headers: eventSourceHeaders,
          signal: AbortSignal.any([streamController.signal, AbortSignal.timeout(5000)]) });
        expect(stream.status).toBe(200);
        expect(stream.headers.get('content-type')).toMatch(/^text\/event-stream/);
        const reader = stream.body!.getReader();
        try {
          let frame = '';
          while (!frame.includes('\n\n')) {
            const chunk = await reader.read(); expect(chunk.done).toBe(false);
            frame += new TextDecoder().decode(chunk.value);
          }
          expect(frame).toMatch(/^event: ready\ndata: \{"ok":true,/);
        } finally { streamController.abort(); await reader.cancel().catch(() => {}); }
      } finally { streamController.abort(); }
      const adminLogin = await context('ops').identity.login('admin-web', 'ops-fixture', 'synthetic-ops-password');
      if (!adminLogin || 'denied' in adminLogin) throw new Error('Real admin client login failed');
      for (const deniedHeaders of [
        { ...eventSourceHeaders, cookie: `infini-session-ops-web=${adminLogin.token}` },
        { ...eventSourceHeaders, 'x-infini-client': 'admin-web' },
      ]) {
        const denied = await fetch(streamUrl, { headers: deniedHeaders, signal: AbortSignal.timeout(5000) });
        expect(denied.status).toBe(401); expect((await denied.json() as any).code).toBe('SESSION_EXPIRED');
      }
      const crossOrigin = await fetch(streamUrl, { headers: { ...eventSourceHeaders, origin: 'https://foreign.invalid' }, signal: AbortSignal.timeout(5000) });
      expect(crossOrigin.status).toBe(403); expect((await crossOrigin.json() as any).code).toBe('CSRF_REJECTED');
      const wrongQueryClient = await fetch(streamUrl.replace('browserClient=ops-web', 'browserClient=coach-web'), { headers: eventSourceHeaders, signal: AbortSignal.timeout(5000) });
      expect(wrongQueryClient.status).toBe(401); expect((await wrongQueryClient.json() as any).code).toBe('SESSION_EXPIRED');
      const outsideStream = await fetch(origins.get('ops')! + '/api/ops/overview?browserClient=ops-web', { headers: eventSourceHeaders, signal: AbortSignal.timeout(5000) });
      expect(outsideStream.status).toBe(403);
      await outsideStream.arrayBuffer();
      const overview = await call('/api/ops/overview?namespace=ops-venue');
      expect(overview.status).toBe(200);
      const value = overview.body.data;
      expect(value.screens.summary).toMatchObject({ slots: 5, bound: 1, online: 1, running: 1 });
      expect(value.appPackages.tv.map((row: any) => row.id)).toContain(uploaded.id);
      expect(value.server.tvControl.fallbackDirect).toBe(false);
      expect(value.server.dbSafety).toMatchObject({ backend: 'postgresql', backupCount: 1, backupVerification: 'manifest-sha256', restoreVerification: 'not-verified-by-ops' });
      expect(value.server.dbSafety.dbSizeBytes).toBe(Object.values(value.server.dbSafety.databaseBytesByOwner).reduce((sum: number, bytes: any) => sum + bytes, 0));
      for (const owner of DATABASE_OWNERS) {
        const rpc = context('ops').rpc(owner);
        const status = await rpc.call<any>(`/internal/${owner}/ops/database-status`, {});
        const actual = await units.get(owner)!.transaction(tx => tx.query<{ bytes: string }>('SELECT pg_database_size(current_database())::text AS bytes'));
        expect(status).toEqual({ owner, backend: 'postgresql', databaseSizeBytes: Number(actual.rows[0].bytes) });
        const denied = await fetch(origins.get(owner)! + `/internal/${owner}/ops/database-status`, { method: 'POST', body: '{}' }); expect(denied.status).toBe(403);
      }
      expect(JSON.stringify(overview.body)).not.toContain('SYNTHETIC_SECRET');
      transports[0].emit('message', 'infini/tv/control/ops-venue', Buffer.from('{"deviceId":"OPS-TV-1","type":"start","token":"SYNTHETIC_SECRET"}'));
      await vi.waitFor(async () => { const events = await call('/api/ops/mqtt/events?namespace=ops-venue'); expect(events.body.data.items.length).toBe(1); });
      await ops.close!(); apps.set('ops', await createOpsOwner(context('ops')));
      expect((await call('/api/ops/mqtt/events?namespace=ops-venue')).body.data.items[0].payload.token).toBe('[redacted]');
      await writeFile(archive, 'corrupted archive');
      expect((await call('/api/ops/overview')).status).toBe(503);
      await writeFile(archive, bytes);
      expect((await call('/api/ops/overview')).status).toBe(200);
      const assetServer = servers[DATABASE_OWNERS.indexOf('asset')];
      await new Promise<void>(resolve => { assetServer.close(() => resolve()); assetServer.closeAllConnections(); });
      const unavailable = await call('/api/ops/overview'); expect(unavailable.status).toBe(503); expect(unavailable.body).not.toHaveProperty('data');
    } finally {
      for (const app of [...apps.values()].reverse()) await app.close?.();
      for (const server of servers) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
      for (const unit of units.values()) await unit.close();
      for (const client of admins) await client.end();
      try { for (const database of databases) await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`); }
      finally { try { for (const role of roles) await admin.query(`DROP ROLE IF EXISTS "${role}"`); } finally { await admin.end(); } }
      if (originalRoot === undefined) delete process.env.INFINI_DATA_ROOT; else process.env.INFINI_DATA_ROOT = originalRoot;
      await rm(root, { recursive: true, force: true });
    }
  }, 60000);
});
