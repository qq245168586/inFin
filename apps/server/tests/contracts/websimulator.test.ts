import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { createMockDatabaseState } from "../fixtures/mock-db.ts";
import { startContractServer } from "../helpers/contract-server.ts";

const username = "coach";
const password = "simulator-http-fixture";
const filename = "simulator-fixture.mp4";
const mediaUrl = "/api/media/" + filename;
// Only the container signature and HTTP bytes are tested here.
const mediaBytes = Buffer.alloc(2048);
mediaBytes.writeUInt32BE(24, 0);
mediaBytes.write("ftypisom", 4);

let api: Awaited<ReturnType<typeof startContractServer>>;
type Browser = { headers: Record<string, string>; expiresAt: number };
let course: Browser;

async function login(client: string): Promise<Browser> {
  const response = await api.request("/api/browser-auth/" + client + "/login", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: api.baseURL, "X-Infini-Client": client },
    body: JSON.stringify({ username, password })
  });
  expect(response.status).toBe(200);
  const cookie = response.headers.get("set-cookie");
  expect(cookie).toContain("infini-session-" + client + "=");
  const { data } = await response.json();
  return { headers: { Cookie: cookie!.split(";")[0], "X-Infini-Client": client,
    "X-Infini-Session": data.access_token, Referer: api.baseURL + "/infini/websimulator/?courseId=101" },
    expiresAt: data.expires_at };
}

function getCourse(id: number, headers = course.headers) {
  return api.request("/api/meta?courseId=" + id + "&courseDetail=full&includeSchedules=0&includeTemplates=0", { headers });
}

beforeAll(async () => {
  const state = createMockDatabaseState();
  state.users[0].passwordDigest = createHash("md5").update(password).digest("hex");
  state.users[0].passwordPlain = password;
  const nextCourse = structuredClone(state.courses[0]);
  nextCourse.id = 102;
  nextCourse.name = "Simulator second course";
  state.courses.push(nextCourse);
  state.coursePackages[0].courseIds.push(102);
  const video = { id: 10, kind: "video", type: "video/mp4", originalName: filename, filename,
    url: mediaUrl, sizeBytes: mediaBytes.length, checksum: createHash("sha256").update(mediaBytes).digest("hex") };
  api = await startContractServer(createMockDatabaseState({ ...state, media: [video],
    actions: state.actions.map(action => action.id === 1 ? { ...action, media: video } : action) }));
  await writeFile(path.join(api.root, "media", filename), mediaBytes);
  course = await login("course-web");
});

afterAll(async () => { await api?.close(); });

test("SIM-COURSE-01: one full course and its action media, other courses are summaries", async () => {
  const response = await getCourse(101);
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload).toMatchObject({ coursesMode: "mixed", schedules: { currentWeek: [], lastWeek: [], history: [] },
    templates: { warmup: [], cooldown: [], training: [], course: [] } });
  const selected = payload.courses.find((item: {id: number}) => item.id === 101);
  expect(selected.script.sections.warmup.items[0].actionId).toBe("1");
  expect(selected.script.training.videoGroups[0].screens).toHaveLength(3);
  const summary = payload.courses.find((item: {id: number}) => item.id === 102);
  expect(summary.name).toBe("Simulator second course");
  expect(summary).not.toHaveProperty("script");
  expect(payload.actions).toContainEqual(expect.objectContaining({ id: 1, media: expect.objectContaining({ url: mediaUrl }) }));
});

test("SIM-COURSE-02: missing course ID leaves a summary collection", async () => {
  const response = await getCourse(99881);
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.coursesMode).toBe("summary");
  expect(payload.courses.some((item: {id: number; script?: unknown}) => item.id === 99881 || item.script)).toBe(false);
});

test("SIM-AUTH-01: refresh an expired Course lease before retrying the simulator query", async () => {
  const tab = await login("course-web");
  const clock = vi.spyOn(Date, "now").mockReturnValue(tab.expiresAt + 1000);
  try {
    const expired = await getCourse(101, tab.headers);
    expect(expired.status).toBe(401);
    expect(await expired.json()).toMatchObject({ code: "ACCESS_EXPIRED" });
    const refresh = await api.request("/api/browser-auth/course-web/refresh", { method: "POST",
      headers: { ...tab.headers, Origin: api.baseURL, "Content-Type": "application/json" }, body: "{}" });
    expect(refresh.status).toBe(200);
    expect(await refresh.json()).toMatchObject({ data: { access_token: tab.headers["X-Infini-Session"], token_type: "Session" } });
    const retried = await getCourse(101, tab.headers);
    expect(retried.status).toBe(200);
    expect((await retried.json()).coursesMode).toBe("mixed");
  } finally { clock.mockRestore(); }
});

test("SIM-AUTH-02: a visible session identifier or another client's cookie cannot authenticate", async () => {
  const coach = await login("coach-web");
  for (const cookie of ["", coach.headers.Cookie]) {
    const response = await getCourse(101, { ...course.headers, Cookie: cookie });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "SESSION_EXPIRED" });
  }
});

test("SIM-MEDIA-01: the action URL returns the complete video bytes and a missing file gets 404", async () => {
  const payload = await (await getCourse(101)).json();
  const url = payload.actions.find((action: {id: number}) => action.id === 1).media.url;
  const response = await api.request(url, { headers: course.headers });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toMatch(/^video\/mp4/);
  expect(Number(response.headers.get("content-length"))).toBe(mediaBytes.length);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(mediaBytes);
  const missing = await api.request("/api/media/missing-simulator.mp4", { headers: course.headers });
  expect(missing.status).toBe(404);
});

function upload(id: string, body: string, headers = course.headers, type = "application/x-ndjson") {
  return api.request("/api/websimulator/diagnostics", { method: "POST", keepalive: true,
    headers: { ...headers, Origin: api.baseURL, "Content-Type": type, "X-Infini-Log-Id": id }, body });
}

test("SIM-LOG-01: a lost acknowledgement can be retried with the original UUID", async () => {
  const id = randomUUID();
  const body = JSON.stringify({ id, occurredAt: new Date().toISOString(), type: "DOWNLOAD_ERROR", code: "INVALID_VIDEO",
    message: "Unexpected video header", stackTrace: "", context: { courseId: 101, actionId: 1,
      component: "media-cache", endpoint: mediaUrl, stage: "validate_video", httpStatus: 200 } });
  for (const expected of [201, 200]) {
    const response = await upload(id, body);
    expect(response.status).toBe(expected);
    expect(await response.json()).toMatchObject({ data: { logId: id, duplicate: expected === 200 } });
  }
});

test("SIM-LOG-02: reject wrong content type, malformed NDJSON and unauthenticated uploads", async () => {
  const id = randomUUID();
  const wrongType = await upload(id, "{}", course.headers, "application/json");
  expect(wrongType.status).toBe(415);
  expect(await wrongType.json()).toMatchObject({ code: "INVALID_LOG_CONTENT_TYPE" });
  const malformed = await upload(id, "{");
  expect(malformed.status).toBe(400);
  expect(await malformed.json()).toMatchObject({ code: "INVALID_LOG_EVENT" });
  const unauthenticated = await upload(id, "{}", { ...course.headers, Cookie: "" });
  expect(unauthenticated.status).toBe(401);
  expect(await unauthenticated.json()).toMatchObject({ code: "SESSION_EXPIRED" });
});
