import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { OWNERS, SOURCE_COLLECTIONS, buildManifest, initializeTargetSchemas, importSnapshot, verifyImportedSnapshot, backfillImportedReferences, loadDomainAdapters } from './postgres-import.mjs';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('../../apps/server/package.json', import.meta.url));
const { Client } = require('pg');
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cutoff = Date.parse('2026-01-01T00:00:00Z');

// Synthetic only. No storage directory, production snapshot, static password or token.
export function migrationFixture() {
  const password = randomBytes(20).toString('hex'), token = () => randomBytes(32).toString('hex');
  const snapshot = Object.fromEntries(SOURCE_COLLECTIONS.map(k => [k, []]));
  snapshot.venues = [{ id: 'fixture-venue', name: 'Fixture', accountNamespace: 'fixture', coursePackageIds: [7], activeCoursePackageId: 7,
    themeConfig: { accent: 'green' }, privateUnknown: { x: [null, false, ''] } }];
  snapshot.users = [{ id: 19, username: 'fixture-admin', role: 'superadmin', venueId: 'fixture-venue', passwordDigest: createHash('md5').update(password).digest('hex'),
    passwordPlain: password, allowedClients: ['course-web', 'coach-web'], coursePackageIds: [7], arbitrary: { nested: ['unmodified', null] } }];
  const session = { id: 31, userId: 19, client: 'course-web', accessToken: token(), refreshToken: token(), tokenType: 'Bearer',
    createTime: '2025-01-01T00:00:00Z', expiresAt: '2099-01-02T00:00:00Z', refreshExpiresAt: '2099-01-15T00:00:00Z', extra: { a: 1 } };
  const browserToken = token();
  snapshot.authSessions = [session, { ...session, id: 32, kind: 'browser', browserClient: 'admin-web', browserId: randomBytes(16).toString('hex'),
    browserTokenHash: createHash('sha256').update(browserToken).digest('hex'), accessToken: token(), refreshToken: token() }];
  snapshot.coursePackages = [{ id: 7, name: 'Package', courseIds: [11], extraPackage: { x: [1, null] } }];
  snapshot.actionTypes = [{ id: 2, name: 'Type', coursePackageIds: [7], extraType: true }];
  snapshot.lessonTypes = [{ id: 3, name: 'Lesson', coursePackageIds: [7], extraLesson: null }];
  snapshot.actions = [{ id: 4, name: 'Action', typeIds: [2], coursePackageIds: [7], media: { url: '/fixture.mp4' }, extraAction: [1, 2] }];
  snapshot.courses = [{ id: 11, name: 'Course', coursePackageId: 7, typeIds: [3], version: 'v1', script: {}, extraCourse: { a: 'b' } }];
  snapshot.templates = [{ id: 13, name: 'Template', typeIds: [3], coursePackageIds: [7], script: {}, extraTemplate: false }];
  snapshot.schedules = [{ id: 17, courseId: 11, coursePackageId: 7, courseName: 'Course', version: 'v1', beginTime: '2025-01-01T00:00:00Z', duration: 30, extraSchedule: null }];
  snapshot.playbackSessions = [{ id: 'playback-fixture', accountNamespace: 'fixture', scheduleId: '17', courseId: 11, duration: 30,
    expectedDurationMs: 1800000, bundleChecksum: '', state: 'ENDED', version: 1, courseName: 'Course', scheduledStartAtMs: 1,
    serverStartAtMs: 1, pausedAccumulatedMs: 0, pausedAtMs: 0, endedAtMs: 2, terminatedAtMs: 0, createdBy: '', createdAtMs: 1,
    updatedAtMs: 2, startDelayMs: 0, createTime: '2025-01-01T00:00:00Z', updateTime: '2025-01-01T00:30:00Z',
    endTime: '2025-01-01T00:30:00Z', lastCommandId: '', metadata: {}, commandLog: [], privateLegacy: { x: [1, null] } }];
  snapshot.tvScreens = [{ id: 23, deviceId: 'fixture-device', tvScreenID: 'legacy-tv', accountNamespace: 'fixture', screenNumber: 1,
    pairToken: token(), pairUpdatedAt: '2025-01-01T00:00:00Z', lastSeenAt: '2025-01-01T00:00:00Z', extraDevice: { x: 1 } }];
  snapshot.media = [{ id: 29, filename: 'fixture.mp4', url: '/fixture.mp4', sizeBytes: 123, extraMedia: null }];
  snapshot.appPackages = [{ id: 37, filename: 'fixture.apk', version: '1', platform: 'android', extraPackage: [false, null] }];
  return { snapshot, password, browserToken };
}

