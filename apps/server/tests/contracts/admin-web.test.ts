import { createHash } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createMockDatabaseState } from "../fixtures/mock-db.ts";
import { startContractServer } from "../helpers/contract-server.ts";

const credentials = { username: "admin-contract-fixture", password: "only-for-contracts" };
const admin = "/api/browser-auth/admin-web";
let server: Awaited<ReturnType<typeof startContractServer>>;
let browser: Record<string, string> = {};

async function request(method: string, path: string, status: number, payload?: unknown, headers = browser) {
  const response = await server.request(path, {
    method,
    headers: { Origin: server.baseURL, "Content-Type": "application/json", ...headers },
    body: payload === undefined ? undefined : JSON.stringify(payload)
  });
  const result = response.status === 204 ? null : await response.json();
  expect(response.status, [method, path, result?.message].filter(Boolean).join(" ")).toBe(status);
  return result;
}

async function login() {
  const client = { Origin: server.baseURL, "X-Infini-Client": "admin-web" };
  const response = await server.request(admin + "/login", {
    method: "POST", headers: { ...client, "Content-Type": "application/json" }, body: JSON.stringify(credentials)
  });
  expect(response.status).toBe(200);
  const { data } = await response.json();
  const cookie = response.headers.get("set-cookie");
  expect(cookie).toContain("infini-session-admin-web=");
  expect(cookie).toContain("HttpOnly");
  expect(data).toMatchObject({ token_type: "Session", username: credentials.username });
  return { ...client, Cookie: cookie!.split(";")[0], "X-Infini-Session": data.access_token };
}

beforeAll(async () => {
  const state = createMockDatabaseState();
  state.users.push({
    ...state.users[0], id: 91, username: credentials.username, role: "superadmin",
    passwordPlain: credentials.password, passwordDigest: createHash("md5").update(credentials.password).digest("hex"),
    allowedClients: ["admin-web"]
  });
  server = await startContractServer(state);
  browser = await login();
});
afterAll(async () => { await server?.close(); });

test("AW-01 restores and terminates an Admin Web browser session", async () => {
  const session = await login();
  expect((await request("POST", admin + "/refresh", 200, {}, session)).data.access_token).toBe(session["X-Infini-Session"]);
  expect(await request("POST", admin + "/logout", 200, {}, session)).toMatchObject({ ok: true });
  expect(await request("POST", admin + "/refresh", 401, {}, session)).toMatchObject({ code: "SESSION_EXPIRED" });
});

test("AW-02 loads metadata and creates, renames, lists and deletes a venue", async () => {
  expect(await request("GET", "/api/meta", 200)).toMatchObject({ courses: expect.any(Array), templates: expect.any(Object) });
  const url = "/api/admin/venues";
  expect((await request("POST", url, 400, { name: " " })).message).toEqual(expect.any(String));
  const created = (await request("POST", url, 201, { name: "场馆 A" })).data;
  expect(created).toMatchObject({ name: "场馆 A", id: expect.any(String), accountNamespace: expect.any(String) });
  const item = url + "/" + encodeURIComponent(created.id);
  expect((await request("PATCH", item, 200, { name: "场馆 B" })).data.name).toBe("场馆 B");
  expect((await request("GET", url, 200)).data).toContainEqual(expect.objectContaining({ id: created.id, name: "场馆 B" }));
  expect(await request("DELETE", item, 204)).toBeNull();
  expect((await request("GET", url, 200)).data).not.toContainEqual(expect.objectContaining({ id: created.id }));
});

