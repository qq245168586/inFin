import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createMockDatabaseState } from "../fixtures/mock-db.ts";
import { startContractServer } from "../helpers/contract-server.ts";

const auth = "/api/browser-auth/coach-web";
const play = "/api/tv/playback-sessions";
const credentials = { username: "coach", password: "coach-contract-fixture" };
const day = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Shanghai", year:"numeric", month:"2-digit", day:"2-digit"}).format(new Date());
const beginTime = new Date(day + "T14:00:00+08:00").toISOString();
const daily = "/api/tv/daily-bundle?" + new URLSearchParams({date:day, timeZone:"Asia/Shanghai", accountNamespace:"venue-a"});
const current = play + "/current?venueId=venue-a";
let api: Awaited<ReturnType<typeof startContractServer>>;
let cookie: string;
let publicSession: string;

beforeEach(async () => {
  const seed = createMockDatabaseState();
  seed.users[0].passwordDigest = createHash("md5").update(credentials.password).digest("hex");
  seed.venues[0].coursePackageIds = [1,2];
  seed.users[0].coursePackageIds = [1,2];
  const schedules = [71,72].map(id => ({id, courseId:101, coursePackageId:1, beginTime, duration:45}));
  api = await startContractServer({...seed, schedules} as ReturnType<typeof createMockDatabaseState>);
  cookie = "";
  publicSession = "";
});
afterEach(async () => { await api?.close(); });

