import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { buildActionThumbnailKey } from "../../src/services/media-thumbnails.ts";
import { createMockDatabaseState } from "../fixtures/mock-db.ts";
import { startContractServer } from "../helpers/contract-server.ts";

const auth = "/api/browser-auth/coach-web";
const playback = "/api/tv/playback-sessions";
const packages = "/api/coach/course-packages";
const activate = "/api/coach/active-course-package";
const plan = "/api/tv/course-plan/show";
const scope = { venueId: "venue-a", accountNamespace: "venue-a" };
const currentPath = playback + "/current?" + new URLSearchParams({accountNamespace: scope.accountNamespace, venueId: scope.venueId});
const credentials = {username: "coach", password: "ios-contract-fixture"};
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const daily = "/api/tv/daily-bundle?" + new URLSearchParams({accountNamespace: scope.accountNamespace, date: day, timeZone: "Asia/Shanghai"});
const beginTime = new Date(day + "T10:00:00+08:00").toISOString();
const filename = "ios-action.mp4";
const mediaPath = "/api/media/" + filename;
const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP7//2Q==", "base64");
const videoSample = Buffer.from("000000186674797069736f6d0000020069736f6d69736f32", "hex");

let api: Awaited<ReturnType<typeof startContractServer>>;
let cookie: string;
let session: string;

beforeEach(async () => {
  const seed = createMockDatabaseState();
  seed.users[0].passwordDigest = createHash("md5").update(credentials.password).digest("hex");
  seed.users[0].coursePackageIds = [1,2];
  seed.venues[0].coursePackageIds = [1,2];
  const media = {filename, url: mediaPath, type: "video/mp4", sizeBytes: videoSample.length};
  const action = {...seed.actions[0], media};
  api = await startContractServer(createMockDatabaseState({
    ...seed,
    actions: [action, ...seed.actions.slice(1)],
    media: [media],
    schedules: [{id: 71, courseId: 101, coursePackageId: 1, beginTime, duration: 45}],
    tvScreens: [{...scope, deviceId: "ios-session-tv", screenNumber: 2, lastSeenAt: new Date().toISOString()}]
  }));
  const mediaRoot = path.join(api.root, "media");
  fs.writeFileSync(path.join(mediaRoot, filename), videoSample);
  const thumbnailDir = path.join(mediaRoot, "_action-thumbnails");
  fs.mkdirSync(thumbnailDir, {recursive: true});
  fs.writeFileSync(path.join(thumbnailDir, buildActionThumbnailKey(action) + ".jpg"), jpeg);
  cookie = "";
  session = "";
});

afterEach(async () => {
  vi.restoreAllMocks();
  await api?.close();
});

function request(endpoint: string, method = "GET", body?: object) {
  // The production prefix /infini is removed by Nginx, which supplies the forwarded HTTPS scheme.
  const headers = new Headers({Origin: "https://" + new URL(api.baseURL).host, "X-Forwarded-Proto": "https",
    "X-Infini-Client": "coach-web", Accept: "application/json"});
  if (cookie) headers.set("Cookie", cookie);
  if (session) headers.set("X-Infini-Session", session);
  if (body) headers.set("Content-Type", "application/json");
  return api.request(endpoint, {method, headers, body: body && JSON.stringify(body)});
}

async function json(endpoint: string, method = "GET", body?: object, status = 200) {
  const response = await request(endpoint, method, body);
  const payload = await response.json();
  expect(response.status, endpoint + " " + JSON.stringify(payload.message)).toBe(status);
  return payload;
}

async function login() {
  const response = await request(auth + "/login", "POST", credentials);
  expect(response.status).toBe(200);
  const header = response.headers.get("set-cookie") || "";
  expect(header).toMatch(/^infini-session-coach-web=[^;]+;/);
  expect(header).toMatch(/;\s*Secure(?:;|$)/i);
  cookie = header.split(";")[0];
  const {data} = await response.json();
  expect(data).toMatchObject({username: credentials.username, ...scope, access_token: expect.any(String)});
  session = data.access_token;
}

function command() { return {...scope, commandId: randomUUID()}; }
function planBody(playbackSessionId: string) {
  return {...command(), scheduleId: "71", courseId: 101, courseName: "Mock Strength", playbackSessionId};
}

async function scheduledCommand() {
  const [slot] = (await json(daily)).schedules;
  return {...command(), scheduleId: String(slot.id), courseId: slot.courseId,
    scheduledStartAtMs: Date.parse(slot.beginTime), bundleChecksum: slot.contentChecksum ?? ""};
}

async function current() {
  const envelope = await json(currentPath);
  return envelope.session ?? envelope.data;
}

function notifications() { return api.published.map(entry => (entry.body as {payload: object}).payload); }

test("IOS-AUTH secure login, bodyless restore/logout, stale public identity and revoked session", async () => {
  const failure = await json(auth + "/login", "POST", {...credentials, password: "invalid"}, 403);
  expect(failure).toMatchObject({code: "INVALID_CREDENTIALS", message: expect.any(String)});
  await login();
  expect((await json(auth + "/refresh", "POST")).data).toMatchObject({...scope, username: "coach", access_token: session});
  const original = session;
  session = "stale-public-session";
  expect(await json(auth + "/logout", "POST", undefined, 409)).toMatchObject({code: "SESSION_CHANGED"});
  session = original;
  expect(await json(auth + "/logout", "POST")).toMatchObject({ok: true});
  expect(await json(auth + "/refresh", "POST", undefined, 401)).toMatchObject({code: "SESSION_EXPIRED", message: expect.any(String)});
});

