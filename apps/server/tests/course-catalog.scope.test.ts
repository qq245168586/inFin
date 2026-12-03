import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { CoursePackageScope } from "../src/services/course-catalog/scope.js";
import { createMockDatabaseState } from "./fixtures/mock-db.ts";
import { importStore } from "./helpers/store.ts";

test("client contract fixture scope matches the original JSON core, including GLOBAL extensions", async t => {
  vi.resetModules();
  await importStore(t, createMockDatabaseState());
  const core = await import("../src/data/json-store/core.js");
  const requestedIds = [0, 1, 2, 999, "2", "invalid", null, -1];
  const users = [null, ...core.state.users,
    { role: "editor", coursePackageIds: [1, 1, "2", 999] },
    { role: "editor", coursePackageIds: [] },
    { role: "editor", coursePackageIds: [1] },
    { role: "superadmin", coursePackageIds: [] },
    { username: " zhiyou ", role: "editor", coursePackageIds: [] },
    { username: "13689547720", role: "editor", coursePackageIds: [] }];
  for (const mode of ["client-fixture", "explicit-global", "unknown-scope"]) {
    if (mode !== "client-fixture") {
      core.state.coursePackages[1].accessScope = mode === "explicit-global" ? "GLOBAL" : "unknown";
      core.state.coursePackages[1].courseIds = [101, 98765];
    }
    const scope = new CoursePackageScope(core.state.coursePackages, core.state.courses);
    for (const user of users) {
      assert.deepEqual(scope.listCoursePackagesForUser(user, "2026-12-03"), core.listCoursePackagesForUser(user), mode);
      assert.equal(scope.isSuperAdminUser(user), core.isSuperAdminUser(user));
      for (const requested of requestedIds) {
        assert.equal(scope.userCanAccessCoursePackage(user, requested), core.userCanAccessCoursePackage(user, requested));
        assert.equal(scope.requestUsesGlobalCoursePackage(user, requested), core.requestUsesGlobalCoursePackage(user, requested));
        assert.deepEqual(scope.getUserVisibleCoursePackageIdSet(user, requested), core.getUserVisibleCoursePackageIdSet(user, requested));
        assert.deepEqual(scope.getUserVisibleCourseIdSet(user, requested), core.getUserVisibleCourseIdSet(user, requested));
      }
    }
    for (const requested of requestedIds) {
      assert.deepEqual(scope.getCoursePackageCourseIdSet(requested), core.getCoursePackageCourseIdSet(requested));
      for (const courseId of [101, 98765, 0, "101", 999]) {
        assert.equal(scope.coursePackageAllowsCourse(requested, courseId), core.coursePackageAllowsCourse(requested, courseId));
      }
    }
  }
});

test("GLOBAL grant does not expand package menu; explicit PACKAGE_ONLY restricts even superadmin", () => {
  const scope = new CoursePackageScope([
    { id: 1, accessScope: "PACKAGE_ONLY", courseIds: [999] },
    { id: 2, accessScope: "GLOBAL", courseIds: [999] },
    { id: 3, accessScope: null }
  ], [{ id: 101, coursePackageId: 1 }, { id: 202, coursePackageId: 3 }]);
  const granted = { role: "editor", coursePackageIds: [2] };
  assert.deepEqual(scope.getUserVisibleCoursePackageIdSet(granted), new Set([2]));
  assert.deepEqual(scope.getUserVisibleCourseIdSet(granted), new Set([101, 202]));
  assert.equal(scope.getUserVisibleCoursePackageIdSet(granted, 2), null);
  assert.deepEqual(scope.getUserVisibleCoursePackageIdSet({ coursePackageIds: [1] }, 2), new Set());
  assert.deepEqual(scope.getUserVisibleCoursePackageIdSet({ role: "superadmin" }, 1), new Set([1]));
  assert.deepEqual(scope.getUserVisibleCourseIdSet({ role: "superadmin" }, 1), new Set([999, 101]));
  assert.equal(scope.coursePackageAllowsCourse(1, 999), true);
  assert.equal(scope.coursePackageAllowsCourse(2, 999), false);
  assert.deepEqual(scope.getUserVisibleCourseIdSet({ coursePackageIds: [999] }), new Set());
});