function http(route: string, body?: object) {
  return api.request(route, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Origin: api.baseURL, "X-Infini-Client":"coach-web", ...(cookie && {Cookie:cookie}),
      ...(publicSession && {"X-Infini-Session":publicSession}), ...(body && {"Content-Type":"application/json"})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}
async function json(route: string, body?: object, status = 200) {
  const response = await http(route, body);
  const result = await response.json();
  expect(response.status, route + ": " + (result.message || "")).toBe(status);
  return result;
}
async function login() {
  const response = await http(auth + "/login", credentials);
  expect(response.status).toBe(200);
  const header = response.headers.get("set-cookie") || "";
  expect(header).toMatch(/^infini-session-coach-web=.+; Path=\/; HttpOnly; SameSite=Strict/);
  cookie = header.split(";")[0];
  const {data} = await response.json();
  expect(data).toMatchObject({username:"coach", venueId:"venue-a", token_type:"Session"});
  publicSession = data.access_token;
  expect(publicSession).toEqual(expect.any(String));
}
function command(id: string) { return {commandId:id, venueId:"venue-a", accountNamespace:"venue-a"}; }
function scheduled(id: number) {
  return {...command("schedule-" + id), scheduleId:String(id), courseId:101, scheduledStartAtMs:Date.parse(beginTime)};
}
function notifications() {
  return api.published.map(item => (item.body as {payload: Record<string,unknown>}).payload);
}

test("CW-AUTH login, refresh and logout preserve the public identity and revoke only this coach cookie", async () => {
  expect(await json(auth+"/login", {...credentials,password:"invalid"},403)).toMatchObject({code:"INVALID_CREDENTIALS"});
  await login();
  expect((await json(auth+"/refresh",{})).data.access_token).toBe(publicSession);
  expect(await json(auth+"/logout",{})).toMatchObject({ok:true});
  expect(await json("/api/coach/course-packages",undefined,401)).toMatchObject({code:"SESSION_EXPIRED"});
});

test("CW-SCHEDULE / CW-PACKAGE switching the package changes the selected day's bundle", async () => {
  await login();
  expect((await json("/api/meta")).schedules.currentWeek).toEqual(expect.arrayContaining([expect.objectContaining({id:71,courseId:101})]));
  const beforeSwitch = await json(daily);
  expect(beforeSwitch).toMatchObject({
    date: day, timeZone: "Asia/Shanghai", coursePackageId: 1, scheduleCount: 2,
    schedules: expect.arrayContaining([expect.objectContaining({id: 71, courseId: 101})]),
    checksum: expect.any(String)
  });
  const list = await json("/api/coach/course-packages");
  expect(list.data).toMatchObject({activeCoursePackageId:1});
  expect((list.data.packages || list.data.items).map((p: {id:number})=>p.id).sort()).toEqual([1,2]);
  const invalid = await json("/api/coach/active-course-package",{coursePackageId:999,commandId:"not-bound"},400);
  expect(invalid.message).toEqual(expect.any(String));
  expect(api.published).toHaveLength(0);
  const switched = await json("/api/coach/active-course-package",{coursePackageId:2,commandId:"switch-package"});
  expect(switched.data.activeCoursePackageId).toBe(2);
  expect((await json("/api/coach/course-packages")).data.activeCoursePackageId).toBe(2);
  const afterSwitch = await json(daily);
  expect(afterSwitch).toMatchObject({coursePackageId: 2, schedules: [], scheduleCount: 0});
  expect(afterSwitch.checksum).not.toEqual(beforeSwitch.checksum);
  expect(notifications()).toContainEqual(expect.objectContaining({type:"refresh_checksum",coursePackageId:2,commandId:"switch-package",accountNamespace:"venue-a"}));
});

test("CW-PLAY preview, start, retry, pause, resume and terminate keep the session and TV notifications in sync", async () => {
  await login();
  expect((await json(current)).session).toBeNull();
  const preview = await json(play+"/preview",scheduled(71));
  expect(preview).toMatchObject({ok:true,serverNowMs:expect.any(Number),session:{state:"PREVIEW",scheduleId:"71",courseId:101}});
  expect(preview.data.id).toBe(preview.session.id);
  const route = play + "/" + encodeURIComponent(preview.session.id);
  const started = await json(route+"/start",{...command("start"),startDelayMs:5000});
  expect(started.session).toMatchObject({state:"RUNNING",id:preview.session.id,serverStartAtMs:expect.any(Number)});
  const replay = await json(route+"/start",{...command("start"),startDelayMs:5000});
  expect(replay.session.version).toBe(started.session.version);
  for (const [action,state] of [["pause","PAUSED"],["resume","RUNNING"],["terminate","TERMINATED"]]) {
    expect((await json(route+"/"+action,command(action))).session).toMatchObject({id:preview.session.id,state});
  }
  expect((await json(current)).session).toBeNull();
  expect(notifications().map(m=>m.type)).toEqual(expect.arrayContaining(["preview_course","start_course","pause_course","resume_course","terminate_course"]));
});

test("CW-START one-click start works without preview; conflicting schedule and missing command are rejected", async () => {
  await login();
  expect((await json(play+"/preview",{scheduleId:"71"},400)).message).toContain("commandId");
  const started = await json(play+"/start-from-schedule",{...scheduled(71),startDelayMs:5000});
  expect(started.session).toMatchObject({state:"RUNNING",scheduleId:"71"});
  expect((await json(play+"/start-from-schedule",scheduled(72),409)).message).toEqual(expect.any(String));
  expect((await json(current)).session.id).toBe(started.session.id);
});

test("CW-CONTROL refresh and show-plan use separate TV message types and the current venue", async () => {
  await login();
  expect((await json("/api/tv/control",{type:"refresh_checksum",source:"coach-web",requestedAt:Date.now()})).ok).toBe(true);
  const payload = {...scheduled(71),commandId:"show-plan"};
  expect((await json("/api/tv/course-plan/show",payload)).ok).toBe(true);
  expect(notifications()).toEqual(expect.arrayContaining([
    expect.objectContaining({type:"refresh_checksum",source:"coach-web",accountNamespace:"venue-a"}),
    expect.objectContaining({type:"show_course_plan",courseId:101,scheduleId:"71",commandId:"show-plan",coursePlan:expect.any(Object)})
  ]));
});

test("CW-SCREENS / CW-PACKAGES pair, enumerate, upgrade, clear cache and unbind a fixture TV", async () => {
  await login();
  const deviceId = "fixture-tv";
  const pair = {deviceId,pairToken:"fixture-pair-token",screenNumber:3};
  expect((await json("/api/tv/screens/pair-bind",pair)).ok).toBe(true);
  const screens = await json("/api/tv/screens");
  expect(screens.screens).toContainEqual(expect.objectContaining({deviceId,screenNumber:3}));
  // TV state is refreshed by its own HTTP heartbeat, not by Coach Web.
  const heartbeat = await api.request("/api/tv/screens/heartbeat",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({...pair,accountNamespace:"venue-a",playbackState:"IDLE",platform:"tv"})});
  expect(heartbeat.status).toBe(200);
  fs.writeFileSync(path.join(api.root,"app-packages","tv-1.2.3-fixture.apk"),Buffer.from("fixture"));
  const packages = await json("/api/app-packages?platform=tv");
  const pkg = packages.data.packages.find((p:{filename:string})=>p.filename==="tv-1.2.3-fixture.apk");
  expect(pkg).toMatchObject({id:expect.any(Number),platform:"tv"});
  expect((await json("/api/tv/screens/install-package",{deviceId,packageId:pkg.id})).ok).toBe(true);
  expect((await json("/api/tv/screens/clear-cache",{deviceId})).ok).toBe(true);
  expect((await json("/api/tv/screens/unbind",{deviceId})).ok).toBe(true);
  const released = await json("/api/tv/screens");
  expect(released.screens.find((s:{screenNumber:number})=>s.screenNumber===3).deviceId).not.toBe(deviceId);
  expect(notifications().map(m=>m.type)).toEqual(expect.arrayContaining(["assign_screen","install_app_update","clear_cache","unbind_screen"]));
});

test("CW-EXPIRED every protected application request rejects a missing coach session before side effects", async () => {
  const reads = ["/api/meta", daily, current, "/api/tv/screens", "/api/app-packages?platform=tv", "/api/coach/course-packages"];
  const writes = ["/api/tv/screens/pair-bind", "/api/tv/screens/unbind", "/api/tv/screens/clear-cache",
    "/api/tv/screens/install-package", "/api/tv/control", "/api/tv/course-plan/show", "/api/coach/active-course-package",
    play+"/preview", play+"/start-from-schedule", ...["start","pause","resume","terminate"].map(action=>play+"/fixture/"+action)];
  for (const route of reads) expect((await json(route,undefined,401)).code).toBe("SESSION_EXPIRED");
  for (const route of writes) expect((await json(route,{},401)).code).toBe("SESSION_EXPIRED");
  expect(api.published).toHaveLength(0);
});