test("IOS-RETRY access expiry is reported before execution; refresh and retry of the iOS UUID publish once", async () => {
  await login();
  const body = planBody("");
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 13 * 3600 * 1000);
  expect(await json(plan, "POST", body, 401)).toMatchObject({code: "ACCESS_EXPIRED", message: expect.any(String)});
  expect(notifications()).toHaveLength(0);
  expect((await json(auth + "/refresh", "POST")).data.access_token).toBe(session);
  await json(plan, "POST", body);
  expect(notifications()).toEqual([expect.objectContaining({...body, type: "show_course_plan"})]);
});

test("IOS-DAY and IOS-SCREENS match the Swift schedule, script and screen decoding fields", async () => {
  await login();
  const {schedules} = await json(daily);
  expect(schedules).toHaveLength(1);
  const [slot] = schedules;
  expect(String(slot.id)).toBe("71");
  expect(slot).toMatchObject({courseId: 101, courseName: "Mock Strength", beginTime: expect.any(String), duration: 45});
  expect(Date.parse(slot.beginTime)).toBe(Date.parse(beginTime));
  const {sections, training} = slot.course.script;
  expect(sections.warmup.items[0].actionName).toBe("Air Squat");
  expect(sections.cooldown.items[0].actionName).toBe("Stretch");
  const [screen] = training.videoGroups[0].screens;
  expect(screen.screenIndex).toBe(1);
  expect(String(screen.videoCards[0].actionId)).toBe("1");
  const {screens} = await json("/api/tv/screens");
  for (const item of screens) {
    expect(item).toMatchObject({deviceId: expect.any(String), online: expect.any(Boolean)});
    expect(Number.isInteger(item.screenNumber)).toBe(true);
  }
  expect(screens).toContainEqual(expect.objectContaining({deviceId: "ios-session-tv", screenNumber: 2, online: true}));
  expect(screens).toContainEqual(expect.objectContaining({deviceId: "", online: false}));
});

test("IOS-PACKAGES numeric coursePackageId and UUID select the package observed on reload", async () => {
  await login();
  const before = (await json(packages)).data;
  expect(before.activeCoursePackageId).toBe(1);
  expect((before.packages ?? before.items)).toContainEqual(expect.objectContaining({id: 2, name: expect.any(String)}));
  expect(await json(activate, "POST", {coursePackageId: 999, commandId: randomUUID()}, 400)).toMatchObject({message: expect.any(String)});
  expect((await json(packages)).data.activeCoursePackageId).toBe(1);
  const switched = await json(activate, "POST", {coursePackageId: 2, commandId: randomUUID()});
  expect(switched.data.activeCoursePackageId).toBe(2);
  expect((await json(packages)).data.activeCoursePackageId).toBe(2);
  expect((await json(daily)).schedules).toEqual([]);
});

test("IOS-PLAY and IOS-PLAN full iOS payloads progress from preview to termination through the current-session endpoint", async () => {
  await login();
  expect(await current()).toBeNull();
  const scheduled = await scheduledCommand();
  await json(playback + "/preview", "POST", scheduled);
  const preview = await current();
  expect(preview).toMatchObject({id: expect.any(String), state: "PREVIEW", scheduleId: "71"});
  const body = planBody(preview.id);
  await json(plan, "POST", body);
  expect(notifications()).toContainEqual(expect.objectContaining({...body, type: "show_course_plan"}));
  const route = playback + "/" + encodeURIComponent(preview.id);
  await json(route + "/start", "POST", {...scheduled, ...command(), startDelayMs: 5000});
  expect(await current()).toMatchObject({id: preview.id, state: "RUNNING"});
  for (const [action, state] of [["pause", "PAUSED"], ["resume", "RUNNING"]]) {
    await json(route + "/" + action, "POST", command());
    expect(await current()).toMatchObject({id: preview.id, state});
  }
  await json(route + "/terminate", "POST", command());
  expect(await current()).toBeNull();
});

test("IOS-START direct start from an idle schedule accepts the same fields as start from preview", async () => {
  await login();
  const body = {...await scheduledCommand(), startDelayMs: 5000};
  await json(playback + "/start-from-schedule", "POST", body);
  expect(await current()).toMatchObject({id: expect.any(String), scheduleId: "71", state: "RUNNING"});
});

test("IOS-MEDIA thumbnail bytes, absent thumbnail, and unauthenticated AVPlayer byte range", async () => {
  await login();
  const thumbnail = await request("/api/actions/1/thumbnail");
  expect(thumbnail.status).toBe(200);
  expect(thumbnail.headers.get("content-type")).toBe("image/jpeg");
  expect(Buffer.from(await thumbnail.arrayBuffer())).toEqual(jpeg);
  expect(await json("/api/actions/2/thumbnail", "GET", undefined, 404)).toMatchObject({message: expect.any(String)});
  const media = await api.request(mediaPath, {headers: {Range: "bytes=0-1"}});
  expect(media.status).toBe(206);
  expect(media.headers.get("content-type")).toBe("video/mp4");
  expect(media.headers.get("content-range")).toBe("bytes 0-1/" + videoSample.length);
  expect(Buffer.from(await media.arrayBuffer())).toEqual(videoSample.subarray(0,2));
});

test("gateway HEAD on media and action thumbnails preserves GET metadata with an empty body", async () => {
  await login();
  for (const resource of [mediaPath, "/api/actions/1/thumbnail"]) {
    const get = await request(resource);
    const head = await request(resource,"HEAD");
    expect(get.status).toBe(200);
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe(get.headers.get("content-type"));
    expect(head.headers.get("content-length")).toBe(String((await get.arrayBuffer()).byteLength));
    expect(await head.text()).toBe("");
  }
});
