import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { Client, Pool } from 'pg';
import { it, describe, expect } from 'vitest';
import { PgUnitOfWork } from '../src/data/postgres/index.js';
import { adaptPgPool } from '../src/data/postgres/driver.js';
import { AesGcmProtectedFields, PostgresLegacySessionImporter, PostgresBrowserSessionAdapter, PostgresConsoleAuthAdapter,
  PostgresAccountRepository, PostgresVenueRepository, PostgresVenueProfileAdapter, PostgresPlatformLifecycleOutbox, createPlatformHttpHandler,
  createPlatformOwner, PLATFORM_DEPENDENCY_RPC, PostgresPlatformLifecycleDispatcher } from '../src/services/platform-auth/index.js';
import { passwordDigest } from '../src/services/platform-auth/shared.js';
import { GATEWAY_ROUTES, resolveGatewayRoute } from '../src/services/compat-gateway/routes.js';
import { createOwnerServer, readInternalJson } from '../src/services/service-runtime/host.js';
import { InternalRpcClient, requireInternalCredential } from '../src/services/service-runtime/internal.js';
import { PLATFORM_RPC, INTERNAL_AUTH_HEADER } from '../src/services/service-runtime/contracts.js';
import { RemoteIdentityPort } from '../src/services/service-runtime/platform-client.js';
import { authenticateOwnerRequest } from '../src/services/service-runtime/identity.js';
import { sendJson } from '../src/utils/http.js';
import { createOpsDatabaseStatusHandler } from '../src/services/ops-api/database-status.js';

