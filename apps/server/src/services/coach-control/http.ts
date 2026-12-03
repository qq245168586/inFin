import type { IncomingMessage, ServerResponse } from "node:http";
import { sendJson } from "../../utils/http.js";
import { authenticateOwnerRequest, isSuperAdminActor, type IdentityPort, type PublicActor } from "../service-runtime/identity.js";
import { resolveGatewayRoute } from "../compat-gateway/routes.js";
import type { CoachControlService } from "./index.js";
import type { PlaybackAction, PreviewInput, SessionDto } from "./types.js";
import { text } from "./model.js";

export interface CoachDeviceIdentityPort {
  /** Legacy public read scope only. This result is never a device identity or mutation authority. */
  resolve(request: IncomingMessage, query: URLSearchParams): Promise<{ venueId: string; playbackSessionId?: string; previewMode?: boolean } | null>;
}
export interface CoachPlanPort {
  read(venueId: string, packageId: number, courseId: number): Promise<{ name: string; plan: unknown } | null>;
}
export interface CoachHttpDependencies {
  identity: IdentityPort; control: CoachControlService; devices: CoachDeviceIdentityPort; plans: CoachPlanPort; now?: () => number;
}
class HttpIssue extends Error { constructor(readonly status: number, message: string) { super(message); } }
const bad = (message: string): never => { throw new HttpIssue(400, message); };
async function body(req: IncomingMessage): Promise<Record<string, any>> {
  let size = 0; const chunks: Buffer[] = [];
  for await (const chunk of req) { const b = Buffer.from(chunk); size += b.length; if (size > 1024 * 1024) throw new HttpIssue(413, "Request body too large"); chunks.push(b); }
  try { const value = size ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}; if (!value || typeof value !== "object" || Array.isArray(value)) bad("Invalid JSON body"); return value; }
  catch (error) { if (error instanceof HttpIssue) throw error; return bad("Invalid JSON body"); }
}
function validateControl(p: Record<string, any>) {
  const type = text(p.type);
  if (!["refresh_checksum","preview_course","start_course","pause_course","resume_course","terminate_course"].includes(type)) bad("TV 控制指令类型无效。");
  if (type === "refresh_checksum") return;
  if (!text(p.scheduleId)) bad("TV 控制指令缺少 scheduleId。");
  if (!Number.isFinite(Number(p.courseId)) || !(Number(p.courseId) > 0)) bad("TV 控制指令缺少有效的 courseId。");
  if (!Number.isFinite(Number(p.scheduledStartAtMs)) || !(Number(p.scheduledStartAtMs) > 0)) bad("TV 控制指令缺少有效的 scheduledStartAtMs。");
  if (!text(p.playbackSessionId)) bad("TV 控制指令缺少有效的 playbackSessionId。");
  if (["preview_course","start_course"].includes(type) && !text(p.bundleChecksum)) bad("TV 控制指令缺少有效的 bundleChecksum。");
  for (const [kind, field, message] of [["start_course","playbackStartAtMs","开始课程指令缺少有效的 playbackStartAtMs。"],
    ["pause_course","pausedAtMs","暂停课程指令缺少有效的 pausedAtMs。"],["resume_course","resumedAtMs","继续课程指令缺少有效的 resumedAtMs。"]]) {
    if (type === kind && (!Number.isFinite(Number(p[field])) || Number(p[field]) <= 0)) bad(message);
  }
}