test("AW-03 manages venue membership, role searches, account passwords and editor package access", async () => {
  const users = "/api/admin/users";
  const venue = "/api/admin/venues/venue-a";
  const password = "ephemeral-initial";
  const member = (await request("POST", users, 201, { username: "club-contract", password, role: "venue", coursePackageIds: [] })).data;
  const editor = (await request("POST", users, 201, { username: "editor-contract", password, role: "editor", coursePackageIds: [1] })).data;
  expect(member).toMatchObject({ username: "club-contract", role: "venue" });
  expect(editor).toMatchObject({ username: "editor-contract", role: "editor", coursePackageIds: [1] });
  const lookup = users + "?unbound=1&role=venue&q=contract";
  expect((await request("GET", lookup, 200)).data).toEqual([expect.objectContaining({ id: member.id })]);
  expect((await request("GET", users + "?unbound=1&role=editor&q=contract", 200)).data).toEqual([expect.objectContaining({ id: editor.id })]);
  expect((await request("POST", venue + "/bind-user", 200, { userId: member.id })).data.venueId).toBe("venue-a");
  expect((await request("GET", venue + "/users", 200)).data).toContainEqual(expect.objectContaining({ id: member.id }));
  expect((await request("GET", lookup, 200)).data).toEqual([]);
  const newPassword = "ephemeral-updated";
  expect((await request("PATCH", users + "/" + member.id, 200, { password: newPassword })).data.id).toBe(member.id);
  const coach = { "X-Infini-Client": "coach-web" };
  expect((await request("POST", "/api/browser-auth/coach-web/login", 200, { username: member.username, password: newPassword }, coach)).data.username).toBe(member.username);
  expect((await request("POST", users + "/" + member.id + "/unbind", 200)).data.venueId).toBe("");
  expect((await request("GET", lookup, 200)).data).toContainEqual(expect.objectContaining({ id: member.id }));
  expect((await request("PUT", users + "/" + editor.id + "/course-packages", 200, { coursePackageIds: [2] })).data.coursePackageIds).toEqual([2]);
  expect((await request("GET", users, 200)).data).toContainEqual(expect.objectContaining({ id: editor.id, coursePackageIds: [2] }));
});

test("AW-04 manages package catalog entries and venue activation", async () => {
  const url = "/api/admin/course-packages";
  const venue = "/api/admin/venues/venue-a";
  const bound = venue + "/course-packages";
  const created = (await request("POST", url, 201, { name: "入门班", description: "训练" })).data;
  const item = url + "/" + created.id;
  expect(created).toMatchObject({ name: "入门班", description: "训练", courseCount: 0 });
  expect((await request("PATCH", item, 200, { name: "进阶班", description: "力量" })).data.name).toBe("进阶班");
  expect((await request("GET", url, 200)).data).toContainEqual(expect.objectContaining({ id: created.id, name: "进阶班", description: "力量" }));
  const original = (await request("GET", bound, 200)).data.activeCoursePackageId;
  const select = { coursePackageId: created.id };
  expect((await request("POST", bound, 200, select)).data.items).toContainEqual(expect.objectContaining({ id: created.id }));
  expect((await request("POST", venue + "/active-course-package", 200, select)).data.activeCoursePackageId).toBe(created.id);
  expect((await request("GET", bound, 200)).data.activeCoursePackageId).toBe(created.id);
  await request("POST", venue + "/active-course-package", 200, { coursePackageId: original });
  expect((await request("DELETE", bound + "/" + created.id, 200)).data.items).not.toContainEqual(expect.objectContaining({ id: created.id }));
  expect(await request("DELETE", item, 200)).toMatchObject({ ok: true });
  expect((await request("GET", url, 200)).data).not.toContainEqual(expect.objectContaining({ id: created.id }));
});

