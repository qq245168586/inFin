import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Client, Pool } from 'pg';
import { describe, it, expect } from 'vitest';
import { PgUnitOfWork } from '../src/data/postgres/index.js';
import { adaptPgPool } from '../src/data/postgres/driver.js';
import { PostgresBrowserSessionAdapter, PostgresConsoleAuthAdapter, PostgresLegacySessionImporter, AesGcmProtectedFields } from '../src/services/platform-auth/index.js';
import { handleBrowserAuthentication, sessionCookie } from '../src/interfaces/http/browser-session-auth.js';
import { requireActor } from '../src/services/platform-auth/account-security.js';
import { ACCESS_MS as ACCESS, ABSOLUTE_MS as REFRESH } from '../src/services/platform-auth/shared.js';

const digest = createHash('md5').update('test-password').digest('hex');
const sha = (token: string) => createHash('sha256').update(token).digest('hex');
const timeouts = { acquireTimeoutMs: 5000, operationTimeoutMs: 5000, transactionTimeoutMs: 15000 };

async function database(test: (f: any) => Promise<void>) {
  const env = process.env;
  if (!env.INFINI_POSTGRES_HOST || env.INFINI_POSTGRES_TEST_ALLOW_CREATE !== '1') throw new Error('Real PG gate requires INFINI_POSTGRES_HOST and INFINI_POSTGRES_TEST_ALLOW_CREATE=1; never skipped');
  const port = Number(env.INFINI_POSTGRES_PORT);
  if (!env.INFINI_POSTGRES_USER || !Number.isInteger(port) || port < 1 || port > 65535 || env.INFINI_POSTGRES_PASSWORD === undefined) throw new Error('Explicit PostgreSQL test PORT, USER and PASSWORD required');
  const config = { host: env.INFINI_POSTGRES_HOST, port, user: env.INFINI_POSTGRES_USER, password: env.INFINI_POSTGRES_PASSWORD, options: '', connectionTimeoutMillis: 5000 };
  const control = new Client({ ...config, database: env.INFINI_POSTGRES_DATABASE || 'postgres' });
  await control.connect();
  const name = `infini_rehearsal_platform_${randomBytes(8).toString('hex')}`;
  const runtimeRole = `${name}_run`; const maintenanceRole = `${name}_import`;
  const runtimePassword = randomBytes(32).toString('hex'); const maintenancePassword = randomBytes(32).toString('hex');
  const createdRoles: string[] = [];
  const units: PgUnitOfWork[] = [];
  let admin: Client | undefined; let created = false;
  try {
    const version = await control.query('SHOW server_version_num');
    expect(Number(version.rows[0].server_version_num)).toBeGreaterThanOrEqual(170000);
    expect(Number(version.rows[0].server_version_num)).toBeLessThan(180000);
    await control.query(`CREATE DATABASE "${name}"`); created = true;
    for (const [role, password] of [[runtimeRole, runtimePassword], [maintenanceRole, maintenancePassword]]) {
      // Both values are generated hex identifiers/secrets, never caller-supplied SQL.
      await control.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
      createdRoles.push(role);
    }
    admin = new Client({ ...config, database: name }); await admin.connect();
    const schema = await readFile(new URL('../src/services/platform-auth/schema.sql', import.meta.url), 'utf8');
    await admin.query(schema);
    await admin.query(`GRANT CONNECT ON DATABASE "${name}" TO "${runtimeRole}", "${maintenanceRole}"`);
    await admin.query(`GRANT USAGE ON SCHEMA public TO "${runtimeRole}", "${maintenanceRole}"`);
    await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON users, user_credentials, user_client_grants, user_package_grants, auth_sessions TO "${runtimeRole}"`);
    await admin.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${runtimeRole}"`);
    await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${maintenanceRole}"`);
    await admin.query(`GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${maintenanceRole}"`);
    let now = Date.UTC(2026, 0, 1);
    const protection = new AesGcmProtectedFields(randomBytes(32), 'test-key');
    const venues = { async findVenue() { return { name: 'Test venue' }; } };
    const make = () => {
      const pool = new Pool({ ...config, database: name, user: runtimeRole, password: runtimePassword, max: 16 });
      const uow = new PgUnitOfWork(adaptPgPool(pool, 16), timeouts); units.push(uow);
      const importPool = new Pool({ ...config, database: name, user: maintenanceRole, password: maintenancePassword, max: 2 });
      const importUow = new PgUnitOfWork(adaptPgPool(importPool, 2), timeouts); units.push(importUow);
      return { pool, uow, importUow, adapter: new PostgresBrowserSessionAdapter(uow, venues, () => now),
        console: new PostgresConsoleAuthAdapter(uow, venues, protection, () => now),
        importer: new PostgresLegacySessionImporter(importUow, protection) };
    };
    const first = make();
    await test({ admin, make, ...first, advance: (ms: number) => { now += ms; }, now: () => now,
      seed: async (role = 'superadmin', grants = ['coach-web', 'editor-web']) => {
        await admin.query(`INSERT INTO users (id, username, nickname, avatar, gender, account_namespace, environment_label, role, venue_id)
          VALUES (7, 'test-admin', 'Test', '/avatar.png', '1', 'TEST-ADMIN', 'fallback', $1, 'v1')`, [role]);
        await admin.query('INSERT INTO user_credentials (user_id, password_digest) VALUES (7, $1)', [digest]);
        await admin.query('INSERT INTO user_package_grants VALUES (7, 3, 0), (7, 5, 1)');
        for (let i = 0; i < grants.length; i++) await admin.query('INSERT INTO user_client_grants VALUES (7, $1, $2)', [grants[i], i]);
      }
    });
  } finally {
    try { await Promise.all(units.map(u => u.close())); }
    finally {
      try { await admin?.end(); }
      finally {
        try {
          if (created) await control.query(`DROP DATABASE "${name}"`);
        } finally {
          try { for (const role of createdRoles.reverse()) await control.query(`DROP ROLE "${role}"`); }
          finally { await control.end(); }
        }
      }
    }
  }
}

