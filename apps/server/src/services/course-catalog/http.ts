import { readJsonBody, sendJson } from "../../utils/http.js";
import { authenticateOwnerRequest, type IdentityPort } from "../service-runtime/identity.js";
import type { CourseCatalogApplication } from "./application.js";
import { sendCourseInputError, type CourseHttpHandler } from "./http-common.js";

type CatalogHttpService = Pick<CourseCatalogApplication, "list" | "get" | "save" | "delete">;
const collection = "/api/admin/course-packages";

export function createCourseCatalogHttpHandler(service: CatalogHttpService, identity: IdentityPort): CourseHttpHandler {
  return async (request, response, url) => {
    const collectionRoute = url.pathname === collection && ["GET", "POST"].includes(request.method || "");
    const itemRoute = url.pathname.startsWith(collection + "/") && ["PATCH", "DELETE"].includes(request.method || "");
    if (!collectionRoute && !itemRoute) return false;
    const auth = await authenticateOwnerRequest(request, response, url, identity, "superadmin");
    if (auth.handled === true) return true;
    const actor = { subject: String(auth.user!.id), user: auth.user! };
    if (collectionRoute && request.method === "GET") {
      sendJson(response, 200, { data: await service.list(actor) }); return true;
    }
    const rawId = itemRoute ? url.pathname.slice(collection.length + 1) : "";
    if (itemRoute && (!rawId || rawId.includes("/"))) {
      sendJson(response, 404, { message: "Route not found." }); return true;
    }
    const id = Number(rawId);
    const validId = Number.isSafeInteger(id) && id > 0;
    if (request.method === "DELETE") {
      const result = validId ? await service.delete(actor, id) : { ok: false, message: "课程包不存在。" };
      sendJson(response, result.ok ? 200 : 409, result); return true;
    }
    const existing = itemRoute && validId ? await service.get(actor, id) : null;
    if (itemRoute && !existing) { sendJson(response, 404, { message: "课程包不存在。" }); return true; }
    const payload = await readJsonBody(request);
    if (payload === null) { sendJson(response, 400, { message: "保存课程包失败。" }); return true; }
    try {
      const data = await service.save(actor, existing ? { ...payload, id: existing.id } : payload);
      sendJson(response, existing ? 200 : 201, { data });
    } catch (error) { if (!sendCourseInputError(response, error)) throw error; }
    return true;
  };
}