/** Owner handler only; unknown routes are untouched for the surrounding router. */
export function createCoachHttpHandler(deps: CoachHttpDependencies): (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean> {
  const { control, identity, devices, plans } = deps, now = deps.now ?? Date.now;
  const active = (s: SessionDto | null) => s && ["PREVIEW","SCHEDULED","RUNNING","PAUSED"].includes(s.state);
  async function venue(user: PublicActor, url: URL, p: Record<string, any> = {}, ownOnly = false): Promise<string> {
    if (!ownOnly && isSuperAdminActor(user)) {
      const requested = text(p.venueId || url.searchParams.get("venueId")); if (requested) return requested;
      const ns = text(p.accountNamespace || url.searchParams.get("accountNamespace"));
      if (ns) return await control.venueForNamespace(ns) ?? bad("场馆不存在。");
    }
    const own = text(user.venueId); if (own) return own;
    const resolved = await control.venueForNamespace(text(user.accountNamespace || user.username));
    if (!resolved) return bad("当前账号尚未绑定场馆。"); return resolved;
  }
  function sessionResponse(res: ServerResponse, session: SessionDto | null, queued = false) {
    sendJson(res, 200, { ok: true, serverNowMs: now(), session, data: session,
      ...(queued ? { mqtt: { sessionEvent: null, compatControl: null, errors: [], queued: true } } : {}) });
  }
  return async (req, res, url) => {
    if (resolveGatewayRoute(req.method || "GET", url.pathname)?.owner !== "coach") return false;
    try {
      const path = url.pathname, admin = path.startsWith("/api/admin/"), current = path === "/api/tv/playback-sessions/current";
      const auth = await authenticateOwnerRequest(req, res, url, identity, admin ? "superadmin" : current ? "optional" : "user");
      if (auth.handled === true) return true;
      const p = req.method === "POST" ? await body(req) : {};
      const u = auth.user;
      if (current) {
        const scoped = Boolean(url.searchParams.get("deviceId") || url.searchParams.get("screenNumber"));
        if (u && !scoped) { const s = await control.current(await venue(u, url)); sessionResponse(res, active(s) ? s : null); return true; }
        const device = await devices.resolve(req, url.searchParams);
        if (!device) { sessionResponse(res,null); return true; }
        let s = await control.current(device.venueId);
        if (!active(s) && device.playbackSessionId) {
          const prior = await control.session(device.venueId, device.playbackSessionId);
          if (prior && (prior.state !== "PREVIEW" || device.previewMode)) s = prior;
        }
        sessionResponse(res, s); return true;
      }
      const adminPackages = path.match(/^\/api\/admin\/venues\/([^/]+)\/(course-packages|active-course-package)(?:\/([^/]+))?$/);
      if (adminPackages) {
        const id = decodeURIComponent(adminPackages[1]);
        let data: unknown;
        if (req.method === "GET") data = await control.packages(id);
        else if (req.method === "DELETE") data = await control.unbind(id, Number(decodeURIComponent(adminPackages[3])));
        else if (adminPackages[2] === "course-packages") data = await control.bind(id, Number(p.coursePackageId));
        else data = await control.setActivePackage(id, Number(p.coursePackageId), text(p.commandId));
        sendJson(res,200,{data}); return true;
      }
      if (path === "/api/coach/course-packages" || path === "/api/coach/active-course-package") {
        const id = await venue(u!, url, p);
        const data = req.method === "GET" ? await control.packages(id) : await control.setActivePackage(id,Number(p.coursePackageId),text(p.commandId));
        sendJson(res,200,{data}); return true;
      }
      if (path === "/api/admin/tv-control" || path === "/api/tv/control") {
        let payload: Record<string, any>, id: string;
        if (admin) {
          payload = p.payload;
          const ns = text(p.accountNamespace || payload?.accountNamespace || payload?.venueId);
          if (!ns) bad("缺少有效的场馆 namespace。");
          if (!payload || typeof payload !== "object" || Array.isArray(payload) || !text(payload.type)) return bad("缺少有效的 TV 指令 payload。");
          id = await control.venueForNamespace(ns) ?? bad("场馆不存在。");
          payload = { ...payload, type:text(payload.type),source:payload.source || "admin-web" };
        } else { validateControl(p); id = await venue(u!, url, {}, true); payload = { ...p,source:p.source || "coach-web",playbackSessionId:text(p.playbackSessionId),bundleChecksum:text(p.bundleChecksum) }; }
        sendJson(res,200,{ok:true,data:await control.queueControl(id,payload)}); return true;
      }
      const id = await venue(u!, url, p);
      if (path === "/api/tv/course-plan/show") {
        if (!text(p.commandId)) bad("commandId 不能为空。");
        const courseId = Number(p.courseId); if (!Number.isFinite(courseId) || courseId <= 0) bad("请提供有效的 courseId。");
        const captured = await control.captureVenue(id);
        const plan = await plans.read(id,captured.activeCoursePackageId,courseId);
        if (!plan) throw new HttpIssue(404,"课程不存在。");
        const data = await control.queueControl(id,{type:"show_course_plan",source:"coach-web",commandId:text(p.commandId),scheduleId:String(p.scheduleId || ""),
          courseId,courseName:String(p.courseName || plan.name),playbackSessionId:String(p.playbackSessionId || ""),coursePlan:plan.plan,requestedAt:now()},captured.revision);
        sendJson(res,200,{ok:true,data}); return true;
      }
      if (req.method === "POST" && ["/api/tv/playback-sessions/preview","/api/tv/playback-sessions/start-from-schedule"].includes(path)) {
        if (!text(p.commandId)) bad("commandId 不能为空。");
        const input: PreviewInput = { ...p, commandId:text(p.commandId), scheduleId:text(p.scheduleId),createdBy:u!.username };
        const session = path.endsWith("/preview") ? await control.preview(id,input) : await control.startFromSchedule(id,input);
        sessionResponse(res,session,true); return true;
      }
      const match = path.match(/^\/api\/tv\/playback-sessions\/([^/]+)(?:\/(start|pause|resume|end|terminate))?$/)!;
      const sid = decodeURIComponent(match[1]);
      if (req.method === "POST" && !text(p.commandId)) bad("commandId 不能为空。");
      const session = req.method === "GET" ? await control.session(id,sid) : await control.command(id,sid,match[2] as PlaybackAction,{...p,commandId:text(p.commandId)});
      if (!session) throw new HttpIssue(404,"playback session 不存在。");
      sessionResponse(res,session,req.method === "POST");
    } catch (error) {
      if (res.headersSent) { res.destroy(); return true; }
      const message = error instanceof Error ? error.message : "";
      const code = (error as { code?: string })?.code;
      if (error instanceof HttpIssue) sendJson(res,error.status,{message});
      else if (error instanceof URIError) sendJson(res,400,{message:"Invalid URL encoding"});
      else if (code === "ACTIVE_PLAYBACK_SESSION" || message === "CONTROL_CHANGED") sendJson(res,409,{message});
      else if (["commandId 不能为空。","当前 session 状态不允许开始课程。","当前 session 状态不允许暂停。","当前 session 状态不允许继续。",
        "场馆至少需要绑定一个课程包。","场馆正在上课，不能调整或切换课程包。","该课程包未绑定到当前场馆。","课程包不存在。","未找到对应的课程排课。","场馆未绑定课程包。"].includes(message)) sendJson(res,400,{message});
      else if (message === "场馆不存在。") sendJson(res,404,{message});
      else sendJson(res,503,{code:"COACH_UNAVAILABLE",message:"Coach dependency unavailable"});
    }
    return true;
  };
}
