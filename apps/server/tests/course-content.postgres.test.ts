import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { describe, it, expect, vi } from 'vitest';
import { createPgUnitOfWork, type PgExecutor } from '../src/data/postgres/index.js';
import { CoursePackageRepository } from '../src/services/course-catalog/repository.js';
import { CourseContentRepository, readCourseScope, readScheduleContentSnapshot, readTvContentInTransaction, lockCourseScheduleDomain, type ContentEntity, type CourseScheduleReference, type ContentUnitOfWork } from '../src/services/course-content/index.js';
import { CourseSchedulesService, ScheduleRepository } from '../src/services/course-schedules/index.js';
import { createMockDatabaseState, createMockCourseScript } from './fixtures/mock-db.js';
import { importStore } from './helpers/store.js';
import { createCourseContentHttpHandler, createCourseMetadataService } from '../src/services/course-content/index.js';
import { createCourseCatalogMetadataPort } from '../src/services/course-catalog/metadata-port.js';
import { createPostgresCourseSchedulesService } from '../src/services/course-schedules/index.js';
import { createOwnerServer } from '../src/services/service-runtime/host.js';
import type { IdentityPort } from '../src/services/service-runtime/identity.js';
import type { OwnerHttpHandler } from '../src/services/service-runtime/host.js';
import { publicResourceReplacer } from '../src/utils/public-resource-url.js';
import { buildScheduleBundle, buildDailyBundle } from '../src/services/tv-api/bundles.js';

const enabled = process.env.CI === 'true' || ['HOST', 'PORT', 'USER', 'PASSWORD', 'DATABASE', 'TEST_ALLOW_CREATE']
  .some(key => process.env[`INFINI_POSTGRES_${key}`] !== undefined);
const now = '2026-12-03T03:00:00.000Z';
const one = { username: 'editor-one', coursePackageIds: [1] };
const two = { username: 'editor-two', coursePackageIds: [2] };
const identity: IdentityPort = {
  async resolveBearer(token) {
    if (token === 'outage') throw new Error('identity password=SECRET');
    const actor = token === 'one' ? one : token === 'two' ? two : null;
    return actor ? { ...actor, id: token === 'one' ? 1 : 2, role: 'editor' } : null;
  },
  async resolve(_client, token) { return token === 'valid' ? { data: { access_token: 'public-session' }, accessToken: 'one' } : { error: 'SESSION_EXPIRED' }; },
  async login() { throw new Error('Not a content route'); },
  async logout() { throw new Error('Not a content route'); },
};

async function httpCase(handler: OwnerHttpHandler, work: (call: (path: string, method?: string, body?: unknown, token?: string, headers?: Record<string, string>) => Promise<any>) => Promise<void>) {
  const server = createOwnerServer({ name: 'course', publicOrigin: 'http://localhost', internalToken: randomBytes(32).toString('hex'),
    handlers: [handler], readiness: async () => {} });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test listener');
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    await work(async (path, method = 'GET', body, token = 'one', headers = {}) => {
      const response = await fetch(origin + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { origin, ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', ...headers } });
      const text = await response.text();
      return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
    });
  } finally {
    await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); });
  }
}

