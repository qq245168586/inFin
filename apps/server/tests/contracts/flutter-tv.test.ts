import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createMockDatabaseState } from "../fixtures/mock-db.ts";
import { startContractServer } from "../helpers/contract-server.ts";

const identity = { deviceId: "TV-FLUTTER-FIXTURE", accountNamespace: "venue-a", screenNumber: 3 };
const token = "ACED0001";
const day = "2026-05-21";
const beginTime = day + "T11:00:00+08:00";
const file = "flutter-fixture.mp4";
const bytes = Buffer.from("synthetic video for the Flutter contract");
const checksum = createHash("sha256").update(bytes).digest("hex");
const asset = { id: 731, filename: file, url: "/api/media/" + file, type: "video/mp4", checksum, sizeBytes: bytes.length };
const headers = {
  "X-Infini-App-Version": "0.1.0",
  "X-Infini-Device-Id": identity.deviceId,
  "X-Infini-Pair-Token": token,
  "X-Infini-Screen-Number": String(identity.screenNumber),
  "X-Infini-Namespace": identity.accountNamespace
};
const reg = {
  ...identity, pairToken: token, mqttClientId: "flutter-TV-FLUTTER-FIXTURE-123456", appVersion: "0.1.0", platform: "tv-android",
  playbackState: "IDLE", activeScheduleId: "", previewMode: false, playbackSessionId: "", sessionVersion: 0,
  bundleChecksum: "", playbackElapsedMs: 0, updateState: "", updateTargetVersion: "", updateProgressPercent: 0,
  updateMessage: "", cacheBytes: 0, cacheFileCount: 0, cacheUpdatedAt: ""
};
const scope = { deviceId: identity.deviceId, accountNamespace: identity.accountNamespace, screenNumber: "3" };
const scoped = (route: string, query: Record<string, string> = {}) =>
  "/api/tv/" + route + "?" + new URLSearchParams({ ...scope, ...query });
const daily = (route: string, date = day) => scoped(route, { date, timeZone: "Asia/Shanghai" });
const fixturePassword = "coach-contract-fixture";
let api: Awaited<ReturnType<typeof startContractServer>>;
beforeEach(async () => {
  const seed = createMockDatabaseState();
  const actions = seed.actions.map(action => action.id === 1 ? { ...action, media: asset } : action);
  seed.users[0].passwordDigest = createHash("md5").update(fixturePassword).digest("hex");
  api = await startContractServer(createMockDatabaseState({
    actions, users: seed.users, media: [asset],
    schedules: [{ id: 141, courseId: 101, coursePackageId: 1, beginTime, duration: 45 }]
  }));
  await fs.writeFile(path.join(api.root, "media", file), bytes);
});
afterEach(async () => { await api?.close(); });

