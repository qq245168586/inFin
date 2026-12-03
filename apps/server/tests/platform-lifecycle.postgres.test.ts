import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { Client } from 'pg';
import { it, expect } from 'vitest';
import { createPgUnitOfWork } from '../src/data/postgres/index.js';
import { createOwnerServer } from '../src/services/service-runtime/host.js';
import { InternalRpcClient, requireInternalCredential } from '../src/services/service-runtime/internal.js';
import { PostgresPlatformLifecycleOutbox, PostgresVenueRepository } from '../src/services/platform-auth/postgres-venues.js';
import { PostgresPlatformLifecycleDispatcher } from '../src/services/platform-auth/lifecycle.js';
import { PostgresConsoleAuthAdapter } from '../src/services/platform-auth/postgres-console-auth.js';
import { PostgresVenueProfileAdapter } from '../src/services/platform-auth/postgres-venues.js';
import { AesGcmProtectedFields } from '../src/services/platform-auth/protected-fields.js';
import { PostgresLegacySessionImporter } from '../src/services/platform-auth/postgres-legacy-import.js';
import { passwordDigest } from '../src/services/platform-auth/shared.js';
import { createRemoteCoachVenueProfile } from '../src/services/platform-auth/dependency-rpc.js';
import { CoachPlatformLifecycle, createCoachPlatformLifecycleHandler } from '../src/services/coach-control/platform-lifecycle.js';
import { CoachInternalReads, createCoachInternalHandler } from '../src/services/coach-control/http-internal.js';
import { DeviceVenueLifecycle, createDeviceVenueLifecycleHandler } from '../src/services/device-registry/venue-lifecycle.js';
import { DeviceCredentialProtection } from '../src/services/device-registry/model.js';
import { PostgresDeviceImporter } from '../src/services/device-registry/import.js';

