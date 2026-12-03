import type { IncomingMessage, ServerResponse } from "node:http";
import { readInternalJson } from "../service-runtime/host.js";
import type { CourseHttpHandler } from "../course-catalog/http-common.js";
import type { CourseTvSnapshotService } from "./tv-snapshot.js";

export const COURSE_TV_SNAPSHOT_PATH = "/internal/course/tv-snapshot";
function privateJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}
export function createCourseTvSnapshotHandler(service: Pick<CourseTvSnapshotService, "readSnapshot">,
  authorizeInternal: (request: IncomingMessage) => boolean | Promise<boolean>): CourseHttpHandler {
  if (typeof authorizeInternal !== "function") throw new Error("Explicit internal authorization required");
  return async (request, response, url) => {
    if (url.pathname !== COURSE_TV_SNAPSHOT_PATH) return false;
    if (!await authorizeInternal(request)) {
      privateJson(response, 403, { code: "FORBIDDEN", message: "Internal credential required." }); return true;
    }
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST"); privateJson(response, 405, { code: "METHOD_NOT_ALLOWED" }); return true;
    }
    const input = await readInternalJson(request);
    for (const field of ["date", "timeZone"]) {
      if (input[field] !== undefined && typeof input[field] !== "string") throw new SyntaxError(`Invalid ${field}`);
    }
    if (input.timeZone) {
      try { new Intl.DateTimeFormat("en-CA", { timeZone: input.timeZone as string }); }
      catch { throw new SyntaxError("Invalid timeZone"); }
    }
    for (const field of ["scheduleId", "coursePackageId"]) {
      if (input[field] !== undefined && typeof input[field] !== "string" && typeof input[field] !== "number" && input[field] !== null) throw new SyntaxError(`Invalid ${field}`);
    }
    privateJson(response, 200, { data: await service.readSnapshot(input) });
    return true;
  };
}