async function json(route: string, body?: object, status = 200, identityHeaders: Record<string, string> = headers) {
  const response = await api.request(route, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...identityHeaders, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  expect(response.status, route).toBe(status);
  return response.json();
}

const bind = () => json("/api/tv/screens/bind", reg);

test("FTV-BIND/HEARTBEAT independent app reports presence without a browser client selector", async () => {
  const unbound = await json("/api/tv/screens/heartbeat", { ...reg, accountNamespace: "", screenNumber: 0 }, 200, {
    "X-Infini-Device-Id": identity.deviceId, "X-Infini-Pair-Token": token, "X-Infini-App-Version": "0.1.0"
  });
  expect(unbound.data).toMatchObject({ deviceId: identity.deviceId, accountNamespace: "", screenNumber: 0 });
  expect((await bind()).data).toMatchObject(identity);
  const heartbeat = await json("/api/tv/screens/heartbeat", reg);
  expect(heartbeat.data).toMatchObject({ ...identity, sessionOutdated: false, session: null });
  expect(heartbeat.data.serverNowMs).toBeGreaterThan(0);
});

test.each([0, 6])("FTV-BIND rejects registration for screen %i", async screenNumber => {
  const data = await json("/api/tv/screens/bind", { ...reg, screenNumber }, 400);
  expect(data.message).toEqual(expect.any(String));
});

test("FTV-DAILY/SCHEDULE exposes matching daily and per-course hashes with readable scripts", async () => {
  await bind();
  const summary = await json(daily("daily-checksum"));
  const full = await json(daily("daily-bundle"));
  const single = await json("/api/tv/schedule-bundle?scheduleId=141");
  expect(full).toMatchObject({ date: day, timeZone: "Asia/Shanghai", scheduleCount: 1, checksum: expect.any(String) });
  expect(summary.checksum).toBe(full.checksum);
  expect(full.schedules).toHaveLength(1);
  const schedule = full.schedules[0];
  expect(schedule).toMatchObject({ id: 141, courseId: 101, course: {
    script: { metadata: { name: "Mock Strength" }, training: { videoGroups: expect.any(Array) } }
  } });
  expect(Date.parse(schedule.beginTime)).toBe(Date.parse(beginTime));
  expect(schedule.contentChecksum.length).toBeGreaterThan(0);
  expect(schedule.contentChecksum).not.toBe(full.checksum);
  expect(summary.schedules[0].contentChecksum).toBe(schedule.contentChecksum);
  expect(single.schedule).toEqual(schedule);
  expect(single.resources).toEqual(full.resources);
  expect((await json(daily("daily-bundle", "2026-05-22"))).schedules).toEqual([]);
  expect((await json("/api/tv/schedule-bundle?scheduleId=absent", undefined, 404)).message).toEqual(expect.any(String));
});

test("FTV-MEDIA streams the advertised resource to the Dart video cache", async () => {
  await bind();
  const bundle = await json(daily("daily-bundle"));
  expect(bundle.resources).toHaveLength(1);
  const [resource] = bundle.resources;
  expect(resource).toMatchObject({ filename: file, extension: ".mp4", checksum, sizeBytes: bytes.length });
  const response = await api.request(resource.url, {
    headers: { ...headers, "X-Infini-Media-Intent": "cache", "X-Infini-Media-Checksum": checksum }
  });
  expect(response.status).toBe(200);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
});

test("FTV-CURRENT/FTV-MQTT-SESSION reconciles the scoped session hint through the authoritative HTTP endpoint", async () => {
  await bind();
  const route = scoped("playback-sessions/current");
  const idle = await json(route);
  expect(idle.session).toBeNull();
  expect(idle.serverNowMs).toBeGreaterThan(0);
  const login = await api.request("/api/browser-auth/coach-web/login", {
    method: "POST", headers: { Origin: api.baseURL, "X-Infini-Client": "coach-web", "Content-Type": "application/json" },
    body: JSON.stringify({ username: "coach", password: fixturePassword })
  });
  expect(login.status).toBe(200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const coach = { Origin: api.baseURL, "X-Infini-Client": "coach-web", Cookie: cookie,
    "X-Infini-Session": (await login.json()).data.access_token };
  const command = { commandId: "flutter-preview-fixture", scheduleId: "141", courseId: 101,
    scheduledStartAtMs: Date.parse(beginTime), accountNamespace: identity.accountNamespace };
  await json("/api/tv/course-plan/show", { ...command, commandId: "flutter-plan-fixture", playbackSessionId: "" }, 200, coach);
  expect(api.published).toContainEqual({ path: "/tv/control", body: expect.objectContaining({
    accountNamespace: identity.accountNamespace, qos: 0, retain: false, payload: expect.objectContaining({
      type: "show_course_plan", scheduleId: "141", courseId: 101, playbackSessionId: "", coursePlan: { sections: [] }
    })
  }) });
  expect((await json(route)).session).toBeNull();
  const preview = await json("/api/tv/playback-sessions/preview", command, 200, coach);
  const observed = await json(route);
  const contentChecksum = (await json("/api/tv/schedule-bundle?scheduleId=141")).schedule.contentChecksum;
  expect(observed.session).toMatchObject({
    id: preview.session.id, state: "PREVIEW", scheduleId: "141", courseId: 101,
    version: expect.any(Number), bundleChecksum: contentChecksum
  });
  const base = { accountNamespace: identity.accountNamespace, retain: false };
  expect(api.published).toContainEqual({ path: "/tv/session", body: expect.objectContaining({
    ...base, qos: 1, payload: expect.objectContaining({ type: "session_updated", sessionId: observed.session.id,
      state: "PREVIEW", version: observed.session.version, serverNowMs: expect.any(Number) })
  }) });
  expect(api.published).toContainEqual({ path: "/tv/control", body: expect.objectContaining({
    ...base, qos: 0, payload: expect.objectContaining({ type: "preview_course", playbackSessionId: observed.session.id,
      scheduleId: "141", courseId: 101, scheduledStartAtMs: Date.parse(beginTime), bundleChecksum: contentChecksum })
  }) });
  expect((await json("/api/tv/screens/heartbeat", reg)).data.sessionOutdated).toBe(true);
  const synced = { ...reg, playbackState: "PREVIEW", previewMode: true, activeScheduleId: "141",
    playbackSessionId: observed.session.id, sessionVersion: observed.session.version, bundleChecksum: contentChecksum };
  expect((await json("/api/tv/screens/heartbeat", synced)).data).toMatchObject({ sessionOutdated: false, session: null });
  for (const [action, state] of [["start", "RUNNING"], ["pause", "PAUSED"], ["resume", "RUNNING"], ["terminate", "TERMINATED"]]) {
    const result = await json("/api/tv/playback-sessions/" + encodeURIComponent(observed.session.id) + "/" + action,
      { commandId: "flutter-" + action, accountNamespace: identity.accountNamespace, startDelayMs: 500 }, 200, coach);
    const timingFields: Record<string, unknown> = action === "start" ? { playbackStartAtMs: expect.any(Number), bundleChecksum: contentChecksum }
      : action === "pause" ? { pausedAtMs: expect.any(Number) } : action === "resume" ? { resumedAtMs: expect.any(Number) } : {};
    expect(api.published).toContainEqual({ path: "/tv/control", body: expect.objectContaining({
      ...base, qos: 0, payload: expect.objectContaining({ type: action + "_course", playbackSessionId: observed.session.id,
        scheduleId: "141", courseId: 101, ...timingFields })
    }) });
    expect(api.published).toContainEqual({ path: "/tv/session", body: expect.objectContaining({
      ...base, qos: 1, payload: expect.objectContaining({ type: "session_updated", sessionId: observed.session.id,
        state, version: result.session.version, serverNowMs: expect.any(Number) })
    }) });
  }
});

test("FTV-PACKAGES retains the legacy TV feed DTO and integrity metadata", async () => {
  const name = "tv-1.2.3.apk";
  await fs.writeFile(path.join(api.root, "app-packages", name), bytes);
  const result = await json("/api/app-packages?platform=tv");
  expect(result.data.packages).toHaveLength(1);
  const [pkg] = result.data.packages;
  expect(pkg).toMatchObject({ id: expect.any(Number), label: expect.any(String), platform: "tv", filename: name,
    version: "1.2.3", checksum, sizeBytes: bytes.length, downloadPath: expect.any(String), updateTime: expect.any(String) });
  const response = await api.request(pkg.downloadPath, { headers });
  expect(response.status).toBe(200);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
});

async function upload(id: string, event: Record<string, string>, identityHeaders = headers) {
  return api.request("/api/tv/diagnostics", {
    method: "POST", headers: { ...identityHeaders, "X-Infini-Log-Id": id, "Content-Type": "application/x-ndjson" },
    body: JSON.stringify(event) + "\n"
  });
}

test("FTV-DIAGNOSTICS preserves the existing UUID log acknowledgement and replay", async () => {
  await bind();
  const id = randomUUID();
  const event = { id, occurredAt: new Date().toISOString(), type: "NETWORK_ERROR", code: "FIXTURE_TIMEOUT", message: "Synthetic event" };
  const first = await upload(id, event);
  expect(first.status).toBe(201);
  expect((await first.json()).data.logId).toBe(id);
  const replay = await upload(id, event);
  expect(replay.status).toBe(200);
  expect((await replay.json()).data).toMatchObject({ logId: id, duplicate: true });
});

test("FTV-DIAGNOSTICS authenticates Dart's durable SHA-256 event and acknowledges exact replays", async () => {
  await bind();
  const id = createHash("sha256").update("stable-flutter-fixture").digest("hex");
  const event = { id, time: "2026-05-21T03:12:00.123456Z", type: "MQTT_ERROR", code: "MQTT_APPLY", message: "MQTT event rejected" };
  const denied = await upload(id, event, { ...headers, "X-Infini-Pair-Token": "BAD00000" });
  expect(denied.status).toBe(403);
  const first = await upload(id, event);
  expect(first.status).toBe(201);
  expect((await first.json()).data).toMatchObject({ logId: id, duplicate: false });
  const replay = await upload(id, event);
  expect(replay.status).toBe(200);
  expect((await replay.json()).data).toMatchObject({ logId: id, duplicate: true });
  expect((await upload(id, { ...event, message: "Another event" })).status).toBe(409);
  expect((await upload(id.slice(1), event)).status).toBe(400);
  expect((await upload(id, { ...event, time: "invalid" })).status).toBe(400);
  expect((await upload(id, { ...event, id: "f".repeat(64) })).status).toBe(400);
  const { TvDiagnosticFiles } = await import("../../src/services/tv-diagnostic-files.ts");
  const store = new TvDiagnosticFiles(path.join(api.root, "tv-diagnostics"));
  const persisted = await store.query({ deviceId: identity.deviceId });
  expect(persisted.items).toHaveLength(1);
  expect(persisted.items[0]).toMatchObject({ id, logId: id, occurredAt: "2026-05-21T03:12:00.123Z" });
});
