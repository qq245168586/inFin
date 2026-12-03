import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "vitest";
import { Client } from "pg";
import { createPgUnitOfWork } from "../src/data/postgres/index.js";
import { sortByNewest } from "../src/utils/record-order.js";
import { CoursePackageRepository } from "../src/services/course-catalog/repository.js";
import type { CourseCatalogUnitOfWork, CoursePackageReferences, PackageReferences } from "../src/services/course-catalog/transaction.js";

// Opt in explicitly; never discover a production host from application config.
const postgresTestConfigured = process.env.CI === "true" || [
  "INFINI_POSTGRES_HOST", "INFINI_POSTGRES_PORT", "INFINI_POSTGRES_USER",
  "INFINI_POSTGRES_PASSWORD", "INFINI_POSTGRES_DATABASE", "INFINI_POSTGRES_TEST_ALLOW_CREATE"
].some(key => process.env[key] !== undefined);
test.skipIf(!postgresTestConfigured)("course catalog real PostgreSQL CRUD, source order, concurrency, rollback and reconnect", async () => {
  const suffix = randomBytes(8).toString("hex");
  const database = `infini_rehearsal_${suffix}`;
  const user = `catalog_${suffix}`;
  const password = randomBytes(24).toString("hex");
  const host = process.env.INFINI_POSTGRES_HOST!;
  assert.ok(host, "Explicit INFINI_POSTGRES_HOST required");
  assert.equal(process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE, "1", "Explicit test database creation opt-in required");
  const port = Number(process.env.INFINI_POSTGRES_PORT);
  assert.ok(Number.isInteger(port) && port > 0, "Explicit INFINI_POSTGRES_PORT required");
  assert.ok(process.env.INFINI_POSTGRES_USER, "Explicit test admin user required");
  assert.notEqual(process.env.INFINI_POSTGRES_PASSWORD, undefined, "Explicit test admin password required");
  const adminConfig = { host, port, user: process.env.INFINI_POSTGRES_USER,
    password: process.env.INFINI_POSTGRES_PASSWORD, database: process.env.INFINI_POSTGRES_DATABASE || "postgres" };
  const admin = new Client(adminConfig);
  await admin.connect();
  let ddlConnection: Client | undefined;
  const config = { host, port, user, password, database, allowInsecureLoopback: true };
  const units: ReturnType<typeof createPgUnitOfWork>[] = [];
  let refs: PackageReferences = { hasVenueBindings: false, hasSchedules: false, hasOwnedCourses: false };
  let guardHeld = false;
  const references: CoursePackageReferences = {
    async withDeletionGuard(_id, work) {
      guardHeld = true;
      try { return await work(refs); } finally { guardHeld = false; }
    }
  };
  const now = "2026-12-03T02:00:00.000Z";
  try {
    const version = await admin.query("SHOW server_version_num");
    assert.equal(Math.floor(Number(version.rows[0].server_version_num) / 10000), 17);
    // PostgreSQL utility statements cannot bind identifiers/passwords. These values
    // are generated hex-only here, never interpolated from environment or user input.
    await admin.query(`CREATE ROLE "${user}" LOGIN PASSWORD '${password}'`);
    await admin.query(`CREATE DATABASE "${database}"`);
    ddlConnection = new Client({ ...adminConfig, database });
    await ddlConnection.connect();
    const ddl = await readFile(new URL("../src/services/course-catalog/001-course-packages.sql", import.meta.url), "utf8");
    for (const statement of ddl.split(";").map(value => value.trim()).filter(Boolean)) await ddlConnection.query(statement);
    await ddlConnection.query(`GRANT USAGE ON SCHEMA public TO "${user}"`);
    await ddlConnection.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${user}"`);
    await ddlConnection.query(`GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${user}"`);
    const uow = createPgUnitOfWork(config);
    units.push(uow);
    const repository = new CoursePackageRepository(uow, references, () => now);

    const raw = { id: 5000, name: " 包 / Пакет ", description: null, accessScope: null,
      isDefault: false, createTime: "2020-01-01", courseIds: [9, 2, 9],
      historical: { nested: [null, "未知字段", { ok: true }] } };
    assert.deepEqual(await repository.insertRecord(raw), raw);
    assert.deepEqual(await repository.getRecord(5000), raw);
    const view = await repository.get(5000);
    assert.equal(view!.name, "包 / Пакет");
    assert.equal(view!.accessScope, "PACKAGE_ONLY");
    assert.deepEqual(view!.courseIds, [9, 2]);
    assert.equal(view!.courseCount, 2);
    assert.equal(Object.hasOwn(view!, "historical"), false);
    await repository.insertRecord({ id: 4000, courseIds: null, name: null });
    assert.deepEqual(await repository.getRecord(4000), { id: 4000, courseIds: null, name: null });
    await repository.insertRecord({ id: 4001 });
    assert.deepEqual(await repository.getRecord(4001), { id: 4001 });

    const saved = await repository.save({ id: 5000, name: "x'); DROP TABLE course_packages; --", courseIds: [888], accessScope: " global " });
    assert.equal(saved.accessScope, "GLOBAL");
    assert.deepEqual(saved.courseIds, [9, 2]);
    assert.equal(saved.createTime, "2020-01-01");
    assert.deepEqual((await repository.getRecord(5000))!.historical, raw.historical);
    assert.equal((await repository.get(5000))!.name, "x'); DROP TABLE course_packages; --");
    const created = await repository.save({ id: 999999, name: "", courseIds: [888] });
    assert.notEqual(created.id, 999999);
    assert.ok(created.id > 5000);
    assert.equal(created.name, "默认课程包");
    assert.deepEqual(created.courseIds, []);

    const concurrent: Awaited<ReturnType<typeof repository.save>>[] = [];
    // Keep four actual concurrent writers within the UoW's five-connection budget.
    for (let batch = 0; batch < 6; batch++) {
      const results = await Promise.allSettled(Array.from({ length: 4 }, (_, i) => repository.save({ name: `parallel-${batch}-${i}` })));
      for (const result of results) {
        if (result.status === "rejected") throw result.reason;
        concurrent.push(result.value);
      }
    }
    assert.equal(new Set(concurrent.map(record => record.id)).size, 24);
    assert.ok(concurrent.every(record => record.id > 5000));
    assert.equal((await repository.list()).length, 28);

    // Fail after the parent insert and after replacing existing links, respectively.
    await assert.rejects(repository.insertRecord({ id: 7000, name: "rollback", courseIds: [1, -2] }), /Invalid/);
    assert.equal(await repository.get(7000), null);
    const before = await repository.getRecord(5000);
    const broken: CourseCatalogUnitOfWork = {
      transaction: work => uow.transaction(tx => work({
        async query(sql, values) {
          if (sql.startsWith("INSERT INTO course_package_links")) throw new Error("injected link failure");
          return tx.query(sql, values);
        }
      }))
    };
    await assert.rejects(new CoursePackageRepository(broken, references).save({ id: 5000, name: "lost update" }), /injected/);
    assert.deepEqual(await repository.getRecord(5000), before);

    const defaultPackage = await repository.save({ name: "default", isDefault: true });
    assert.deepEqual(await repository.delete(defaultPackage.id), { ok: false, message: "默认课程包不能删除。" });
    refs = { hasVenueBindings: true, hasSchedules: true, hasOwnedCourses: true };
    assert.deepEqual(await repository.delete(5000), { ok: false, message: "课程包已绑定场馆，不能删除。" });
    refs.hasVenueBindings = false;
    assert.deepEqual(await repository.delete(5000), { ok: false, message: "课程包已有排课，不能删除。" });
    const failedReferences: CoursePackageReferences = { async withDeletionGuard() { throw new Error("coach unavailable"); } };
    await assert.rejects(new CoursePackageRepository(uow, failedReferences).delete(5000), /coach unavailable/);
    assert.ok(await repository.get(5000));
    refs.hasSchedules = false;
    const failedDelete: CourseCatalogUnitOfWork = { transaction: work => uow.transaction(async tx => {
      await work(tx);
      throw new Error("failure before commit");
    }) };
    await assert.rejects(new CoursePackageRepository(failedDelete, references).delete(5000), /before commit/);
    assert.deepEqual(await repository.getRecord(5000), before);
    const guardedUow: CourseCatalogUnitOfWork = { async transaction(work) {
      const result = await uow.transaction(work);
      assert.equal(guardHeld, true, "guard must remain held through commit");
      return result;
    } };
    assert.deepEqual(await new CoursePackageRepository(guardedUow, references).delete(5000), { ok: true });
    assert.equal(await repository.get(5000), null);
    assert.deepEqual(await repository.delete(5000), { ok: false, message: "课程包不存在。" });
    const retained = await ddlConnection.query("SELECT * FROM course_package_links WHERE package_id = $1 ORDER BY sort_order", [5000]);
    assert.deepEqual(retained.rows.map(row => Number(row.course_id)), [9, 2]);

    // Insert in a different order than both IDs and source ordinals. Include invalid,
    // absent, null, empty and equal timestamps: use the ORIGINAL comparator as oracle.
    const preceding = (await repository.readScopeSnapshot(async () => [])).packages;
    const ordered = [
      { id: 8008, name: "source-first", updateTime: now },
      { id: 8002, name: "same-time", updateTime: now },
      { id: 8009, name: "invalid-date", updateTime: "not-a-date" },
      { id: 8001, name: "fallback-create", updateTime: "", createTime: now },
      { id: 8006, name: "null-date", updateTime: null, createTime: "2020-01-01" },
      { id: 8003, name: "missing-date" }
    ];
    for (const index of [3, 5, 1, 4, 0, 2]) await repository.insertRecord(ordered[index], 1000 + index);
    const expectedOrder = sortByNewest([...preceding, ...ordered]).map(record => record.id);
    assert.deepEqual((await repository.list()).map(record => record.id), expectedOrder);
    await assert.rejects(repository.insertRecord({ id: 9000 }, 1000), /unique|duplicate/i);
    assert.equal(await repository.get(9000), null);
    await repository.save({ id: 8008, name: "updated-same-time" });
    assert.deepEqual((await repository.list()).map(record => record.id), expectedOrder);
    const appended = await repository.save({ name: "appended" });
    const ordinalRows = await ddlConnection.query("SELECT id, source_ordinal FROM course_packages WHERE id = ANY($1::bigint[]) ORDER BY source_ordinal", [[...ordered.map(record => record.id), appended.id]]);
    assert.deepEqual(ordinalRows.rows.map(row => Number(row.id)), [...ordered.map(record => record.id), appended.id]);

    const snapshot = await repository.list();
    await uow.close();
    const reopened = createPgUnitOfWork(config);
    units.push(reopened);
    const fresh = new CoursePackageRepository(reopened, references, () => now);
    assert.deepEqual(await fresh.list(), snapshot);
    assert.equal(await fresh.get(5000), null);
    assert.deepEqual(await fresh.getRecord(4000), { id: 4000, courseIds: null, name: null });
  } finally {
    try { await Promise.all(units.map(unit => unit.close())); }
    finally {
      try {
        await ddlConnection?.end();
        await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
      }
      finally {
        try { await admin.query(`DROP ROLE IF EXISTS "${user}"`); }
        finally { await admin.end(); }
      }
    }
  }
}, 60_000);
