import assert from "node:assert/strict";
import { test } from "vitest";
import { CourseCatalogApplication, type CatalogOperation } from "../src/services/course-catalog/application.js";
import { CoursePackageRepository } from "../src/services/course-catalog/repository.js";

test("application requires authorization on every API and never substitutes a reference guard", async () => {
  const calls: string[] = [];
  const repository = new CoursePackageRepository({ transaction: async () => { throw new Error("must not reach SQL"); } },
    { withDeletionGuard: async () => { throw new Error("must not reach guard"); } });
  const app = new CourseCatalogApplication(repository, {
    async authorize(_actor, operation) { calls.push(operation); throw new Error("permission denied"); }
  }, { async readCourses() { throw new Error("must not read courses"); } });
  const actor = { subject: "editor-id", user: { role: "editor", coursePackageIds: [1] } };
  for (const invoke of [() => app.list(actor), () => app.get(actor, 1), () => app.save(actor, { name: "name" }),
    () => app.delete(actor, 1), () => app.listForUser(actor), () => app.readScope(actor, 1)]) {
    await assert.rejects(invoke(), /permission denied/);
  }
  assert.deepEqual(calls, ["list", "get", "save", "delete", "readScope", "readScope"]);
  await assert.rejects(app.list({ subject: "", user: {} }), /Authenticated/);
  await assert.rejects(app.list(null as any), /Authenticated/);
});

test("application returns scoped projection through the shared transaction and propagates dependency failures", async () => {
  const operations: CatalogOperation[] = [];
  const tx = { query: async () => ({ rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] }) };
  const repository = new CoursePackageRepository({ transaction: work => work(tx) },
    { async withDeletionGuard() { throw new Error("guard offline"); } });
  const actor = { subject: "editor-id", user: { role: "editor", coursePackageIds: [1] } };
  const app = new CourseCatalogApplication(repository, { async authorize(_actor, operation) { operations.push(operation); } }, {
    async readCourses(connection) { assert.equal(connection, tx); return [{ id: 101, coursePackageId: 1 }]; }
  });
  assert.deepEqual(await app.listForUser(actor), []);
  assert.deepEqual(await app.readScope(actor, 1), { packageIds: [], courseIds: [], usesGlobalPackage: false });
  await assert.rejects(app.delete(actor, 1), /guard offline/);
  const unavailable = new CourseCatalogApplication(repository, { async authorize() {} }, {
    async readCourses() { throw new Error("course projection unavailable"); }
  });
  await assert.rejects(unavailable.readScope(actor), /course projection unavailable/);
});