async function databaseCase(work: (ctx: any) => Promise<void>, fixture = createMockDatabaseState()) {
  const host = process.env.INFINI_POSTGRES_HOST;
  const port = Number(process.env.INFINI_POSTGRES_PORT);
  expect(process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE).toBe('1');
  expect(host && (host.startsWith('/') || ['127.0.0.1', '::1'].includes(host))).toBeTruthy();
  expect(Number.isInteger(port) && port > 0 && port <= 65535).toBe(true);
  expect(process.env.INFINI_POSTGRES_USER).toBeTruthy();
  expect(process.env.INFINI_POSTGRES_PASSWORD).not.toBeUndefined();
  const suffix = randomBytes(10).toString('hex');
  const database = `infini_rehearsal_content_${suffix}`;
  const role = `content_${suffix}`;
  const password = randomBytes(24).toString('hex');
  const adminConfig = { host, port, user: process.env.INFINI_POSTGRES_USER, password: process.env.INFINI_POSTGRES_PASSWORD,
    database: process.env.INFINI_POSTGRES_DATABASE || 'postgres', connectionTimeoutMillis: 5_000 };
  const admin = new Client(adminConfig); await admin.connect();
  let ddl: Client | undefined;
  const units: ReturnType<typeof createPgUnitOfWork>[] = [];
  const references: CourseScheduleReference[] = [];
  const guard = { async readSchedules(_tx: PgExecutor, id: number) { return references.filter(row => row.courseId === id); } };
  try {
    await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`);
    await admin.query(`CREATE DATABASE "${database}"`);
    ddl = new Client({ ...adminConfig, database }); await ddl.connect();
    for (const path of ['course-catalog/001-course-packages.sql', 'course-content/001-course-content.sql', 'course-schedules/001-course-schedules.sql']) {
      await ddl.query(await readFile(new URL(`../src/services/${path}`, import.meta.url), 'utf8'));
    }
    await ddl.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await ddl.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
    await ddl.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
    await ddl.query(`GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
    const config = { host: host!, port, user: role, password, database, allowInsecureLoopback: true, connectionLimit: 5 };
    const open = () => { const unit = createPgUnitOfWork(config); units.push(unit); return unit; };
    const uow = open();
    const packages = new CoursePackageRepository(uow, { withDeletionGuard: async (_id, work) => work({ hasVenueBindings: false, hasSchedules: false, hasOwnedCourses: false }) }, () => now);
    for (const row of fixture.coursePackages) await packages.insertRecord(row);
    const repo = new CourseContentRepository(uow, guard, () => now);
    for (const entity of ['actionTypes', 'lessonTypes', 'actions', 'courses', 'templates'] as ContentEntity[]) {
      await repo.importRecords(entity, fixture[entity]);
    }
    await work({ repo, uow, ddl, references, guard, open, packages, fixture });
  } finally {
    try { await Promise.all(units.map(unit => unit.close())); }
    finally {
      try { await ddl?.end(); }
      finally {
        try { await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`); }
        finally { try { await admin.query(`DROP ROLE IF EXISTS "${role}"`); } finally { await admin.end(); } }
      }
    }
  }
}

describe.runIf(enabled)('course content real PostgreSQL', () => {
  it('scopes ordinary course reads before decoding scripts and excludes unrelated content tables', async context => {
    vi.resetModules(); await importStore(context, createMockDatabaseState());
    const legacy: any = await import('../src/data/json-store/content-store.js');
    const core: any = await import('../src/data/json-store/core.js');
    const expected = legacy.listCourseSummaries(one, { coursePackageId: 1 });
    await databaseCase(async ({ uow, ddl, guard }) => {
      await ddl.query(`INSERT INTO courses(id,source_ordinal,owner_package_id,field_order,null_arrays,extensions_text)
        SELECT n,n,2,'["id","coursePackageId","script"]'::jsonb,'[]'::jsonb,'{}' FROM generate_series(1000,1199) n`);
      await ddl.query(`INSERT INTO course_script_revisions(course_id,revision,serialized_script,source_sha256,created_at)
        SELECT id,1,'not-json','test-only','test-only' FROM courses WHERE id>=1000`);
      await ddl.query('UPDATE courses SET script_revision=1 WHERE id>=1000');
      await ddl.query("UPDATE templates SET script_text='not-json'");
      const seen: Array<{ sql: string; ids: number[] }> = [];
      const spy: ContentUnitOfWork = { transaction: work => uow.transaction((tx: PgExecutor) => work({ async query(sql, params) {
        const result = await tx.query(sql, params);
        seen.push({ sql, ids: result.rows.map(row => Number(row.id)).filter(Number.isFinite) }); return result as any;
      } })) };
      const repo = new CourseContentRepository(spy, guard, () => now);
      expect(await repo.listCourseSummaries(one, { coursePackageId: 1 })).toEqual(expected);
      expect(await repo.listCourses(one, { coursePackageId: 1 })).toEqual(legacy.listCourses(one, { coursePackageId: 1 }));
      expect(await repo.getVisibleCourse(1100, one, { coursePackageId: 1 })).toBeNull();
      expect(await repo.getVisibleCourse(101, one, { coursePackageId: 1 })).toEqual(legacy.getCourseById(101));
      expect(seen.some(entry => /FROM (templates|action_types|content_entity_order)/.test(entry.sql))).toBe(false);
      for (const entry of seen.filter(entry => entry.sql.includes('serialized_script'))) {
        expect(entry.sql).toContain('ANY(');
        expect(entry.ids.every(id => id < 1000)).toBe(true);
      }
      seen.length = 0;
      const editor = await repo.readEditorContent(one, { coursePackageId: 1, includeActions: false, includeTemplates: false });
      expect(editor.courses).toEqual(expected); expect(editor.coursesMode).toBe('summary');
      const mixed = await repo.readEditorContent(one, { coursePackageId: 1, courseId: 101, includeFullCourses: true, includeActions: false, includeTemplates: false });
      expect(mixed.courses).toEqual(expected.map((row: any) => row.id === 101 ? legacy.getCourseById(101) : row));
      expect(mixed.coursesMode).toBe('mixed');
      expect(seen.some(entry => /FROM (templates|actions|content_entity_order)/.test(entry.sql))).toBe(false);
      expect(seen.filter(entry => entry.sql.includes('serialized_script')).every(entry => entry.ids.every(id => id < 1000))).toBe(true);
    }, structuredClone(core.state));
  }, 30_000);

  it('projects schedule basics without returning full script documents or loading actions/templates', async context => {
    vi.resetModules(); await importStore(context, createMockDatabaseState());
    const legacy: any = await import('../src/data/json-store/content-store.js');
    const core: any = await import('../src/data/json-store/core.js');
    for (const course of core.state.courses) {
      course.script.unrelatedDocument = 'x'.repeat(128 * 1024);
      course.script.plan = { unrelatedPlan: 'p'.repeat(128 * 1024) };
      delete course.topic; delete course.metadata.topic; delete course.script.metadata.topic;
    }
    const expected = core.state.courses.map((record: any) => {
      const course = legacy.getCourseById(record.id);
      return { id: course.id, coursePackageId: Number(course.coursePackageId) || 0, name: course.name, version: course.version,
        description: course.description, topic: course.topic, rotationType: course.rotationType, stationRules: course.stationRules };
    });
    await databaseCase(async ({ uow, ddl, guard }) => {
      await ddl.query("UPDATE actions SET media_text='not-json'");
      await ddl.query("UPDATE templates SET script_text='not-json'");
      const seen: Array<{ sql: string; bytes: number }> = [];
      const actual = await uow.transaction((tx: PgExecutor) => readScheduleContentSnapshot({ async query(sql, params) {
        const result = await tx.query(sql, params); seen.push({ sql, bytes: JSON.stringify(result.rows).length }); return result as any;
      } }, () => now));
      expect(actual.courses).toEqual(expected);
      expect(actual.packages).toEqual(core.state.coursePackages);
      expect(seen.some(entry => /FROM (actions|templates|action_types|content_entity_order)/.test(entry.sql))).toBe(false);
      expect(seen.filter(entry => entry.sql.includes('course_script_revisions')).every(entry => entry.bytes < 32 * 1024)).toBe(true);
      seen.length = 0;
      const spy: ContentUnitOfWork = { transaction: work => uow.transaction((tx: PgExecutor) => work({ async query(sql, params) {
        const result = await tx.query(sql, params); seen.push({ sql, bytes: JSON.stringify(result.rows).length }); return result as any;
      } })) };
      const repo = new CourseContentRepository(spy, guard, () => now);
      expect(await repo.listCourseSummaries()).toEqual(legacy.listCourseSummaries());
      expect(await repo.listCourseOptions()).toEqual(legacy.listCourseOptions());
      expect(seen.filter(entry => entry.sql.includes('course_script_revisions')).every(entry => entry.bytes < 32 * 1024)).toBe(true);
    }, structuredClone(core.state));
  }, 30_000);

  it('matches legacy basics/options for metadata precedence, station aliases, nulls and old no-script courses', async context => {
    vi.resetModules(); await importStore(context, createMockDatabaseState());
    const legacy: any = await import('../src/data/json-store/content-store.js');
    const core: any = await import('../src/data/json-store/core.js');
    const base = structuredClone(core.state.courses[0]);
    const variants = Array.from({ length: 10 }, (_, index) => ({ ...structuredClone(base), id: 500 + index, name: `Variant ${index}` }));
    variants[0].rotationType = 'LANE'; variants[0].script.metadata.rotationType = 'SNAKE';
    variants[1].stationRules = { Set: '5', Work: '55s', Switch: 'ignored' };
    variants[1].script.metadata.stationRules = { set: '', work: 'script-work' };
    delete variants[2].topic; delete variants[2].metadata.topic; delete variants[2].script.metadata.topic;
    variants[2].typeIds = null; variants[2].script.typeIds = [2];
    variants[3].name = ''; variants[3].version = null; variants[3].description = null;
    variants[3].metadata = null; variants[3].stationRules = null;
    variants[4].Set = 'source-alias'; variants[4].script.Set = 'script-alias';
    variants[4].script.siteRules = { rest: 'script-rest' };
    delete variants[5].script;
    variants[5].warmups = [{ actionId: 1, seconds: 20 }];
    variants[5].screens = [{ items: [{ actionId: 3 }] }];
    variants[6].training = structuredClone(base.script.training);
    variants[6].sections = structuredClone(base.script.sections);
    variants[6].training.pods[0].screens[0].loopCount = 7;
    variants[7].script = null;
    variants[8].script.unrelatedEscapes = { value: '\u0000', surrogate: '\ud800' };
    variants[8].unknownEscapes = '\udc00';
    variants[9].script.training.pods[0].stationFlow = 'SWITCH';
    variants[9].script.training.pods[0].ending = 'HYDRATE';
    variants[9].script.training.pods[0].endingSeconds = 23;
    variants[9].script.training.pods[0].screens[0].loopCount = 4;
    variants[9].script.training.videoGroups[0].screens[0].videoCards.push({ actionId: '2' }, { actionName: 'name-only' }, {});
    core.state.courses = variants;
    const expected = variants.map(row => {
      const course = legacy.getCourseById(row.id);
      return { id: course.id, coursePackageId: Number(course.coursePackageId) || 0, name: course.name, version: course.version,
        description: course.description, topic: course.topic, rotationType: course.rotationType, stationRules: course.stationRules };
    });
    await databaseCase(async ({ uow, repo, packages }) => {
      expect((await uow.transaction((tx: PgExecutor) => readScheduleContentSnapshot(tx, () => now))).courses).toEqual(expected);
      for (const actor of [null, one, two, { username: 'super', role: 'superadmin' }]) {
        for (const packageId of ['', 1, 2, 999]) {
          expect(await repo.listCourseOptions(packageId, actor)).toEqual(legacy.listCourseOptions(packageId, actor));
          expect(await repo.listCourseSummaries(actor, { coursePackageId: packageId })).toEqual(legacy.listCourseSummaries(actor, { coursePackageId: packageId }));
        }
      }
      // GLOBAL must widen reads, not change any stored owner or ordered package edge.
      await packages.save({ ...core.state.coursePackages[1], accessScope: 'GLOBAL' });
      core.state.coursePackages[1].accessScope = 'GLOBAL';
      expect(await repo.listCourseOptions(2, two)).toEqual(legacy.listCourseOptions(2, two));
    }, structuredClone(core.state));
  }, 30_000);

  it('selects TV rows by IDs, never reads unrelated scripts, and preserves the old bundle/hash field order', async context => {
    vi.resetModules(); await importStore(context, createMockDatabaseState());
    const core: any = await import('../src/data/json-store/core.js');
    const tv: any = await import('../src/data/json-store/tv-store.js');
    const course = core.state.courses[0];
    core.state.courses[0] = { unknownFirst: { z: 3, a: 1 }, ...course, unknownLast: ['kept'] };
    delete core.state.courses[0].topic; delete core.state.courses[0].metadata.topic; delete core.state.courses[0].script.metadata.topic;
    core.state.courses[0].script.unknownDocument = { z: 'order', a: 'also-order' };
    core.state.actions[0].media = { url: '/api/media/tv-selective.mp4', checksum: 'sha-fixture', sizeBytes: 123, custom: { z: 2, a: 1 } };
    core.state.schedules.push({ id: 901, courseId: 101, coursePackageId: 1, courseName: 'Mock Strength', version: '2026.01', beginTime: '2026-12-03T02:00:00Z', duration: 100 });
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(now));
    try {
      const expected = tv.getTvScheduleBundle(901);
      await databaseCase(async ({ uow, ddl }) => {
        const bulkyScript = JSON.stringify({ metadata: {}, sections: {}, training: {}, unrelated: 'x'.repeat(32 * 1024) });
        await ddl.query(`INSERT INTO courses(id,source_ordinal,name,field_order,null_arrays,extensions_text)
          SELECT n,n,'Unrelated', '["id","name","script"]'::jsonb,'[]'::jsonb,'{}' FROM generate_series(1000,1199) n`);
        await ddl.query(`INSERT INTO course_script_revisions(course_id,revision,serialized_script,source_sha256,created_at)
          SELECT id,1,$1,'test-only','test-only' FROM courses WHERE id>=1000`, [bulkyScript]);
        await ddl.query('UPDATE courses SET script_revision=1 WHERE id>=1000');
        // A broken unrelated historical document must not even be decoded by a scoped TV read.
        await ddl.query("UPDATE course_script_revisions SET serialized_script='unrelated-invalid-json' WHERE course_id=1199");
        const seen: Array<{ sql: string; params: readonly unknown[]; ids: number[]; rows: number }> = [];
        const selected = await uow.transaction(async (tx: PgExecutor) => readTvContentInTransaction({ async query(sql, params) {
          const result = await tx.query(sql, params);
          seen.push({ sql, params: params || [], ids: result.rows.map(row => Number(row.id)).filter(Number.isFinite), rows: result.rows.length });
          return result as any;
        } }, [101, 101, 999999]));
        expect(selected.courses).toHaveLength(1);
        expect(Object.keys(selected.courses[0])).toEqual(Object.keys(expected.schedule.course));
        const schedule = { ...expected.schedule }; delete schedule.course; delete schedule.resources; delete schedule.contentChecksum;
        const actual = buildScheduleBundle({ ...selected, schedules: [schedule] }, [], 901, now);
        expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
        const daily = buildDailyBundle({ ...selected, schedules: [schedule] }, [], { date: '2026-12-03', timeZone: 'Asia/Shanghai', coursePackageId: 1, generatedAt: now });
        const goldenDaily = buildDailyBundle({ courses: [expected.schedule.course], actions: core.state.actions, schedules: [schedule] }, [], { date: '2026-12-03', timeZone: 'Asia/Shanghai', coursePackageId: 1, generatedAt: now });
        expect(JSON.stringify(daily)).toBe(JSON.stringify(goldenDaily));
        const scripts = seen.filter(entry => entry.sql.includes('serialized_script'));
        expect(scripts).toHaveLength(1); expect(scripts[0].ids).toEqual([101]);
        expect(scripts[0].sql).toContain('ANY('); expect(scripts[0].params).toEqual([[101, 999999]]);
        expect(seen.some(entry => /templates|content_entity_order|course_package_links|action_type_links/.test(entry.sql))).toBe(false);
        for (const entry of seen.filter(entry => /FROM (actions|lesson_types)/.test(entry.sql))) {
          expect(entry.sql).toContain('ANY('); expect(entry.sql).not.toContain('SELECT *');
        }
      }, structuredClone(core.state));
    } finally { vi.useRealTimers(); }
  }, 30_000);

  it('serves real SQL content CRUD with owner identity, package scopes and original conflict statuses', async () => {
    await databaseCase(async ({ repo, packages }) => {
      await httpCase(createCourseContentHttpHandler(repo, identity), async call => {
        expect((await call('/api/actions', 'GET', undefined, '')).status).toBe(403);
        expect((await call('/api/courses', 'GET', undefined, '')).body.meta.detail).toBe('summary');
        expect((await call('/api/action-types', 'POST', { name: '' })).status).toBe(400);
        const type = await call('/api/action-types?coursePackageId=1', 'POST', { name: 'Http Press.mp4' });
        expect(type.status).toBe(201);
        expect((await call('/api/action-types', 'POST', { name: 'http press.MOV' })).body.data.id).toBe(type.body.data.id);
        const lesson = await call('/api/lesson-types', 'POST', { name: 'HTTP Lesson' });
        expect(lesson.status).toBe(201);
        const action = await call('/api/actions?coursePackageId=1', 'POST', { name: 'HTTP action', typeIds: [type.body.data.id], author: 'spoofed' }, 'one', { 'x-course-package-id': '2' });
        expect(action.status).toBe(201); expect(action.body.data.author).toBe('editor-one');
        const id = action.body.data.id;
        expect((await call(`/api/actions/${id}`, 'GET', undefined, 'two')).status).toBe(404);
        expect((await call(`/api/actions/${id}`, 'PUT', { name: 'Denied' }, 'two')).status).toBe(400);
        expect((await call(`/api/actions/${id}`, 'DELETE', undefined, 'two')).status).toBe(409);
        expect((await call('/api/actions/1', 'DELETE')).status).toBe(409);
        await packages.save({ id: 2, accessScope: 'GLOBAL' });
        const changed = await call(`/api/actions/${id}`, 'PUT', { name: 'Global HTTP', coursePackageIds: [2] }, 'two', { 'x-course-package-id': '2' });
        expect(changed.status).toBe(200); expect(changed.body.data.coursePackageIds).toEqual([1]);
        expect(changed.body.data.author).toBe('editor-two');
        expect((await call(`/api/actions/${id}`, 'DELETE', undefined, 'two', { 'x-course-package-id': '2' })).status).toBe(200);
        expect((await call(`/api/actions/${id}`)).status).toBe(404);

        const course = await call('/api/courses', 'POST', { name: 'HTTP course', version: 'http-v1', script: createMockCourseScript(), typeIds: [lesson.body.data.id] });
        expect(course.status).toBe(201); expect(course.body.data.ownerUsername).toBe('editor-one');
        const courseId = course.body.data.id;
        expect((await call(`/api/courses/${courseId}`)).body.data.script).toEqual(course.body.data.script);
        expect((await call('/api/courses?detail=full')).body.meta.detail).toBe('full');
        expect((await call('/api/courses/options?coursePackageId=1')).body.data.some((row: any) => row.id === courseId)).toBe(true);
        const updated = await call(`/api/courses/${courseId}?coursePackageId=2`, 'PUT', { name: 'HTTP global course', coursePackageId: 2 }, 'two');
        expect(updated.status).toBe(200); expect(updated.body.data.coursePackageId).toBe(1);
        expect((await call(`/api/courses/${courseId}`, 'DELETE')).status).toBe(200);
        expect((await call(`/api/courses/${courseId}`)).status).toBe(404);
        expect((await call('/api/courses/not-a-number', 'DELETE')).status).toBe(409);

        const template = await call('/api/templates', 'POST', { name: 'HTTP warmup', kind: 'warmup', section: createMockCourseScript().sections.warmup });
        expect(template.status).toBe(201);
        const templateId = template.body.data.id;
        expect((await call(`/api/templates/${templateId}`, 'GET', undefined, 'two')).status).toBe(404);
        expect((await call(`/api/templates/${templateId}`, 'PUT', { name: 'Renamed HTTP warmup' })).status).toBe(200);
        expect((await call('/api/templates', 'GET', undefined, '')).body.data).toEqual({ warmup: [], cooldown: [], training: [], course: [] });
        expect((await call('/api/templates', 'POST', { name: 'Anonymous' }, '')).status).toBe(400);
        expect((await call(`/api/templates/${templateId}`, 'DELETE')).status).toBe(200);
        expect((await call(`/api/templates/${templateId}`, 'DELETE')).status).toBe(404);
      });
    });
  }, 30_000);

  it('preserves browser cookie expiry/change/CSRF and fails dependency outages without clearing sessions', async () => {
    await databaseCase(async ({ repo }) => {
      await httpCase(createCourseContentHttpHandler(repo, identity), async call => {
        expect((await call('/api/courses', 'GET', undefined, '', { 'x-infini-client': 'course-web' })).status).toBe(401);
        expect((await call('/api/courses', 'GET', undefined, '', { 'x-infini-client': 'course-web', cookie: 'infini-session-course-web=valid', 'x-infini-session': 'stale' })).status).toBe(409);
        expect((await call('/api/actions', 'GET', undefined, '', { 'x-infini-client': 'course-web', cookie: 'infini-session-course-web=valid', 'x-infini-session': 'public-session' })).status).toBe(200);
        expect((await call('/api/actions', 'GET', undefined, '', { 'x-infini-client': 'course-web', cookie: 'infini-session-course-web=valid', origin: 'https://evil.example' })).status).toBe(403);
        const outage = await call('/api/actions', 'GET', undefined, 'outage');
        expect(outage.status).toBe(503); expect(JSON.stringify(outage.body)).not.toContain('SECRET');
        expect(outage.headers.get('set-cookie')).toBeNull();
        expect((await call('/api/courses', 'POST', [])).status).toBe(400);
      });
    });
  }, 30_000);

  it('aggregates real catalog/content/schedules into original metadata/editor golden DTOs', async context => {
    vi.resetModules(); await importStore(context, createMockDatabaseState());
    const core: any = await import('../src/data/json-store/core.js');
    const legacy: any = await import('../src/data/json-store/admin-store.js');
    const fixture = structuredClone(core.state);
    const extra = { ...structuredClone(fixture.courses[0]), id: 102, name: 'Second course' };
    fixture.courses.push(extra); fixture.coursePackages[0].courseIds.push(102);
    core.state.courses.push(structuredClone(extra)); core.state.coursePackages[0].courseIds.push(102);
    const schedule = { id: 901, courseId: 101, coursePackageId: 1, courseName: 'Mock Strength', version: '2026.01', beginTime: '2026-12-03T02:00:00.000Z', duration: 100 };
    core.state.schedules.push(schedule);
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(now));
    try {
      await databaseCase(async ({ repo, uow, packages }) => {
        await new ScheduleRepository(uow).importSchedules([schedule]);
        const metadata = createCourseMetadataService(repo, createCourseCatalogMetadataPort(packages, () => now), createPostgresCourseSchedulesService(uow, () => new Date(now)));
        await httpCase(createCourseContentHttpHandler(repo, identity, { metadata }), async call => {
          for (const selected of ['', 'one', 'two']) for (const [path, options] of [
            ['/api/meta', {}],
            ['/api/editor/bootstrap?courseDetail=full&courseId=101', { includeFullCourses: true, courseId: 101 }],
            ['/api/meta?detail=true&coursePackageId=1', { includeFullCourses: true, coursePackageId: 1 }],
            ['/api/meta?detail=full&courseId=99999', { includeFullCourses: true, courseId: 99999 }],
            ['/api/meta?includeActions=off&includeTemplates=no&includeSchedules=0', { includeActions: false, includeTemplates: false, includeSchedules: false }],
          ] as const) {
            const response = await call(path, 'GET', undefined, selected);
            expect(response.status).toBe(200);
            const expected = legacy.getMetaPayload(selected === 'one' ? one : selected === 'two' ? two : null, options);
            expect(response.body).toEqual(JSON.parse(JSON.stringify(expected, publicResourceReplacer)));
          }
          const mixed = (await call('/api/editor/bootstrap?detail=full&courseId=101')).body;
          expect(mixed.coursesMode).toBe('mixed');
          expect(mixed.courses.filter((row: any) => row.script).map((row: any) => row.id)).toEqual([101]);
          expect((await call('/api/meta?detail=full&courseId=101', 'GET', undefined, 'two')).body.coursesMode).toBe('summary');
        });
      }, fixture);
    } finally { vi.useRealTimers(); }
  }, 30_000);

  it('rolls back HTTP persistence faults and does not expose SQL or retry writes', async () => {
    await databaseCase(async ({ repo, uow, guard }) => {
      let attempts = 0;
      const faulty: ContentUnitOfWork = { transaction: work => uow.transaction((tx: PgExecutor) => work({
        async query(sql, values) {
          const result = await tx.query(sql, values);
          if (sql.startsWith('INSERT INTO actions ')) { attempts++; throw new Error('password=SECRET insert failed'); }
          return result as any;
        },
      })) };
      const before = await repo.listActions(one);
      await httpCase(createCourseContentHttpHandler(new CourseContentRepository(faulty, guard, () => now), identity), async call => {
        const response = await call('/api/actions', 'POST', { name: 'Must rollback' });
        expect(response.status).toBe(503); expect(JSON.stringify(response.body)).not.toContain('SECRET');
      });
      expect(attempts).toBe(1); expect(await repo.listActions(one)).toEqual(before);
    });
  }, 30_000);

  it('calls the media port only after real action visibility and returns no partial metadata on outages', async () => {
    await databaseCase(async ({ repo, packages }) => {
      await repo.saveAction({ id: 2, media: { url: '/api/media/action.mp4' } }, one);
      const sendActionThumbnail = vi.fn(async (_req: any, res: any) => { res.writeHead(204); res.end(); });
      const scheduleRead = vi.fn(async () => { throw new Error('private schedule database SECRET'); });
      const metadata = createCourseMetadataService(repo, createCourseCatalogMetadataPort(packages, () => now), { listSchedulesByScope: scheduleRead });
      await httpCase(createCourseContentHttpHandler(repo, identity, { metadata, media: { sendActionThumbnail } }), async call => {
        expect((await call('/api/actions/2/thumbnail', 'GET', undefined, 'two')).status).toBe(404);
        expect(sendActionThumbnail).not.toHaveBeenCalled();
        expect((await call('/api/actions/2/thumbnail', 'HEAD')).status).toBe(204);
        expect(sendActionThumbnail).toHaveBeenCalledTimes(1);
        expect((await call('/api/meta?includeSchedules=false')).status).toBe(200);
        expect(scheduleRead).not.toHaveBeenCalled();
        const failure = await call('/api/editor/bootstrap');
        expect(failure.status).toBe(503); expect(failure.body).not.toHaveProperty('courses');
        expect(JSON.stringify(failure.body)).not.toContain('SECRET');
      });
    });
  }, 30_000);

  it('reads only requested TV courses and referenced action media on the caller transaction', async () => {
    await databaseCase(async ({ repo, uow }) => {
      const expected = await repo.getCourseById(101);
      await repo.insertRecord('actions', { id: 99999, name: 'Unreferenced private action', media: { url: '/private.mp4' } });
      await uow.transaction(async (tx: PgExecutor) => {
        await lockCourseScheduleDomain(tx, 'read');
        const before = await tx.query('SELECT pg_backend_pid() AS pid');
        const snapshot = await readTvContentInTransaction(tx, [101, 101, 999999]);
        expect(snapshot.courses).toEqual([expected]);
        expect(snapshot.actions.length).toBeGreaterThan(0);
        expect(snapshot.actions.some(row => row.id === 99999)).toBe(false);
        for (const row of snapshot.actions) expect(Object.keys(row)).toEqual(['id', 'media']);
        expect((await tx.query('SELECT pg_backend_pid() AS pid')).rows).toEqual(before.rows);
        expect(await readTvContentInTransaction(tx, [])).toEqual({ courses: [], actions: [] });
        await expect(readTvContentInTransaction(tx, [NaN])).rejects.toThrow('Invalid content ID');
      });
    });
  }, 30_000);

  it('selectively supplies legacy action-name and lesson-topic lookups without materializing unrelated content', async () => {
    await databaseCase(async ({ repo, uow }) => {
      await repo.insertRecord('courses', { id: 900, name: 'Historical without stored script', typeIds: [1],
        warmups: [{ actionId: 1, duration: 10 }], screens: [{ screenNum: 1, items: [{ actionId: 3 }] }],
        cooldown: { items: [{ id: 'legacy-cool', actionId: 2, seconds: 15 }] }, unknown: { preserved: true } });
      const queries: string[] = [];
      const snapshot = await uow.transaction((tx: PgExecutor) => readTvContentInTransaction({ async query(sql, params) {
        queries.push(sql); return await tx.query(sql, params) as any;
      } }, [900]));
      expect(snapshot.courses[0]).toMatchObject({ id: 900, topic: 'Strength', unknown: { preserved: true } });
      expect(snapshot.courses[0].script.sections.warmup.items[0].actionName).toBe('Air Squat');
      expect(snapshot.courses[0].script.training.videoGroups[0].screens[0].videoCards[0].actionName).toBe('Row');
      expect(snapshot.actions.map(row => row.id)).toEqual([1, 2, 3]);
      expect(queries.filter(sql => sql.includes('serialized_script'))).toHaveLength(1);
      expect(queries.some(sql => sql.includes('course_package') || sql.includes('templates'))).toBe(false);
    });
  }, 30_000);

  it('supports action CRUD, package isolation, authorship, GLOBAL and same-name type merging', async () => {
    await databaseCase(async ({ repo, packages }) => {
      const first = await repo.addActionType({ name: ' Press.mp4 ', coursePackageIds: [1] }, one);
      expect(await repo.addActionType({ name: 'press.MOV', coursePackageIds: [1] }, one)).toEqual(first);
      const other = await repo.addActionType({ name: 'press', coursePackageIds: [2] }, two);
      expect(other.id).not.toBe(first.id);
      const lesson = await repo.addLessonType({ name: ' Special.mp4 ', coursePackageIds: [1] }, one);
      expect((await repo.addLessonType({ name: 'special.mov' }, one)).id).toBe(lesson.id);
      const action = await repo.saveAction({ name: 'New action', author: 'spoofed', typeIds: [first.id], coursePackageIds: [1] }, one);
      expect(action.author).toBe('editor-one'); expect(action.ownerUsername).toBe('editor-one');
      expect((await repo.listActions(two)).some((row: any) => row.id === action.id)).toBe(false);
      await expect(repo.saveAction({ id: action.id, name: 'forbidden' }, two)).rejects.toThrow('不能修改');
      expect(await repo.deleteAction(action.id, two)).toEqual({ ok: false, message: '动作不存在。' });
      await packages.save({ id: 2, name: 'Global', accessScope: 'GLOBAL' });
      const changed = await repo.saveAction({ id: action.id, name: 'global edit', coursePackageIds: [2] }, two, { coursePackageId: 2 });
      expect(changed.coursePackageIds).toEqual([1]);
      expect(changed.author).toBe('editor-two');
      expect(await repo.listActions(one, { coursePackageId: 2 })).toEqual([]);
      expect((await repo.listActions(two, { coursePackageId: 2 })).some((row: any) => row.id === action.id)).toBe(true);
      expect(await repo.deleteAction(1, one)).toEqual({ ok: false, message: '动作已被课程引用，暂时不能删除。' });
      expect(await repo.deleteAction(action.id, two, { coursePackageId: 2 })).toEqual({ ok: true });
      expect(await repo.getActionById(action.id)).toBeNull();
    });
  }, 30_000);

  it('saves validated courses, links, summaries and action tags atomically with deletion fencing', async () => {
    await databaseCase(async ({ repo, packages, references, uow, guard, ddl }) => {
      const type = await repo.addLessonType({ name: 'Power.mp4', coursePackageIds: [1] }, one);
      const payload = { name: 'Course new', version: 'v2', typeIds: [type.id], script: createMockCourseScript() };
      const course = await repo.saveCourse(payload, one);
      expect(course.ownerUsername).toBe(one.username); expect(course.coursePackageId).toBe(1);
      expect(course.summary.totalSeconds).toBeGreaterThan(0);
      expect((await packages.get(1)).courseIds).toContain(course.id);
      expect((await repo.getActionById(1)).courseTags).toContain('power');
      await expect(repo.saveCourse(payload, two)).rejects.toThrow('课程已有相同版本');
      await expect(repo.saveCourse({ ...payload, name: 'Invalid', script: { metadata: {}, sections: {}, training: { pods: [] } } }, one)).rejects.toThrow();
      await expect(repo.saveCourse({ id: course.id, name: 'forbidden' }, two)).rejects.toThrow('不能修改');
      await packages.save({ id: 2, accessScope: 'GLOBAL' });
      const changed = await repo.saveCourse({ id: course.id, name: 'Global changed', coursePackageId: 2 }, two, { coursePackageId: 2 });
      expect(changed.coursePackageId).toBe(1);
      expect((await packages.get(2)).courseIds).not.toContain(course.id);
      references.push({ courseId: course.id, beginTime: '2026-12-03T00:00:00+08:00' });
      expect(await repo.deleteCourse(course.id, one)).toMatchObject({ ok: false });
      references[0].beginTime = '2026-12-02T12:00:00+08:00';
      let transactionCount = 0;
      const guarded: ContentUnitOfWork = { async transaction(work) { transactionCount++; return uow.transaction(work); } };
      expect(await new CourseContentRepository(guarded, guard, () => now).deleteCourse(course.id, one)).toEqual({ ok: true });
      expect(transactionCount).toBe(1);
      expect(await repo.getCourseById(course.id)).toBeNull();
      expect((await packages.get(1)).courseIds).not.toContain(course.id);
      expect((await ddl.query('SELECT count(*)::int AS n FROM course_script_revisions WHERE course_id=$1', [course.id])).rows[0].n).toBeGreaterThan(0);
      const unavailable = new CourseContentRepository(uow, { async readSchedules() { throw new Error('schedule owner unavailable'); } });
      await expect(unavailable.deleteCourse(101, one)).rejects.toThrow('unavailable');
      expect(await repo.getCourseById(101)).not.toBeNull();
    });
  }, 30_000);

  it('supports all four template variants and enforces package ownership', async () => {
    await databaseCase(async ({ repo, packages }) => {
      const script = createMockCourseScript();
      const group = structuredClone(script.training.videoGroups[0]);
      for (const screen of group.screens) screen.rowLayouts = [1];
      const payloads = [
        { kind: 'warmup', section: script.sections.warmup },
        { kind: 'cooldown', section: script.sections.cooldown },
        { kind: 'training', videoGroup: group },
        { kind: 'course', courseName: 'Full course', script, typeIds: [1] },
      ];
      for (const payload of payloads) {
        const saved = await repo.saveTemplate({ ...payload, name: `${payload.kind} template`, coursePackageIds: [1] }, one);
        expect((await repo.getTemplateById(saved.id, one)).kind).toBe(payload.kind);
        expect(await repo.getTemplateById(saved.id, two)).toBeNull();
        expect(await repo.getTemplateById(saved.id)).toBeNull();
        const updated = await repo.saveTemplate({ ...saved, name: `${saved.name} updated` }, one);
        expect(updated.id).toBe(saved.id);
      }
      const lists = await repo.listTemplates(one);
      for (const kind of ['warmup', 'cooldown', 'training', 'course']) expect(lists[kind]).toHaveLength(1);
      await expect(repo.saveTemplate({ name: 'invalid', kind: 'warmup', coursePackageIds: [1], section: { items: [] } }, one)).rejects.toThrow();
      await expect(repo.saveTemplate({ name: 'login required' }, null)).rejects.toThrow();
      await packages.save({ id: 2, accessScope: 'GLOBAL' });
      const warmup = lists.warmup[0];
      const globalEdit = await repo.saveTemplate({ ...warmup, name: 'global template edit' }, two, { coursePackageId: 2 });
      expect(globalEdit.coursePackageIds).toEqual([1]);
      expect(await repo.deleteTemplate(warmup.id, two, { coursePackageId: 2 })).toEqual({ ok: true });
      expect(await repo.getTemplateById(warmup.id, one)).toBeNull();
    });
  }, 30_000);

  it('preserves raw IDs, source ordering, duplicate relations, unknown fields and script field order across reconnect', async () => {
    await databaseCase(async ({ repo, uow, open, guard, ddl }) => {
      const raw = { unknown: { z: 1, a: ['未知字段', null] }, id: 5000, name: null, typeIds: [2, 1, 2], coursePackageIds: [2, 1, 2], media: { z: 'x', a: 2 } };
      expect(await repo.insertRecord('actions', raw, 100)).toEqual(raw);
      expect(JSON.stringify(await repo.getRecord('actions', 5000))).toBe(JSON.stringify(raw));
      const minimal = { id: 5001, coursePackageIds: null };
      await repo.insertRecord('actions', minimal, 90);
      expect(await repo.getRecord('actions', 5001)).toEqual(minimal);
      const script = { zzz: { q: 1, a: 2 }, ...createMockCourseScript() };
      const course = { id: 6000, name: 'Imported', version: 'original', script, coursePackageId: 1, unknown: { b: 2, a: 1 } };
      await repo.insertRecord('courses', course);
      const stored = await ddl.query('SELECT serialized_script FROM course_script_revisions WHERE course_id=6000');
      expect(stored.rows[0].serialized_script).toBe(JSON.stringify(script));
      await repo.saveAction({ id: 5000, name: 'edited', typeIds: [1] }, one);
      expect((await repo.getRecord('actions', 5000)).unknown).toEqual(raw.unknown);
      const created = await repo.saveAction({ name: 'allocated after restored IDs' }, one);
      expect(created.id).toBeGreaterThan(5001);
      const view = await repo.listActions();
      await uow.close();
      const reopened = new CourseContentRepository(open(), guard, () => now);
      expect(await reopened.listActions()).toEqual(view);
      expect(JSON.stringify(await reopened.getRecord('courses', 6000))).toBe(JSON.stringify(course));
      const ordering = (await ddl.query('SELECT id FROM actions WHERE id=ANY($1::bigint[]) ORDER BY source_ordinal', [[5000, 5001, created.id]])).rows.map((row: any) => Number(row.id));
      expect(ordering).toEqual([5001, 5000, created.id]);
      const extension = (await ddl.query('SELECT extensions_text FROM actions WHERE id=5000')).rows[0].extensions_text;
      expect(JSON.parse(extension)).toEqual({ unknown: raw.unknown });
    });
  }, 30_000);

  it('rolls back invalid batch imports and failures after changing entity relationships', async () => {
    await databaseCase(async ({ repo, uow, guard, ddl }) => {
      await expect(repo.importRecords('actions', [{ id: 7000, name: 'first' }, { id: 7001, typeIds: [-1] }])).rejects.toThrow('Invalid content ID');
      expect(await repo.getRecord('actions', 7000)).toBeNull();
      expect(await repo.getRecord('actions', 7001)).toBeNull();
      const action = await repo.getRecord('actions', 1);
      const broken: ContentUnitOfWork = { transaction: work => uow.transaction((tx: PgExecutor) => work({
        async query(sql, params) {
          if (sql.startsWith('INSERT INTO action_packages')) throw new Error('injected after link deletion');
          return tx.query(sql, params);
        },
      })) };
      await expect(new CourseContentRepository(broken, guard, () => now).saveAction({ id: 1, name: 'lost update' }, one)).rejects.toThrow('injected');
      expect(await repo.getRecord('actions', 1)).toEqual(action);
      const course = await repo.getRecord('courses', 101);
      const beforeRevisions = (await ddl.query('SELECT count(*) AS n FROM course_script_revisions')).rows[0].n;
      const failingPackageLinks: ContentUnitOfWork = { transaction: work => uow.transaction((tx: PgExecutor) => work({
        async query(sql, params) {
          if (sql.startsWith('INSERT INTO course_package_links')) throw new Error('injected package link failure');
          return tx.query(sql, params);
        },
      })) };
      await expect(new CourseContentRepository(failingPackageLinks, guard, () => now).saveCourse({ name: 'Rolled back', version: 'v0', script: createMockCourseScript() }, one)).rejects.toThrow('injected');
      expect((await repo.listCourses()).map((row: any) => row.id)).toEqual([101]);
      expect(await repo.getRecord('courses', 101)).toEqual(course);
      expect((await ddl.query('SELECT count(*) AS n FROM course_script_revisions')).rows[0].n).toBe(beforeRevisions);
    });
  }, 30_000);

  it('serializes concurrent IDs, type merges and course name/version uniqueness across UoW instances', async () => {
    await databaseCase(async ({ repo, open, guard }) => {
      const other = new CourseContentRepository(open(), guard, () => now);
      const types = await Promise.all(Array.from({ length: 4 }, (_, i) => (i % 2 ? repo : other).addActionType({ name: 'Concurrent.mp4' }, one)));
      expect(new Set(types.map(row => row.id)).size).toBe(1);
      const actions: any[] = [];
      for (let batch = 0; batch < 3; batch++) actions.push(...await Promise.all(Array.from({ length: 4 }, (_, i) => (i % 2 ? repo : other).saveAction({ name: `Concurrent-${batch}-${i}` }, one))));
      expect(new Set(actions.map(row => row.id)).size).toBe(12);
      const courses = await Promise.allSettled(Array.from({ length: 4 }, (_, i) => (i % 2 ? repo : other).saveCourse({ name: 'Same course', version: 'same', script: createMockCourseScript() }, one)));
      expect(courses.filter(row => row.status === 'fulfilled')).toHaveLength(1);
      expect(courses.filter(row => row.status === 'rejected')).toHaveLength(3);
    });
  }, 30_000);

  it('matches the original JSON fixture DTOs and scopes through the real SQL path', async context => {
    vi.resetModules();
    await importStore(context, createMockDatabaseState());
    const core: any = await import('../src/data/json-store/core.js');
    const old: any = await import('../src/data/json-store/content-store.js');
    const fixture = structuredClone(core.state);
    await databaseCase(async ({ repo }) => {
      for (const actor of [null, ...fixture.users, { role: 'superadmin' }, { coursePackageIds: [2] }]) {
        for (const coursePackageId of [undefined, 1, 2, 999]) {
          const options = coursePackageId === undefined ? {} : { coursePackageId };
          for (const name of ['listActions', 'listActionTypes', 'listLessonTypes', 'listCourses', 'listCourseSummaries', 'listTemplates'] as const) {
            expect(await repo[name](actor, options)).toEqual(old[name](actor, options));
          }
        }
      }
      expect(await repo.getCourseById(101)).toEqual(old.getCourseById(101));
    }, fixture);
  }, 30_000);

  it('provides guarded type update/delete and atomically merges references into the existing same-name type', async () => {
    await databaseCase(async ({ repo, ddl }) => {
      const target = await repo.addActionType({ name: 'Target', coursePackageIds: [1] }, one);
      const source = await repo.addActionType({ name: 'Source', coursePackageIds: [1] }, one);
      const action = await repo.saveAction({ name: 'Typed', typeIds: [source.id, target.id] }, one);
      expect(await repo.deleteActionType(source.id, one)).toEqual({ ok: false, message: '类型已被引用，暂时不能删除。' });
      await expect(repo.saveActionType({ id: source.id, name: 'foreign' }, two)).rejects.toThrow('不能修改');
      expect(await repo.deleteActionType(source.id, two)).toEqual({ ok: false, message: '类型不存在。' });
      const merged = await repo.saveActionType({ id: source.id, name: 'TARGET.mp4' }, one);
      expect(merged.id).toBe(target.id);
      expect((await repo.getActionById(action.id)).typeIds).toEqual([target.id]);
      expect(await repo.getRecord('actionTypes', source.id)).toBeNull();
      expect((await ddl.query('SELECT deleted_at FROM action_types WHERE id=$1', [source.id])).rows[0].deleted_at).not.toBeNull();
      await repo.deleteAction(action.id, one);
      expect(await repo.deleteActionType(target.id, one)).toEqual({ ok: true });
      const lesson = await repo.saveLessonType({ name: 'Unreferenced lesson' }, one);
      expect((await repo.saveLessonType({ id: lesson.id, name: 'Renamed lesson.mp4' }, one)).name).toBe('Renamed lesson');
      expect(await repo.deleteLessonType(lesson.id, one)).toEqual({ ok: true });
      expect(await repo.deleteLessonType(1, one)).toMatchObject({ ok: false });
      const oldLesson = await repo.addLessonType({ name: 'Old lesson' }, one);
      const newLesson = await repo.addLessonType({ name: 'New lesson' }, one);
      const course = await repo.saveCourse({ name: 'Typed course', version: 'v1', typeIds: [oldLesson.id, newLesson.id], script: createMockCourseScript() }, one);
      const template = await repo.saveTemplate({ name: 'Typed course template', kind: 'course', courseName: 'Default', typeIds: [oldLesson.id], coursePackageIds: [1], script: createMockCourseScript() }, one);
      expect((await repo.saveLessonType({ id: oldLesson.id, name: 'NEW LESSON.mp4' }, one)).id).toBe(newLesson.id);
      expect((await repo.getCourseById(course.id)).typeIds).toEqual([newLesson.id]);
      expect((await repo.getTemplateById(template.id, one)).typeIds).toEqual([newLesson.id]);
    });
  }, 30_000);

  it('restores each entity without losing null/missing/unknown fields and rejects unresolved foreign keys atomically', async () => {
    await databaseCase(async ({ repo, uow, open, guard, packages }) => {
      const records: [ContentEntity, any][] = [
        ['actionTypes', { unknown: { z: 1, a: 2 }, id: 8000, name: null, coursePackageIds: null }],
        ['lessonTypes', { id: 8001, custom: ['历史字段'], coursePackageIds: [2, 1, 2] }],
        ['templates', { z: { b: 1, a: 2 }, id: 8002, kind: 'course', script: { z: 1, a: 2 }, coursePackageIds: [1], typeIds: [8001, 1, 8001] }],
      ];
      for (const [entity, raw] of records) {
        await repo.insertRecord(entity, raw);
        expect(JSON.stringify(await repo.getRecord(entity, raw.id))).toBe(JSON.stringify(raw));
      }
      await expect(repo.importRecords('actions', [{ id: 9000, name: 'roll back batch' }, { id: 9001, typeIds: [9999999] }])).rejects.toMatchObject({ code: '23503' });
      expect(await repo.getRecord('actions', 9000)).toBeNull();
      const snapshot = await packages.readScopeSnapshot(readCourseScope);
      expect(snapshot.courses).toEqual([{ id: 101, coursePackageId: 1 }]);
      await uow.close();
      const fresh = new CourseContentRepository(open(), guard, () => now);
      for (const [entity, raw] of records) expect(JSON.stringify(await fresh.getRecord(entity, raw.id))).toBe(JSON.stringify(raw));
    });
  }, 30_000);

  it('shares all three schemas and matches saveCourse relationship changes to the JSON golden within one transaction', async context => {
    vi.resetModules();
    await importStore(context, createMockDatabaseState());
    const core: any = await import('../src/data/json-store/core.js');
    const old: any = await import('../src/data/json-store/content-store.js');
    const fixture = structuredClone(core.state);
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(now));
    try {
      await databaseCase(async ({ repo, uow, packages, ddl }) => {
        const input = { ...structuredClone(fixture.courses[0]), name: 'Moved golden course', version: 'new-version', coursePackageId: 2, typeIds: [2], description: 'new description' };
        const golden = old.saveCourse(input, null);
        let txCalls = 0;
        const counted: ContentUnitOfWork = { transaction: work => { txCalls++; return uow.transaction(work); } };
        const integrated = new CourseContentRepository(counted, undefined, () => now);
        await counted.transaction(async tx => {
          const before = (await tx.query('SELECT current_database() AS db, pg_backend_pid() AS pid')).rows[0];
          const saved = await integrated.saveCourseInTransaction(tx, input, null);
          expect(saved).toEqual(golden);
          const snapshot = await readScheduleContentSnapshot(tx, () => now);
          const same = (await tx.query('SELECT current_database() AS db, pg_backend_pid() AS pid')).rows[0];
          expect(same).toEqual(before);
          expect(snapshot.packages).toEqual(core.state.coursePackages);
          expect(snapshot.courses.map(row => row.id)).toEqual(core.state.courses.map((row: any) => row.id));
          expect(snapshot.courses[0]).toEqual({ id: golden.id, coursePackageId: golden.coursePackageId, name: golden.name,
            version: golden.version, description: golden.description, topic: golden.topic, rotationType: golden.rotationType, stationRules: golden.stationRules });
          expect(snapshot.courses[0]).not.toHaveProperty('script');
        });
        expect(txCalls).toBe(1);
        expect(await repo.getCourseById(101)).toEqual(old.getCourseById(101));
        expect(await repo.listActions()).toEqual(old.listActions());
        expect((await packages.readScopeSnapshot(readCourseScope)).packages).toEqual(core.state.coursePackages);
        expect((await ddl.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_name=ANY($1::text[])",
          [['course_packages', 'course_package_links', 'courses', 'course_script_revisions', 'course_schedules', 'course_schedule_guard']])).rows[0].n).toBe(6);
        const before = await repo.getRecord('courses', 101);
        await expect(uow.transaction(async (tx: PgExecutor) => {
          await integrated.saveCourseInTransaction(tx, { id: 101, name: 'Must roll back', typeIds: [1] }, null);
          await tx.query('INSERT INTO course_schedules (source_ordinal, course_id, course_package_id, course_name, absent_fields, extensions) VALUES ($1,$2,$3,$4,$5,$6)',
            [0, 101, 2, 'Must roll back', '[]', '{}']);
          throw new Error('rollback composed business changes');
        })).rejects.toThrow('rollback composed');
        expect(await repo.getRecord('courses', 101)).toEqual(before);
        expect((await ddl.query('SELECT count(*)::int AS n FROM course_schedules')).rows[0].n).toBe(0);
      }, fixture);
    } finally { vi.useRealTimers(); }
  }, 30_000);

  it('serializes course deletion before a concurrent schedule insert without a nested UoW or orphan', async () => {
    await databaseCase(async ({ uow, ddl }) => {
      const content = new CourseContentRepository(uow, undefined, () => now);
      const schedules = new CourseSchedulesService(new ScheduleRepository(uow), { readSnapshot: tx => readScheduleContentSnapshot(tx, () => now) }, () => new Date(now));
      let announce!: () => void; let release!: () => void;
      const ready = new Promise<void>(resolve => { announce = resolve; });
      const gate = new Promise<void>(resolve => { release = resolve; });
      const deletion = uow.transaction(async (tx: PgExecutor) => {
        await lockCourseScheduleDomain(tx, 'write');
        expect(await content.deleteCourseInTransaction(tx, 101, one)).toEqual({ ok: true });
        announce(); await gate;
      });
      let writing: Promise<unknown> | undefined;
      try {
        await Promise.race([ready, deletion]);
        let settled = false;
        writing = schedules.saveSchedule({ courseId: 101, coursePackageId: 1, beginTime: '2026-12-04T12:00:00+08:00' }, one);
        void writing.then(() => { settled = true; }, () => { settled = true; });
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(settled).toBe(false);
      } finally { release(); await deletion; }
      expect(await writing).toBeNull();
      expect((await ddl.query('SELECT count(*)::int AS n FROM course_schedules')).rows[0].n).toBe(0);
    });
  }, 30_000);

  it('sees a concurrently committed real schedule before allowing course deletion', async () => {
    await databaseCase(async ({ uow }) => {
      const content = new CourseContentRepository(uow, undefined, () => now);
      let announce!: () => void; let release!: () => void;
      const ready = new Promise<void>(resolve => { announce = resolve; });
      const gate = new Promise<void>(resolve => { release = resolve; });
      const gated: ContentUnitOfWork = { transaction: work => uow.transaction(async (tx: PgExecutor) => {
        const result = await work(tx); announce(); await gate; return result;
      }) };
      const schedules = new CourseSchedulesService(new ScheduleRepository(gated), { readSnapshot: tx => readScheduleContentSnapshot(tx, () => now) }, () => new Date(now));
      const writing = schedules.saveSchedule({ courseId: 101, coursePackageId: 1, beginTime: '2026-12-04T12:00:00+08:00' }, one);
      let deletion: Promise<unknown> | undefined;
      try {
        await Promise.race([ready, writing]);
        let settled = false;
        deletion = content.deleteCourse(101, one);
        void deletion.then(() => { settled = true; }, () => { settled = true; });
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(settled).toBe(false);
      } finally { release(); await writing; }
      expect(await deletion).toEqual({ ok: false, message: '课程已排在今天或未来日期，暂时不能删除。' });
      expect(await content.getCourseById(101)).not.toBeNull();
    });
  }, 30_000);
});
