import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createMockDatabaseState } from "../fixtures/mock-db.ts";
import { startContractServer } from "../helpers/contract-server.ts";

const account = "venue-a";
const date = "2026-11-29";
const beginTime = "2026-11-28T16:10:00.000Z"; // 00:10 in Asia/Shanghai
const scheduleId = 7001;
const apiVersion = "1.0.72";
const device = {
  accountNamespace: account, deviceId: "TV-CONTRACT", screenNumber: 3,
  pairToken: "ANDROID-PAIR-FIXTURE", mqttClientId: "android-contract", appVersion: apiVersion,
  playbackState: "IDLE", activeScheduleId: "", previewMode: false, playbackSessionId: "",
  sessionVersion: 0, bundleChecksum: "", playbackElapsedMs: 0, updateState: "IDLE",
  updateTargetVersion: "", updateProgressPercent: 0, updateMessage: "",
  cacheBytes: 17, cacheFileCount: 1, cacheUpdatedAt: beginTime, platform: "tv-android"
};
const session = {
  id: "fixture-preview-id", accountNamespace: account, state: "PREVIEW", version: 4,
  scheduleId: String(scheduleId), courseId: 101, duration: 45, bundleChecksum: "fixture-bundle"
};
const mediaBytes = Buffer.from("android-media-contract-fixture");
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const media = {
  id: 61, filename: "contract.mp4", url: "/api/media/contract.mp4", type: "video/mp4",
  checksum: hash(mediaBytes), sizeBytes: mediaBytes.length
};
const androidHeaders = {Accept: "application/json", "X-Infini-Client": "tv-android", "X-Infini-App-Version": apiVersion};
let api: Awaited<ReturnType<typeof startContractServer>>;

beforeEach(async () => {
  const seed = createMockDatabaseState();
  const schedule = {id: scheduleId, courseId: 101, coursePackageId: 1, beginTime, duration: 45};
  const now = Date.now();
  const ended = {...session, id: "finished-session", accountNamespace: "venue-finished", state: "ENDED",
    createdAtMs: now - 70000, updatedAtMs: now, endedAtMs: now, serverStartAtMs: now - 60000};
  api = await startContractServer(createMockDatabaseState({
    actions: seed.actions.map(action => action.id === 1 ? {...action, media} : action),
    media: [media],
    schedules: [schedule, {...schedule, id: scheduleId + 1, coursePackageId: 2},
      {...schedule, id: scheduleId + 2, beginTime: "2026-11-29T16:10:00.000Z"}],
    playbackSessions: [{...session, updatedAtMs: now, createdAtMs: now}, ended]
  }));
});
afterEach(async () => { await api?.close(); });

async function json(route: string, body?: Record<string, unknown>, status = 200) {
  const response = await api.request("/api/" + route, {
    method: body ? "POST" : "GET",
    headers: {...androidHeaders, ...(body && {"Content-Type": "application/json; charset=utf-8"})},
    body: body && JSON.stringify(body)
  });
  const result = await response.json();
  expect(response.status, route + " " + (result.code || result.message || "")).toBe(status);
  return result;
}
function daily(route: string, namespace = account, deviceId = device.deviceId, day = date) {
  const scope = new URLSearchParams({
    date: day, timeZone: "Asia/Shanghai", accountNamespace: namespace, deviceId, screenNumber: String(device.screenNumber)
  });
  return json("tv/" + route + "?" + scope);
}

test("bind accepts the numbered screen and preserves the registration object decoded by Android", async () => {
  for (const screenNumber of [1, 2, 3, 4, 5]) {
    const result = await json("tv/screens/bind", {...device, screenNumber});
    expect(result).toMatchObject({ok: true, data: {
      accountNamespace: account, deviceId: device.deviceId, screenNumber, online: true,
      appVersion: apiVersion, cacheBytes: 17, cacheFileCount: 1,
      orientation: [2, 4].includes(screenNumber) ? "HORIZONTAL" : "VERTICAL"
    }});
    expect(result.data).not.toHaveProperty("pairToken");
  }
});

test("the native client header preserves browser session and protected console route checks", async () => {
  const browser = await json("browser-auth/coach-web/login", {}, 400);
  expect(browser.code).toBe("INVALID_CLIENT");
  expect((await json("tv/screens", undefined, 400)).code).toBe("INVALID_CLIENT");
  expect((await json("tv/daily-bundle", {}, 400)).code).toBe("INVALID_CLIENT");
});

