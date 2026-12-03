import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Client, Pool } from 'pg';
import { describe, it, expect, vi } from 'vitest';
import { PgUnitOfWork } from '../src/data/postgres/index.js';
import { adaptPgPool } from '../src/data/postgres/driver.js';
import { PostgresAccountRepository, PostgresVenueRepository, PostgresVenueProfileAdapter, PostgresPlatformLifecycleOutbox,
  PostgresBrowserSessionAdapter, PostgresConsoleAuthAdapter, PostgresLegacySessionImporter, AesGcmProtectedFields } from '../src/services/platform-auth/index.js';
import { passwordDigest } from '../src/services/platform-auth/shared.js';
import { createMockDatabaseState } from './fixtures/mock-db.ts';
import { importStore } from './helpers/store.ts';

const timeout = { acquireTimeoutMs: 5000, operationTimeoutMs: 5000, transactionTimeoutMs: 20000 };
const adminPassword = 'test-admin-password';
function source() {
  return createMockDatabaseState({ users: [
    { id: 1, username: 'root-admin', nickname: 'Admin', avatar: '', gender: 'MALE', userType: 'CONSOLE', role: 'superadmin', venueId: '',
      accountNamespace: 'root-admin', environmentLabel: 'root-admin', passwordDigest: passwordDigest(adminPassword), allowedClients: ['coach-web', 'editor-web'], coursePackageIds: [] },
    { id: 10, username: 'coach', nickname: 'Coach', avatar: '', gender: 'UNKNOWN', userType: 'CONSOLE', role: 'venue', venueId: 'venue-a',
      accountNamespace: 'venue-a', environmentLabel: 'Venue A', passwordDigest: passwordDigest('coach-password'), passwordPlain: 'coach-password', allowedClients: ['coach-web', 'editor-web'], coursePackageIds: [1] }
  ] });
}
async function database(work: (f: any) => Promise<void>, seed = true) {
  const env = process.env;
  if (!env.INFINI_POSTGRES_HOST || env.INFINI_POSTGRES_TEST_ALLOW_CREATE !== '1') throw new Error('Real PG account gate requires explicit HOST and TEST_ALLOW_CREATE=1; never skipped');
  const port = Number(env.INFINI_POSTGRES_PORT);
  if (!env.INFINI_POSTGRES_USER || !Number.isInteger(port) || port < 1 || port > 65535 || env.INFINI_POSTGRES_PASSWORD === undefined) throw new Error('Explicit PG test credentials required');
  const config = { host: env.INFINI_POSTGRES_HOST, port, user: env.INFINI_POSTGRES_USER, password: env.INFINI_POSTGRES_PASSWORD, options: '', connectionTimeoutMillis: 5000 };
  const control = new Client({ ...config, database: env.INFINI_POSTGRES_DATABASE || 'postgres' }); await control.connect();
  const name = `infini_rehearsal_accounts_${randomBytes(8).toString('hex')}`;
  const runtime = `${name}_run`; const maintenance = `${name}_import`;
  const runtimePassword = randomBytes(32).toString('hex'); const maintenancePassword = randomBytes(32).toString('hex');
  const roles: string[] = []; const units: PgUnitOfWork[] = []; let created = false; let admin: Client;
  try {
    const version = Number((await control.query('SHOW server_version_num')).rows[0].server_version_num);
    expect(version).toBeGreaterThanOrEqual(170000); expect(version).toBeLessThan(180000);
    await control.query(`CREATE DATABASE "${name}"`); created = true;
    for (const [role, password] of [[runtime, runtimePassword], [maintenance, maintenancePassword]]) {
      await control.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`); roles.push(role);
    }
    admin = new Client({ ...config, database: name }); await admin.connect();
    await admin.query(await readFile(new URL('../src/services/platform-auth/schema.sql', import.meta.url), 'utf8'));
    await admin.query(`GRANT USAGE ON SCHEMA public TO "${runtime}", "${maintenance}"`);
    await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${runtime}", "${maintenance}"`);
    await admin.query(`REVOKE ALL ON platform_legacy_fields FROM "${runtime}"`);
    await admin.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${runtime}"`);
    await admin.query(`GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${maintenance}"`);
    let now = Date.UTC(2026, 0, 1);
    const codec = new AesGcmProtectedFields(randomBytes(32), 'account-test');
    const profile = new PostgresVenueProfileAdapter();
    const coach = { readVenuePackages: vi.fn(async () => ({ coursePackageIds: [1], activeCoursePackageId: 1 })) };
    const catalog = { existingPackageIds: vi.fn(async (ids: number[]) => ids.filter(id => [1, 2].includes(id))) };
    const lifecycle = new PostgresPlatformLifecycleOutbox();
    const unit = (role: string, password: string) => {
      const pool = new Pool({ ...config, user: role, password, database: name, max: 16 });
      const uow = new PgUnitOfWork(adaptPgPool(pool, 16), timeout); units.push(uow); return uow;
    };
    const make = () => {
      const uow = unit(runtime, runtimePassword); const importUow = unit(maintenance, maintenancePassword);
      return { uow, importUow, accounts: new PostgresAccountRepository(uow, profile, codec, catalog, () => now),
        venues: new PostgresVenueRepository(uow, coach, lifecycle, () => now),
        browser: new PostgresBrowserSessionAdapter(uow, profile, () => now),
        auth: new PostgresConsoleAuthAdapter(uow, profile, codec, () => now),
        importer: new PostgresLegacySessionImporter(importUow, codec) };
    };
    const first = make(); const state = source();
    if (seed) await first.importer.importSnapshot({ users: state.users, authSessions: [], venues: state.venues });
    const actor = async (auth = first.auth, username = 'root-admin', password = adminPassword) => {
      const login: any = await auth.loginConsoleUser(username, password, 'editor-web');
      if (!login?.token) throw new Error('Test actor login failed'); return { accessToken: login.token.access_token };
    };
    await work({ ...first, admin, make, actor, root: seed ? await actor() : null, state, codec, profile, coach, catalog, lifecycle, now: () => now,
      advance: (ms: number) => { now += ms; } });
  } finally {
    try { await Promise.all(units.map(u => u.close())); }
    finally {
      try { await admin?.end(); }
      finally {
        try { if (created) await control.query(`DROP DATABASE "${name}"`); }
        finally { try { for (const role of roles.reverse()) await control.query(`DROP ROLE "${role}"`); } finally { await control.end(); } }
      }
    }
  }
}
function safeLegacy(value: any) { const { password, passwordPlain, passwordDigest, ...profile } = value; return profile; }

