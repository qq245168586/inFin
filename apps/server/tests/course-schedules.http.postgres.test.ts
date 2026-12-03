import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Server } from "node:http";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, test } from "vitest";
import { createPgUnitOfWork } from "../src/data/postgres/index.js";
import { createOwnerServer } from "../src/services/service-runtime/host.js";
import { ServiceDependencyError } from "../src/services/service-runtime/internal.js";
import { isSuperAdminActor, type IdentityPort, type PublicActor } from "../src/services/service-runtime/identity.js";
import { CourseCatalogApplication, CoursePackageRepository, createCourseCatalogHttpHandler, createCourseCatalogMetadataPort } from "../src/services/course-catalog/index.js";
import { CourseContentRepository, readCourseScope, type ContentEntity } from "../src/services/course-content/index.js";
import { COURSE_TV_SNAPSHOT_PATH, CourseTvSnapshotService, ScheduleRepository, createCourseScheduleReferencePort,
  createPostgresCourseSchedulesService, createCourseSchedulesHttpHandler, createCourseTvSnapshotHandler, type ScheduleUnitOfWork } from "../src/services/course-schedules/index.js";
import { createMockDatabaseState } from "./fixtures/mock-db.ts";

const enabled = process.env.CI === "true" || Object.keys(process.env).some(key => key.startsWith("INFINI_POSTGRES_"));
describe.skipIf(!enabled)("real PG catalog/schedule HTTP owners and internal TV snapshot", () => {
  const suffix = randomBytes(8).toString("hex");
  const database = `infini_rehearsal_course_http_${suffix}`;
  const role = `course_http_${suffix}`;
  const password = randomBytes(24).toString("hex");
  const internalToken = randomBytes(32).toString("hex");
  const now = "2026-12-03T03:00:00.000Z";
  let admin: Client | undefined, ddl: Client | undefined;
  let uow: ReturnType<typeof createPgUnitOfWork> | undefined;
  let server: Server | undefined;
  let origin: string;
  let packages: CoursePackageRepository, schedules: ScheduleRepository;
  let application: CourseCatalogApplication;
  let failIdentity = false, failInsert = false, allowInternal = true;
  const boundPackages = new Set<number>();
  const actors: Record<string, PublicActor> = {
    admin: { id: 1, username: "http-admin", role: "superadmin", coursePackageIds: [] },
    editor: { id: 2, username: "coach", role: "editor", coursePackageIds: [1] },
    global: { id: 3, username: "global-editor", role: "editor", coursePackageIds: [2] },
    legacy: { id: 4, username: "zhiyou", role: "editor", coursePackageIds: [] }
  };
  // Platform is an explicit external port in this owner test; business data is real PG.
  const identity: IdentityPort = {
    async login() { return null; }, async logout() {},
    async resolve(client, token) {
      if (failIdentity) throw new ServiceDependencyError();
      if (token !== `cookie-admin-${client}`) return { error: "SESSION_EXPIRED" };
      return { data: { access_token: `public-${client}` }, accessToken: "admin" };
    },
    async resolveBearer(token) {
      if (failIdentity) throw new ServiceDependencyError();
      return actors[token] || null;
    }
  };
  async function http(method: string, path: string, token: string | null = "editor", body?: unknown, headers: Record<string, string> = {}) {
    const response = await fetch(origin + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json(), headers: response.headers };
  }
  async function tv(body: unknown, headers: Record<string, string> = { "x-infini-service-token": internalToken }) {
    return http("POST", COURSE_TV_SNAPSHOT_PATH, null, body, headers);
  }
  async function save(date: string, owner = 1, token = "editor", duration = 45) {
    const result = await http("POST", "/api/schedules", token, { courseId: 101, coursePackageId: owner, date, duration, version: "pinned-version" });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    return result.body.data;
  }

  beforeAll(async () => {
    const host = process.env.INFINI_POSTGRES_HOST, port = Number(process.env.INFINI_POSTGRES_PORT);
    assert.ok(host, "INFINI_POSTGRES_HOST required"); assert.equal(process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE, "1");
    assert.ok(Number.isInteger(port) && port > 0); assert.ok(process.env.INFINI_POSTGRES_USER);
    assert.notEqual(process.env.INFINI_POSTGRES_PASSWORD, undefined);
    const adminConfig = { host, port, user: process.env.INFINI_POSTGRES_USER, password: process.env.INFINI_POSTGRES_PASSWORD,
      database: process.env.INFINI_POSTGRES_DATABASE || "postgres" };
    admin = new Client(adminConfig); await admin.connect();
    assert.equal(Math.floor(Number((await admin.query("SHOW server_version_num")).rows[0].server_version_num) / 10000), 17);
    await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`);
    await admin.query(`CREATE DATABASE "${database}"`);
    ddl = new Client({ ...adminConfig, database }); await ddl.connect();
    for (const file of ["course-catalog/001-course-packages.sql", "course-content/001-course-content.sql", "course-schedules/001-course-schedules.sql"]) {
      await ddl.query(await readFile(new URL(`../src/services/${file}`, import.meta.url), "utf8"));
    }
    await ddl.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
    await ddl.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
    await ddl.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
    await ddl.query(`GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
    uow = createPgUnitOfWork({ host, port, user: role, password, database, allowInsecureLoopback: true });
    const runtime: ScheduleUnitOfWork = { transaction: work => uow!.transaction(tx => work({ async query(sql, params) {
      const result = await tx.query(sql, params);
      if (failInsert && sql.startsWith("INSERT INTO course_schedules")) throw Object.assign(new Error("private SQL detail must not leak"), { code: "XX000" });
      return result;
    } })) };
    packages = new CoursePackageRepository(runtime, { async withDeletionGuard(id, work) {
      // Test-only external venue fence; actual schedule/course references come from PG.
      const references = await uow!.transaction(async tx => ({
        hasVenueBindings: boundPackages.has(id),
        hasSchedules: (await tx.query("SELECT id FROM course_schedules WHERE course_package_id=$1 LIMIT 1", [id])).rowCount! > 0,
        hasOwnedCourses: (await tx.query("SELECT id FROM courses WHERE owner_package_id=$1 AND deleted_at IS NULL LIMIT 1", [id])).rowCount! > 0
      }));
      return work(references);
    } }, () => now);
    const fixture = createMockDatabaseState();
    for (const [ordinal, pkg] of fixture.coursePackages.entries()) await packages.insertRecord(pkg, ordinal);
    const content = new CourseContentRepository(runtime, createCourseScheduleReferencePort(), () => now);
    for (const entity of ["actionTypes", "lessonTypes", "actions", "courses", "templates"] as ContentEntity[]) await content.importRecords(entity, fixture[entity]);
    await content.insertRecord("actions", { ...fixture.actions[0], id: 999, name: "Unreferenced action", media: { url: "/api/media/unrelated.mp4" } });
    await content.insertRecord("courses", { ...fixture.courses[0], id: 202, name: "Unscheduled course" });
    application = new CourseCatalogApplication(packages, { async authorize(actor) {
      if (!isSuperAdminActor(actor.user as PublicActor)) throw new Error("Admin authorization required");
    } }, { readCourses: readCourseScope }, () => now);
    schedules = new ScheduleRepository(runtime);
    const business = createPostgresCourseSchedulesService(runtime, () => new Date(now));
    const tvService = new CourseTvSnapshotService(runtime, () => new Date(now));
    server = createOwnerServer({ name: "course-http-test", publicOrigin: "http://127.0.0.1", internalToken,
      readiness: async () => { if (!(await uow!.healthCheck()).ok) throw new Error("unhealthy"); }, handlers: [
        createCourseCatalogHttpHandler(application, identity), createCourseSchedulesHttpHandler(business, identity),
        createCourseTvSnapshotHandler(tvService, request => allowInternal && request.headers["x-infini-service-token"] === internalToken)
      ] });
    await new Promise<void>((resolve, reject) => { server!.once("error", reject); server!.listen(0, "127.0.0.1", resolve); });
    const address = server.address(); assert.ok(address && typeof address !== "string"); origin = `http://127.0.0.1:${address.port}`;
  });
  beforeEach(async () => {
    failIdentity = false; failInsert = false; allowInternal = true; boundPackages.clear();
    await ddl!.query("TRUNCATE course_schedules RESTART IDENTITY");
    await ddl!.query("UPDATE course_schedule_guard SET next_ordinal=0 WHERE singleton_id=1");
    await packages.save({ id: 2, accessScope: "PACKAGE_ONLY" });
  });
  afterAll(async () => {
    try { if (server?.listening) await new Promise<void>((resolve, reject) => { server!.close(error => error ? reject(error) : resolve()); server!.closeAllConnections(); }); }
    finally {
      try { await uow?.close(); }
      finally {
        try { await ddl?.end(); }
        finally { try { await admin?.query(`DROP DATABASE IF EXISTS "${database}"`); }
          finally { try { await admin?.query(`DROP ROLE IF EXISTS "${role}"`); } finally { await admin?.end(); } } }
      }
    }
  });

  test("catalog list/create/patch/delete preserve admin statuses, envelopes and protected deletion", async () => {
    assert.deepEqual((await http("GET", "/api/admin/course-packages", null)).body,
      { code: 403, message: "登录已失效，请重新登录。", msg: "登录已失效，请重新登录。" });
    assert.equal((await http("GET", "/api/admin/course-packages", "editor")).status, 403);
    assert.equal((await http("GET", "/api/admin/course-packages", "legacy")).status, 200);
    const listed = await http("GET", "/api/admin/course-packages", "admin"); assert.equal(listed.status, 200); assert.ok(Array.isArray(listed.body.data));
    const created = await http("POST", "/api/admin/course-packages", "admin", { name: "HTTP package", courseIds: [101] });
    assert.equal(created.status, 201); const id = created.body.data.id; assert.deepEqual(created.body.data.courseIds, []);
    const patched = await http("PATCH", `/api/admin/course-packages/${id}`, "admin", { id: 1, name: "renamed" });
    assert.equal(patched.status, 200); assert.equal(patched.body.data.id, id); assert.equal(patched.body.data.name, "renamed");
    boundPackages.add(id); assert.deepEqual((await http("DELETE", `/api/admin/course-packages/${id}`, "admin")).body,
      { ok: false, message: "课程包已绑定场馆，不能删除。" });
    boundPackages.delete(id); assert.deepEqual((await http("DELETE", `/api/admin/course-packages/${id}`, "admin")).body, { ok: true });
    assert.equal((await http("DELETE", `/api/admin/course-packages/${id}`, "admin")).status, 409);
    assert.equal((await http("DELETE", "/api/admin/course-packages/1", "admin")).status, 409);
    assert.equal((await http("PATCH", "/api/admin/course-packages/999999", "admin", { name: "missing" })).status, 404);
    assert.equal((await http("PATCH", "/api/admin/course-packages/not-an-id", "admin", {})).status, 404);
    assert.equal((await http("PATCH", "/api/admin/course-packages/1/extra", "admin", {})).status, 404);
    assert.equal((await http("GET", "/api/admin/course-packages/1", "admin")).status, 404);
    const metadata = createCourseCatalogMetadataPort(packages, () => now);
    assert.deepEqual((await metadata.listCoursePackagesForUser(actors.editor)).map(item => item.id), [1]);
    assert.ok((await metadata.listCoursePackagesForUser(null)).some(item => item.id === 2));
  });

  test("browser identity isolation/CSRF and dependency failure never bypass auth or clear cookies", async () => {
    const browser = { "X-Infini-Client": "admin-web", Origin: origin,
      Cookie: "infini-session-admin-web=cookie-admin-admin-web", "X-Infini-Session": "public-admin-web" };
    assert.equal((await http("GET", "/api/admin/course-packages", null, undefined, browser)).status, 200);
    assert.equal((await http("GET", "/api/admin/course-packages", null, undefined, { ...browser, "X-Infini-Session": "stale" })).status, 409);
    assert.equal((await http("GET", "/api/admin/course-packages", null, undefined, { ...browser, Origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await http("GET", "/api/admin/course-packages", null, undefined, { ...browser, Cookie: "infini-session-course-web=cookie-admin-course-web" })).status, 401);
    failIdentity = true;
    const failure = await http("POST", "/api/admin/course-packages", "admin", { name: "must not save" });
    assert.equal(failure.status, 503); assert.equal(failure.headers.get("set-cookie"), null);
    failIdentity = false; assert.equal((await packages.list()).some(item => item.name === "must not save"), false);
  });

  test("schedule HTTP default week, scope precedence, missing inputs and idempotent legacy delete", async () => {
    assert.equal((await http("POST", "/api/schedules", null, { courseId: 101, date: "2026-12-03" })).status, 403);
    assert.deepEqual((await http("POST", "/api/schedules", "editor", {})).body, { message: "排课参数不完整。" });
    assert.equal((await http("POST", "/api/schedules", "editor", { courseId: 999999, date: "2026-12-03" })).status, 404);
    await packages.save({ id: 2, accessScope: "GLOBAL" });
    const first = await save("2026-12-03");
    const global = await http("POST", "/api/schedules", "global", { courseId: 101, coursePackageId: 1, date: "2026-12-03" }, { "X-Course-Package-Id": "2" });
    assert.equal(global.status, 201); assert.equal(global.body.data.coursePackageId, 2);
    const precedence = await http("POST", "/api/schedules?coursePackageId=1", "global", { courseId: 101, coursePackageId: 2, date: "2026-12-03" }, { "X-Course-Package-Id": "2" });
    assert.equal(precedence.status, 400);
    const alias = await http("POST", "/api/schedules", "global", { courseId: 101, coursePackageId: 1,
      requestCoursePackageId: 2, currentCoursePackageId: 1, date: "2026-12-03" });
    assert.equal(alias.status, 201); assert.equal(alias.body.data.coursePackageId, 2);
    const blockedPackage = await http("DELETE", "/api/admin/course-packages/2", "admin");
    assert.equal(blockedPackage.status, 409);
    assert.deepEqual(blockedPackage.body, { ok: false, message: "课程包已有排课，不能删除。" });
    const week = await http("GET", "/api/schedules/week?coursePackageId=1");
    assert.equal(week.status, 200); assert.equal(week.body.data.date, "2026-12-03"); assert.equal(week.body.data.weekStart, "2026-11-30");
    assert.deepEqual(week.body.data.schedules.map((item: any) => item.id), [first.id]); assert.equal("script" in week.body.data.schedules[0], false);
    assert.equal((await http("GET", "/api/schedules?scope=HISTORY", null)).body.data.length, 3);
    assert.deepEqual((await http("DELETE", `/api/schedules/${first.id}`, null)).body, { ok: true });
    assert.deepEqual((await http("DELETE", "/api/schedules/non-numeric/legacy", null)).body, { ok: true });
    assert.equal(await schedules.getScheduleRecord(first.id), null);
  });

  test("copy routes preserve 409/400 envelopes and require explicit overwrite before replacement", async () => {
    await save("2026-11-26"); const target = await save("2026-12-10", 1, "editor", 99);
    const payload = { coursePackageId: 1, sourceWeekStart: "2026-11-23", targetWeekStart: "2026-12-07" };
    const conflict = await http("POST", "/api/schedules/copy-week", "editor", payload);
    assert.equal(conflict.status, 409); assert.deepEqual(conflict.body, { message: "目标周已有排课。" });
    assert.equal((await schedules.getScheduleRecord(target.id))!.duration, 99);
    const replaced = await http("POST", "/api/schedules/copy-week?coursePackageId=2", "editor", { ...payload, replaceExisting: true }, { "X-Course-Package-Id": "2" });
    assert.equal(replaced.status, 200); assert.equal(replaced.body.data[0].duration, 45); assert.equal(replaced.body.data[0].coursePackageId, 1);
    assert.equal((await http("POST", "/api/schedules/copy-week", "editor", { ...payload, targetWeekStart: payload.sourceWeekStart })).status, 400);
    assert.equal((await http("POST", "/api/schedules/copy-week", "editor", {})).status, 400);
    const legacy = await http("POST", "/api/schedules/copy-last-week", "editor", { coursePackageId: 1 });
    assert.equal(legacy.status, 200); assert.equal(legacy.body.data[0].date, "2026-12-03");
    failInsert = true;
    const failed = await http("POST", "/api/schedules", "editor", { courseId: 101, coursePackageId: 1, date: "2026-12-04" });
    assert.equal(failed.status, 503); assert.equal(JSON.stringify(failed.body).includes("SQL detail"), false); assert.equal(failed.headers.get("set-cookie"), null);
    failInsert = false;
    assert.equal((await http("GET", "/api/schedules/week")).body.data.schedules.length, 1);
    assert.equal((await http("PUT", "/api/schedules/1", "editor", {})).status, 404);
  });

  test("internal TV snapshot requires injected auth and only returns selected courses/actions", async () => {
    await packages.save({ id: 2, accessScope: "GLOBAL" });
    const first = await save("2026-12-03"); const second = await save("2026-12-03", 2, "global"); await save("2026-12-04");
    await schedules.importSchedules([
      { id: 900000, courseId: 999999, coursePackageId: 1, courseName: "historical deleted", beginTime: "2026-12-03T04:00:00Z", duration: 45 },
      { id: 900001, courseId: 101, coursePackageId: null, courseName: "legacy unowned", beginTime: "2026-12-03T05:00:00Z", duration: 45 }
    ], 10000);
    assert.equal((await tv({ coursePackageId: 1 }, {})).status, 403);
    allowInternal = false; assert.equal((await tv({ coursePackageId: 1 })).status, 403); allowInternal = true;
    const daily = await tv({ coursePackageId: 1 });
    assert.equal(daily.status, 200); assert.equal(daily.headers.get("cache-control"), "no-store");
    assert.deepEqual(daily.body.data.schedules.map((row: any) => row.id), [first.id, 900001]);
    assert.deepEqual(daily.body.data.courses.map((row: any) => row.id), [101]);
    assert.ok(daily.body.data.courses[0].script); assert.ok(daily.body.data.actions.length > 0);
    assert.ok(daily.body.data.actions.every((row: any) => row.id !== 999 && Object.keys(row).every(key => ["id", "media"].includes(key))));
    assert.equal(daily.body.data.schedules[0].version, "pinned-version");
    const global = await tv({ coursePackageId: 2, date: "2026-12-03", timeZone: "Asia/Shanghai" });
    assert.deepEqual(global.body.data.schedules.map((row: any) => row.id), [second.id, 900001]);
    const direct = await tv({ scheduleId: second.id, coursePackageId: 1, date: "2000-01-01" });
    assert.deepEqual(direct.body.data.schedules.map((row: any) => row.id), [second.id]);
    assert.deepEqual((await tv({})).body, { data: { schedules: [], courses: [], actions: [] } });
    assert.deepEqual((await tv({ scheduleId: 900000 })).body.data, { schedules: [], courses: [], actions: [] });
    assert.equal((await tv({ coursePackageId: 1, timeZone: "invalid/zone" })).status, 400);
    assert.equal((await http("GET", COURSE_TV_SNAPSHOT_PATH, null, undefined, { "x-infini-service-token": internalToken })).status, 405);
    assert.throws(() => createCourseTvSnapshotHandler({ readSnapshot: async () => ({ schedules: [], courses: [], actions: [] }) }, undefined as any), /authorization/);
  });

  test("missing real content storage returns service failure, never a JSON/fixture fallback", async () => {
    await save("2026-12-03");
    await ddl!.query("ALTER TABLE courses RENAME TO unavailable_courses");
    try {
      const result = await tv({ coursePackageId: 1 });
      assert.equal(result.status, 503); assert.equal(result.headers.get("set-cookie"), null);
    } finally { await ddl!.query("ALTER TABLE unavailable_courses RENAME TO courses"); }
    assert.equal((await tv({ coursePackageId: 1 })).body.data.courses[0].id, 101);
  });

  test("TV snapshots and catalog list/update use compatible row-lock ordering", async () => {
    await packages.save({ id: 2, accessScope: "GLOBAL" });
    const schedule = await save("2026-12-03", 2, "global");
    for (let batch = 0; batch < 6; batch++) {
      const responses = await Promise.all([
        tv({ coursePackageId: 2 }), http("GET", "/api/admin/course-packages", "admin"),
        http("PATCH", "/api/admin/course-packages/2", "admin", { description: `concurrent-${batch}` })
      ]);
      assert.ok(responses.every(response => response.status === 200), JSON.stringify(responses.map(response => response.body)));
      assert.deepEqual(responses[0].body.data.schedules.map((row: any) => row.id), [schedule.id]);
    }
  });
});
