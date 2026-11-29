import { createHash } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createMockDatabaseState, createMockCourseScript } from "../fixtures/mock-db.ts";
import { startContractServer } from "../helpers/contract-server.ts";
import { addDays } from "../helpers/store.ts";

const credentials = { username: "coach", password: "course-contract-fixture" };
let server: Awaited<ReturnType<typeof startContractServer>>;
let browser: Record<string, string>;
const packageHeader = { "X-Course-Package-Id": "1" };

async function login() {
  const response = await server.request("/api/browser-auth/course-web/login", {
    method: "POST",
    headers: { Origin: server.baseURL, "X-Infini-Client": "course-web", "Content-Type": "application/json" },
    body: JSON.stringify(credentials)
  });
  expect(response.status).toBe(200);
  const { data } = await response.json();
  const cookie = response.headers.get("set-cookie");
  expect(cookie).toContain("infini-session-course-web=");
  expect(cookie).toContain("HttpOnly");
  expect(data).toMatchObject({ token_type: "Session", username: credentials.username });
  return { Origin: server.baseURL, "X-Infini-Client": "course-web", "X-Infini-Session": data.access_token, Cookie: cookie!.split(";")[0] };
}

beforeAll(async () => {
  const state = createMockDatabaseState();
  state.users[0].passwordDigest = createHash("md5").update(credentials.password).digest("hex");
  state.users[0].passwordPlain = credentials.password;
  state.coursePackages = state.coursePackages.map(pkg => pkg.id === 2 ? { ...pkg, accessScope: "GLOBAL" } : pkg);
  state.users[0].coursePackageIds = [1, 2];
  server = await startContractServer(state);
  browser = await login();
});

afterAll(async () => {
  await server?.close();
});