describe('platform accounts and venues / real PostgreSQL required gate', () => {
  it('requires real current SQL actors, exact browser client, role and expiry', async () => database(async f => {
    await expect(f.accounts.listUsers({ accessToken: 'fake', id: 1, role: 'superadmin' })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    const coach = await f.actor(f.auth, 'coach', 'coach-password');
    await expect(f.accounts.createConsoleUser(coach, { username: 'attack', password: 'x', role: 'superadmin' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await f.accounts.getUser(coach, 10)).toHaveProperty('id', 10);
    await expect(f.accounts.getUser(coach, 1)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const login = await f.browser.login('admin-web', 'root-admin', adminPassword);
    const resolved = await f.browser.resolve('admin-web', login.token);
    await expect(f.accounts.listUsers({ accessToken: resolved.accessToken, context: { browserClient: 'ops-web' } })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await f.accounts.listUsers({ accessToken: resolved.accessToken, context: { browserClient: 'admin-web' } })).toHaveLength(2);
    await f.browser.logout('admin-web', login.token);
    await expect(f.accounts.listUsers({ accessToken: resolved.accessToken, context: { browserClient: 'admin-web' } })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    f.advance(12 * 3600000);
    await expect(f.accounts.listUsers(f.root)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  }));

  it('matches old JSON fixture CRUD/binding DTOs except the explicit password removal', async t => database(async f => {
    vi.resetModules();
    const old = await importStore(t, f.state);
    const payload = { username: 'editor-new', password: 'editor-password', nickname: 'Editor', role: 'editor', allowedClients: ['editor-web'], coursePackageIds: [2, 1] };
    const original = old.createConsoleUser(payload);
    const created = await f.accounts.createConsoleUser(f.root, payload);
    expect(created).toEqual(safeLegacy(original)); expect(original).toHaveProperty('password', 'editor-password'); expect(created).not.toHaveProperty('password');
    expect(JSON.stringify(await f.accounts.listUsers(f.root))).not.toContain('coach-password');
    const change = { username: payload.username, nickname: 'Renamed', avatar: '/avatar', gender: 'FEMALE' };
    expect(await f.accounts.upsertConsoleUser(f.root, change)).toEqual(safeLegacy(old.upsertConsoleUser(change)));
    expect(await f.accounts.setUserCoursePackages(f.root, created.id, [2, 999, 1, 2])).toEqual(safeLegacy(old.setUserCoursePackages(created.id, [2, 999, 1, 2])));
    expect(await f.accounts.bindUserToVenue(f.root, created.id, 'venue-a')).toEqual(safeLegacy(old.bindUserToVenue(created.id, 'venue-a')));
    expect(await f.accounts.unbindUserFromVenue(f.root, created.id)).toEqual(safeLegacy(old.unbindUserFromVenue(created.id)));
    expect(await f.accounts.updateUser(f.root, created.id, { nickname: 'Last', role: 'editor', allowedClients: ['editor-web'] })).toEqual(safeLegacy(old.updateUser(created.id, { nickname: 'Last', role: 'editor', allowedClients: ['editor-web'] })));
    const venuePayload = { name: 'Contract Venue', namespace: ' CONTRACT ', themeConfig: { color: 'red' } };
    const legacyVenue = old.createVenue(venuePayload); const createdVenue = await f.venues.createVenue(f.root, venuePayload);
    expect(createdVenue.lifecycle.status).toBe('pending');
    const pgVenue = await f.venues.getVenueById(f.root, createdVenue.id);
    expect(pgVenue).toMatchObject({ name: legacyVenue.name, accountNamespace: legacyVenue.accountNamespace, themeConfig: legacyVenue.themeConfig, coursePackageIds: legacyVenue.coursePackageIds, activeCoursePackageId: legacyVenue.activeCoursePackageId });
  }));

  it('uses real SQL venue profiles for browser and Bearer identities and isolates venue reads', async () => database(async f => {
    const login = await f.browser.login('coach-web', 'coach', 'coach-password');
    expect(login.data).toMatchObject({ venueName: 'Venue A', gymName: 'Venue A', environmentLabel: 'Venue A' });
    await f.venues.updateVenue(f.root, 'venue-a', { name: 'Renamed venue' });
    expect(await f.browser.resolve('coach-web', login.token)).toMatchObject({ data: { venueName: 'Renamed venue' } });
    const coach = await f.actor(f.auth, 'coach', 'coach-password');
    expect(await f.venues.getVenueById(coach, 'venue-a')).toHaveProperty('name', 'Renamed venue');
    await expect(f.venues.getVenueById(coach, 'other')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const namespace = await f.uow.transaction((tx: any) => f.profile.findVenue({ venueId: '', accountNamespace: 'venue-a' }, tx));
    expect(namespace).toEqual({ name: 'Renamed venue' });
  }));

  it('revokes browser and Bearer sessions on password reset, role, clients, binding and deletion', async () => database(async f => {
    const browser = await f.browser.login('coach-web', 'coach', 'coach-password');
    const bearer = await f.auth.loginConsoleUser('coach', 'coach-password', 'coach-web');
    await f.accounts.updateUser(f.root, 10, { password: 'new-password' });
    expect(await f.browser.resolve('coach-web', browser.token, true)).toEqual({ error: 'SESSION_EXPIRED' });
    expect(await f.auth.getUserByAccessToken(bearer.token.access_token)).toBeNull();
    expect(await f.auth.refreshConsoleUser(bearer.token.refresh_token, 'coach-web')).toBeNull();
    expect(await f.auth.loginConsoleUser('coach', 'coach-password', 'coach-web')).toBeNull();
    const next = await f.auth.loginConsoleUser('coach', 'new-password', 'coach-web');
    await f.accounts.updateUser(f.root, 10, { allowedClients: ['editor-web'], role: 'editor' });
    expect(await f.auth.getUserByAccessToken(next.token.access_token)).toBeNull();
    const last = await f.auth.loginConsoleUser('coach', 'new-password', 'editor-web');
    expect(await f.accounts.deleteUser(f.root, 10)).toEqual({ ok: true });
    expect(await f.auth.getUserByAccessToken(last.token.access_token)).toBeNull();
    expect((await f.admin.query('SELECT * FROM user_credentials WHERE user_id = 10')).rows).toEqual([]);
  }));

  it('self password change needs the current secret and revokes its own actor', async () => database(async f => {
    const actor = await f.actor(f.auth, 'coach', 'coach-password');
    await expect(f.accounts.changeOwnPassword(actor, 'incorrect', 'next')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(await f.accounts.changeOwnPassword(actor, 'coach-password', 'next')).toEqual({ ok: true });
    await expect(f.accounts.getUser(actor, 10)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(await f.auth.loginConsoleUser('coach', 'next', 'coach-web')).toHaveProperty('token');
  }));

  it('keeps concurrent creates and binds consistent; prevents last-admin deletion/demotion', async () => database(async f => {
    const payload = { username: 'duplicate', password: 'test-password', role: 'editor' };
    const creates = await Promise.allSettled(Array.from({ length: 5 }, () => f.accounts.createConsoleUser(f.root, payload)));
    expect(creates.filter(x => x.status === 'fulfilled')).toHaveLength(1);
    const id = (creates.find(x => x.status === 'fulfilled') as any).value.id;
    const venue = await f.venues.createVenue(f.root, { name: 'Second' });
    const binds = await Promise.allSettled([f.accounts.bindUserToVenue(f.root, id, 'venue-a'), f.accounts.bindUserToVenue(f.root, id, venue.id)]);
    expect(binds.filter(x => x.status === 'fulfilled')).toHaveLength(1);
    expect((await f.admin.query('SELECT * FROM user_venue_grants WHERE user_id = $1', [id])).rows).toHaveLength(1);
    await expect(f.accounts.deleteUser(f.root, 1)).rejects.toMatchObject({ code: 'LAST_ADMIN' });
    await expect(f.accounts.updateUser(f.root, 1, { role: 'editor' })).rejects.toMatchObject({ code: 'LAST_ADMIN' });
    expect((await f.admin.query("SELECT COUNT(*) AS n FROM users WHERE role = 'superadmin'")).rows[0].n).toBe('1');
  }));

  it('generates collision-safe namespaces and rejects all coach-owned mutations', async () => database(async f => {
    const venues = await Promise.all(Array.from({ length: 3 }, () => f.venues.createVenue(f.root, { name: 'Same name' })));
    expect(new Set(venues.map(v => v.accountNamespace)).size).toBe(3);
    for (const field of ['coursePackageIds', 'activeCoursePackageId', 'currentCoursePackageId']) await expect(f.venues.updateVenue(f.root, 'venue-a', { name: 'Must roll back', [field]: [] })).rejects.toMatchObject({ code: 'COACH_OWNED_FIELD' });
    expect(await f.venues.getVenueById(f.root, 'venue-a')).toHaveProperty('name', 'Venue A');
    await expect(f.venues.createVenue(f.root, { name: 'Duplicate', ns: 'venue-a' })).rejects.toMatchObject({ code: 'NAMESPACE_EXISTS' });
  }));

  it('atomically deletes venue bindings and sessions while durably handing off external cleanup', async () => database(async f => {
    const login = await f.auth.loginConsoleUser('coach', 'coach-password', 'coach-web');
    expect(await f.venues.deleteVenue(f.root, 'venue-a')).toMatchObject({ ok: true, lifecycle: { status: 'pending', revision: '1' } });
    expect(await f.accounts.getUser(f.root, 10)).toMatchObject({ venueId: '', venueName: '' });
    expect(await f.auth.getUserByAccessToken(login.token.access_token)).toBeNull();
    expect((await f.admin.query('SELECT * FROM user_venue_grants')).rows).toEqual([]);
    const events = (await f.admin.query('SELECT * FROM platform_domain_events')).rows;
    expect(events).toHaveLength(1); expect(events[0]).toMatchObject({ kind: 'venue.deleted', aggregate_id: 'venue-a', delivered_at: null });
    expect(events[0].payload).toHaveProperty('accountNamespace', 'venue-a');
  }));

  it('rolls back credentials, bindings and events on SQL or projection failure', async () => database(async f => {
    const login = await f.auth.loginConsoleUser('coach', 'coach-password', 'coach-web');
    await expect(f.accounts.updateUser(f.root, 10, { password: 'must-not-stick', venueId: 'missing' })).rejects.toMatchObject({ code: 'VENUE_NOT_FOUND' });
    expect(await f.auth.getUserByAccessToken(login.token.access_token)).toHaveProperty('id', 10);
    const brokenAccounts = new PostgresAccountRepository(f.uow, { async findVenue() { throw new Error('profile failure'); } }, f.codec, f.catalog, f.now);
    await expect(brokenAccounts.updateUser(f.root, 10, { password: 'must-not-stick' })).rejects.toThrow('profile failure');
    expect(await f.auth.getUserByAccessToken(login.token.access_token)).toHaveProperty('id', 10);
    expect((await f.admin.query('SELECT password_digest FROM user_credentials WHERE user_id = 10')).rows[0].password_digest).toBe(passwordDigest('coach-password'));
    f.coach.readVenuePackages.mockClear();
    const committed = await f.venues.createVenue(f.root, { name: 'Committed before delivery' });
    expect(committed.lifecycle.status).toBe('pending');
    expect(f.coach.readVenuePackages).not.toHaveBeenCalled();
    expect((await f.admin.query("SELECT * FROM venues WHERE name = 'Committed before delivery'")).rows).toHaveLength(1);
    expect((await f.admin.query('SELECT * FROM platform_domain_events')).rows).toHaveLength(1);
    const broken = new PostgresVenueRepository(f.uow, f.coach, { async record() { throw new Error('event failure'); } }, f.now);
    await expect(broken.deleteVenue(f.root, 'venue-a')).rejects.toThrow('event failure');
    expect(await f.auth.getUserByAccessToken(login.token.access_token)).toHaveProperty('id', 10);
    expect(await f.venues.getVenueById(f.root, 'venue-a')).toHaveProperty('id', 'venue-a');
  }));

  it('imports venues explicitly, preserves unknowns and coach fields without cross-domain writes', async () => database(async f => {
    expect((await f.admin.query('SELECT * FROM users')).rows).toEqual([]);
    const state: any = source(); state.venues[0] = { ...state.venues[0], secret: { opaque: 'sensitive-venue-value' }, currentCoursePackageId: 7 };
    expect(await f.importer.importSnapshot({ users: state.users, authSessions: [], venues: state.venues })).toEqual({ users: 2, authSessions: 0, venues: 1 });
    expect(await f.importer.readPreservedFields('venues', 'venue-a')).toMatchObject({ secret: { opaque: 'sensitive-venue-value' }, coursePackageIds: [1], activeCoursePackageId: 1, currentCoursePackageId: 7 });
    expect(JSON.stringify((await f.admin.query('SELECT * FROM platform_legacy_fields')).rows)).not.toContain('sensitive-venue-value');
    await expect(f.uow.transaction((tx: any) => tx.query('SELECT * FROM platform_legacy_fields'))).rejects.toMatchObject({ code: '42501' });
    expect((await f.admin.query('SELECT * FROM platform_domain_events')).rows).toEqual([]);
    const root = await f.actor(); const info = await f.venues.getVenueById(root, 'venue-a');
    expect(info).not.toHaveProperty('secret'); expect(info).not.toHaveProperty('currentCoursePackageId');
    expect(await f.accounts.listAdminConsoleUsers(root, 'coach')).toHaveLength(1);
  }, false));

  it('reconnects with persistent profiles, grants and revoked-token state', async () => database(async f => {
    const created = await f.accounts.createVenueUser(f.root, 'venue-a', { username: 'restart-user', password: 'before' });
    const session = await f.auth.loginConsoleUser('restart-user', 'before', 'coach-web');
    await f.accounts.updateUser(f.root, created.id, { password: 'after' });
    await f.uow.close(); await f.importUow.close();
    const next = f.make(); const root = await f.actor(next.auth);
    expect(await next.accounts.getUser(root, created.id)).toMatchObject({ venueId: 'venue-a', venueName: 'Venue A' });
    expect(await next.auth.getUserByAccessToken(session.token.access_token)).toBeNull();
    expect(await next.auth.loginConsoleUser('restart-user', 'after', 'coach-web')).toHaveProperty('token');
    expect(await next.accounts.listVenueUsers(root, 'venue-a')).toHaveLength(2);
  }));

  it('password reset racing renewal cannot leave an old token usable', async () => database(async f => {
    const browser = await f.browser.login('coach-web', 'coach', 'coach-password');
    const legacy = await f.auth.loginConsoleUser('coach', 'coach-password', 'coach-web');
    f.advance(61000);
    await Promise.all([
      f.browser.resolve('coach-web', browser.token, true),
      f.auth.refreshConsoleUser(legacy.token.refresh_token, 'coach-web'),
      f.accounts.updateUser(f.root, 10, { password: 'after-race' })
    ]);
    expect(await f.browser.resolve('coach-web', browser.token, true)).toEqual({ error: 'SESSION_EXPIRED' });
    expect((await f.admin.query('SELECT * FROM auth_sessions WHERE user_id = 10')).rows).toEqual([]);
    expect(await f.auth.loginConsoleUser('coach', 'after-race', 'coach-web')).toHaveProperty('token');
  }));

  it('never elevates a named legacy admin after demotion; concurrent admin changes leave one admin', async () => database(async f => {
    const second = await f.accounts.createConsoleUser(f.root, { username: 'zhiyou', password: 'second-password', role: 'superadmin' });
    const secondActor = await f.actor(f.auth, 'zhiyou', 'second-password');
    const changes = await Promise.allSettled([
      f.accounts.updateUser(f.root, second.id, { role: 'editor' }),
      f.accounts.updateUser(secondActor, 1, { role: 'editor' })
    ]);
    expect(changes.filter(c => c.status === 'fulfilled')).toHaveLength(1);
    expect((await f.admin.query("SELECT COUNT(*) AS n FROM users WHERE role = 'superadmin'")).rows[0].n).toBe('1');
    const named = (await f.admin.query('SELECT role FROM users WHERE id = $1', [second.id])).rows[0];
    if (named.role === 'editor') {
      const demoted = await f.actor(f.auth, 'zhiyou', 'second-password');
      await expect(f.accounts.listUsers(demoted)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    } else {
      const stillAdmin = await f.actor(f.auth, 'zhiyou', 'second-password');
      const third = await f.accounts.createConsoleUser(stillAdmin, { username: 'third-admin', password: 'third', role: 'superadmin' });
      await f.accounts.updateUser(stillAdmin, second.id, { role: 'editor' });
      await expect(f.accounts.listUsers(await f.actor(f.auth, 'zhiyou', 'second-password'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(third.role).toBe('superadmin');
    }
  }));

  it('upgrades the first PG auth DDL without losing credentials, tokens or protected fields', async () => database(async f => {
    await f.admin.query(`DROP TABLE user_venue_grants, platform_event_deliveries, platform_domain_events, platform_venue_versions, platform_namespace_owners, venues;
      ALTER TABLE users DROP COLUMN user_type, DROP COLUMN create_time;
      ALTER TABLE platform_legacy_fields DROP CONSTRAINT platform_legacy_fields_record_id_check;
      ALTER TABLE platform_legacy_fields ALTER COLUMN record_id TYPE BIGINT USING record_id::bigint;
      ALTER TABLE platform_legacy_fields ADD CHECK (record_id > 0);
      ALTER TABLE platform_legacy_fields DROP CONSTRAINT platform_legacy_fields_entity_type_check;
      ALTER TABLE platform_legacy_fields ADD CHECK (entity_type IN ('users','authSessions'))`);
    await f.admin.query("INSERT INTO users (id, username, role, venue_id) VALUES (42, 'migrated', 'editor', '')");
    await f.admin.query('INSERT INTO user_credentials (user_id, password_digest) VALUES (42, $1)', [passwordDigest('old')]);
    await f.admin.query("INSERT INTO auth_sessions (id, kind, client, user_id, access_token, refresh_token, token_type, created_at_ms, expires_at_ms, refresh_expires_at_ms) VALUES (42, 'bearer', 'editor-web', 42, 'old-access', 'old-refresh', 'Bearer', $1, $2, $3)", [f.now(), f.now() + 10000, f.now() + 20000]);
    const envelope = f.codec.seal({ entity: 'users', id: 42, field: 'userType' }, 'CONSOLE');
    await f.admin.query("INSERT INTO platform_legacy_fields VALUES ('users', 42, 'userType', $1::jsonb)", [JSON.stringify(envelope)]);
    await f.admin.query(await readFile(new URL('../src/services/platform-auth/migrations/002-platform-accounts.sql', import.meta.url), 'utf8'));
    await f.admin.query(await readFile(new URL('../src/services/platform-auth/migrations/003-platform-lifecycle.sql', import.meta.url), 'utf8'));
    expect((await f.admin.query('SELECT password_digest FROM user_credentials')).rows[0].password_digest).toBe(passwordDigest('old'));
    expect((await f.admin.query('SELECT access_token FROM auth_sessions')).rows[0].access_token).toBe('old-access');
    expect(await f.importer.readPreservedFields('users', 42)).toEqual({ userType: 'CONSOLE' });
    expect(await f.importer.restoreAccountMetadata()).toEqual({ users: 1 });
    expect((await f.admin.query('SELECT user_type FROM users')).rows[0].user_type).toBe('CONSOLE');
    expect((await f.admin.query('SELECT envelope FROM platform_legacy_fields')).rows[0].envelope).toEqual(envelope);
  }, false));
});
