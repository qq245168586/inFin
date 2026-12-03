import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { test } from "vitest";
import { createCourseCatalogHttpHandler } from "../src/services/course-catalog/http.js";
import type { CourseCatalogApplication } from "../src/services/course-catalog/application.js";
import type { IdentityPort } from "../src/services/service-runtime/identity.js";

test("catalog HTTP owner returns false without authentication/body/response work for unowned routes", async () => {
  const handler = createCourseCatalogHttpHandler({} as CourseCatalogApplication, {} as IdentityPort);
  for (const [method, path] of [["GET", "/api/meta"], ["GET", "/api/admin/course-packages/1"],
    ["POST", "/api/admin/venues/1/course-packages"], ["PUT", "/api/admin/course-packages/1"], ["GET", "/api/schedules"]]) {
    assert.equal(await handler({ method } as IncomingMessage, {} as ServerResponse, new URL(path, "http://localhost")), false);
  }
});
