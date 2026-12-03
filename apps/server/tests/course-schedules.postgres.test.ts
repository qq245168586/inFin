import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, test, vi } from "vitest";
import { createPgUnitOfWork } from "../src/data/postgres/index.js";
import { CourseSchedulesService, ScheduleRepository, type ScheduleContentSnapshot, type ScheduleRecord, type ScheduleUnitOfWork } from "../src/services/course-schedules/index.js";
import { createMockDatabaseState } from "./fixtures/mock-db.ts";
import { createIsolatedDataRoot } from "./helpers/store.ts";

const configured = process.env.CI === "true" || Object.keys(process.env).some(key => key.startsWith("INFINI_POSTGRES_"));
describe.skipIf(!configured)("PG17 schedules against legacy golden fixtures", () => {
  const suffix = randomBytes(8).toString("hex");
  const database = `infini_rehearsal_schedules_${suffix}`;
  const role = `schedule_${suffix}`;
  const password = randomBytes(24).toString("hex");
  const now = new Date("2026-12-02T16:30:00.000Z");
  let admin: Client | undefined;
  let ddl: Client | undefined;
  let uow: ReturnType<typeof createPgUnitOfWork> | undefined;
  let repository: ScheduleRepository;
  let service: CourseSchedulesService;
  let config: Parameters<typeof createPgUnitOfWork>[0];
  let legacy: typeof import("../src/data/json-store/schedule-store.js");
  let core: typeof import("../src/data/json-store/core.js");
  let snapshot: ScheduleContentSnapshot;
  let root: string | undefined;
  const previousRoot = process.env.INFINI_DATA_ROOT;
  const source = "2026-11-23", current = "2026-11-30", future = "2026-12-07", today = "2026-12-03";
  const noon = (date: string) => new Date(`${date}T12:00:00+08:00`).toISOString();
  const record = (id: number, date: string, owner = 1, courseId = 101, duration = 45): ScheduleRecord => ({
    id, courseId, coursePackageId: owner, courseName: courseId === 999 ? "Deleted historical name" : "Mock Strength",
    version: "historical-v1", beginTime: noon(date), duration
  });
  const withoutIds = (rows: any[]) => rows.map(({ id: _id, ...rest }) => rest);
  const copyPayload = { coursePackageId: 1, sourceWeekStart: source, targetWeekStart: future };
  const port = { async readSnapshot() { return structuredClone(snapshot); } };

  beforeAll(async () => {
    const host = process.env.INFINI_POSTGRES_HOST;
    assert.ok(host, "INFINI_POSTGRES_HOST required");
    assert.equal(process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE, "1");
    const port = Number(process.env.INFINI_POSTGRES_PORT);
    assert.ok(Number.isInteger(port) && port > 0);
    assert.ok(process.env.INFINI_POSTGRES_USER);
    assert.notEqual(process.env.INFINI_POSTGRES_PASSWORD, undefined);
    const adminConfig = { host, port, user: process.env.INFINI_POSTGRES_USER, password: process.env.INFINI_POSTGRES_PASSWORD,
      database: process.env.INFINI_POSTGRES_DATABASE || "postgres" };
    admin = new Client(adminConfig);
    await admin.connect();
    assert.equal(Math.floor(Number((await admin.query("SHOW server_version_num")).rows[0].server_version_num) / 10000), 17);
    // All interpolated utility-statement identifiers/secrets are generated hex values.
    await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}'`);
    await admin.query(`CREATE DATABASE "${database}"`);
    ddl = new Client({ ...adminConfig, database });
    await ddl.connect();
    const sql = await readFile(new URL("../src/services/course-schedules/001-course-schedules.sql", import.meta.url), "utf8");
    for (const statement of sql.split(";").map(value => value.trim()).filter(Boolean)) await ddl.query(statement);
    await ddl.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
    await ddl.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
    await ddl.query(`GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
    config = { host, port, user: role, password, database, allowInsecureLoopback: true };
    uow = createPgUnitOfWork(config);
    repository = new ScheduleRepository(uow);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    vi.resetModules();
    root = createIsolatedDataRoot("schedules-pg-oracle", createMockDatabaseState());
    process.env.INFINI_DATA_ROOT = root;
    legacy = await import("../src/data/json-store/schedule-store.js");
    core = await import("../src/data/json-store/core.js");
  });
  beforeEach(async () => {
    await ddl!.query("TRUNCATE course_schedules RESTART IDENTITY");
    await ddl!.query("UPDATE course_schedule_guard SET next_ordinal = 0 WHERE singleton_id = 1");
    core.state.schedules = [];
    core.state.coursePackages = createMockDatabaseState().coursePackages.map(core.normalizeCoursePackageRecord);
    snapshot = { packages: structuredClone(core.state.coursePackages), courses: core.state.courses.map((course: any) => {
      const item = core.serializeCourse(course);
      return { id: item.id, coursePackageId: course.coursePackageId, name: item.name, version: item.version,
        description: item.description, topic: item.topic, rotationType: item.rotationType, stationRules: item.stationRules };
    }) };
    service = new CourseSchedulesService(repository, port, () => now);
  });
  afterAll(async () => {
    vi.useRealTimers();
    if (root) fs.rmSync(root, { recursive: true, force: true });
    if (previousRoot === undefined) delete process.env.INFINI_DATA_ROOT; else process.env.INFINI_DATA_ROOT = previousRoot;
    try { await uow?.close(); }
    finally {
      try { await ddl?.end(); await admin?.query(`DROP DATABASE IF EXISTS "${database}"`); }
      finally { try { await admin?.query(`DROP ROLE IF EXISTS "${role}"`); } finally { await admin?.end(); } }
    }
  });
  async function seed(records: ScheduleRecord[]) {
    core.state.schedules = structuredClone(records);
    await repository.importSchedules(records);
  }

  test("week default/date/package/scope DTOs exactly match JSON and contain no scripts", async () => {
    await seed([record(8, "2026-12-03"), record(2, "2026-11-30"), record(6, "2026-12-06"), record(9, future),
      record(11, today, 2), record(15, source), record(12, today, 1, 999)]);
    for (const options of [{}, { coursePackageId: 1 }, { coursePackageId: 2 }, { user: { coursePackageIds: [1] } },
      { user: { role: "superadmin" }, coursePackageId: 1 }, { user: { coursePackageIds: [] } }]) {
      for (const date of ["", "invalid", today, future]) {
        const actual = await service.listSchedulesByWeekDate(date, options);
        assert.deepEqual(actual, legacy.listSchedulesByWeekDate(date, options));
        assert.ok(actual.schedules.every(item => !Object.hasOwn(item, "script")));
      }
      for (const scope of ["CURRENTWEEK", "LASTWEEK", "HISTORY", "ALL"]) {
        assert.deepEqual(await service.listSchedulesByScope(scope, options), legacy.listSchedulesByScope(scope, options));
      }
    }
    const result = await service.listSchedulesByWeekDate();
    assert.equal(result.date, today);
    assert.equal(result.weekStart, current);
    assert.equal(result.weekEndExclusive, future);
  });

  test("explicit restore preserves IDs/null/missing/unknown fields and rolls back a partial batch", async () => {
    const raw = { id: 5000, courseId: 999, courseName: "original deleted title", version: null,
      historical: { array: [3, 1, 2], nullable: null } };
    await repository.importSchedules([raw]);
    assert.deepEqual(await repository.getScheduleRecord(5000), raw);
    await assert.rejects(repository.importSchedules([record(6000, today), { ...record(6001, today), duration: Infinity }], 1));
    assert.equal(await repository.getScheduleRecord(6000), null);
    await assert.rejects(repository.importSchedules([{ id: 5000 }], 1), /duplicate|unique/i);
    assert.deepEqual(await repository.getScheduleRecord(5000), raw);
  });

  test("save/update/delete DTO parity, explicit IDs, snapshot version and unknown-course null", async () => {
    const payload = { id: 77, courseId: 101, coursePackageId: 1, date: today, beginTime: noon(future), duration: "45", version: " pinned " };
    assert.deepEqual(await service.saveSchedule(payload), legacy.saveSchedule(payload));
    assert.deepEqual(await service.saveSchedule({ ...payload, duration: 90 }), legacy.saveSchedule({ ...payload, duration: 90 }));
    const beforeFailure = await repository.getScheduleRecord(77);
    await assert.rejects(service.saveSchedule({ id: 77, courseId: 101, coursePackageId: 1, beginTime: "not-a-date" }));
    assert.deepEqual(await repository.getScheduleRecord(77), beforeFailure);
    assert.deepEqual(await service.saveSchedule({ courseId: 999, date: today }), null);
    const created = await service.saveSchedule({ courseId: 101, coursePackageId: 1, beginTime: today });
    assert.ok(created!.id > 77);
    assert.equal(created!.beginTime, "2026-12-02T16:00:00.000Z");
    assert.deepEqual(await service.deleteSchedule(77), legacy.deleteSchedule(77));
    assert.deepEqual(await service.deleteSchedule("invalid"), { ok: true });
    assert.equal(await repository.getScheduleRecord(77), null);
  });

  test("invalid dates, unbound scopes and package mismatch fail without writes; GLOBAL ownership matches", async () => {
    for (const [payload, user, options] of [
      [{ courseId: 101, coursePackageId: 1 }, null, {}],
      [{ courseId: 101, coursePackageId: 1, date: "bad" }, null, {}],
      [{ courseId: 101, coursePackageId: 1, date: today }, { coursePackageIds: [] }, {}],
      [{ courseId: 101, coursePackageId: 2, date: today }, null, {}]
    ] as any[]) {
      let message = "";
      try { legacy.saveSchedule(payload, user, options); } catch (error) { message = (error as Error).message; }
      assert.ok(message);
      await assert.rejects(service.saveSchedule(payload, user, options), error => (error as Error).message === message);
    }
    assert.deepEqual(await service.listSchedulesByScope("HISTORY"), []);
    await assert.rejects(service.saveSchedule({ courseId: 101, date: "bad", beginTime: noon(today) }));
    core.state.coursePackages[1].accessScope = "GLOBAL";
    snapshot.packages[1].accessScope = "GLOBAL";
    const user = { coursePackageIds: [1, 2] };
    const payload = { id: 40, courseId: 101, coursePackageId: 2, date: today };
    assert.deepEqual(await service.saveSchedule(payload, user), legacy.saveSchedule(payload, user));
    assert.equal((await service.saveSchedule(payload, user))!.coursePackageId, 2);
    const owned = { id: 41, courseId: 101, coursePackageId: 1, date: today };
    await service.saveSchedule(owned, user); legacy.saveSchedule(owned, user);
    const throughGlobal = { ...owned, coursePackageId: 2, duration: 99 };
    assert.deepEqual(await service.saveSchedule(throughGlobal, user, { coursePackageId: 2 }), legacy.saveSchedule(throughGlobal, user, { coursePackageId: 2 }));
    assert.equal((await repository.getScheduleRecord(41))!.coursePackageId, 1);
  });

  test("copy past/current into future filters deleted/other packages and reports conflict without mutation", async () => {
    await seed([record(1, "2026-11-24"), record(2, "2026-11-26"), record(3, "2026-11-27", 1, 999), record(4, "2026-11-25", 2)]);
    const copied = await service.copyWeekSchedules(copyPayload);
    assert.deepEqual(withoutIds(copied), withoutIds(legacy.copyWeekSchedules(copyPayload)));
    const before = await service.listSchedulesByScope("HISTORY");
    await assert.rejects(service.copyWeekSchedules(copyPayload), (error: any) => error.statusCode === 409 && error.message === "目标周已有排课。");
    assert.deepEqual(await service.listSchedulesByScope("HISTORY"), before);
    const currentPayload = { id: 100, courseId: 101, coursePackageId: 1, date: today };
    await service.saveSchedule(currentPayload); legacy.saveSchedule(currentPayload);
    const fromCurrent = { coursePackageId: 1, sourceWeekStart: current, targetWeekStart: "2026-12-14" };
    assert.deepEqual(withoutIds(await service.copyWeekSchedules(fromCurrent)), withoutIds(legacy.copyWeekSchedules(fromCurrent)));
  });

  test("copy to current week keeps elapsed dates and requires confirmation only for today onward", async () => {
    await seed([record(1, source), record(2, "2026-11-26"), record(3, "2026-11-28"),
      record(4, current, 1, 101, 99), record(5, today, 1, 101, 88), record(6, today, 2, 101, 77)]);
    const payload = { ...copyPayload, targetWeekStart: current };
    await assert.rejects(service.copyWeekSchedules(payload, null, { today }), (error: any) => error.statusCode === 409);
    const actual = await service.copyWeekSchedules({ ...payload, replaceExisting: true }, null, { today });
    const expected = legacy.copyWeekSchedules({ ...payload, replaceExisting: true }, null, { today });
    assert.deepEqual(withoutIds(actual), withoutIds(expected));
    assert.deepEqual(actual.map(item => item.date), [today, "2026-12-05"]);
    assert.equal((await repository.getScheduleRecord(4))!.duration, 99);
    assert.equal((await repository.getScheduleRecord(6))!.duration, 77);
    assert.deepEqual(withoutIds(await service.listSchedulesByScope("HISTORY")), withoutIds(legacy.listSchedulesByScope("HISTORY")));
  });

  test("copy validation errors and empty copyable dates match legacy messages", async () => {
    await seed([record(1, source), record(2, "2026-11-24", 2, 999)]);
    const payloads = [{}, { ...copyPayload, sourceWeekStart: "bad" }, { ...copyPayload, sourceWeekStart: "2026-11-24" },
      { ...copyPayload, sourceWeekStart: "2026-02-30" }, { ...copyPayload, sourceWeekStart: future },
      { ...copyPayload, targetWeekStart: source }, { ...copyPayload, sourceWeekStart: current, targetWeekStart: current },
      { ...copyPayload, sourceWeekStart: "2026-11-16" }, { ...copyPayload, coursePackageId: 2 }, { ...copyPayload, targetWeekStart: current }];
    for (const payload of payloads) {
      let message = "";
      try { legacy.copyWeekSchedules(payload, null, { today }); } catch (error) { message = (error as Error).message; }
      assert.ok(message, JSON.stringify(payload));
      await assert.rejects(service.copyWeekSchedules(payload, null, { today }), error => (error as Error).message === message);
    }
    assert.equal((await service.listSchedulesByScope("HISTORY")).length, 2);
  });

  test("legacy copyLastWeek and prune retain deleted-course history and snapshots", async () => {
    await seed([record(1, "2026-11-26"), record(2, "2026-11-29", 1, 999), record(3, today, 1, 999), record(4, future, 1, 999)]);
    assert.deepEqual(withoutIds(await service.copyLastWeekSchedules(1)), withoutIds(legacy.copyLastWeekSchedules(1)));
    const actual = await service.pruneFutureDeletedCourseSchedules({ today });
    assert.deepEqual(actual, legacy.pruneFutureDeletedCourseSchedules({ today }));
    assert.equal((await repository.getScheduleRecord(2))!.courseName, "Deleted historical name");
    assert.equal((await service.listSchedulesByScope("HISTORY")).find(item => item.id === 2)!.courseDeleted, true);
    assert.equal(await repository.getScheduleRecord(3), null);
  });

  test("two concurrent copies serialize conflict detection and allocate unique IDs", async () => {
    await seed([record(1, "2026-11-26"), record(2, "2026-11-27")]);
    const results = await Promise.allSettled([service.copyWeekSchedules(copyPayload), service.copyWeekSchedules(copyPayload)]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const failure = results.find(result => result.status === "rejected") as PromiseRejectedResult;
    assert.equal(failure.reason.statusCode, 409);
    assert.equal((await service.listSchedulesByWeekDate(future)).schedules.length, 2);
    const ids: number[] = [];
    for (let batch = 0; batch < 3; batch++) {
      const writes = await Promise.allSettled(Array.from({ length: 4 }, () => service.saveSchedule({ courseId: 101, coursePackageId: 1, date: today })));
      for (const result of writes) { if (result.status === "rejected") throw result.reason; ids.push(result.value!.id); }
    }
    assert.equal(new Set(ids).size, 12);
  });

  test("overwrite failure after delete and first insert rolls back all rows; reconnect reads committed state", async () => {
    await seed([record(1, "2026-11-26"), record(2, "2026-11-27"), record(3, future, 1, 101, 99)]);
    const before = await service.listSchedulesByScope("HISTORY");
    let inserts = 0;
    const failing: ScheduleUnitOfWork = { transaction: work => uow!.transaction(tx => work({
      async query(sql, params) {
        if (sql.startsWith("INSERT INTO course_schedules") && ++inserts === 2) throw new Error("injected second insert failure");
        return tx.query(sql, params);
      }
    })) };
    const failingService = new CourseSchedulesService(new ScheduleRepository(failing), port, () => now);
    await assert.rejects(failingService.copyWeekSchedules({ ...copyPayload, replaceExisting: true }), /second insert/);
    assert.deepEqual(await service.listSchedulesByScope("HISTORY"), before);
    await uow!.close();
    uow = createPgUnitOfWork(config);
    repository = new ScheduleRepository(uow);
    service = new CourseSchedulesService(repository, port, () => now);
    assert.deepEqual(await service.listSchedulesByScope("HISTORY"), before);
  });

  test("course dependency failure rejects without writing or pretending empty content", async () => {
    const failing = new CourseSchedulesService(repository, { async readSnapshot() { throw new Error("content unavailable"); } });
    await assert.rejects(failing.saveSchedule({ courseId: 101, date: today }), /content unavailable/);
    await assert.rejects(failing.listSchedulesByWeekDate(), /content unavailable/);
    assert.deepEqual(await service.listSchedulesByScope("HISTORY"), []);
  });
});