async function fixture(work: (f: any) => Promise<void>) {
  const env = process.env;
  if (!env.INFINI_POSTGRES_HOST || env.INFINI_POSTGRES_TEST_ALLOW_CREATE !== '1' || !env.INFINI_POSTGRES_PORT || !env.INFINI_POSTGRES_USER || env.INFINI_POSTGRES_PASSWORD === undefined) throw new Error('Explicit real PostgreSQL test configuration required; no skip');
  const base = { host: env.INFINI_POSTGRES_HOST, port: Number(env.INFINI_POSTGRES_PORT), user: env.INFINI_POSTGRES_USER, password: env.INFINI_POSTGRES_PASSWORD, connectionTimeoutMillis: 5000 };
  const control = new Client({ ...base, database: env.INFINI_POSTGRES_DATABASE || 'postgres' }); await control.connect();
  const suffix = randomBytes(7).toString('hex'), token = randomBytes(32).toString('hex');
  const databases: string[] = [], roles: string[] = [], admins: Client[] = [], units: any[] = [], servers: any[] = [], dispatchers: PostgresPlatformLifecycleDispatcher[] = [];
  const sql: Record<string, Client> = {}, uow: Record<string, any> = {};
  const ddl: Record<string, string[]> = { platform: ['platform-auth/schema.sql'], coach: ['outbox/001-outbox.sql','coach-control/001-coach-control.sql','coach-control/004-platform-lifecycle.sql'], device: ['device-registry/schema.sql'] };
  try {
    for (const owner of ['platform','coach','device']) {
      const name = `infini_rehearsal_lifecycle_${suffix}_${owner}`, role = `infini_lifecycle_${suffix}_${owner}`, password = randomBytes(32).toString('hex');
      await control.query(`CREATE DATABASE "${name}"`); databases.push(name);
      await control.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE`); roles.push(role);
      const admin = new Client({ ...base, database: name }); await admin.connect(); admins.push(admin); sql[owner] = admin;
      for (const file of ddl[owner]) await admin.query(await readFile(new URL(`../src/services/${file}`, import.meta.url), 'utf8'));
      await admin.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
      await admin.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
      await admin.query(`GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
      uow[owner] = createPgUnitOfWork({ ...base, database: name, user: role, password, allowInsecureLoopback: true }); units.push(uow[owner]);
    }
    const key = randomBytes(32), protection = new AesGcmProtectedFields(key, 'lifecycle-test'), password = randomBytes(24).toString('hex');
    await new PostgresLegacySessionImporter(uow.platform, protection).importSnapshot({ users: [{ id: 1, username: 'lifecycle-admin', role: 'superadmin', userType: 'CONSOLE', passwordDigest: passwordDigest(password), allowedClients: ['editor-web'] }], venues: [], authSessions: [] });
    const auth = new PostgresConsoleAuthAdapter(uow.platform, new PostgresVenueProfileAdapter(), protection);
    const login: any = await auth.loginConsoleUser('lifecycle-admin', password);
    const actor = { accessToken: login.token.access_token };
    const coach = new CoachPlatformLifecycle(uow.coach), device = new DeviceVenueLifecycle(uow.device);
    const controlState = { unavailable: false, loseReply: false };
    const start = async (owner: 'coach'|'device') => {
      const authorize = (req: any) => requireInternalCredential(req, token);
      const actual = owner === 'coach' ? createCoachPlatformLifecycleHandler(coach, authorize) : createDeviceVenueLifecycleHandler(device, authorize);
      const server = createOwnerServer({ name: owner, internalToken: token, publicOrigin: 'http://127.0.0.1', readiness: async () => {},
        handlers: [async (req, res, url) => {
          if (owner === 'device' && url.pathname.endsWith('/platform-lifecycle')) {
            if (controlState.unavailable) { res.writeHead(503); res.end('{}'); return true; }
            if (controlState.loseReply) {
              controlState.loseReply = false;
              const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
              await device.apply(JSON.parse(Buffer.concat(chunks).toString('utf8'))); res.destroy(); return true;
            }
          }
          return actual(req, res, url);
        }, ...(owner === 'coach' ? [createCoachInternalHandler(new CoachInternalReads(uow.coach), authorize)] : [])] });
      servers.push(server); server.listen(0, '127.0.0.1'); await once(server, 'listening');
      return `http://127.0.0.1:${(server.address() as any).port}`;
    };
    const coachRpc = new InternalRpcClient({ origin: await start('coach'), token, timeoutMs: 500 });
    const deviceOrigin = await start('device');
    const deviceRpc = new InternalRpcClient({ origin: deviceOrigin, token, timeoutMs: 500 });
    const dispatcher = () => { const d = new PostgresPlatformLifecycleDispatcher(uow.platform, { coach: coachRpc, device: deviceRpc }); dispatchers.push(d); return d; };
    const venues = new PostgresVenueRepository(uow.platform, createRemoteCoachVenueProfile(coachRpc), new PostgresPlatformLifecycleOutbox());
    const retryNow = () => sql.platform.query('UPDATE platform_event_deliveries SET next_attempt_at=clock_timestamp(),lease_until=clock_timestamp()-interval \'1 second\' WHERE state<>\'delivered\'');
    await work({ sql, uow, actor, venues, dispatcher, retryNow, controlState, deviceOrigin, coachRpc, deviceRpc, key });
  } finally {
    try { await Promise.all(dispatchers.map(d => d.close())); await Promise.all(servers.map(s => new Promise<void>(resolve => { s.close(() => resolve()); s.closeAllConnections(); }))); }
    finally { try { await Promise.all(units.map(u => u.close())); await Promise.all(admins.map(c => c.end())); }
      finally { try { for (const db of databases) await control.query(`DROP DATABASE "${db}"`); for (const role of roles) await control.query(`DROP ROLE "${role}"`); } finally { await control.end(); } } }
  }
}

