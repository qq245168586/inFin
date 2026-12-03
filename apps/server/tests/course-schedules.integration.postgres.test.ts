import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { describe, test } from "vitest";
import { createPgUnitOfWork, type PgExecutor } from "../src/data/postgres/index.js";
import { CoursePackageRepository } from "../src/services/course-catalog/index.js";
import { CourseContentRepository, lockCourseScheduleDomain, readCourseScope, type ContentEntity } from "../src/services/course-content/index.js";
import { createPostgresCourseSchedulesService, createCourseScheduleReferencePort, ScheduleRepository, type ScheduleUnitOfWork } from "../src/services/course-schedules/index.js";
import { createMockDatabaseState } from "./fixtures/mock-db.ts";

const enabled = process.env.CI === "true" || Object.keys(process.env).some(key => key.startsWith("INFINI_POSTGRES_"));
const now = "2026-12-03T03:00:00.000Z";
const editor = { username: "coach", role: "editor", coursePackageIds: [1, 2] };

async function databaseCase(work: (context: {
  uow: ReturnType<typeof createPgUnitOfWork>;
  catalog: CoursePackageRepository;
  content: CourseContentRepository;
  schedules: ReturnType<typeof createPostgresCourseSchedulesService>;
  repository: ScheduleRepository;
  ddl: Client;
}) => Promise<void>) {
  const host = process.env.INFINI_POSTGRES_HOST;
  const port = Number(process.env.INFINI_POSTGRES_PORT);
  assert.ok(host, "INFINI_POSTGRES_HOST required");
  assert.equal(process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE, "1");
  assert.ok(Number.isInteger(port) && port > 0);
  assert.ok(process.env.INFINI_POSTGRES_USER);
  assert.notEqual(process.env.INFINI_POSTGRES_PASSWORD, undefined);
  const suffix = randomBytes(8).toString("hex");
  const database = `infini_rehearsal_schedule_joint_${suffix}`;
  const role = `schedule_joint_${suffix}`;
  const password = randomBytes(24).toString("hex");
  const adminConfig = { host, port, user: process.env.INFINI_POSTGRES_USER, password: process.env.INFINI_POSTGRES_PASSWORD,
    database: process.env.INFINI_POSTGRES_DATABASE || "postgres" };
  const admin = new Client(adminConfig);
  await admin.connect();
  let ddl: Client | undefined;
  let uow: ReturnType<typeof createPgUnitOfWork> | undefined;
  try {
    assert.equal(Math.floor(Number((await admin.query("SHOW server_version_num")).rows[0].server_version_num) / 10000), 17);
    await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`);
    await admin.query(`CREATE DATABASE "${database}"`);
    ddl = new Client({ ...adminConfig, database });
    await ddl.connect();
    for (const path of ["course-catalog/001-course-packages.sql", "course-content/001-course-content.sql", "course-schedules/001-course-schedules.sql"]) {
      await ddl.query(await readFile(new URL(`../src/services/${path}`, import.meta.url), "utf8"));
    }
    await ddl.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
    await ddl.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
    await ddl.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
    await ddl.query(`GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
    uow = createPgUnitOfWork({ host, port, user: role, password, database, allowInsecureLoopback: true });
    const catalog = new CoursePackageRepository(uow, { async withDeletionGuard() {
      throw new Error("Venue-reference adapter is not part of this test; package deletion must fail closed");
    } }, () => now);
    const content = new CourseContentRepository(uow, createCourseScheduleReferencePort(), () => now);
    const fixture = createMockDatabaseState();
    for (const [index, pkg] of fixture.coursePackages.entries()) await catalog.insertRecord(pkg, index);
    for (const entity of ["actionTypes", "lessonTypes", "actions", "courses", "templates"] as ContentEntity[]) {
      await content.importRecords(entity, fixture[entity]);
    }
    const schedules = createPostgresCourseSchedulesService(uow, () => new Date(now));
    await work({ uow, ddl, catalog, content, schedules, repository: new ScheduleRepository(uow) });
  } finally {
    try { await uow?.close(); }
    finally {
      try { await ddl?.end(); }
      finally {
        try { await admin.query(`DROP DATABASE IF EXISTS "${database}"`); }
        finally { try { await admin.query(`DROP ROLE IF EXISTS "${role}"`); } finally { await admin.end(); } }
      }
    }
  }
}