async function json(method: string, path: string, expectedStatus: number, payload?: unknown,
                    extraHeaders: Record<string, string> = {}) {
  const response = await server.request(path, {
    method, headers: { ...browser, ...extraHeaders, "Content-Type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload)
  });
  const result = await response.json();
  expect(response.status, method + " " + path + " " + (result.message || "")).toBe(expectedStatus);
  return result;
}

test("CW-AUTH-01..04: restore the Course cookie, read profile and log out only its session", async () => {
  const other = await login();
  const profile = await json("GET", "/api/user/info", 200, undefined, other);
  expect(profile.data).toMatchObject({ id: 10, username: "coach" });
  const refresh = await json("POST", "/api/browser-auth/course-web/refresh", 200, {}, other);
  expect(refresh.data.access_token).toBe(other["X-Infini-Session"]);
  expect(await json("POST", "/api/browser-auth/course-web/logout", 200, {}, other)).toMatchObject({ ok: true });
  expect(await json("GET", "/api/meta", 401, undefined, other)).toMatchObject({ code: "SESSION_EXPIRED" });
  expect((await json("GET", "/api/user/info", 200)).data.id).toBe(10);
});

test("CW-META-01..02: homepage requests summaries, editor may request one script", async () => {
  const base = "/api/meta?coursePackageId=1&includeSchedules=0";
  const summary = await json("GET", base + "&includeActions=0&includeTemplates=0", 200);
  expect(summary).toMatchObject({ coursesMode: "summary", actions: [], schedules: { currentWeek: [], lastWeek: [], history: [] },
    templates: { warmup: [], cooldown: [], training: [], course: [] } });
  const course = summary.courses.find((item: { id: number }) => item.id === 101);
  expect(course).toMatchObject({ id: 101, name: "Mock Strength", coursePackageId: 1 });
  expect(course).not.toHaveProperty("script");
  const editor = await json("GET", base + "&courseId=101&courseDetail=full", 200);
  expect(editor.coursesMode).toBe("mixed");
  expect(editor.courses.find((item: { id: number }) => item.id === 101).script.metadata.name).toBe("Mock Strength");
  expect(editor.actions).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Air Squat" })]));
});

test("CW-SCOPE-01..02: global reads span packages and preserve ownership when editing", async () => {
  const globalHeader = { "X-Course-Package-Id": "2" };
  const draft = { name: "Global scope fixture", typeIds: [1], coursePackageIds: [2], media: null };
  const created = (await json("POST", "/api/actions", 201, draft, globalHeader)).data;
  expect(created.coursePackageIds).toEqual([2]);
  const scopedActions = async (packageId: number) =>
    (await json("GET", "/api/meta?coursePackageId=" + packageId + "&includeSchedules=0", 200)).actions;
  const globalActions = await scopedActions(2);
  const original = globalActions.find((item: { id: number }) => item.id === 2);
  expect(original.coursePackageIds).toEqual([1]);
  expect(globalActions.map((item: { id: number }) => item.id)).toContain(created.id);
  const updated = (await json("PUT", "/api/actions/2", 200,
    { ...original, description: "Edited via global scope", coursePackageIds: [2] }, globalHeader)).data;
  expect(updated).toMatchObject({ id: 2, coursePackageIds: [1], description: "Edited via global scope" });
  const packageActions = await scopedActions(1);
  expect(packageActions).toContainEqual(expect.objectContaining({ id: 2, description: updated.description }));
  expect(packageActions.map((item: { id: number }) => item.id)).not.toContain(created.id);
});

test.each([["CW-TYPE-01", "action-types"], ["CW-TYPE-02", "lesson-types"]])("%s: add and reselect type in the active package", async (_, resource) => {
  const url = "/api/" + resource;
  const body = { name: "力量 / Сила", coursePackageIds: [1] };
  const created = (await json("POST", url, 201, body, packageHeader)).data;
  expect(created).toMatchObject({ id: expect.any(Number), ...body });
  const again = (await json("POST", url, 201, body, packageHeader)).data;
  expect(again.id).toBe(created.id);
  expect((await json("POST", url, 400, { name: " " }, packageHeader)).message).toEqual(expect.any(String));
});

test("CW-ACTION-01..04: action import, edit, in-use guard, thumbnail fallback and deletion", async () => {
  const draft = { name: "右转 / Turn", typeIds: [1], coursePackageIds: [1], courseTags: [], description: "fixture", media: null };
  const created = (await json("POST", "/api/actions", 201, draft, packageHeader)).data;
  expect(created).toMatchObject({ name: draft.name, typeIds: [1], coursePackageIds: [1] });
  const url = "/api/actions/" + created.id;
  expect((await json("PUT", url, 200, { ...draft, description: "修改" }, packageHeader)).data)
    .toMatchObject({ id: created.id, description: "修改" });
  expect((await json("GET", url + "/thumbnail", 404, undefined, { Accept: "image/jpeg" })).message).toEqual(expect.any(String));
  expect(await json("DELETE", "/api/actions/1", 409, undefined, packageHeader)).toMatchObject({ ok: false });
  expect(await json("DELETE", url, 200, undefined, packageHeader)).toMatchObject({ ok: true });
  const meta = await json("GET", "/api/meta?coursePackageId=1", 200);
  expect(meta.actions.map((item: { id: number }) => item.id)).not.toContain(created.id);
});

test.each([["CW-MEDIA-01", "image", "image/png", "封面.png"], ["CW-MEDIA-02", "video", "video/mp4", "动作.mp4"]])(
  "%s / CW-MEDIA-03: POST file bytes and preserve the resource returned to the editor", async (_, kind, type, filename) => {
    const content = Buffer.from("course-web binary fixture: " + kind);
    const response = await server.request("/api/upload/" + kind + "?filename=" + encodeURIComponent(filename), {
      method: "POST", headers: { ...browser, "Content-Type": type }, body: content
    });
    expect(response.status).toBe(201);
    const { data } = await response.json();
    expect(data).toMatchObject({ id: expect.any(Number), originalName: filename, kind, type, sizeBytes: content.length,
      checksum: createHash("sha256").update(content).digest("hex"), storage: "local" });
    expect(data.url).toMatch(/^\/api\/media\//);
    const download = await server.request(data.url, { headers: browser });
    expect(download.status).toBe(200);
    expect(Buffer.from(await download.arrayBuffer())).toEqual(content);
  });

test("CW-COURSE-01..04: save a script, load detail, edit, reject deletion while scheduled, then delete", async () => {
  const script = createMockCourseScript();
  script.metadata.name = "训练 / Training / Тренировка";
  const draft = { ...script.metadata, script, typeIds: [1], coursePackageId: 1, logoMedia: null };
  const created = (await json("POST", "/api/courses", 201, draft, packageHeader)).data;
  const url = "/api/courses/" + created.id;
  expect(created.name).toBe(script.metadata.name);
  const detail = (await json("GET", url, 200, undefined, packageHeader)).data;
  expect(detail).toMatchObject({ id: created.id, name: script.metadata.name, coursePackageId: 1 });
  expect(detail.script.sections.warmup.items[0].actionId).toBe("1");
  const update = { ...draft, description: "Детали", script: { ...script, metadata: { ...script.metadata, description: "Детали" } } };
  expect((await json("PUT", url, 200, update, packageHeader)).data).toMatchObject({ id: created.id, description: "Детали" });
  const week = (await json("GET", "/api/schedules/week?coursePackageId=1", 200)).data;
  const date = addDays(week.weekStart, 35);
  const schedule = (await json("POST", "/api/schedules", 201, { courseId: created.id, coursePackageId: 1,
    version: draft.version, date, beginTime: date + "T00:00:00+08:00", duration: 0 })).data;
  expect(await json("DELETE", url, 409, undefined, packageHeader)).toMatchObject({ ok: false });
  expect(await json("DELETE", "/api/schedules/" + schedule.id, 200)).toMatchObject({ ok: true });
  expect(await json("DELETE", url, 200, undefined, packageHeader)).toMatchObject({ ok: true });
  expect((await json("GET", url, 404, undefined, packageHeader)).message).toEqual(expect.any(String));
});

test.each(["warmup", "cooldown", "training", "course"] as const)("CW-TEMPLATE-01..03: round trip %s template through the editor collection", async kind => {
  const script = createMockCourseScript();
  const content = kind === "course" ? { script, courseName: script.metadata.name, typeIds: [1], sourceCourseId: 101 }
    : kind === "training" ? { videoGroup: script.training.videoGroups[0] } : { section: script.sections[kind] };
  const draft = { kind, name: "模板 " + kind, coursePackageIds: [1], coursePackageId: 1, ...content };
  const created = (await json("POST", "/api/templates", 201, draft, packageHeader)).data;
  const url = "/api/templates/" + created.id;
  const edited = (await json("PUT", url, 200, { ...draft, name: "修改 " + kind }, packageHeader)).data;
  expect(edited).toMatchObject({ id: created.id, kind, name: "修改 " + kind, coursePackageIds: [1] });
  const meta = () => json("GET", "/api/meta?coursePackageId=1&includeSchedules=0", 200);
  expect((await meta()).templates[kind]).toEqual(expect.arrayContaining([expect.objectContaining({ id: edited.id, name: edited.name })]));
  expect(await json("DELETE", url, 200, undefined, packageHeader)).toMatchObject({ ok: true });
  expect((await meta()).templates[kind].map((item: { id: number }) => item.id)).not.toContain(edited.id);
});

test("CW-SCHEDULE-01..05: light week reads, copy conflict, explicit overwrite, legacy previous-week copy and deletion", async () => {
  const week = async (date = "") => (await json("GET", "/api/schedules/week?coursePackageId=1" + (date ? "&date=" + date : ""), 200)).data;
  const current = await week();
  const source = addDays(current.weekStart, -7);
  const target = addDays(current.weekStart, 14);
  const create = async (date: string) => (await json("POST", "/api/schedules", 201, { courseId: 101, coursePackageId: 1,
    version: "2026.01", date, beginTime: date + "T00:00:00+08:00", duration: 0 })).data;
  expect((await json("POST", "/api/schedules", 400, { coursePackageId: 1 })).message).toEqual(expect.any(String));
  const previous = await create(addDays(source, 6));
  const existing = await create(addDays(target, 2));
  const copy = { sourceWeekStart: source, targetWeekStart: target, coursePackageId: 1, replaceExisting: false };
  expect((await json("POST", "/api/schedules/copy-week", 409, copy)).message).toEqual(expect.any(String));
  expect((await week(target)).schedules.map((item: { id: number }) => item.id)).toEqual([existing.id]);
  await json("POST", "/api/schedules/copy-week", 200, { ...copy, replaceExisting: true });
  const result = await week(target);
  expect(result).toMatchObject({ weekStart: target, weekEndExclusive: addDays(target, 7) });
  expect(result.schedules).toHaveLength(1);
  expect(result.schedules[0]).toMatchObject({ courseId: 101, courseName: "Mock Strength", date: addDays(target, 6) });
  expect(result.schedules[0]).not.toHaveProperty("script");
  const legacy = await json("POST", "/api/schedules/copy-last-week", 200, { coursePackageId: 1 });
  expect(legacy.data).toEqual(expect.arrayContaining([expect.objectContaining({ date: addDays(current.weekStart, 6), courseId: 101 })]));
  expect(await json("DELETE", "/api/schedules/" + previous.id, 200)).toMatchObject({ ok: true });
  expect((await week(source)).schedules).toHaveLength(0);
});