it('real independent databases/HTTP: commit then create, retry lost ACK, ordered rename/delete, durable inboxes', async () => fixture(async f => {
  const venue = await f.venues.createVenue(f.actor, { name: 'Lifecycle', namespace: 'lifecycle-old' });
  expect((await f.sql.coach.query('SELECT count(*) FROM coach_venues')).rows[0].count).toBe('0');
  const d = f.dispatcher(); f.controlState.loseReply = true;
  await expect(d.complete(venue.lifecycle.eventId)).rejects.toMatchObject({ code: 'LIFECYCLE_PENDING' });
  expect((await d.read(venue.lifecycle.eventId)).status).toBe('pending');
  expect((await f.sql.device.query('SELECT count(*) FROM device_venue_lifecycle_receipts')).rows[0].count).toBe('1');
  await d.close(); await f.retryNow();
  const restarted = f.dispatcher(); await restarted.complete(venue.lifecycle.eventId);
  expect((await f.sql.coach.query('SELECT count(*) FROM coach_platform_receipts')).rows[0].count).toBe('1');
  expect((await f.sql.device.query('SELECT count(*) FROM device_venue_lifecycle_receipts')).rows[0].count).toBe('1');
  const capability = Symbol('explicit-test-import');
  await new PostgresDeviceImporter(f.uow.device, { authorize: async (actor, action) => actor === capability && action === 'import' }, new DeviceCredentialProtection(f.key, 'lifecycle-device'))
    .importSnapshot(capability, [{ id: 71, deviceId: 'lifecycle-tv', tvScreenID: 'original-tv-id', accountNamespace: 'lifecycle-old', screenNumber: 1, pairToken: randomBytes(24).toString('hex') }]);
  const name = await f.venues.updateVenue(f.actor, venue.id, { name: 'Renamed only' });
  await restarted.complete(name.lifecycle.eventId);
  expect((await f.sql.device.query('SELECT account_namespace FROM device_screens')).rows[0].account_namespace).toBe('lifecycle-old');
  f.controlState.unavailable = true;
  const moved = await f.venues.updateVenue(f.actor, venue.id, { accountNamespace: 'lifecycle-new' });
  await expect(restarted.complete(moved.lifecycle.eventId)).rejects.toMatchObject({ code: 'LIFECYCLE_PENDING' });
  const deleted = await f.venues.deleteVenue(f.actor, venue.id);
  await expect(restarted.complete(deleted.lifecycle.eventId)).rejects.toMatchObject({ code: 'LIFECYCLE_PENDING' });
  expect((await f.sql.device.query('SELECT revision::text FROM device_venue_lifecycle_state')).rows[0].revision).toBe('2');
  f.controlState.unavailable = false; await f.retryNow();
  await restarted.complete(moved.lifecycle.eventId); await f.retryNow(); await restarted.complete(deleted.lifecycle.eventId);
  const screen = (await f.sql.device.query('SELECT s.*,c.revoked FROM device_screens s JOIN device_pair_credentials c ON s.id=c.screen_id')).rows[0];
  expect(screen).toMatchObject({ id: '71', legacy_tv_screen_id: 'original-tv-id', account_namespace: '', revoked: true });
  expect((await f.sql.coach.query('SELECT deleted,platform_revision::text FROM coach_venues')).rows[0]).toEqual({ deleted: true, platform_revision: '4' });
  expect((await f.sql.device.query('SELECT deleted,revision::text FROM device_venue_lifecycle_state')).rows[0]).toEqual({ deleted: true, revision: '4' });
  expect((await f.sql.platform.query('SELECT count(*) FROM platform_domain_events WHERE delivered_at IS NULL')).rows[0].count).toBe('0');
  await expect(f.venues.createVenue(f.actor, { name: 'Other tenant', namespace: 'lifecycle-old' })).rejects.toMatchObject({ code: 'NAMESPACE_RETIRED' });
  const oldEvent = (await f.sql.platform.query('SELECT payload FROM platform_domain_events ORDER BY id LIMIT 1')).rows[0].payload;
  await f.deviceRpc.call('/internal/device/platform-lifecycle', oldEvent);
  expect((await f.sql.device.query('SELECT deleted FROM device_venue_lifecycle_state')).rows[0].deleted).toBe(true);
  const unauth = await fetch(`${f.deviceOrigin}/internal/device/platform-lifecycle`, { method: 'POST', body: JSON.stringify(oldEvent) }); expect(unauth.status).toBe(403);
}));

it('real PG: leases fence concurrent dispatchers, poisoned ACK never settles, rollback leaves no event/version gap', async () => fixture(async f => {
  const broken = new PostgresVenueRepository(f.uow.platform, { readVenuePackages: async () => { throw new Error('Not allowed inside mutation'); } }, { record: async () => { throw new Error('rollback'); } });
  await expect(broken.createVenue(f.actor, { name: 'Rolled back', namespace: 'rollback' })).rejects.toThrow('rollback');
  expect((await f.sql.platform.query('SELECT count(*) FROM platform_domain_events')).rows[0].count).toBe('0');
  const venue = await f.venues.createVenue(f.actor, { name: 'Once', namespace: 'once' });
  expect(venue.lifecycle.revision).toBe('1');
  const d1 = f.dispatcher(), d2 = f.dispatcher();
  await Promise.all([d1.dispatch(), d2.dispatch()]);
  expect((await d1.read(venue.lifecycle.eventId)).status).toBe('delivered');
  expect((await f.sql.device.query('SELECT count(*) FROM device_venue_lifecycle_receipts')).rows[0].count).toBe('1');
  const next = await f.venues.updateVenue(f.actor, venue.id, { name: 'Wrong acknowledgement' });
  const poisoned = new PostgresPlatformLifecycleDispatcher(f.uow.platform, { coach: { call: async () => ({ eventId: randomUUID(), revision: '2', status: 'applied' }) as any }, device: f.deviceRpc });
  try {
    await expect(poisoned.complete(next.lifecycle.eventId)).rejects.toMatchObject({ code: 'LIFECYCLE_PENDING' });
    expect((await f.sql.platform.query('SELECT delivered_at FROM platform_domain_events WHERE event_key=$1', [next.lifecycle.eventId])).rows[0].delivered_at).toBeNull();
  } finally { await poisoned.close(); }
  await f.retryNow(); await d1.complete(next.lifecycle.eventId);
}));