test("registration rejects out-of-range screen numbers and missing device identity", async () => {
  for (const [route, body] of [
    ["bind", {...device, screenNumber: 0}], ["bind", {...device, screenNumber: 6}],
    ["bind", {...device, deviceId: ""}], ["heartbeat", {...device, screenNumber: -1}],
    ["heartbeat", {...device, screenNumber: 6}], ["heartbeat", {...device, deviceId: ""}]
  ] as const) {
    expect(await json("tv/screens/" + route, body, 400)).toMatchObject({message: expect.any(String)});
  }
});

test("an unbound heartbeat and subsequent stale reports keep pairing screen zero", async () => {
  const heartbeat = (payload: Record<string, unknown>) => json("tv/screens/heartbeat", payload);
  await heartbeat({...device, accountNamespace: "", screenNumber: 0});
  const result = await heartbeat(device);
  expect(result.data).toMatchObject({
    accountNamespace: "", deviceId: device.deviceId, screenNumber: 0, online: true,
    serverNowMs: expect.any(Number), sessionOutdated: false, session: null
  });
});

test("heartbeat distinguishes a stale session, a stale preview mode and an up-to-date TV", async () => {
  await json("tv/screens/bind", device);
  const reported = {...device, playbackState: "PREVIEW", activeScheduleId: String(scheduleId),
    previewMode: true, playbackSessionId: session.id, sessionVersion: session.version,
    bundleChecksum: session.bundleChecksum, playbackElapsedMs: 125, updateState: "DOWNLOADING",
    updateTargetVersion: "1.1.0", updateProgressPercent: 25, updateMessage: "downloading"};
  for (const change of [{sessionVersion: 3}, {previewMode: false}, {playbackSessionId: "retired"}]) {
    const {data} = await json("tv/screens/heartbeat", {...reported, ...change});
    expect(data).toMatchObject({sessionOutdated: true, serverNowMs: expect.any(Number), session});
  }
  const {data} = await json("tv/screens/heartbeat", reported);
  expect(data).toMatchObject({sessionOutdated: false, session: null, serverNowMs: expect.any(Number),
    activeScheduleId: String(scheduleId), playbackSessionId: session.id, playbackElapsedMs: 125,
    updateState: "DOWNLOADING", updateProgressPercent: 25, cacheBytes: 17});
});

test("bound device gets its Shanghai date, active package and identical full and summary checksums", async () => {
  await json("tv/screens/bind", device);
  const bundle = await daily("daily-bundle", "");
  const summary = await daily("daily-checksum", "");
  const item = {id: scheduleId, courseId: 101, courseName: "Mock Strength", version: "2026.01",
    beginTime, duration: 45, coursePackageId: 1, contentChecksum: expect.stringMatching(/\S/)};
  expect(bundle).toMatchObject({date, timeZone: "Asia/Shanghai", coursePackageId: 1,
    scheduleCount: 1, checksum: expect.stringMatching(/\S/), schedules: [{...item, course: {
      script: {sections: {warmup: expect.any(Object)}, training: {videoGroups: expect.any(Array)}}
    }}]});
  expect(summary).toMatchObject({date, checksum: bundle.checksum, scheduleCount: 1, schedules: [item]});
  expect(summary.schedules[0].contentChecksum).toBe(bundle.schedules[0].contentChecksum);
  expect((await daily("daily-bundle", "", "TV-NEW")).schedules).toEqual([]);
  expect(await daily("daily-checksum", account, device.deviceId, "2026-12-01"))
    .toMatchObject({scheduleCount: 0, schedules: [], checksum: expect.any(String)});
});

