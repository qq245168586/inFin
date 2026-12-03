import { readJsonBody, sendJson } from "../../utils/http.js";
import { authenticateOwnerRequest, type IdentityPort } from "../service-runtime/identity.js";
import { coursePackageRequestScope, sendCourseInputError, type CourseHttpHandler } from "../course-catalog/http-common.js";
import type { CourseSchedulesService } from "./service.js";

type ScheduleHttpService = Pick<CourseSchedulesService, "listSchedulesByScope" | "listSchedulesByWeekDate" | "saveSchedule" |
  "deleteSchedule" | "copyWeekSchedules" | "copyLastWeekSchedules">;

export function createCourseSchedulesHttpHandler(service: ScheduleHttpService, identity: IdentityPort): CourseHttpHandler {
  return async (request, response, url) => {
    const read = request.method === "GET" && ["/api/schedules", "/api/schedules/week"].includes(url.pathname);
    const write = request.method === "POST" && ["/api/schedules", "/api/schedules/copy-week", "/api/schedules/copy-last-week"].includes(url.pathname);
    const remove = request.method === "DELETE" && url.pathname.startsWith("/api/schedules/");
    if (!read && !write && !remove) return false;
    // Legacy reads and delete are optional-auth; selected browser clients still go
    // through cookie, CSRF and session validation in the shared identity adapter.
    const auth = await authenticateOwnerRequest(request, response, url, identity, write ? "user" : "optional");
    if (auth.handled === true) return true;
    if (read) {
      const options = { user: auth.user, coursePackageId: url.searchParams.get("coursePackageId") || "" };
      const data = url.pathname.endsWith("/week")
        ? await service.listSchedulesByWeekDate(url.searchParams.get("date") || "", options)
        : await service.listSchedulesByScope(url.searchParams.get("scope") || "CURRENTWEEK", options);
      sendJson(response, 200, { data }); return true;
    }
    if (remove) {
      sendJson(response, 200, await service.deleteSchedule(url.pathname.slice("/api/schedules/".length))); return true;
    }
    const payload = await readJsonBody(request);
    if (url.pathname === "/api/schedules" && (!payload?.courseId || (!payload?.date && !payload?.beginTime))) {
      sendJson(response, 400, { message: "排课参数不完整。" }); return true;
    }
    try {
      if (url.pathname === "/api/schedules") {
        const data = await service.saveSchedule(payload, auth.user, coursePackageRequestScope(request, url, payload, payload?.coursePackageId));
        sendJson(response, data ? 201 : 404, data ? { data } : { message: "课程不存在。" });
      } else if (url.pathname.endsWith("/copy-last-week")) {
        sendJson(response, 200, { data: await service.copyLastWeekSchedules(payload?.coursePackageId || "", auth.user) });
      } else {
        sendJson(response, 200, { data: await service.copyWeekSchedules(payload || {}, auth.user) });
      }
    } catch (error) {
      if (url.pathname.endsWith("/copy-week") && error instanceof Error && "statusCode" in error && error.statusCode === 409) {
        sendJson(response, 409, { message: error.message });
      } else if (!sendCourseInputError(response, error)) throw error;
    }
    return true;
  };
}
