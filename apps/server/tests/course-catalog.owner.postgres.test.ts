import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { Client } from 'pg';
import { test } from 'vitest';
import { createPgUnitOfWork } from '../src/data/postgres/index.js';
import { createCourseOwner, CoursePackageRepository, DurableCoursePackageReferences, COURSE_PACKAGE_REFERENCE_PATHS, COURSE_READ_RPC } from '../src/services/course-catalog/index.js';
import { InternalRpcClient, requireInternalCredential } from '../src/services/service-runtime/internal.js';
import { CourseContentRepository, type ContentEntity } from '../src/services/course-content/index.js';
import { AssetRegistryRepository } from '../src/services/asset-registry/repository.js';
import { createAssetInternalHandler } from '../src/services/asset-registry/http-internal.js';
import { estimateCoursePlaybackDurationMs } from '../src/services/course-schedules/playback-duration.js';
import { createMockDatabaseState } from './fixtures/mock-db.ts';
import { importStore } from './helpers/store.ts';
import { createOwnerServer } from '../src/services/service-runtime/host.js';
import type { IdentityPort } from '../src/services/service-runtime/identity.js';
import { ScheduleRepository } from '../src/services/course-schedules/index.js';

const enabled = process.env.CI === 'true' || Object.keys(process.env).some(key => key.startsWith('INFINI_POSTGRES_'));
test.skipIf(!enabled)('real course owner: five read RPCs, exact JSON golden hashes, separate asset DB/HTTP and durable references', async context => {
  const suffix = randomBytes(8).toString('hex'), database = `infini_rehearsal_owner_${suffix}`, role = `course_owner_${suffix}`;
  const password = randomBytes(24).toString('hex'), token = randomBytes(32).toString('hex');
  const host = process.env.INFINI_POSTGRES_HOST, port = Number(process.env.INFINI_POSTGRES_PORT);
  assert.ok(host); assert.ok(Number.isInteger(port) && port > 0);
  assert.equal(process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE, '1');
  assert.ok(process.env.INFINI_POSTGRES_USER); assert.notEqual(process.env.INFINI_POSTGRES_PASSWORD, undefined);
  const adminConfig = { host, port, user: process.env.INFINI_POSTGRES_USER, password: process.env.INFINI_POSTGRES_PASSWORD,
    database: process.env.INFINI_POSTGRES_DATABASE || 'postgres' };
  const admin = new Client(adminConfig); await admin.connect();
  const assetDatabase = `${database}_asset`;
  let ddl: Client | undefined, assetDdl: Client | undefined, server: Server | undefined, assetServer: Server | undefined;
  const units: ReturnType<typeof createPgUnitOfWork>[] = [];
  try {
    await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE`);
    await admin.query(`CREATE DATABASE "${database}"`);
    await admin.query(`CREATE DATABASE "${assetDatabase}"`);
    ddl = new Client({ ...adminConfig, database }); await ddl.connect();
    for (const file of ['course-catalog/001-course-packages.sql', 'course-catalog/002-course-package-references.sql',
      'course-content/001-course-content.sql', 'course-schedules/001-course-schedules.sql']) {
      await ddl.query(await readFile(new URL(`../src/services/${file}`, import.meta.url), 'utf8'));
    }
    await ddl.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await ddl.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
    await ddl.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
    await ddl.query(`GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
    const config = { host, port, user: role, password, database, allowInsecureLoopback: true };
    const uow = createPgUnitOfWork(config); units.push(uow);
    assetDdl = new Client({ ...adminConfig, database: assetDatabase }); await assetDdl.connect();
    await assetDdl.query(await readFile(new URL('../src/services/asset-registry/schema.sql', import.meta.url), 'utf8'));
    await assetDdl.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await assetDdl.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
    await assetDdl.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
    await assetDdl.query(`GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
    const assetUow = createPgUnitOfWork({ ...config, database: assetDatabase }); units.push(assetUow);
    const assets = new AssetRegistryRepository(assetUow);
    assetServer = createOwnerServer({ name: 'asset-test', publicOrigin: 'http://127.0.0.1', internalToken: token,
      readiness: async () => {}, handlers: [createAssetInternalHandler(assets, req => requireInternalCredential(req, token))] });
    await new Promise<void>((resolve, reject) => { assetServer!.once('error', reject); assetServer!.listen(0, '127.0.0.1', resolve); });
    const assetAddress = assetServer.address(); assert.ok(assetAddress && typeof assetAddress !== 'string');
    const refs = new DurableCoursePackageReferences(uow), repo = new CoursePackageRepository(uow, refs);
    const identity: IdentityPort = { async login() { return null; }, async logout() {}, async resolve() { return { error: 'SESSION_EXPIRED' }; },
      async resolveBearer(value) { return value === 'admin' ? { id: 1, username: 'owner-test', role: 'superadmin' } : null; } };
    const ctx = { config: { name: 'course' as const, host: '127.0.0.1' as const, port: 0, internalToken: token, publicOrigin: 'http://127.0.0.1', env: {} },
      uow, identity, rpc(owner: string) {
        assert.equal(owner, 'asset');
        return new InternalRpcClient({ origin: `http://127.0.0.1:${assetAddress.port}`, token });
      } };
    const app = await createCourseOwner(ctx);
    server = createOwnerServer({ name: 'course', publicOrigin: ctx.config.publicOrigin, internalToken: token, ...app });
    await new Promise<void>((resolve, reject) => { server!.once('error', reject); server!.listen(0, '127.0.0.1', resolve); });
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    const call = async (method: string, path: string, body?: unknown, authorized = true) => {
      const response = await fetch(`http://127.0.0.1:${address.port}${path}`, { method,
        headers: { Authorization: 'Bearer admin', 'Content-Type': 'application/json', ...(authorized ? { 'x-infini-service-token': token } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    for (const path of ['/api/admin/course-packages', '/api/schedules', '/api/meta', '/api/editor/bootstrap', '/api/courses']) {
      assert.equal((await call('GET', path)).status, 200, path);
    }
    assert.deepEqual((await call('POST', '/internal/course/tv-snapshot', {})).body.data, { courses: [], schedules: [], actions: [] });
    const stats = await call('POST', '/internal/course/ops/database-status', {});
    assert.equal(stats.status, 200); assert.equal(stats.body.data.owner, 'course');
    assert.ok(stats.body.data.databaseSizeBytes > 0);
    assert.equal((await call('POST', '/internal/course/ops/database-status', {}, false)).status, 403);
    const fixture: any = createMockDatabaseState();
    fixture.actions[0].media = { url: '/media/linked.mp4', checksum: 'linked-sha', sizeBytes: 15 };
    fixture.courses[0].script.sections.cooldown.items[0].mediaUrl = '/media/fallback.mp4';
    fixture.courses[0].script.plan = { sections: [{ id: 'ordered', title: 'Warmup', items: [{ id: 'a', text: 'First' }, { id: 'b', text: 'Second' }] }] };
    fixture.media = [{ id: 1, url: '/media/fallback.mp4', filename: 'fallback.mp4', checksum: 'fallback-sha', sizeBytes: 99 }];
    fixture.schedules = [{ id: 901, courseId: 101, coursePackageId: 1, courseName: 'Historical name', version: 'historical-version',
      beginTime: '2026-12-03T04:00:00.000Z', duration: 45 }];
    await importStore(context, fixture);
    const core = await import('../src/data/json-store/core.js');
    const legacy = await import('../src/data/json-store/tv-store.js');
    const source = structuredClone(core.state);
    for (const row of source.coursePackages) await repo.insertRecord(row);
    const content = new CourseContentRepository(uow);
    for (const entity of ['actionTypes', 'lessonTypes', 'actions', 'courses', 'templates'] as ContentEntity[]) await content.importRecords(entity, source[entity]);
    await assets.importRecords(source.media, []);
    await new ScheduleRepository(uow).importSchedules(source.schedules);
    const golden = legacy.getTvScheduleBundle(901)!;
    const rpc = (path: string, body: unknown) => call('POST', path, body);
    for (const path of Object.values(COURSE_READ_RPC)) {
      assert.equal((await call('POST', path, {}, false)).status, 403, path);
      assert.equal((await call('GET', path)).status, 405, path);
      assert.equal((await rpc(path, {})).status, 400, path);
    }
    assert.deepEqual((await rpc(COURSE_READ_RPC.package, { coursePackageId: 1 })).body.data, await repo.get(1));
    assert.deepEqual((await rpc(COURSE_READ_RPC.existing, { ids: [2, 1, 2, 99999] })).body.data, { ids: [2, 1] });
    assert.equal((await rpc(COURSE_READ_RPC.existing, { ids: [-1] })).status, 400);
    assert.equal((await rpc(COURSE_READ_RPC.package, { coursePackageId: 99999 })).body.data, null);
    const scheduleInput = { scheduleId: '901', coursePackageId: 1 };
    const projected = await rpc(COURSE_READ_RPC.schedule, scheduleInput);
    assert.equal(projected.status, 200, JSON.stringify(projected.body));
    assert.deepEqual(projected.body.data, { scheduleId: '901', courseId: 101, courseName: golden.schedule.courseName,
      coursePackageId: 1, duration: 45, scheduledStartAtMs: Date.parse(golden.schedule.beginTime),
      estimatedDurationMs: core.estimateCoursePlaybackDurationMs(golden.schedule.course.script),
      contentChecksum: golden.schedule.contentChecksum, bundleChecksum: golden.checksum });
    assert.equal((await rpc(COURSE_READ_RPC.schedule, { ...scheduleInput, coursePackageId: 2 })).body.data, null);
    assert.equal((await rpc(COURSE_READ_RPC.schedule, { ...scheduleInput, scheduleId: '99999' })).body.data, null);
    assert.deepEqual((await rpc(COURSE_READ_RPC.plan, { venueId: 'venue:1', coursePackageId: 1, courseId: 101 })).body.data,
      { name: golden.schedule.course.name, plan: golden.schedule.course.script.plan });
    assert.equal((await rpc(COURSE_READ_RPC.plan, { venueId: 'venue:1', coursePackageId: 2, courseId: 101 })).body.data, null);
    await repo.save({ id: 2, accessScope: 'GLOBAL' });
    assert.deepEqual((await rpc(COURSE_READ_RPC.plan, { venueId: 'venue:1', coursePackageId: 2, courseId: 101 })).body.data.plan, golden.schedule.course.script.plan);
    assert.equal((await rpc(COURSE_READ_RPC.schedule, { ...scheduleInput, coursePackageId: 2 })).body.data, null, 'GLOBAL never steals explicitly owned schedules');
    const editor = { id: 2, username: 'editor', role: 'editor', coursePackageIds: [1] };
    const thumbnail = await rpc(COURSE_READ_RPC.thumbnail, { actionId: 1, actor: editor, coursePackageId: 1 });
    const action = await content.getVisibleAction(1, editor, { coursePackageId: 1 });
    assert.deepEqual(thumbnail.body.data, { id: 1, updateTime: action.updateTime, media: action.media });
    assert.equal((await rpc(COURSE_READ_RPC.thumbnail, { actionId: 1, actor: { ...editor, coursePackageIds: [] } })).body.data, null);
    assert.equal((await rpc(COURSE_READ_RPC.thumbnail, { actionId: 99999, actor: editor })).body.data, null);
    assert.equal((await rpc(COURSE_READ_RPC.thumbnail, { actionId: 1, actor: null })).status, 400);
    await repo.save({ id: 2, accessScope: 'PACKAGE_ONLY' });
    assert.equal((await rpc(COURSE_READ_RPC.thumbnail, { actionId: 2, actor: { ...editor, coursePackageIds: [2] }, coursePackageId: 2 })).body.data, null);
    await repo.save({ id: 2, accessScope: 'GLOBAL' });
    assert.ok((await rpc(COURSE_READ_RPC.thumbnail, { actionId: 2, actor: { ...editor, coursePackageIds: [2] }, coursePackageId: 2 })).body.data);
    for (const ready of [undefined, null, { warmupSeconds: -1, workoutSeconds: '2.5', cooldownSeconds: null }]) {
      const script = structuredClone(golden.schedule.course.script); script.metadata.readyDurations = ready;
      assert.equal(estimateCoursePlaybackDurationMs(script), core.estimateCoursePlaybackDurationMs(script));
    }
    await assetDdl.query('ALTER TABLE media_assets RENAME TO unavailable_media_assets');
    try { assert.equal((await rpc(COURSE_READ_RPC.schedule, scheduleInput)).status, 503); }
    finally { await assetDdl.query('ALTER TABLE unavailable_media_assets RENAME TO media_assets'); }
    assert.equal((await rpc(COURSE_READ_RPC.schedule, scheduleInput)).body.data.bundleChecksum, golden.checksum);
    await ddl.query('UPDATE courses SET deleted_at=$1 WHERE id=101', ['test-tombstone']);
    assert.equal((await rpc(COURSE_READ_RPC.schedule, scheduleInput)).body.data, null);
    await ddl.query('UPDATE courses SET deleted_at=NULL WHERE id=101');
    const pkg = await repo.save({ name: 'reserved' });
    const input = { packageId: pkg.id, ownerId: 'venue:17', operationId: 'bind:1' };
    assert.equal((await call('POST', COURSE_PACKAGE_REFERENCE_PATHS.reserve, input, false)).status, 403);
    assert.equal((await call('POST', COURSE_PACKAGE_REFERENCE_PATHS.reserve, input)).body.data.state, 'reserved');
    assert.equal((await call('POST', COURSE_PACKAGE_REFERENCE_PATHS.reserve, input)).body.data.state, 'reserved');
    assert.equal((await call('DELETE', `/api/admin/course-packages/${pkg.id}`)).status, 409);
    const reopened = createPgUnitOfWork(config); units.push(reopened);
    assert.equal((await new CoursePackageRepository(reopened, new DurableCoursePackageReferences(reopened)).delete(pkg.id)).ok, false);
    assert.equal((await call('POST', COURSE_PACKAGE_REFERENCE_PATHS.release, { ...input, reason: 'commit_unknown' })).status, 400);
    assert.equal((await call('POST', COURSE_PACKAGE_REFERENCE_PATHS.confirm, input)).body.data.state, 'confirmed');
    const next = { ...input, operationId: 'bind:2' }; await refs.reserveReference(next);
    await refs.releaseReference(input, 'unbind_committed'); await refs.releaseReference(input, 'unbind_committed');
    assert.equal((await repo.delete(pkg.id)).ok, false, 'old release must not clear new reservation');
    assert.equal((await call('POST', COURSE_PACKAGE_REFERENCE_PATHS.reserve, input)).status, 409);
    await refs.releaseReference(next, 'bind_rolled_back'); assert.equal((await repo.delete(pkg.id)).ok, true);
    assert.equal((await call('POST', COURSE_PACKAGE_REFERENCE_PATHS.reserve, next)).status, 409);
    assert.equal((await rpc(COURSE_READ_RPC.package, { coursePackageId: pkg.id })).body.data, null);
    assert.deepEqual((await rpc(COURSE_READ_RPC.existing, { ids: [pkg.id, 1] })).body.data, { ids: [1] });

    const tombstonePackage = await repo.save({ name: 'out-of-order' });
    const tombstone = { ...input, packageId: tombstonePackage.id, operationId: 'release:first' };
    await refs.releaseReference(tombstone, 'bind_rolled_back');
    await assert.rejects(refs.reserveReference(tombstone), /cannot be reused/);
    await assert.rejects(refs.confirmReference({ ...tombstone, operationId: 'no-reserve' }), /Reservation required/);
    const other = await repo.save({ name: 'different package' });
    await assert.rejects(refs.reserveReference({ ...tombstone, packageId: other.id }), /another package/);
    const broken = new DurableCoursePackageReferences({ transaction: work => uow.transaction(async tx => {
      await work(tx); throw new Error('injected rollback');
    }) });
    await assert.rejects(broken.reserveReference({ ...tombstone, operationId: 'rollback' }), /injected/);
    assert.equal((await ddl.query('SELECT 1 FROM course_package_references WHERE operation_id=$1', ['rollback'])).rowCount, 0);

    for (let index = 0; index < 12; index++) {
      const candidate = await repo.save({ name: `race-${index}` });
      const reservation = { ...input, packageId: candidate.id, operationId: `race:${index}` };
      const results = await Promise.allSettled([refs.reserveReference(reservation), repo.delete(candidate.id)]);
      const deletion = results[1]; assert.equal(deletion.status, 'fulfilled');
      if (deletion.status === 'fulfilled' && deletion.value.ok) assert.equal(results[0].status, 'rejected');
      else assert.equal(results[0].status, 'fulfilled');
      const invalid = await ddl.query(`SELECT 1 FROM course_packages p JOIN course_package_references r ON r.package_id=p.id
        WHERE p.deleted_at IS NOT NULL AND r.state<>'released'`);
      assert.equal(invalid.rowCount, 0);
    }
    const historical = await repo.save({ name: 'historical schedule' });
    await new ScheduleRepository(uow).importSchedules([{ id: 123, courseId: 999, coursePackageId: historical.id, beginTime: '2000-01-01' }], 100);
    assert.equal((await repo.delete(historical.id)).message, '课程包已有排课，不能删除。');
    await ddl.query('ALTER TABLE course_package_references RENAME TO missing_reference_schema');
    try { await assert.rejects(app.readiness()); await assert.rejects(createCourseOwner(ctx)); }
    finally { await ddl.query('ALTER TABLE missing_reference_schema RENAME TO course_package_references'); }
    await app.readiness();
  } finally {
    try { for (const instance of [server, assetServer]) if (instance?.listening) await new Promise<void>((resolve, reject) => { instance.close(error => error ? reject(error) : resolve()); instance.closeAllConnections(); }); }
    finally { try { for (const unit of units) await unit.close(); }
      finally { try { await ddl?.end(); await assetDdl?.end(); }
        finally { try { await admin.query(`DROP DATABASE IF EXISTS "${database}"`); await admin.query(`DROP DATABASE IF EXISTS "${assetDatabase}"`); }
          finally { try { await admin.query(`DROP ROLE IF EXISTS "${role}"`); } finally { await admin.end(); } } } } }
  }
}, 60_000);