test("single schedule and daily bundle expose the same script and playable, deduplicated media", async () => {
  await writeFile(path.join(api.root, "media", media.filename), mediaBytes);
  const bundle = await daily("daily-bundle");
  const single = await json("tv/schedule-bundle?scheduleId=" + scheduleId);
  expect(single.schedule).toEqual(bundle.schedules[0]);
  expect(single.resources).toEqual(bundle.resources);
  expect(single.resources).toEqual([expect.objectContaining({key: expect.stringMatching(/\S/),
    url: media.url, filename: media.filename, extension: ".mp4", actionName: "Air Squat",
    checksum: media.checksum, sizeBytes: mediaBytes.length})]);
  const file = await api.request(single.resources[0].url, {headers: {
    "X-Infini-Media-Intent": "cache", "X-Infini-Device-Id": device.deviceId,
    "X-Infini-Screen-Number": String(device.screenNumber),
    "X-Infini-Media-Checksum": single.resources[0].checksum, "X-Infini-App-Version": apiVersion
  }});
  expect(file.status).toBe(200);
  expect(hash(Buffer.from(await file.arrayBuffer()))).toBe(single.resources[0].checksum);
  for (const invalid of ["", "invalid", "999999"]) {
    expect(await json("tv/schedule-bundle?scheduleId=" + invalid, undefined, 404))
      .toMatchObject({message: expect.any(String)});
  }
});

test("current uses the bound device namespace, millisecond clock and top-level session understood by old TVs", async () => {
  await json("tv/screens/bind", device);
  const route = "tv/playback-sessions/current?";
  const result = await json(route + new URLSearchParams({
    deviceId: device.deviceId, accountNamespace: "", screenNumber: String(device.screenNumber)
  }));
  expect(result.serverNowMs).toBeGreaterThan(1_000_000_000_000);
  expect(result.session).toMatchObject({...session, serverStartAtMs: 0, pausedAccumulatedMs: 0,
    pausedAtMs: 0, endedAtMs: 0, terminatedAtMs: 0});
  expect(result.data).toEqual(result.session);
  const ended = await json(route + "deviceId=TV-FINISHED&screenNumber=3&accountNamespace=venue-finished");
  expect(ended.session).toMatchObject({id: "finished-session", state: "ENDED", scheduleId: String(scheduleId)});
  expect(ended.session.endedAtMs).toBeGreaterThan(ended.session.serverStartAtMs);
  expect(await json(route + "deviceId=TV-OTHER&screenNumber=1&accountNamespace=other"))
    .toMatchObject({ok: true, serverNowMs: expect.any(Number), data: null, session: null});
});

test("diagnostic acknowledgement matches the Android log ID on first upload and retry", async () => {
  await json("tv/screens/bind", device);
  const logId = randomUUID();
  const event = {id: logId, type: "PLAYBACK_ERROR", code: "MEDIA_ERROR", message: "Fixture playback error",
    occurredAt: new Date().toISOString()};
  async function upload(token: string) {
    return api.request("/api/tv/diagnostics", {method: "POST", headers: {
      ...androidHeaders, "Content-Type": "application/x-ndjson; charset=utf-8",
      "X-Infini-Device-Id": device.deviceId, "X-Infini-Namespace": account,
      "X-Infini-Screen-Number": String(device.screenNumber), "X-Infini-Pair-Token": token, "X-Infini-Log-Id": logId
    }, body: JSON.stringify(event) + "\n"});
  }
  expect((await upload("MISMATCH")).status).toBe(403);
  for (const expected of [201, 200]) {
    const response = await upload(device.pairToken);
    expect(response.status).toBe(expected);
    expect(await response.json()).toMatchObject({data: {logId, duplicate: expected === 200}});
  }
});

test("TV update listing filters the coach APK and provides a checksum for downloadable bytes", async () => {
  const filename = "fixture-tv-v1.2.3.apk";
  const bytes = Buffer.from("android-package-contract-fixture");
  await writeFile(path.join(api.root, "app-packages", filename), bytes);
  await writeFile(path.join(api.root, "app-packages", "coach-v1.0.0.apk"), "coach-fixture");
  const result = await json("app-packages?platform=tv");
  expect(result.data.packages).toEqual([expect.objectContaining({
    id: expect.anything(), label: expect.stringMatching(/\S/), version: "1.2.3", filename,
    downloadPath: expect.stringMatching(/\S/), checksum: hash(bytes), sizeBytes: bytes.length,
    updateTime: expect.any(String)
  })]);
  const pkg = result.data.packages[0];
  const file = await api.request(pkg.downloadPath);
  expect(file.status).toBe(200);
  expect(hash(Buffer.from(await file.arrayBuffer()))).toBe(pkg.checksum);
  expect((await api.request("/api/app-packages/files/missing.apk")).status).toBe(404);
});
