import type { IncomingMessage, ServerResponse } from "node:http";
import { sendJson } from "../../utils/http.js";

export type CourseHttpHandler = (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean>;

/** Only known business/input failures become 400; SQL/RPC failures reach the owner's 503 boundary. */
export function sendCourseInputError(response: ServerResponse, error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ("code" in error) return false;
  const message = error.message;
  if (/^(当前账号不能访问这个课程包。|当前账号不能保存其它课程包的数据。|当前账号没有绑定课程包。|请选择课程包。|该课程不属于当前课程包，不能排课。|排课日期无效。|课程包名称不能为空。)$/.test(message)
    || /^(来源周|目标周)(必须是|无效|没有|和目标周)/.test(message)
    || /^Invalid (course package ID|source ordinal|name|description|accessScope|isDefault|createTime|updateTime|courseIds)$/.test(message)
    || /^(Expected (acyclic|plain) JSON data|Invalid time value)$/.test(message)) {
    sendJson(response, 400, { message });
    return true;
  }
  return false;
}

export function coursePackageRequestScope(request: IncomingMessage, url: URL, payload: Record<string, any>, fallback: unknown = 0) {
  const raw = url.searchParams.get("coursePackageId") || request.headers["x-course-package-id"]
    || payload?.requestCoursePackageId || payload?.currentCoursePackageId || fallback;
  const coursePackageId = Number(raw) || 0;
  return coursePackageId > 0 ? { coursePackageId } : {};
}