async function fixture(work: (f: any) => Promise<void>) {
  const e = process.env;
  if (!e.INFINI_POSTGRES_HOST || e.INFINI_POSTGRES_TEST_ALLOW_CREATE !== '1' || !e.INFINI_POSTGRES_PORT || !e.INFINI_POSTGRES_USER || e.INFINI_POSTGRES_PASSWORD === undefined) throw new Error('Real PG HTTP gate requires explicit PostgreSQL test environment; never skipped');
  const config = { host: e.INFINI_POSTGRES_HOST, port: Number(e.INFINI_POSTGRES_PORT), user: e.INFINI_POSTGRES_USER, password: e.INFINI_POSTGRES_PASSWORD, options: '', connectionTimeoutMillis: 5000 };
  const control = new Client({ ...config, database: e.INFINI_POSTGRES_DATABASE || 'postgres' }); await control.connect();
  const name = `infini_rehearsal_platform_http_${randomBytes(6).toString('hex')}`;
  const roles: string[] = []; const units: PgUnitOfWork[] = []; const servers: Server[] = []; let admin: Client; let created = false;
  try {
    const version = Number((await control.query('SHOW server_version_num')).rows[0].server_version_num);
    expect(version).toBeGreaterThanOrEqual(170000); expect(version).toBeLessThan(180000);
    await control.query(`CREATE DATABASE "${name}"`); created = true;
    admin = new Client({ ...config, database: name }); await admin.connect();
    await admin.query(await readFile(new URL('../src/services/platform-auth/schema.sql', import.meta.url), 'utf8'));
    const makeUnit = async (kind: string) => {
      const role = `${name}_${kind}`; const password = randomBytes(32).toString('hex');
      await control.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`); roles.push(role);
      await admin.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
      await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
      await admin.query(`GRANT USAGE, SELECT${kind === 'import' ? ', UPDATE' : ''} ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
      if (kind === 'run') await admin.query(`REVOKE ALL ON platform_legacy_fields FROM "${role}"`);
      const pool = new Pool({ ...config, database: name, user: role, password, max: 12 });
      const unit = new PgUnitOfWork(adaptPgPool(pool, 12), { acquireTimeoutMs: 5000, operationTimeoutMs: 5000, transactionTimeoutMs: 15000 }); units.push(unit); return unit;
    };
    const uow = await makeUnit('run'); const importerUow = await makeUnit('import');
    const preservationKey = randomBytes(32);
    const protection = new AesGcmProtectedFields(preservationKey, 'http-test');
    const profile = new PostgresVenueProfileAdapter(); let now = Date.UTC(2026, 0, 1);
    const browser = new PostgresBrowserSessionAdapter(uow, profile, () => now);
    const consoleAuth = new PostgresConsoleAuthAdapter(uow, profile, protection, () => now);
    const accounts = new PostgresAccountRepository(uow, profile, protection, { async existingPackageIds(ids) { return ids.filter(id => [1, 2].includes(id)); } }, () => now);
    const venues = new PostgresVenueRepository(uow, { async readVenuePackages() { return { coursePackageIds: [1], activeCoursePackageId: 1 }; } }, new PostgresPlatformLifecycleOutbox(), () => now);
    await new PostgresLegacySessionImporter(importerUow, protection).importSnapshot({
      venues: [{ id: 'venue-a', name: 'Venue A', accountNamespace: 'venue-a', themeConfig: { accent: 'green' }, privateVenueField: 'not-public' }],
      users: [
        { id: 1, username: 'admin', role: 'superadmin', venueId: '', userType: 'CONSOLE', passwordDigest: passwordDigest('admin-password'), allowedClients: ['editor-web', 'coach-web'] },
        { id: 2, username: 'coach', nickname: 'Coach', role: 'venue', venueId: 'venue-a', userType: 'CONSOLE', passwordDigest: passwordDigest('coach-password'), passwordPlain: 'coach-password', allowedClients: ['editor-web', 'coach-web'] }
      ], authSessions: []
    });
    const env = { INFINI_INTERNAL_SERVICE_TOKEN: randomBytes(32).toString('hex'), INFINI_COMPAT_BASIC_AUTH: `Basic ${Buffer.from(`client:${randomBytes(16).toString('hex')}`).toString('base64')}`, MQTT_AUTH_PASSWORD: randomBytes(24).toString('hex'),
      INFINI_PRESERVATION_KEY_HEX: preservationKey.toString('hex'), INFINI_PRESERVATION_KEY_ID: 'http-test' };
    const deliveryControl = { unavailable: false };
    const recipient = { async call(_path: string, input: any): Promise<any> {
      if (deliveryControl.unavailable) throw new Error('test recipient unavailable');
      return { eventId: input.eventId, revision: input.revision, status: 'applied' };
    } };
    const lifecycle = new PostgresPlatformLifecycleDispatcher(uow, { coach: recipient, device: recipient }, () => now);
    const deps = { uow, browser, console: consoleAuth, accounts, venues, lifecycle, env, authorizeInternal: (req: any) => requireInternalCredential(req, env.INFINI_INTERNAL_SERVICE_TOKEN) };
    const handler = createPlatformHttpHandler(deps); const seen = new Set<string>(); const observations: unknown[] = [];
    const start = async (server: Server) => { servers.push(server); server.listen(0, '127.0.0.1'); await once(server, 'listening'); return `http://127.0.0.1:${(server.address() as any).port}`; };
    const origin = await start(createOwnerServer({ name: 'platform', publicOrigin: 'http://127.0.0.1', internalToken: env.INFINI_INTERNAL_SERVICE_TOKEN,
      readiness: async () => { await uow.transaction(tx => tx.query('SELECT 1')); }, observe: event => observations.push(event),
      handlers: [async (req, res, url) => { const route = resolveGatewayRoute(req.method || '', url.pathname); if (route?.owner === 'platform') seen.add(`${route.method} ${route.path}`); return handler(req, res, url); }] }));
    const request = async (path: string, method = 'GET', input?: unknown, headers: Record<string, string> = {}, target = origin) => {
      const response = await fetch(`${target}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: input === undefined ? undefined : typeof input === 'string' ? input : JSON.stringify(input) });
      const raw = await response.text(); return { status: response.status, headers: response.headers, body: raw ? JSON.parse(raw) : null };
    };
    const adminLogin: any = await consoleAuth.loginConsoleUser('admin', 'admin-password');
    const rpc = new InternalRpcClient({ origin, token: env.INFINI_INTERNAL_SERVICE_TOKEN });
    await work({ deps, uow, admin, browser, consoleAuth, accounts, venues, lifecycle, deliveryControl, origin, env, handler, rpc, request, start, seen, observations,
      bearer: { authorization: `Bearer ${adminLogin.token.access_token}` }, advance: (ms: number) => { now += ms; } });
  } finally {
    try { await Promise.all(servers.map(server => new Promise<void>((resolve, reject) => { server.close(e => e ? reject(e) : resolve()); server.closeIdleConnections(); }))); }
    finally {
      try { await Promise.all(units.map(u => u.close())); }
      finally { try { await admin?.end(); } finally { try { if (created) await control.query(`DROP DATABASE "${name}"`); } finally { try { for (const role of roles.reverse()) await control.query(`DROP ROLE "${role}"`); } finally { await control.end(); } } } }
    }
  }
}

describe('platform owner HTTP / real PG17 required gate', () => {
  it('retains legacy superadmin password DTOs without exposing credentials to identity or nonadmins', async () => fixture(async f => {
    const listed = await f.request('/api/admin/users', 'GET', undefined, f.bearer);
    expect(listed.body.data.find((u: any) => u.id === 2).password).toBe('coach-password');
    expect(listed.body.data.find((u: any) => u.id === 1)).not.toHaveProperty('password');
    expect((await f.request('/api/admin/venues/venue-a/users', 'GET', undefined, f.bearer)).body.data[0].password).toBe('coach-password');
    for (const value of listed.body.data) {
      expect(value).not.toHaveProperty('passwordDigest'); expect(value).not.toHaveProperty('passwordPlain');
      expect(value).not.toHaveProperty('password_plain_envelope'); expect(value).not.toHaveProperty('keyId');
    }
    const password = randomBytes(24).toString('hex');
    const created = await f.request('/api/admin/users', 'POST', { username: 'legacy-password-fixture', password, role: 'editor' }, f.bearer);
    expect(created.body.data.password).toBe(password);
    const id = created.body.data.id, next = randomBytes(24).toString('hex');
    expect((await f.request(`/api/admin/users/${id}`, 'PATCH', { password: next }, f.bearer)).body.data.password).toBe(next);
    expect((await f.request(`/api/admin/users/${id}/course-packages`, 'PUT', { coursePackageIds: [1] }, f.bearer)).body.data.password).toBe(next);
    const stored = (await f.admin.query('SELECT password_plain_envelope FROM user_credentials WHERE user_id=$1', [id])).rows[0];
    expect(JSON.stringify(stored)).not.toContain(next);
    const coach = await f.consoleAuth.loginConsoleUser('coach', 'coach-password');
    expect((await f.request('/api/admin/users', 'GET', undefined, { authorization: `Bearer ${coach.token.access_token}` })).status).toBe(403);
    await expect(f.accounts.legacyAdminDtos({ accessToken: coach.token.access_token, role: 'superadmin' }, [{ id: 2 }])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const identity = await f.rpc.call(PLATFORM_RPC.identity, { token: coach.token.access_token });
    expect(identity).not.toHaveProperty('password'); expect(identity).not.toHaveProperty('passwordDigest');
    const own = await f.request('/api/user/info', 'GET', undefined, { authorization: `Bearer ${coach.token.access_token}` });
    expect(own.body.data).not.toHaveProperty('password');
    await f.admin.query("UPDATE users SET role='editor' WHERE id=1");
    expect((await f.request('/api/admin/users', 'GET', undefined, f.bearer)).status).toBe(403);
  }));

  it('does not report venue success or delete 204 before both durable recipients acknowledge', async () => fixture(async f => {
    f.deliveryControl.unavailable = true;
    const created = await f.request('/api/admin/venues', 'POST', { name: 'Pending venue', namespace: 'pending-venue' }, f.bearer);
    expect(created.status).toBe(503); expect(created.body).toMatchObject({ code: 'LIFECYCLE_PENDING', localCommitted: true });
    const { eventId, venueId } = created.body.operation;
    expect((await f.admin.query('SELECT id FROM venues WHERE id=$1', [venueId])).rowCount).toBe(1);
    expect((await f.admin.query('SELECT delivered_at FROM platform_domain_events WHERE event_key=$1', [eventId])).rows[0].delivered_at).toBeNull();
    expect((await f.request(created.body.statusUrl, 'GET', undefined, f.bearer)).body.data.status).toBe('pending');
    expect((await f.request(created.body.statusUrl)).status).toBe(403);
    f.deliveryControl.unavailable = false;
    await f.admin.query('UPDATE platform_event_deliveries SET next_attempt_at=clock_timestamp()');
    await f.lifecycle.dispatch();
    expect((await f.request(created.body.statusUrl, 'GET', undefined, f.bearer)).body.data.status).toBe('delivered');
    f.deliveryControl.unavailable = true;
    const deleted = await f.request(`/api/admin/venues/${venueId}`, 'DELETE', undefined, f.bearer);
    expect(deleted.status).toBe(503); expect(deleted.body.operation.revision).toBe('2');
    expect((await f.admin.query('SELECT id FROM venues WHERE id=$1', [venueId])).rowCount).toBe(0);
    expect((await f.request('/api/admin/venues', 'POST', { name: 'Unsafe reuse', namespace: 'pending-venue' }, f.bearer)).status).toBe(400);
  }));
  it('serves authenticated real local PG size for the shared ops aggregation contract', async () => fixture(async f => {
    const endpoint = '/internal/platform/ops/database-status';
    const handler = createOpsDatabaseStatusHandler({ uow: f.uow, config: { name: 'platform', internalToken: f.env.INFINI_INTERNAL_SERVICE_TOKEN } } as any);
    const origin = await f.start(createOwnerServer({ name: 'platform', publicOrigin: 'http://127.0.0.1', internalToken: f.env.INFINI_INTERNAL_SERVICE_TOKEN, handlers: [handler], readiness: async () => {} }));
    expect((await f.request(endpoint, 'POST', {}, {}, origin)).status).toBe(403);
    const headers = { [INTERNAL_AUTH_HEADER]: f.env.INFINI_INTERNAL_SERVICE_TOKEN };
    const result = await f.request(endpoint, 'POST', {}, headers, origin);
    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject({ owner: 'platform', backend: 'postgresql' });
    expect(result.body.data.databaseSizeBytes).toBe(Number((await f.admin.query('SELECT pg_database_size(current_database()) AS size')).rows[0].size));
    expect(result.body.data).not.toHaveProperty('backupCount');
    const failed = createOpsDatabaseStatusHandler({ uow: { transaction: async () => { throw new Error('private db detail'); } }, config: { name: 'platform', internalToken: f.env.INFINI_INTERNAL_SERVICE_TOKEN } } as any);
    const failedOrigin = await f.start(createOwnerServer({ name: 'platform', publicOrigin: 'http://127.0.0.1', internalToken: f.env.INFINI_INTERNAL_SERVICE_TOKEN, handlers: [failed], readiness: async () => {} }));
    expect((await f.request(endpoint, 'POST', {}, headers, failedOrigin)).status).toBe(503);
  }));
  it('serves every platform gateway route with real repositories and legacy aliases/envelopes', async () => fixture(async f => {
    const mqtt = await f.request('/api/mqtt/auth', 'POST', { password: f.env.MQTT_AUTH_PASSWORD, username: 'broker', clientId: 'c1' });
    expect(mqtt.body).toEqual({ result: 'allow', is_superuser: false, client_attrs: { username: 'broker', clientid: 'c1' } });
    const login = await f.request('/api/browser-auth/admin-web/login', 'POST', { username: 'admin', password: 'admin-password' }, { origin: f.origin, 'x-infini-client': 'admin-web' });
    expect(login.status).toBe(200); expect(login.headers.get('set-cookie')).toContain('HttpOnly'); expect(login.headers.get('set-cookie')).toContain('SameSite=Strict');
    const h = { origin: f.origin, 'x-infini-client': 'admin-web', cookie: login.headers.get('set-cookie').split(';')[0] };
    expect((await f.request('/api/browser-auth/admin-web/refresh', 'POST', {}, h)).status).toBe(200);
    const venue = await f.request('/api/admin/venues', 'POST', { name: 'HTTP venue', namespace: 'http-venue' }, h); expect(venue.status).toBe(201); const vid = venue.body.data.id;
    expect((await f.request('/api/admin/venues', 'GET', undefined, h)).body.data).toHaveLength(2);
    expect((await f.request(`/api/admin/venues/${vid}`, 'PATCH', { name: 'HTTP renamed' }, h)).body.data.name).toBe('HTTP renamed');
    const user = await f.request('/api/admin/users', 'POST', { username: 'http-user', password: 'http-password', role: 'editor', coursePackageIds: [1] }, h); expect(user.status).toBe(201); const uid = user.body.data.id;
    expect((await f.request('/api/admin/users?query=http-user&role=editor&unbound=1', 'GET', undefined, h)).body.data).toHaveLength(1);
    expect((await f.request(`/api/admin/venues/${vid}/users`, 'POST', { username: 'http-venue-user', password: 'pw' }, h)).status).toBe(201);
    expect((await f.request(`/api/admin/venues/${vid}/users`, 'GET', undefined, h)).body.data).toHaveLength(1);
    expect((await f.request(`/api/admin/venues/${vid}/bind-user`, 'POST', { userId: uid }, h)).body.data.venueId).toBe(vid);
    expect((await f.request(`/api/admin/users/${uid}/unbind`, 'POST', {}, h)).body.data.venueId).toBe('');
    expect((await f.request(`/api/admin/users/${uid}/course-packages`, 'PUT', { coursePackageIds: [2, 1, 2] }, h)).body.data.coursePackageIds).toEqual([2, 1]);
    expect((await f.request(`/api/admin/users/${uid}`, 'PATCH', { role: 'editor', allowedClients: ['editor-web'], nickname: 'HTTP updated' }, h)).body.data.nickname).toBe('HTTP updated');
    expect((await f.request(`/api/admin/venues/${vid}`, 'DELETE', undefined, h)).status).toBe(204);
    for (const path of ['/app/login', '/api/app/login']) {
      const response = await f.request(path, 'POST', { username: 'admin', password: 'admin-password', clientType: 'editor-web' }, { authorization: f.env.INFINI_COMPAT_BASIC_AUTH });
      expect(response.status).toBe(200); expect(response.body).toMatchObject({ code: 200, message: 'success', msg: 'success', data: { token_type: 'Bearer', expires_in: 43200 } });
    }
    for (const path of ['/app/refresh', '/api/app/refresh']) for (const method of ['GET', 'POST']) {
      const token: any = await f.consoleAuth.loginConsoleUser('admin', 'admin-password');
      const response = await f.request(method === 'GET' ? `${path}?refresh_token=${token.token.refresh_token}` : path, method,
        method === 'POST' ? { refreshToken: token.token.refresh_token, client_type: 'editor-web' } : undefined, { authorization: f.env.INFINI_COMPAT_BASIC_AUTH });
      expect(response.status).toBe(200); expect(response.body.data.access_token).not.toBe(token.token.access_token);
    }
    for (const path of ['/user/info', '/api/user/info', '/user/list', '/api/user/list']) {
      const response = await f.request(path, 'GET', undefined, h); expect(response.status).toBe(200); expect(response.body.code).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe('*'); expect(response.headers.get('cache-control')).toBe('no-store');
    }
    for (const [i, path] of ['/user/insert', '/api/user/insert'].entries()) {
      const response = await f.request(path, 'POST', { username: `compat-${i}`, password: 'pw', role: 'editor' }, h); expect(response.body.code).toBe(200);
    }
    expect((await f.request('/api/browser-auth/admin-web/logout', 'POST', {}, h)).body).toEqual({ ok: true });
    expect([...f.seen].sort()).toEqual(GATEWAY_ROUTES.filter(r => r.owner === 'platform').map(r => `${r.method} ${r.path}`).sort());
  }));

  it('keeps Cookie CSRF, session-change guards, admin checks and validation failures', async () => fixture(async f => {
    expect((await f.request('/api/admin/users')).status).toBe(403);
    expect((await f.request('/app/login', 'POST', { username: 'admin', password: 'admin-password' })).status).toBe(403);
    expect((await f.request('/api/browser-auth/admin-web/login', 'POST', { username: 'admin', password: 'admin-password' }, { 'x-infini-client': 'admin-web' })).body.code).toBe('CSRF_REJECTED');
    const h = { origin: f.origin, 'x-infini-client': 'admin-web' };
    const first = await f.request('/api/browser-auth/admin-web/login', 'POST', { username: 'admin', password: 'admin-password' }, h);
    const oldCookie = first.headers.get('set-cookie').split(';')[0];
    const second = await f.request('/api/browser-auth/admin-web/login', 'POST', { username: 'admin', password: 'admin-password' }, { ...h, cookie: oldCookie });
    const cookie = second.headers.get('set-cookie').split(';')[0];
    expect((await f.request('/api/admin/users', 'GET', undefined, { ...h, cookie, origin: 'https://attacker.test' })).status).toBe(403);
    expect((await f.request('/api/admin/users', 'GET', undefined, { ...h, cookie, 'x-infini-session': first.body.data.access_token })).status).toBe(409);
    expect((await f.request('/api/admin/users', 'GET', undefined, { ...h, cookie: oldCookie })).status).toBe(401);
    const coach: any = await f.consoleAuth.loginConsoleUser('coach', 'coach-password');
    expect((await f.request('/api/admin/users', 'GET', undefined, { authorization: `Bearer ${coach.token.access_token}` })).status).toBe(403);
    expect((await f.request('/api/admin/users', 'POST', {}, { ...h, cookie })).body).toEqual({ message: '账号不能为空。' });
    expect((await f.request('/api/admin/venues/missing', 'PATCH', { name: 'x' }, { ...h, cookie })).status).toBe(404);
    expect((await f.request('/api/admin/users/9999', 'PATCH', { nickname: 'x' }, { ...h, cookie })).status).toBe(404);
    expect((await f.request('/api/admin/venues/venue-a', 'PATCH', { coursePackageIds: [1] }, { ...h, cookie })).status).toBe(400);
    expect((await f.request('/api/coach/course-packages', 'GET', undefined, { ...h, cookie })).status).toBe(404);
    expect((await f.request('/api/mqtt/auth', 'POST', '{bad')).body).toEqual({ result: 'deny', is_superuser: false });
  }));

  it('implements the real RemoteIdentityPort protocol without exposing credential fields', async () => fixture(async f => {
    const remote = new RemoteIdentityPort(f.rpc);
    const login: any = await remote.login('coach-web', 'coach', 'coach-password');
    expect(login.data.venueName).toBe('Venue A');
    const resolved: any = await remote.resolve('coach-web', login.token);
    const actor = await remote.resolveBearer(resolved.accessToken, 'coach-web');
    expect(actor).toMatchObject({ id: 2, role: 'venue' }); expect(JSON.stringify(actor)).not.toContain('coach-password');
    expect(await remote.resolveBearer(resolved.accessToken)).toBeNull();
    expect(await remote.resolveBearer(resolved.accessToken, 'admin-web')).toBeNull();
    const legacy: any = await f.consoleAuth.loginConsoleUser('coach', 'coach-password');
    const legacyActor = await remote.resolveBearer(legacy.token.access_token);
    expect(legacyActor).not.toHaveProperty('password'); expect(legacyActor).not.toHaveProperty('passwordDigest');
    f.advance(12 * 3600000);
    expect(await remote.resolve('coach-web', login.token)).toEqual({ error: 'ACCESS_EXPIRED' });
    expect(await remote.resolve('coach-web', login.token, true)).toHaveProperty('data');
    await remote.logout('coach-web', login.token);
    expect(await remote.resolve('coach-web', login.token, true)).toEqual({ error: 'SESSION_EXPIRED' });
    expect(await f.rpc.call(PLATFORM_RPC.venue, { namespace: ' VENUE-A ' })).toMatchObject({ id: 'venue-a', name: 'Venue A', accountNamespace: 'venue-a' });
    expect(await f.rpc.call(PLATFORM_RPC.venue, { venueId: 'missing' })).toBeNull();
    expect(JSON.stringify(await f.rpc.call(PLATFORM_RPC.venue, { venueId: 'venue-a' }))).not.toContain('not-public');
  }));

  it('protects private routes even without the common host; rejects malformed RPC inputs', async () => fixture(async f => {
    const bare = await f.start(createServer((req, res) => { void f.handler(req, res, new URL(req.url!, 'http://127.0.0.1')).then((done: boolean) => { if (!done) { res.statusCode = 404; res.end('{}'); } }); }));
    const headers = { [INTERNAL_AUTH_HEADER]: f.env.INFINI_INTERNAL_SERVICE_TOKEN };
    for (const path of Object.values(PLATFORM_RPC)) {
      expect((await f.request(path, 'POST', {}, {}, bare)).status).toBe(403);
      expect((await f.request(path, 'POST', {}, { [INTERNAL_AUTH_HEADER]: 'wrong' }, bare)).status).toBe(403);
      expect((await f.request(path, 'GET', undefined, headers, bare)).status).toBe(405);
    }
    expect((await f.request(PLATFORM_RPC.resolve, 'POST', { client: 'course-web', token: 'x', refresh: 'yes' }, headers)).status).toBe(400);
    expect((await f.request(PLATFORM_RPC.identity, 'POST', { token: 'x', browserClient: 'unknown' }, headers)).status).toBe(400);
    expect((await f.request(PLATFORM_RPC.venue, 'POST', {}, headers)).status).toBe(400);
    expect((await f.request(PLATFORM_RPC.login, 'POST', '{bad', headers)).status).toBe(400);
    expect((await f.request(PLATFORM_RPC.identity, 'POST', { token: 'x'.repeat(70000) }, headers)).status).toBe(413);
    expect((await f.request(PLATFORM_RPC.identity, 'POST', { token: 'x' }, headers)).headers.get('access-control-allow-origin')).toBeNull();
    expect(JSON.stringify(f.observations)).not.toContain(f.env.INFINI_INTERNAL_SERVICE_TOKEN);
  }));

  it('lets another HTTP owner authenticate through the RPC port against the same PG sessions', async () => fixture(async f => {
    const remote = new RemoteIdentityPort(f.rpc);
    const otherOrigin = await f.start(createOwnerServer({ name: 'other-owner', publicOrigin: 'http://127.0.0.1', internalToken: f.env.INFINI_INTERNAL_SERVICE_TOKEN,
      readiness: async () => {}, handlers: [async (req, res, url) => {
        if (url.pathname !== '/probe') return false;
        const auth = await authenticateOwnerRequest(req, res, url, remote);
        if (auth.handled === true) return true;
        sendJson(res, 200, { data: auth.user }); return true;
      }] }));
    const login: any = await remote.login('coach-web', 'coach', 'coach-password');
    const h = { origin: otherOrigin, 'x-infini-client': 'coach-web', cookie: `infini-session-coach-web=${login.token}` };
    expect((await f.request('/probe', 'GET', undefined, h, otherOrigin)).body.data).toMatchObject({ username: 'coach', venueName: 'Venue A' });
    await remote.logout('coach-web', login.token);
    expect((await f.request('/probe', 'GET', undefined, h, otherOrigin)).status).toBe(401);
  }));

  it('returns infrastructure failures, never credential denial, on SQL failure', async () => fixture(async f => {
    const headers = { [INTERNAL_AUTH_HEADER]: f.env.INFINI_INTERNAL_SERVICE_TOKEN };
    await f.admin.query('DROP TABLE auth_sessions');
    for (const [path, input] of [[PLATFORM_RPC.identity, { token: 'x' }], [PLATFORM_RPC.resolve, { client: 'course-web', token: 'x' }], [PLATFORM_RPC.login, { client: 'course-web', username: 'admin', password: 'admin-password' }]]) {
      const response = await f.request(path, 'POST', input, headers); expect(response.status).toBeGreaterThanOrEqual(500); expect(JSON.stringify(response.body)).not.toContain('auth_sessions'); expect(response.headers.get('set-cookie')).toBeNull();
    }
    const login = await f.request('/api/app/login', 'POST', { username: 'admin', password: 'admin-password' }, { authorization: f.env.INFINI_COMPAT_BASIC_AUTH });
    expect(login.status).toBe(500); expect(login.body.code).toBe('INTERNAL_ERROR');
    expect((await f.request('/api/admin/users', 'GET', undefined, f.bearer)).status).toBe(500);
    await expect(f.rpc.call(PLATFORM_RPC.identity, { token: 'x' })).rejects.toMatchObject({ code: 'SERVICE_DEPENDENCY_UNAVAILABLE' });
  }));

  it('fails closed without explicit public secrets and never replaces internal authentication with a default', async () => fixture(async f => {
    expect(() => createPlatformHttpHandler({ ...f.deps, authorizeInternal: undefined })).toThrow('Explicit internal authorization required');
    const disabled = createPlatformHttpHandler({ ...f.deps, env: {} });
    const origin = await f.start(createServer((req, res) => { void disabled(req, res, new URL(req.url!, 'http://127.0.0.1')).then(done => { if (!done) { res.statusCode = 404; res.end('{}'); } }); }));
    expect((await f.request('/app/login', 'POST', { username: 'admin', password: 'admin-password' }, { authorization: f.env.INFINI_COMPAT_BASIC_AUTH }, origin)).status).toBe(403);
    expect((await f.request('/api/mqtt/auth', 'POST', { password: f.env.MQTT_AUTH_PASSWORD }, {}, origin)).body).toEqual({ result: 'deny', is_superuser: false });
    expect((await f.request(PLATFORM_RPC.identity, 'POST', { token: 'x' }, {}, origin)).status).toBe(403);
  }));

  it('constructs the process factory with real SQL/local identity and authenticated course/coach read RPC', async () => fixture(async f => {
    const calls: any[] = []; let failCoach = false;
    // These servers implement only the declared dependency wire contract, not fake platform repos.
    const dependency = async (owner: string) => f.start(createOwnerServer({ name: owner, publicOrigin: 'http://127.0.0.1', internalToken: f.env.INFINI_INTERNAL_SERVICE_TOKEN,
      readiness: async () => {}, handlers: [async (req, res, url) => {
        const expected = owner === 'course' ? PLATFORM_DEPENDENCY_RPC.coursePackages : PLATFORM_DEPENDENCY_RPC.coachVenuePackages;
        if (url.pathname !== expected) return false;
        expect(req.method).toBe('POST'); const input = await readInternalJson(req); calls.push({ owner, path: url.pathname, input });
        if (owner === 'coach' && failCoach) { res.writeHead(503); res.end('{}'); return true; }
        sendJson(res, 200, { data: owner === 'course' ? { ids: (input.ids as number[]).filter(id => id === 1) }
          : { coursePackageIds: [1], activeCoursePackageId: 1, currentCoursePackageId: null } }); return true;
      }] }));
    const origins = { course: await dependency('course'), coach: await dependency('coach'), device: await dependency('device') };
    const ctx: any = { config: { name: 'platform', env: f.env, internalToken: f.env.INFINI_INTERNAL_SERVICE_TOKEN, publicOrigin: 'http://127.0.0.1' }, uow: f.uow,
      rpc(owner: 'course' | 'coach' | 'device') { expect(['course', 'coach', 'device']).toContain(owner); return new InternalRpcClient({ origin: origins[owner], token: f.env.INFINI_INTERNAL_SERVICE_TOKEN }); } };
    Object.defineProperty(ctx, 'identity', { get() { throw new Error('Remote self identity must not be read'); } });
    const app = await createPlatformOwner(ctx); await app.readiness();
    const origin = await f.start(createOwnerServer({ name: 'platform-factory', publicOrigin: 'http://127.0.0.1', internalToken: f.env.INFINI_INTERNAL_SERVICE_TOKEN, handlers: app.handlers, readiness: app.readiness }));
    const login = await f.request('/api/app/login', 'POST', { username: 'admin', password: 'admin-password' }, { authorization: f.env.INFINI_COMPAT_BASIC_AUTH }, origin);
    expect(login.status).toBe(200); const h = { authorization: `Bearer ${login.body.data.access_token}` };
    const info = await f.request('/api/admin/venues', 'GET', undefined, h, origin);
    expect(info.body.data[0]).toMatchObject({ id: 'venue-a', coursePackageIds: [1], activeCoursePackageId: 1, currentCoursePackageId: null });
    const grants = await f.request('/api/admin/users/2/course-packages', 'PUT', { coursePackageIds: [2, 1] }, h, origin);
    expect(grants.body.data.coursePackageIds).toEqual([1]);
    expect(calls).toContainEqual({ owner: 'course', path: PLATFORM_DEPENDENCY_RPC.coursePackages, input: { ids: [2, 1] } });
    expect(calls).toContainEqual({ owner: 'coach', path: PLATFORM_DEPENDENCY_RPC.coachVenuePackages, input: { venueId: 'venue-a' } });
    const internal = new RemoteIdentityPort(new InternalRpcClient({ origin, token: f.env.INFINI_INTERNAL_SERVICE_TOKEN }));
    expect(await internal.resolveBearer(login.body.data.access_token)).toHaveProperty('username', 'admin');
    const coachLogin = await internal.login('coach-web', 'coach', 'coach-password'); expect(coachLogin).toHaveProperty('token');
    failCoach = true;
    expect((await f.request('/api/admin/venues', 'GET', undefined, h, origin)).status).toBeGreaterThanOrEqual(500);
    // Readiness is local and still works when a remote owner is unavailable.
    await app.readiness(); await app.close?.();
  }));
});