describe('platform browser sessions / real PostgreSQL 17 (required gate)', () => {
  it('preserves unbound legacy clients across restart, scopes identity and binds first refresh exactly once', async () => database(async f => {
    const values = [undefined, null, '', false, 0, '   ', ' COACH-WEB ', 'editor-web'];
    const users = values.map((_,i) => ({ id: 900+i, username: `legacy-${i}`, role: 'editor', passwordDigest: digest,
      allowedClients: i === 0 ? ['coach-web'] : ['coach-web','editor-web'] }));
    const sessions = values.map((value,i) => ({ id: 1000+i, userId: 900+i, ...(value === undefined ? {} : { client: value }),
      accessToken: randomBytes(24).toString('hex'), refreshToken: randomBytes(24).toString('hex'),
      createTime: new Date(f.now()).toISOString(), expiresAt: new Date(f.now()+ACCESS).toISOString(), refreshExpiresAt: new Date(f.now()+REFRESH).toISOString() }));
    await f.importer.importSnapshot({ users, authSessions: sessions });
    const rows = (await f.admin.query('SELECT id,client FROM auth_sessions ORDER BY id')).rows;
    expect(rows.map((r: any) => r.client)).toEqual([null,null,null,null,null,'editor-web','coach-web','editor-web']);
    for (let i=0;i<sessions.length;i++) {
      const original = await f.importer.readPreservedFields('authSessions', 1000+i);
      if (i===0) expect(Object.hasOwn(original,'client')).toBe(false); else expect(original.client).toEqual(values[i]);
    }
    const restarted = f.make(), old = sessions[0];
    expect(await restarted.console.getUserByAccessToken(old.accessToken)).toHaveProperty('id',900);
    expect(await restarted.console.getUserByAccessToken(old.accessToken,{client:'coach-web'})).toHaveProperty('id',900);
    expect(await restarted.console.getUserByAccessToken(old.accessToken,{client:'editor-web'})).toBeNull();
    expect(await restarted.console.getUserByAccessToken(old.accessToken,{browserClient:'coach-web'})).toBeNull();
    expect(await restarted.uow.transaction((tx: any) => requireActor(tx,{accessToken:old.accessToken,context:{client:'coach-web'}},f.now(),false))).toHaveProperty('id','900');
    await expect(restarted.uow.transaction((tx: any) => requireActor(tx,{accessToken:old.accessToken,context:{client:'editor-web'}},f.now(),false))).rejects.toThrow();
    expect(await restarted.console.refreshConsoleUser(old.refreshToken,'editor-web')).toEqual({error:'CLIENT_NOT_ALLOWED'});
    expect((await f.admin.query('SELECT client FROM auth_sessions WHERE id=1000')).rows[0].client).toBeNull();
    const rotated = await restarted.console.refreshConsoleUser(old.refreshToken,{client_type:'coach-web'});
    expect(rotated).toHaveProperty('access_token');
    expect(await restarted.console.getUserByAccessToken(old.accessToken)).toBeNull();
    expect(await restarted.console.refreshConsoleUser(old.refreshToken,'coach-web')).toBeNull();
    expect(await restarted.console.getUserByAccessToken(rotated.access_token,{client:'editor-web'})).toBeNull();
    expect(await restarted.console.refreshConsoleUser(rotated.refresh_token,'editor-web')).toEqual({error:'CLIENT_NOT_ALLOWED'});
    const competing = await Promise.all(['coach-web','editor-web'].map(client => restarted.console.refreshConsoleUser(sessions[1].refreshToken,client)));
    const winning = competing.filter((r: any) => r?.access_token); expect(winning).toHaveLength(1);
    expect(await restarted.console.getUserByAccessToken(sessions[1].accessToken)).toBeNull();
    const bound = (await f.admin.query('SELECT client FROM auth_sessions WHERE access_token=$1',[winning[0].access_token])).rows[0].client;
    expect(await restarted.console.getUserByAccessToken(winning[0].access_token,{client:bound==='coach-web'?'editor-web':'coach-web'})).toBeNull();
    expect(await restarted.console.refreshConsoleUser(sessions[5].refreshToken,'coach-web')).toEqual({error:'CLIENT_NOT_ALLOWED'});
    expect(await restarted.console.refreshConsoleUser(sessions[6].refreshToken,'editor-web')).toEqual({error:'CLIENT_NOT_ALLOWED'});
  }));

  it('rolls back unbound token consumption on SQL failure and explicit DDL leaves existing bindings untouched', async () => database(async f => {
    await f.admin.query("ALTER TABLE auth_sessions DROP CONSTRAINT auth_sessions_bearer_client_scope; ALTER TABLE auth_sessions ALTER COLUMN client SET NOT NULL; ALTER TABLE auth_sessions ALTER COLUMN client SET DEFAULT 'editor-web'");
    await f.seed(); const bound = await f.console.loginConsoleUser('test-admin','test-password','editor-web');
    await f.admin.query(await readFile(new URL('../src/services/platform-auth/migrations/004-legacy-unbound-client.sql',import.meta.url),'utf8'));
    expect((await f.admin.query('SELECT client FROM auth_sessions WHERE access_token=$1',[bound.token.access_token])).rows[0].client).toBe('editor-web');
    const access = randomBytes(24).toString('hex'), refresh = randomBytes(24).toString('hex');
    await f.admin.query("INSERT INTO auth_sessions(kind,client,user_id,access_token,refresh_token,token_type,created_at_ms,expires_at_ms,refresh_expires_at_ms) VALUES('bearer',NULL,7,$1,$2,'Bearer',$3,$4,$5)",[access,refresh,f.now(),f.now()+ACCESS,f.now()+REFRESH]);
    await f.admin.query("CREATE FUNCTION fail_new_legacy_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic late insert failure'; END $$; CREATE TRIGGER fail_new_legacy_session BEFORE INSERT ON auth_sessions FOR EACH ROW EXECUTE FUNCTION fail_new_legacy_session()");
    await expect(f.console.refreshConsoleUser(refresh,'coach-web')).rejects.toThrow();
    expect((await f.admin.query('SELECT client FROM auth_sessions WHERE access_token=$1',[access])).rows[0].client).toBeNull();
    expect(await f.console.getUserByAccessToken(bound.token.access_token,{client:'editor-web'})).toHaveProperty('id',7);
    await f.admin.query('DROP TRIGGER fail_new_legacy_session ON auth_sessions; DROP FUNCTION fail_new_legacy_session()');
    expect(await f.console.refreshConsoleUser(refresh,'coach-web')).toHaveProperty('access_token');
  }));
  it('runs under non-admin roles and denies runtime preservation access and DDL', async () => database(async f => {
    const identity = await f.uow.transaction((tx: any) => tx.query('SELECT current_user AS name, rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = current_user'));
    expect(identity.rows[0]).toMatchObject({ rolsuper: false, rolcreatedb: false, rolcreaterole: false });
    expect(identity.rows[0].name).toMatch(/^infini_rehearsal_platform_.*_run$/);
    await expect(f.uow.transaction((tx: any) => tx.query('SELECT * FROM platform_legacy_fields'))).rejects.toMatchObject({ code: '42501' });
    await expect(f.pool.query('CREATE TABLE runtime_must_not_create (id integer)')).rejects.toMatchObject({ code: '42501' });
  }));
  it('does not seed; preserves digest login, public profile and token hashes', async () => database(async f => {
    expect(await f.adapter.login('course-web', 'test-admin', 'test-password')).toBeNull();
    await f.seed();
    expect(await f.adapter.login('course-web', 'test-admin', 'wrong')).toBeNull();
    const result = await f.adapter.login('course-web', ' test-admin ', ` ${digest.toUpperCase()} `);
    expect(result.token).toMatch(/^[a-f0-9]{64}$/);
    expect(result.data).toMatchObject({ id: 7, username: 'test-admin', nickname: 'Test', avatar: '/avatar.png', gender: 1,
      accountNamespace: 'test-admin', environmentLabel: 'Test venue', venueName: 'Test venue', gymName: 'Test venue',
      role: 'superadmin', venueId: 'v1', coursePackageIds: [3, 5], allowedClients: ['coach-web', 'editor-web'],
      token_type: 'Session', refresh_token: 'cookie', expires_in: 43200 });
    expect(result.data).not.toHaveProperty('password');
    const { rows: [row] } = await f.admin.query('SELECT * FROM auth_sessions');
    expect(row.browser_token_hash).toBe(sha(result.token));
    expect(row.access_token).not.toBe(result.data.access_token);
    expect(JSON.stringify(row)).not.toContain(result.token);
    const { rows: [credential] } = await f.admin.query('SELECT * FROM user_credentials');
    expect(credential.password_digest).toBe(digest);
    const { rows: [user] } = await f.admin.query('SELECT last_login_time FROM users');
    expect(user.last_login_time).toBe(new Date(f.now()).toISOString());
  }));

  it('isolates all four browser cookies, replacement and logout', async () => database(async f => {
    await f.seed();
    const clients = ['course-web', 'coach-web', 'admin-web', 'ops-web'] as const;
    const sessions = [];
    for (const client of clients) {
      const login = await f.adapter.login(client, 'test-admin', 'test-password'); sessions.push(login);
      expect(sessionCookie({ headers: { host: 'example.test' } } as any, client, login.token)).toContain(`infini-session-${client}=`);
      for (const other of clients.filter(c => c !== client)) expect(await f.adapter.resolve(other, login.token)).toEqual({ error: 'SESSION_EXPIRED' });
    }
    const independent = await f.adapter.login('course-web', 'test-admin', 'test-password');
    const replacement = await f.adapter.login('course-web', 'test-admin', 'test-password', sessions[0].token);
    expect(await f.adapter.resolve('course-web', sessions[0].token)).toEqual({ error: 'SESSION_EXPIRED' });
    expect(await f.adapter.resolve('course-web', independent.token)).toHaveProperty('data');
    await f.adapter.logout('course-web', replacement.token);
    expect(await f.adapter.resolve('course-web', replacement.token, true)).toEqual({ error: 'SESSION_EXPIRED' });
    for (let i = 1; i < clients.length; i++) expect(await f.adapter.resolve(clients[i], sessions[i].token)).toHaveProperty('data');
  }));

  it('enforces access lease, inspect, concurrent renewal and absolute expiry', async () => database(async f => {
    await f.seed(); const login = await f.adapter.login('course-web', 'test-admin', 'test-password');
    const initial = await f.adapter.resolve('course-web', login.token);
    f.advance(12 * 3600000);
    expect(await f.adapter.resolve('course-web', login.token)).toEqual({ error: 'ACCESS_EXPIRED' });
    expect(await f.adapter.resolve('course-web', login.token, false, true)).toHaveProperty('data');
    const renewals = await Promise.all(Array.from({ length: 12 }, () => f.adapter.resolve('course-web', login.token, true)));
    expect(new Set(renewals.map(r => r.data.expires_at)).size).toBe(1);
    for (const renewed of renewals) { expect(renewed.accessToken).toBe(initial.accessToken); expect(renewed.data.access_token).toBe(login.data.access_token); }
    f.advance(15 * 86400000 - 12 * 3600000 - 1000);
    const last = await f.adapter.resolve('course-web', login.token, true);
    expect(last.data.expires_at).toBe(f.now() + 1000);
    f.advance(1000);
    for (const args of [[false, false], [true, false], [false, true]]) expect(await f.adapter.resolve('course-web', login.token, ...args)).toEqual({ error: 'SESSION_EXPIRED' });
  }));

  it('reads existing IDs, digest, token and hash unchanged after pool restart', async () => database(async f => {
    await f.seed();
    const token = 'legacy-cookie-value';
    await f.admin.query(`INSERT INTO auth_sessions (id, kind, browser_client, browser_id, browser_token_hash, user_id, access_token, refresh_token, token_type, created_at_ms, expires_at_ms, refresh_expires_at_ms)
      VALUES (93, 'browser', 'coach-web', $1, $2, 7, 'existing-access-token', '', 'Bearer', $3, $4, $5)`, ['a'.repeat(32), sha(token), f.now(), f.now() + 1000, f.now() + 90000]);
    expect(await f.adapter.resolve('coach-web', token)).toHaveProperty('accessToken', 'existing-access-token');
    await f.uow.close(); const restarted = f.make().adapter;
    expect(await restarted.resolve('coach-web', token)).toMatchObject({ data: { access_token: 'a'.repeat(32) }, accessToken: 'existing-access-token' });
    const { rows: [row] } = await f.admin.query('SELECT * FROM auth_sessions');
    expect(Number(row.id)).toBe(93); expect(row.browser_token_hash).toBe(sha(token));
    await restarted.logout('coach-web', token);
    expect(await restarted.resolve('coach-web', token, true)).toEqual({ error: 'SESSION_EXPIRED' });
  }));

  it('checks grants, admin role, venue binding and permission revocation', async () => database(async f => {
    await f.seed('venue', ['coach-web']);
    expect(await f.adapter.login('course-web', 'test-admin', 'test-password')).toEqual({ denied: true });
    expect(await f.adapter.login('admin-web', 'test-admin', 'test-password')).toEqual({ denied: true });
    const login = await f.adapter.login('coach-web', 'test-admin', 'test-password');
    await f.admin.query("UPDATE user_client_grants SET client = 'editor-web'");
    expect(await f.adapter.resolve('coach-web', login.token, true)).toEqual({ error: 'SESSION_EXPIRED' });
    await f.admin.query("UPDATE users SET venue_id = ''");
    expect(await f.adapter.login('course-web', 'test-admin', 'test-password')).toEqual({ denied: true });
  }));

  it('retains empty-grant defaults and the sixty-second renewal threshold', async () => database(async f => {
    await f.seed('superadmin', []);
    const login = await f.adapter.login('ops-web', 'test-admin', 'test-password');
    expect(login.data.allowedClients).toEqual(['coach-web', 'editor-web']);
    f.advance(60000);
    const unchanged = await f.adapter.resolve('ops-web', login.token, true);
    expect(unchanged.data.expires_at).toBe(login.data.expires_at);
    f.advance(1);
    const renewed = await f.adapter.resolve('ops-web', login.token, true);
    expect(renewed.data.expires_at).toBe(login.data.expires_at + 60001);
    const { rows: [row] } = await f.admin.query('SELECT expires_at_ms FROM auth_sessions');
    expect(Number(row.expires_at_ms)).toBe(renewed.data.expires_at);
  }));

  it('completes HTTP Cookie login, renewal, stale-tab guard and logout against SQL', async () => database(async f => {
    await f.seed();
    const server = createServer((req, res) => {
      void handleBrowserAuthentication(req, res, new URL(req.url!, `http://${req.headers.host}`), f.adapter)
        .then(handled => { if (!handled) { res.statusCode = 204; res.end(); } })
        .catch(() => { res.statusCode = 500; res.end(); });
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    try {
      const base = `http://127.0.0.1:${(server.address() as any).port}`;
      const request = (action: string, cookie = '', id = '', body?: object) => fetch(`${base}/api/browser-auth/course-web/${action}`, {
        method: 'POST', headers: { origin: base, 'x-infini-client': 'course-web', cookie,
          'x-infini-session': id, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined
      });
      const response = await request('login', '', '', { username: 'test-admin', password: 'test-password' });
      expect(response.status).toBe(200);
      const header = response.headers.get('set-cookie')!;
      expect(header).toContain('HttpOnly'); expect(header).toContain('SameSite=Strict');
      const cookie = header.split(';')[0]; const login = await response.json();
      f.advance(12 * 3600000);
      const refresh = await request('refresh', cookie, login.data.access_token);
      expect(refresh.status).toBe(200);
      expect((await refresh.json()).data.access_token).toBe(login.data.access_token);
      const changed = await request('login', cookie, '', { username: 'test-admin', password: 'test-password' });
      const newCookie = changed.headers.get('set-cookie')!.split(';')[0];
      const stale = await request('logout', newCookie, login.data.access_token);
      expect(stale.status).toBe(409);
      expect((await stale.json()).code).toBe('SESSION_CHANGED');
      const current = await changed.json();
      expect((await request('logout', newCookie, current.data.access_token)).status).toBe(200);
      const expired = await request('refresh', newCookie, current.data.access_token);
      expect(expired.status).toBe(401); expect((await expired.json()).code).toBe('SESSION_EXPIRED');
    } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
  }));

  it('rolls back replacement if profile reading fails', async () => database(async f => {
    await f.seed(); const login = await f.adapter.login('course-web', 'test-admin', 'test-password');
    const broken = new PostgresBrowserSessionAdapter(f.uow, { async findVenue() { throw new Error('profile unavailable'); } });
    await expect(broken.login('course-web', 'test-admin', 'test-password', login.token)).rejects.toThrow('profile unavailable');
    expect(await f.adapter.resolve('course-web', login.token)).toHaveProperty('data');
    const { rows: [count] } = await f.admin.query('SELECT COUNT(*) AS n FROM auth_sessions'); expect(Number(count.n)).toBe(1);
  }));

  it('authenticates browser internal tokens only for the exact downstream browser client', async () => database(async f => {
    await f.seed();
    for (const client of ['course-web', 'coach-web', 'admin-web', 'ops-web']) {
      const login = await f.adapter.login(client, 'test-admin', 'test-password');
      const session = await f.adapter.resolve(client, login.token);
      expect(await f.console.getUserByAccessToken(session.accessToken)).toBeNull();
      expect(await f.console.getUserByAccessToken(session.accessToken, { client: 'editor-web' })).toBeNull();
      for (const target of ['course-web', 'coach-web', 'admin-web', 'ops-web']) {
        const info = await f.console.getUserByAccessToken(session.accessToken, { browserClient: target });
        if (target === client) { expect(info).toHaveProperty('id', 7); expect(info).not.toHaveProperty('password'); }
        else expect(info).toBeNull();
      }
      await f.adapter.logout(client, login.token);
      expect(await f.console.getUserByAccessToken(session.accessToken, { browserClient: client })).toBeNull();
    }
  }));

  it('keeps legacy DTO/client aliases and rotates only same-client bearer sessions', async () => database(async f => {
    await f.seed();
    const browser = await f.adapter.login('course-web', 'test-admin', 'test-password');
    const coach = await f.console.loginConsoleUser('test-admin', 'test-password', { clientType: ' COACH-WEB ' });
    const editor = await f.console.loginConsoleUser('test-admin', digest.toUpperCase(), { client_type: 'course-web' });
    expect(editor.token).toMatchObject({ token_type: 'Bearer', expires_in: 43200 });
    expect(editor.user).toMatchObject({ id: 7, coursePackageIds: [3, 5] });
    expect(editor.user).not.toHaveProperty('password');
    expect(await f.console.refreshConsoleUser('', 'editor-web')).toBeNull();
    expect(await f.console.refreshConsoleUser(editor.token.refresh_token, 'coach-web')).toEqual({ error: 'CLIENT_NOT_ALLOWED' });
    f.advance(12 * 3600000);
    expect(await f.console.getUserByAccessToken(editor.token.access_token)).toBeNull();
    const results = await Promise.all(Array.from({ length: 8 }, () => f.console.refreshConsoleUser(editor.token.refresh_token, { client: 'editor-web' })));
    const rotated = results.filter(Boolean); expect(rotated).toHaveLength(1);
    expect(await f.console.getUserByAccessToken(rotated[0].access_token)).toHaveProperty('id', 7);
    expect(await f.console.refreshConsoleUser(editor.token.refresh_token)).toBeNull();
    expect(await f.console.getUserByAccessToken(rotated[0].access_token, { client: 'coach-web' })).toBeNull();
    expect(await f.console.refreshConsoleUser(coach.token.refresh_token, 'coach-web')).toHaveProperty('access_token');
    expect(await f.adapter.resolve('course-web', browser.token, true)).toHaveProperty('data');
    f.advance(15 * 86400000);
    expect(await f.console.refreshConsoleUser(rotated[0].refresh_token)).toBeNull();
  }));

  it('imports existing accounts and both session kinds; reconnects with unchanged credentials', async () => database(async f => {
    const dates = { createTime: new Date(f.now()).toISOString(), expiresAt: new Date(f.now() + 3600000).toISOString(), refreshExpiresAt: new Date(f.now() + 86400000).toISOString() };
    const source = {
      users: [{ id: 71, username: 'imported-venue', nickname: 'Original', avatar: '/original', gender: 2, role: 'venue', venueId: 'v1',
        accountNamespace: 'IMPORTED', passwordDigest: digest, passwordPlain: 'test-password', coursePackageIds: [9, '3', 9], allowedClients: ['COACH-WEB', 'editor-web'],
        unknownSecret: { value: 'preserve-but-never-return' }, createTime: dates.createTime }],
      authSessions: [
        { id: 801, userId: 71, kind: 'browser', client: 'course-web', browserClient: 'course-web', browserId: 'b'.repeat(32), browserTokenHash: sha('existing-cookie'),
          accessToken: 'existing-internal', refreshToken: '', tokenType: 'Bearer', unknownSession: ['original', 4], ...dates },
        { id: 802, userId: 71, client: ' COACH-WEB ', accessToken: 'existing-access', refreshToken: 'existing-refresh', tokenType: 'Bearer', ...dates }
      ]
    };
    expect(await f.importer.importSnapshot(source)).toEqual({ users: 1, authSessions: 2 });
    const { rows: original } = await f.admin.query('SELECT * FROM auth_sessions ORDER BY id');
    expect(original.map((s: any) => Number(s.id))).toEqual([801, 802]);
    expect(original[0].browser_token_hash).toBe(sha('existing-cookie'));
    expect(original[1]).toMatchObject({ access_token: 'existing-access', refresh_token: 'existing-refresh', client: 'coach-web' });
    expect(Number(original[1].expires_at_ms)).toBe(Date.parse(dates.expiresAt));
    const { rows: [credential] } = await f.admin.query('SELECT * FROM user_credentials WHERE user_id = 71');
    expect(credential.password_digest).toBe(digest); expect(JSON.stringify(credential)).not.toContain('test-password');
    await f.uow.close(); await f.importUow.close(); const restarted = f.make();
    const identity = await restarted.console.getUserByAccessToken('existing-access');
    expect(identity).toMatchObject({ id: 71, nickname: 'Original', coursePackageIds: [9, 3], password: 'test-password' });
    expect(identity).not.toHaveProperty('unknownSecret');
    expect(await restarted.adapter.resolve('course-web', 'existing-cookie')).toMatchObject({ accessToken: 'existing-internal', data: { access_token: 'b'.repeat(32) } });
    expect(await restarted.console.getUserByAccessToken('existing-internal', { browserClient: 'course-web' })).not.toHaveProperty('password');
    expect(await restarted.console.getUserByAccessToken('existing-internal', { browserClient: 'admin-web' })).toBeNull();
    expect(await restarted.importer.readPreservedFields('users', 71)).toMatchObject({ unknownSecret: source.users[0].unknownSecret, coursePackageIds: [9, '3', 9], allowedClients: ['COACH-WEB', 'editor-web'] });
    expect(await restarted.importer.readPreservedFields('authSessions', 801)).toMatchObject({ unknownSession: ['original', 4], ...dates });
    const { rows: preserved } = await f.admin.query('SELECT envelope FROM platform_legacy_fields');
    expect(JSON.stringify(preserved)).not.toContain('preserve-but-never-return');
    expect(await restarted.console.refreshConsoleUser('existing-refresh', 'coach-web')).toHaveProperty('access_token');
    expect(await restarted.console.loginConsoleUser('imported-venue', digest.toUpperCase(), 'editor-web')).toHaveProperty('token');
    const { rows: [max] } = await f.admin.query('SELECT MAX(id) AS id FROM auth_sessions'); expect(Number(max.id)).toBeGreaterThan(802);
    const { rows: [newUser] } = await f.admin.query("INSERT INTO users (username, role) VALUES ('after-import', 'venue') RETURNING id");
    expect(Number(newUser.id)).toBeGreaterThan(71);
  }));

  it('rolls back an invalid import completely and refuses collisions without overwriting', async () => database(async f => {
    const account = { id: 77, username: 'atomic', role: 'superadmin', passwordDigest: digest, unknown: 'preserve' };
    await expect(f.importer.importSnapshot({ users: [account], authSessions: [{ id: 1, userId: 77, kind: 'unsupported' }] })).rejects.toThrow('kind');
    expect((await f.admin.query('SELECT * FROM users')).rows).toEqual([]);
    expect((await f.admin.query('SELECT * FROM platform_legacy_fields')).rows).toEqual([]);
    await f.importer.importSnapshot({ users: [account], authSessions: [] });
    await expect(f.importer.importSnapshot({ users: [{ ...account, passwordDigest: 'changed' }], authSessions: [] })).rejects.toMatchObject({ code: '23505' });
    expect((await f.admin.query('SELECT password_digest FROM user_credentials')).rows[0].password_digest).toBe(digest);
  }));

  it('rechecks permissions on legacy SQL identity and refresh without leaking preservation', async () => database(async f => {
    await f.seed('venue', ['coach-web']);
    expect(await f.console.loginConsoleUser('test-admin', 'test-password', 'editor-web')).toEqual({ error: 'CLIENT_NOT_ALLOWED' });
    const login = await f.console.loginConsoleUser('test-admin', 'test-password', 'coach-web');
    expect(login.user.password).toBe('');
    await f.admin.query("UPDATE user_client_grants SET client = 'editor-web'");
    expect(await f.console.getUserByAccessToken(login.token.access_token)).toBeNull();
    expect(await f.console.refreshConsoleUser(login.token.refresh_token, 'coach-web')).toEqual({ error: 'CLIENT_NOT_ALLOWED' });
    await f.admin.query("UPDATE users SET venue_id = ''");
    expect(await f.console.loginConsoleUser('test-admin', 'test-password', 'editor-web')).toEqual({ error: 'VENUE_NOT_BOUND' });
  }));

  it('propagates SQL errors through HTTP instead of returning 401', async () => database(async f => {
    await f.seed(); const login = await f.adapter.login('course-web', 'test-admin', 'test-password');
    await f.admin.query('DROP TABLE auth_sessions');
    await expect(f.adapter.resolve('course-web', login.token)).rejects.toMatchObject({ code: '42P01' });
    await expect(f.adapter.login('course-web', 'test-admin', 'test-password')).rejects.toMatchObject({ code: '42P01' });
    await expect(f.adapter.logout('course-web', login.token)).rejects.toMatchObject({ code: '42P01' });
    await expect(f.console.loginConsoleUser('test-admin', 'test-password')).rejects.toMatchObject({ code: '42P01' });
    await expect(f.console.refreshConsoleUser('existing-refresh')).rejects.toMatchObject({ code: '42P01' });
    await expect(f.console.getUserByAccessToken('existing-access')).rejects.toMatchObject({ code: '42P01' });
    const server = createServer((req, res) => {
      void handleBrowserAuthentication(req, res, new URL(req.url!, `http://${req.headers.host}`), f.adapter).catch(() => { res.statusCode = 500; res.end('storage unavailable'); });
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    try {
      const base = `http://127.0.0.1:${(server.address() as any).port}`;
      const response = await fetch(`${base}/api/browser-auth/course-web/refresh`, { method: 'POST', headers: {
        origin: base, 'x-infini-client': 'course-web', cookie: `infini-session-course-web=${login.token}`
      } });
      expect(response.status).toBe(500); expect(await response.text()).toBe('storage unavailable');
    } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
  }));
});
