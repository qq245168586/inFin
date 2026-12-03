import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { test } from "vitest";
import { createCourseSchedulesHttpHandler } from "../src/services/course-schedules/http.js";
import type { CourseSchedulesService } from "../src/services/course-schedules/service.js";
import type { IdentityPort } from "../src/services/service-runtime/identity.js";
import { coursePackageRequestScope } from "../src/services/course-catalog/http-common.js";

test("schedule HTTP owner does not intercept content/meta, internal TV or unsupported routes", async () => {
  const handler = createCourseSchedulesHttpHandler({} as CourseSchedulesService, {} as IdentityPort);
  for (const [method, path] of [["GET", "/api/meta"], ["POST", "/api/courses"], ["GET", "/api/schedules/1"],
    ["PUT", "/api/schedules/1"], ["POST", "/internal/course/tv-snapshot"]]) {
    assert.equal(await handler({ method } as IncomingMessage, {} as ServerResponse, new URL(path, "http://localhost")), false);
  }
});

test("schedule request scope exactly follows query/header/payload alias precedence", () => {
  const req = { headers: { "x-course-package-id": "2" } } as unknown as IncomingMessage;
  const scope = (query: string, payload = {}) => coursePackageRequestScope(req, new URL("http://localhost/" + query), payload, 5);
  assert.deepEqual(scope("?coursePackageId=1", { requestCoursePackageId: 3, currentCoursePackageId: 4 }), { coursePackageId: 1 });
  assert.deepEqual(scope("", { requestCoursePackageId: 3 }), { coursePackageId: 2 });
  assert.deepEqual(scope("?coursePackageId=0"), {});
  assert.deepEqual(scope("?coursePackageId=invalid"), {});
  req.headers = {};
  assert.deepEqual(scope("", { requestCoursePackageId: 3, currentCoursePackageId: 4 }), { coursePackageId: 3 });
  assert.deepEqual(scope("", { currentCoursePackageId: 4 }), { coursePackageId: 4 });
  assert.deepEqual(scope(""), { coursePackageId: 5 });
});