test("AW-05 filters devices and binds and unbinds a numbered screen", async () => {
  const devices = "/api/admin/tv-devices";
  const screens = "/api/admin/venues/venue-a/screens";
  const target = { deviceId: "fixture-admin-screen", venueId: "venue-a", screenNumber: 3 };
  const device = expect.objectContaining({ deviceId: target.deviceId, screenNumber: 3, online: true });
  await request("POST", devices + "/bind", 400, { ...target, screenNumber: 0 });
  expect((await request("POST", devices + "/bind", 200, target)).data).toEqual(device);
  for (const query of ["", "?venueId=venue-a", "?online=1", "?venueId=venue-a&online=1"]) {
    expect((await request("GET", devices + query, 200)).data.devices).toContainEqual(device);
  }
  expect((await request("GET", screens, 200)).data.screens).toContainEqual(device);
  await request("POST", devices + "/unbind", 200, { deviceId: target.deviceId, accountNamespace: target.venueId });
  expect((await request("GET", devices, 200)).data.devices).toContainEqual(expect.objectContaining({ deviceId: target.deviceId, bindingState: "UNBOUND" }));
  expect((await request("GET", screens, 200)).data.screens).not.toContainEqual(device);
  for (const type of ["assign_screen", "unbind_screen"]) {
    expect(server.published).toContainEqual(expect.objectContaining({ path: "/tv/control", body: expect.objectContaining({
      payload: expect.objectContaining({ type, deviceId: target.deviceId, accountNamespace: target.venueId })
    }) }));
  }
});

test("AW-06 uploads, scans, downloads and dispatches the selected application version", async () => {
  const url = "/api/app-packages";
  const bytes = Uint8Array.of(80, 75, 0, 128, 255);
  async function upload(platform: string) {
    const params = new URLSearchParams({ platform, version: "1.2.34", label: "更新", notes: "QA", filename: "release.apk" });
    const response = await server.request(url + "/upload?" + params, {
      method: "POST", headers: { ...browser, "Content-Type": "application/vnd.android.package-archive" }, body: bytes
    });
    expect(response.status).toBe(201);
    const { data } = await response.json();
    expect(data).toMatchObject({ platform, version: "1.2.34", label: "更新", notes: "QA", sizeBytes: bytes.length,
      checksum: createHash("sha256").update(bytes).digest("hex"), downloadPath: expect.any(String) });
    return data;
  }
  const tv = await upload("tv");
  const coach = await upload("coach");
  await request("POST", url + "/upload?platform=tv", 400);
  for (const result of [await request("GET", url, 200), await request("POST", url + "/scan", 200)]) {
    expect(result.data.packages).toEqual(expect.arrayContaining([expect.objectContaining({ id: tv.id }), expect.objectContaining({ id: coach.id })]));
  }
  const filtered = (await request("GET", url + "?platform=tv", 200)).data.packages;
  expect(filtered).toContainEqual(expect.objectContaining({ id: tv.id }));
  expect(filtered).not.toContainEqual(expect.objectContaining({ id: coach.id }));
  const download = await server.request(tv.downloadPath, { headers: browser });
  expect(download.status).toBe(200);
  expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);

  const target = { deviceId: "fixture-admin-update", screenNumber: 4 };
  await request("POST", "/api/admin/tv-devices/bind", 200, { ...target, venueId: "venue-a" });
  expect((await request("GET", "/api/tv/screens", 200)).screens).toContainEqual(expect.objectContaining({ ...target, online: true, playbackState: "IDLE" }));
  const command = { ...target, type: "install_app_update", source: "admin-web", accountNamespace: "venue-a", venueId: "venue-a",
    packageId: tv.id, platform: tv.platform, version: tv.version, label: tv.label, filename: tv.filename,
    checksum: tv.checksum, sizeBytes: tv.sizeBytes, downloadUrl: tv.downloadPath, requestedAt: Date.now() };
  expect((await request("POST", "/api/admin/tv-control", 200, { accountNamespace: "venue-a", payload: command })).data.payload).toMatchObject(command);
  const install = "/api/tv/screens/install-package";
  await request("POST", install, 404, { deviceId: target.deviceId, packageId: 999999 });
  expect((await request("POST", install, 200, { deviceId: target.deviceId, packageId: tv.id })).data.package.id).toBe(tv.id);
  const notifications = server.published.filter(entry => {
    const body = entry.body as { payload?: { deviceId: string; type: string; downloadUrl: string; packageId: number } };
    return entry.path === "/tv/control" && body.payload?.deviceId === target.deviceId && body.payload.type === "install_app_update"
      && body.payload.packageId === tv.id && body.payload.downloadUrl === tv.downloadPath;
  });
  expect(notifications).toHaveLength(2);
});
