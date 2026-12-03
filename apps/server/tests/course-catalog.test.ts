import assert from "node:assert/strict";
import { test } from "vitest";
import { assertJsonValue, packageId, serializeCoursePackage } from "../src/services/course-catalog/model.js";

test("package serialization isolates absent, null and unknown access scopes", () => {
  for (const accessScope of [undefined, null, "", "unknown", "GLOBALish"]) {
    const result = serializeCoursePackage({ id: 4, name: null, accessScope, extra: "private", courseIds: [9, 2, 9] }, "now");
    assert.equal(result.accessScope, "PACKAGE_ONLY");
    assert.equal(result.name, "默认课程包");
    assert.deepEqual(result.courseIds, [9, 2]);
    assert.equal(result.courseCount, 2);
    assert.equal(Object.hasOwn(result, "extra"), false);
  }
  assert.equal(serializeCoursePackage({ id: 4, accessScope: " global " }, "now").accessScope, "GLOBAL");
});

test("IDs cannot silently lose precision or be coerced into a different stored ID", () => {
  for (const id of [0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => packageId(id));
  assert.equal(packageId(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
});

test("unknown extensions reject silent JSON data loss", () => {
  for (const value of [undefined, NaN, Infinity, 1n, new Date(), { unknown: undefined }, [undefined]]) {
    assert.throws(() => assertJsonValue(value));
  }
  const cycle: any = {};
  cycle.self = cycle;
  assert.throws(() => assertJsonValue(cycle));
  assert.doesNotThrow(() => assertJsonValue({ old: [null, "", 0, false, { nested: "中文" }] }));
});