async function isolated(work) {
  const e = process.env;
  assert.ok(e.INFINI_POSTGRES_HOST, 'Real PostgreSQL suite requires explicit HOST; never skip');
  assert.equal(e.INFINI_POSTGRES_TEST_ALLOW_CREATE, '1');
  assert.ok(e.INFINI_POSTGRES_PORT && e.INFINI_POSTGRES_USER && e.INFINI_POSTGRES_PASSWORD !== undefined);
  const config = { host: e.INFINI_POSTGRES_HOST, port: Number(e.INFINI_POSTGRES_PORT), user: e.INFINI_POSTGRES_USER, password: e.INFINI_POSTGRES_PASSWORD, connectionTimeoutMillis: 5000 };
  const admin = new Client({ ...config, database: e.INFINI_POSTGRES_DATABASE || 'postgres' }); await admin.connect();
  const id = randomBytes(9).toString('hex'), database = `infini_rehearsal_import_${id}`, role = `infini_rehearsal_import_role_${id}`;
  const password = randomBytes(32).toString('hex');
  const clients = []; let dbCreated = false, roleCreated = false;
  try {
    await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`); roleCreated = true;
    await admin.query(`CREATE DATABASE "${database}" OWNER "${role}"`); dbCreated = true;
    const connect = async () => { const c = new Client({ ...config, database, user: role, password }); await c.connect(); clients.push(c); return c; };
    const client = await connect();
    assert.equal((await client.query('SELECT rolsuper OR rolcreatedb OR rolcreaterole AS privileged FROM pg_roles WHERE rolname=current_user')).rows[0].privileged, false);
    const targets = Object.fromEntries(OWNERS.map(owner => [owner, `import_${owner}`]));
    await initializeTargetSchemas(client, targets, { confirmCreate: true });
    const key = randomBytes(32), keyId = 'isolated-fixture';
    const adapters = await loadDomainAdapters({ key, keyId });
    const run = (snapshot, extras = {}) => importSnapshot({ client, targets, snapshot, expectedSourceSha256: sha(snapshot), key, keyId, mode: 'empty-only', cutoff, adapters, ...extras });
    await work({ client, connect, targets, key, keyId, adapters, run });
  } finally {
    try { for (const client of clients) await client.end(); }
    finally { try { if (dbCreated) await admin.query(`DROP DATABASE "${database}"`); }
      finally { try { if (roleCreated) await admin.query(`DROP ROLE "${role}"`); } finally { await admin.end(); } } }
  }
}

test('manifest enumerates all fourteen collections/five owners without disclosing credentials', () => {
  const { snapshot, password } = migrationFixture();
  const report = buildManifest(snapshot, { cutoff });
  assert.equal(report.audit.eligible, true); assert.equal(report.productionEligible, false); assert.equal(report.autoCutover, false);
  assert.deepEqual(report.importOrder, OWNERS); assert.equal(report.collectionOrder.length, 14);
  assert.equal(JSON.stringify(report).includes(password), false);
  assert.equal(JSON.stringify(report).includes(snapshot.authSessions[0].accessToken), false);
  assert.throws(() => buildManifest({ ...snapshot, surprise: [] }), /FOURTEEN/);
  assert.throws(() => buildManifest({ ...snapshot, users: undefined }), /INVALID_SOURCE/);
  const orphan = structuredClone(snapshot); orphan.schedules[0].courseId = 12345;
  assert.equal(buildManifest(orphan, { cutoff }).audit.eligible, false);
});

test('explicit mode, digest and target guards reject before any database operation', async () => {
  const { snapshot } = migrationFixture(); const client = { query: async () => assert.fail('No SQL is permitted') };
  const targets = Object.fromEntries(OWNERS.map(owner => [owner, `import_${owner}`]));
  await assert.rejects(initializeTargetSchemas(client, targets), /EXPLICIT_SCHEMA_CREATE/);
  await assert.rejects(importSnapshot({ client, targets, snapshot }), /EXPLICIT_EMPTY_ONLY/);
  await assert.rejects(importSnapshot({ client, targets, snapshot, mode: 'empty-only', expectedSourceSha256: 'wrong' }), /SOURCE_DIGEST/);
  await assert.rejects(importSnapshot({ client, targets: { ...targets, platform: 'public' }, snapshot, mode: 'empty-only' }), /INVALID_TARGET_SCHEMA/);
});

test('real PG17: exact reviewed terminal mismatch archives unchanged fields, restart and corruption check', async () => isolated(async f => {
  const { snapshot } = migrationFixture();
  snapshot.courses.push({ ...snapshot.courses[0], id: 12, name: 'Later schedule course' });
  snapshot.coursePackages[0].courseIds.push(12);
  snapshot.schedules[0].courseId = 12;
  const session = snapshot.playbackSessions[0];
  session.createdAtMs = session.serverStartAtMs = Date.parse(session.createTime);
  session.endedAtMs = session.updatedAtMs = Date.parse(session.endTime);
  const before = JSON.stringify(snapshot);
  const approval = { kind: 'mismatch.playbackSessions.courseId', sourceId: session.id,
    sourceRecordSha256: sha(session), sessionCourseId: 11, scheduleId: session.scheduleId, scheduleCourseId: 12,
    approvedBy: 'synthetic-reviewer', reason: 'Synthetic fixture: preserve original terminal snapshot, no reference rewrite' };
  const exceptionManifest = { schemaVersion: 1, purpose: 'offline-rehearsal', snapshotSha256: sha(snapshot), cutoff: new Date(cutoff).toISOString(), approvals: [approval] };
  await assert.rejects(f.run(snapshot, { historyPolicy: 'terminal-snapshot-v1' }), e => e.code === 'SOURCE_AUDIT_REJECTED');
  assert.equal((await f.client.query('SELECT count(*) FROM import_coach.coach_sessions')).rows[0].count, '0');
  const report = await f.run(snapshot, { historyPolicy: 'terminal-snapshot-v1', exceptionManifest });
  assert.equal(report.historyPreservation.archivedRecords, 1);
  assert.equal(JSON.stringify(snapshot), before);
  assert.equal((await f.client.query('SELECT count(*) FROM import_coach.coach_sessions')).rows[0].count, '0');
  const archived = (await f.client.query('SELECT * FROM import_coach.migration_playback_history')).rows[0];
  assert.equal(archived.source_id, session.id); assert.equal(archived.source_record_sha256, sha(session));
  assert.deepEqual(archived.reason_codes, ['mismatch.playbackSessions.courseId']);
  assert.equal(archived.preservation_policy, 'terminal-snapshot-v1');
  const restarted = await f.connect();
  await verifyImportedSnapshot({ client: restarted, targets: f.targets, snapshot, key: f.key, keyId: f.keyId });
  await restarted.query("UPDATE import_coach.migration_playback_history SET reason_codes='[]'");
  await assert.rejects(verifyImportedSnapshot({ client: restarted, targets: f.targets, snapshot, key: f.key, keyId: f.keyId }), /HISTORICAL_PLAYBACK_HEADER_MISMATCH/);
}));

test('real PG17: reviewed active mismatch is rejected, and late SQL failure rolls approved archive back', async () => isolated(async f => {
  const { snapshot } = migrationFixture();
  snapshot.courses.push({ ...snapshot.courses[0], id: 12 }); snapshot.coursePackages[0].courseIds.push(12); snapshot.schedules[0].courseId = 12;
  const session = snapshot.playbackSessions[0]; session.state = 'RUNNING';
  const options = () => ({ historyPolicy: 'terminal-snapshot-v1', exceptionManifest: { schemaVersion: 1, purpose: 'offline-rehearsal', snapshotSha256: sha(snapshot), cutoff: new Date(cutoff).toISOString(), approvals: [{
    kind: 'mismatch.playbackSessions.courseId', sourceId: session.id, sourceRecordSha256: sha(session), sessionCourseId: session.courseId,
    scheduleId: session.scheduleId, scheduleCourseId: 12, approvedBy: 'synthetic-reviewer', reason: 'Synthetic fixture authorization'
  }] } });
  await assert.rejects(f.run(snapshot, options()), e => e.code === 'SOURCE_AUDIT_REJECTED');
  session.state = 'TERMINATED'; session.endedAtMs = 0; session.terminatedAtMs = session.updatedAtMs = Date.parse(session.endTime);
  session.createdAtMs = session.serverStartAtMs = Date.parse(session.createTime);
  const adapters = { ...f.adapters, asset: { ...f.adapters.asset, async import(args) {
    await f.adapters.asset.import(args); await args.tx.query('SELECT * FROM deliberately_missing_history_test_table');
  } } };
  await assert.rejects(f.run(snapshot, { ...options(), adapters }), e => e.report.rollback === 'completed');
  assert.equal((await f.client.query('SELECT count(*) FROM import_coach.migration_playback_history')).rows[0].count, '0');
  assert.equal((await f.client.query('SELECT count(*) FROM import_platform.users')).rows[0].count, '0');
  await f.run(snapshot, options());
}));

test('real PG17: empty snapshot still records receipt and cannot be imported twice', async () => isolated(async f => {
  const snapshot = Object.fromEntries(SOURCE_COLLECTIONS.map(k => [k, []]));
  assert.equal((await f.run(snapshot)).committed, true);
  await assert.rejects(f.run(snapshot), e => e.code === 'TARGET_NOT_EMPTY');
  await verifyImportedSnapshot({ client: f.client, targets: f.targets, snapshot, key: f.key, keyId: f.keyId });
}));

test('real PG17: unrelated preexisting owner rows are never overwritten or removed', async () => isolated(async f => {
  const { snapshot } = migrationFixture();
  await f.client.query("INSERT INTO import_platform.users(id,username,role) VALUES(8123,'preexisting','editor')");
  await assert.rejects(f.run(snapshot), e => e.code === 'TARGET_NOT_EMPTY');
  assert.equal((await f.client.query('SELECT id FROM import_platform.users')).rows[0].id, '8123');
  assert.equal((await f.client.query('SELECT count(*) FROM import_course.courses')).rows[0].count, '0');
}));

test('real PG17: all owner importers, every source field, restart old tokens, repeat denied', async () => isolated(async f => {
  const { snapshot, password, browserToken } = migrationFixture();
  const report = await f.run(snapshot);
  assert.equal(report.committed, true);
  for (const owner of OWNERS) assert.equal(report.domains[owner].readback, 'all-source-fields-verified');
  await assert.rejects(f.run(snapshot), e => e.code === 'TARGET_NOT_EMPTY' && e.report.rollback === 'completed');
  const restarted = await f.connect();
  const verified = await verifyImportedSnapshot({ client: restarted, targets: f.targets, snapshot, key: f.key, keyId: f.keyId });
  assert.equal(verified.fullFieldReadback, true); assert.equal(verified.collections, 14);
  assert.equal(JSON.stringify(verified).includes(password), false);
  const auth = (await restarted.query('SELECT access_token,browser_token_hash FROM import_platform.auth_sessions ORDER BY id')).rows;
  assert.equal(auth[0].access_token, snapshot.authSessions[0].accessToken);
  assert.equal(auth[1].browser_token_hash, snapshot.authSessions[1].browserTokenHash);
  assert.equal((await restarted.query('SELECT password_digest FROM import_platform.user_credentials')).rows[0].password_digest, snapshot.users[0].passwordDigest);
  assert.equal((await restarted.query('SELECT count(*) FROM import_coach.coach_sessions')).rows[0].count, '1');
  assert.equal((await restarted.query('SELECT count(*) FROM import_asset.app_packages')).rows[0].count, '1');
  assert.equal((await restarted.query('SELECT count(*) FROM import_course.course_schedules')).rows[0].count, '1');
  assert.equal((await restarted.query('SELECT count(*) FROM import_device.device_screens')).rows[0].count, '1');
  const { tsImport } = await import(pathToFileURL(require.resolve('tsx/esm/api')).href);
  const platform = await tsImport(new URL('../../apps/server/src/services/platform-auth/index.ts', import.meta.url).href, import.meta.url);
  await restarted.query('BEGIN');
  try {
    await restarted.query('SET LOCAL search_path TO import_platform, pg_catalog');
    const uow = { transaction: work => work({ query: (text, values) => restarted.query(text, values) }) };
    const profile = new platform.PostgresVenueProfileAdapter();
    const consoleAuth = new platform.PostgresConsoleAuthAdapter(uow, profile, new platform.AesGcmProtectedFields(f.key, f.keyId));
    assert.equal((await consoleAuth.getUserByAccessToken(snapshot.authSessions[0].accessToken)).id, 19);
    assert.equal(await consoleAuth.getUserByAccessToken(snapshot.authSessions[1].accessToken, { browserClient: 'coach-web' }), null);
    assert.equal((await consoleAuth.getUserByAccessToken(snapshot.authSessions[1].accessToken, { browserClient: 'admin-web' })).id, 19);
    const browser = new platform.PostgresBrowserSessionAdapter(uow, profile);
    assert.equal((await browser.resolve('admin-web', browserToken)).data.id, 19);
    assert.equal((await browser.login('admin-web', 'fixture-admin', password)).data.id, 19);
  } finally { await restarted.query('ROLLBACK'); }
  await restarted.query("DELETE FROM import_platform.user_package_grants");
  await assert.rejects(verifyImportedSnapshot({ client: restarted, targets: f.targets, snapshot, key: f.key, keyId: f.keyId }), /PLATFORM_RUNTIME_GRANTS_MISMATCH/);
}));

test('real PG17: late owner SQL error rolls back all five domains, no secret error detail', async () => isolated(async f => {
  const { snapshot, password } = migrationFixture();
  const adapters = { ...f.adapters, asset: { ...f.adapters.asset, async import(args) {
    await f.adapters.asset.import(args);
    await args.tx.query('INSERT INTO table_that_does_not_exist VALUES($1)', [password]);
  } } };
  await assert.rejects(f.run(snapshot, { adapters }), e => e.report.rollback === 'completed' && e.code === 'IMPORT_OR_READBACK_FAILED' && !JSON.stringify(e.report).includes(password));
  for (const [owner, table] of Object.entries({ platform: 'users', course: 'courses', coach: 'coach_sessions', device: 'device_screens', asset: 'media_assets' })) {
    assert.equal((await f.client.query(`SELECT count(*) FROM "${f.targets[owner]}".${table}`)).rows[0].count, '0');
    assert.equal((await f.client.query(`SELECT count(*) FROM "${f.targets[owner]}".migration_receipt`)).rows[0].count, '0');
  }
  assert.equal((await f.run(snapshot)).committed, true);
}));

test('real PG17: full-field corruption fails readback, credentials are not only archived', async () => isolated(async f => {
  const { snapshot } = migrationFixture();
  const adapters = { ...f.adapters, platform: { ...f.adapters.platform, async import(args) {
    await f.adapters.platform.import(args); await args.tx.query("UPDATE user_credentials SET password_digest='wrong'");
  } } };
  await assert.rejects(f.run(snapshot, { adapters }), e => e.code === 'FULL_FIELD_READBACK_MISMATCH' && e.report.rollback === 'completed');
  assert.equal((await f.client.query('SELECT count(*) FROM import_platform.users')).rows[0].count, '0');
}));

test('real PG17: runtime expiry corruption cannot hide behind preserved original timestamps', async () => isolated(async f => {
  const { snapshot } = migrationFixture();
  const adapters = { ...f.adapters, platform: { ...f.adapters.platform, async import(args) {
    await f.adapters.platform.import(args); await args.tx.query('UPDATE auth_sessions SET expires_at_ms=0');
  } } };
  await assert.rejects(f.run(snapshot, { adapters }), e => e.code === 'PLATFORM_RUNTIME_SESSION_MISMATCH' && e.report.rollback === 'completed');
}));

test('real PG17: missing legacy client remains NULL through import/readback and cannot hide an editor coercion', async () => isolated(async f => {
  const { snapshot } = migrationFixture(); delete snapshot.authSessions[0].client;
  await f.run(snapshot);
  assert.equal((await f.client.query("SELECT client FROM import_platform.auth_sessions WHERE kind='bearer'")).rows[0].client, null);
  await verifyImportedSnapshot({ client: await f.connect(), targets: f.targets, snapshot, key: f.key, keyId: f.keyId });
  await f.client.query("UPDATE import_platform.auth_sessions SET client='editor-web' WHERE kind='bearer'");
  await assert.rejects(verifyImportedSnapshot({ client: f.client, targets: f.targets, snapshot, key: f.key, keyId: f.keyId }), /PLATFORM_RUNTIME_SESSION_MISMATCH/);
}));

test('real PG17: concurrent import serializes and succeeds exactly once', async () => isolated(async f => {
  const { snapshot } = migrationFixture(); const second = await f.connect();
  const results = await Promise.allSettled([f.run(snapshot), f.run(snapshot, { client: second })]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.code, 'TARGET_NOT_EMPTY');
}));

test('real PG17: explicit phase-two claims protect deletion without changing source fields', async () => isolated(async f => {
  const { snapshot } = migrationFixture(); await f.run(snapshot);
  const options = { client: f.client, targets: f.targets, expectedSourceSha256: sha(snapshot), confirmOffline: true };
  await assert.rejects(backfillImportedReferences({ ...options, confirmOffline: false }), /CONFIRMATION/);
  const result = await backfillImportedReferences(options);
  assert.equal(result.attached, 1); assert.equal(result.verifiedBindings, 1); assert.equal(result.state, 'verified');
  const binding = (await f.client.query('SELECT reservation_operation_id FROM import_coach.coach_bindings')).rows[0];
  const claim = (await f.client.query('SELECT state,owner_id,package_id FROM import_course.course_package_references WHERE operation_id=$1', [binding.reservation_operation_id])).rows[0];
  assert.deepEqual(claim, { state: 'reserved', owner_id: 'fixture-venue', package_id: '7' });
  assert.equal((await backfillImportedReferences(options)).attached, 0);
  const receipt = (await f.client.query('SELECT report FROM import_coach.migration_receipt')).rows[0].report;
  assert.equal(receipt.remainingGates.includes('course-package-reference-reservation-backfill'), false);
  await verifyImportedSnapshot({ client: await f.connect(), targets: f.targets, snapshot, key: f.key, keyId: f.keyId });
}));

test('real PG17: backfill failure never claims to roll back the committed source import', async () => isolated(async f => {
  const { snapshot } = migrationFixture(); await f.run(snapshot);
  await f.client.query('DROP TABLE import_course.course_package_references');
  await assert.rejects(backfillImportedReferences({ client: f.client, targets: f.targets, expectedSourceSha256: sha(snapshot), confirmOffline: true }),
    e => e.code === 'REFERENCE_BACKFILL_INCOMPLETE' && e.report.sourceImportCommitted === true && e.report.automaticRollback === false && e.report.reconciliationRequired === true);
  assert.equal((await f.client.query('SELECT count(*) FROM import_platform.users')).rows[0].count, '1');
  assert.equal((await f.client.query('SELECT reservation_operation_id FROM import_coach.coach_bindings')).rows[0].reservation_operation_id, null);
}));

test('real PG17: unknown coach fields preserved, missing legacy policy blocks rather than guesses', async () => isolated(async f => {
  const { snapshot } = migrationFixture(); delete snapshot.playbackSessions[0].commandLog;
  await assert.rejects(f.run(snapshot), e => e.code === 'COACH_LEGACY_DEFAULT_POLICY_REQUIRED' && e.report.rollback === 'completed');
  assert.equal((await f.client.query('SELECT count(*) FROM import_platform.users')).rows[0].count, '0');
}));

test('real PG17: approved historical references retain IDs and evidence, never create a live course', async () => isolated(async f => {
  const { snapshot } = migrationFixture(); snapshot.schedules.push({ ...snapshot.schedules[0], id: 18, courseId: 999, courseName: 'Archived', version: 'v7' });
  const history = [{ id: 999, name: 'Archived', version: 'v7', script: {}, extra: 'evidence' }];
  const exceptionManifest = { schemaVersion: 1, purpose: 'offline-rehearsal', snapshotSha256: sha(snapshot), cutoff: new Date(cutoff).toISOString(),
    approvals: [{ kind: 'orphan.schedules.courseId', sourceId: 18, approvedBy: 'synthetic-test-reviewer', reason: 'Verified synthetic archive id/name/version' }] };
  const report = await f.run(snapshot, { exceptionManifest, historicalCourses: history });
  assert.equal(report.committed, true);
  assert.equal((await f.client.query('SELECT course_id FROM import_course.course_schedules WHERE id=18')).rows[0].course_id, '999');
  assert.equal((await f.client.query('SELECT count(*) FROM import_course.courses WHERE id=999')).rows[0].count, '0');
  assert.equal((await f.client.query("SELECT count(*) FROM import_course.migration_preserved_fields WHERE collection='historicalCourses'")).rows[0].count, String(Object.keys(history[0]).length));
  await verifyImportedSnapshot({ client: f.client, targets: f.targets, snapshot, historicalCourses: history, key: f.key, keyId: f.keyId });
}));

test('real PG17: approved past orphan playback is lossless encrypted history, not a fabricated venue or live session', async () => isolated(async f => {
  const { snapshot } = migrationFixture();
  const orphan = { ...snapshot.playbackSessions[0], id: 'orphan-fixture', accountNamespace: 'deleted-venue', secretLegacy: randomBytes(24).toString('hex') };
  snapshot.playbackSessions.push(orphan);
  const exceptionManifest = { schemaVersion: 1, purpose: 'offline-rehearsal', snapshotSha256: sha(snapshot), cutoff: new Date(cutoff).toISOString(),
    approvals: [{ kind: 'orphan.playbackSessions.accountNamespace', sourceId: orphan.id, approvedBy: 'synthetic-reviewer', reason: 'Past terminal fixture; venue was deleted' }] };
  await f.run(snapshot, { exceptionManifest });
  const archived = (await f.client.query('SELECT * FROM import_coach.migration_playback_history')).rows;
  assert.equal(archived.length, 1); assert.equal(archived[0].source_id, orphan.id);
  assert.equal((await f.client.query('SELECT count(*) FROM import_coach.coach_sessions')).rows[0].count, '1');
  assert.equal((await f.client.query('SELECT count(*) FROM import_coach.coach_venues')).rows[0].count, '1');
  const protectedRows = (await f.client.query("SELECT envelope FROM import_coach.migration_preserved_fields WHERE collection='orphanPlaybackSessions'")).rows;
  assert.equal(JSON.stringify(protectedRows).includes(orphan.secretLegacy), false);
  await verifyImportedSnapshot({ client: await f.connect(), targets: f.targets, snapshot, key: f.key, keyId: f.keyId });
  orphan.state = 'RUNNING';
  assert.equal(buildManifest(snapshot, { cutoff, exceptionManifest }).audit.eligible, false);
}));