describe.skipIf(!enabled)("catalog/content/schedules one PostgreSQL transaction domain", () => {
  test("real SQL course basics, package links, live updates and scope replace the fixture port", async () => {
    await databaseCase(async ({ uow, catalog, content, schedules, repository }) => {
      const realCourse = await content.getCourseById(101);
      const saved = await schedules.saveSchedule({ courseId: 101, coursePackageId: 1, date: "2026-12-03", version: "historical-version", duration: 45 }, editor);
      assert.ok(saved);
      for (const field of ["description", "topic", "rotationType", "stationRules"] as const) assert.deepEqual(saved[field], realCourse[field]);
      assert.equal(saved.courseName, realCourse.name);
      assert.equal(Object.hasOwn(saved, "script"), false);
      const raw = await repository.getScheduleRecord(saved.id);
      assert.equal(raw!.courseName, realCourse.name);
      await content.saveCourse({ id: 101, name: "Real SQL renamed course" }, editor);
      const week = await schedules.listSchedulesByWeekDate("2026-12-03", { user: editor, coursePackageId: 1 });
      assert.equal(week.schedules[0].courseName, "Real SQL renamed course");
      assert.equal(week.schedules[0].version, "historical-version");
      assert.equal((await repository.getScheduleRecord(saved.id))!.courseName, realCourse.name);
      const scopeSnapshot = await catalog.readScopeSnapshot(readCourseScope);
      assert.ok(scopeSnapshot.courses.some(course => course.id === 101));
      await catalog.save({ id: 2, accessScope: "GLOBAL" });
      const global = await schedules.saveSchedule({ courseId: 101, coursePackageId: 2, date: "2026-12-04" }, editor);
      assert.equal(global!.coursePackageId, 2);
      await assert.rejects(schedules.saveSchedule({ courseId: 101, coursePackageId: 2, date: "2026-12-04" }, { coursePackageIds: [1] }), /不能访问/);
      let transactions = 0;
      const observed: ScheduleUnitOfWork = { transaction(work) { transactions++; return uow.transaction(work); } };
      assert.equal((await createPostgresCourseSchedulesService(observed, () => new Date(now)).listSchedulesByWeekDate()).schedules.length, 2);
      assert.equal(transactions, 1, "content adapter must not create a nested UoW");
    });
  }, 30_000);

  test("real course copy conflicts serialize and overwrite failure rolls back target rows", async () => {
    await databaseCase(async ({ uow, schedules, repository }) => {
      await schedules.saveSchedule({ courseId: 101, coursePackageId: 1, date: "2026-11-26", duration: 45 }, editor);
      await schedules.saveSchedule({ courseId: 101, coursePackageId: 1, date: "2026-11-27", duration: 46 }, editor);
      const payload = { coursePackageId: 1, sourceWeekStart: "2026-11-23", targetWeekStart: "2026-12-07" };
      const results = await Promise.allSettled([schedules.copyWeekSchedules(payload, editor), schedules.copyWeekSchedules(payload, editor)]);
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      assert.equal((results.find(result => result.status === "rejected") as PromiseRejectedResult).reason.statusCode, 409);
      const before = await schedules.listSchedulesByScope("HISTORY");
      let inserts = 0;
      const failing: ScheduleUnitOfWork = { transaction: work => uow.transaction(tx => work({ async query(sql, values) {
        if (sql.startsWith("INSERT INTO course_schedules") && ++inserts === 2) throw new Error("joint copy failure");
        return tx.query(sql, values);
      } })) };
      await assert.rejects(createPostgresCourseSchedulesService(failing, () => new Date(now)).copyWeekSchedules({ ...payload, replaceExisting: true }, editor), /joint copy failure/);
      assert.deepEqual(await schedules.listSchedulesByScope("HISTORY"), before);
      for (const row of before) assert.ok(await repository.getScheduleRecord(row.id));
    });
  }, 30_000);

  test("course update and schedule creation share a single commit/rollback without nested UoW", async () => {
    await databaseCase(async ({ uow, content, schedules, catalog }) => {
      const original = await content.getCourseById(101);
      const packages = await catalog.list();
      await assert.rejects(uow.transaction(async tx => {
        await lockCourseScheduleDomain(tx, "write");
        await content.saveCourseInTransaction(tx, { id: 101, name: "Should roll back" }, editor);
        const schedule = await schedules.saveScheduleInTransaction(tx, { courseId: 101, coursePackageId: 1, date: "2026-12-03" }, editor);
        assert.equal(schedule!.courseName, "Should roll back");
        throw new Error("combined failure");
      }), /combined failure/);
      assert.deepEqual(await content.getCourseById(101), original);
      assert.deepEqual(await catalog.list(), packages);
      assert.deepEqual(await schedules.listSchedulesByScope("HISTORY"), []);
      await uow.transaction(async tx => {
        await lockCourseScheduleDomain(tx, "write");
        await content.saveCourseInTransaction(tx, { id: 101, name: "Committed together" }, editor);
        await schedules.saveScheduleInTransaction(tx, { courseId: 101, coursePackageId: 1, date: "2026-12-03" }, editor);
      });
      assert.equal((await content.getCourseById(101))!.name, "Committed together");
      assert.equal((await schedules.listSchedulesByWeekDate()).schedules[0].courseName, "Committed together");
    });
  }, 30_000);

  test("real schedule references prevent course deletion and retain past deleted-course snapshots", async () => {
    await databaseCase(async ({ content, schedules, repository }) => {
      const future = await schedules.saveSchedule({ courseId: 101, coursePackageId: 1, date: "2099-12-03" }, editor);
      const denied = await content.deleteCourse(101, editor);
      assert.equal(denied.ok, false);
      assert.match(denied.message, /今天或未来/);
      await schedules.deleteSchedule(future!.id);
      const past = await schedules.saveSchedule({ courseId: 101, coursePackageId: 1, date: "2000-01-03", version: "historical" }, editor);
      assert.deepEqual(await content.deleteCourse(101, editor), { ok: true });
      const history = await schedules.listSchedulesByScope("HISTORY");
      assert.equal(history[0].courseDeleted, true);
      assert.equal(history[0].version, "historical");
      assert.equal((await repository.getScheduleRecord(past!.id))!.courseName, "Mock Strength");
      assert.equal(await schedules.saveSchedule({ courseId: 101, date: "2099-12-03" }, editor), null);
    });
  }, 30_000);

  test("course deletion versus new schedule has one serialized outcome, never an orphaned future row", async () => {
    await databaseCase(async ({ content, schedules }) => {
      const outcomes = await Promise.allSettled([
        content.deleteCourse(101, editor),
        schedules.saveSchedule({ courseId: 101, coursePackageId: 1, date: "2099-12-03" }, editor)
      ]);
      for (const result of outcomes) if (result.status === "rejected") throw result.reason;
      const deleted = (outcomes[0] as PromiseFulfilledResult<any>).value;
      const scheduled = (outcomes[1] as PromiseFulfilledResult<any>).value;
      if (deleted.ok) { assert.equal(scheduled, null); assert.deepEqual(await schedules.listSchedulesByScope("HISTORY"), []); }
      else { assert.ok(scheduled); assert.ok(await content.getCourseById(101)); assert.equal((await schedules.listSchedulesByScope("HISTORY"))[0].courseDeleted, false); }
    });
  }, 30_000);
});
