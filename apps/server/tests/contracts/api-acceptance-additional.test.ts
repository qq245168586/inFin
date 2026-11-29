import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { buildActionThumbnailKey } from "../../src/services/media-thumbnails.ts";
import { createMockCourseScript } from "../fixtures/mock-db.ts";
import { acceptanceFixture } from "./api-acceptance-fixture.ts";

let api: Awaited<ReturnType<typeof acceptanceFixture>>;
beforeEach(async () => { api = await acceptanceFixture(); });
afterEach(async () => { await api?.close(); });

test.each(["", "/api"])("AC-LEGACY %s Basic GET refresh, bearer profile and authorized insert persist original identities", async prefix => {
  const basic = {Authorization:api.basic};
  const login = await api.json(prefix + "/app/login","POST",basic,{username:"coach",password:api.password,client:"editor-web"});
  expect(login.data).toMatchObject({token_type:"Bearer",access_token:expect.any(String),refresh_token:expect.any(String)});
  const refresh = await api.json(prefix + "/app/refresh?" + new URLSearchParams({refresh_token:login.data.refresh_token}),"GET",basic);
  expect(refresh.data).toMatchObject({token_type:"Bearer",access_token:expect.any(String),refresh_token:expect.any(String)});
  const profile = await api.json(prefix + "/user/info","GET",{Authorization:"Bearer " + refresh.data.access_token});
  expect(profile.data).toMatchObject({id:10,username:"coach",venueId:"venue-a"});
  const admin = await api.browser("admin-web");
  const username = "legacy-member-" + (prefix ? "api" : "root");
  const inserted = await api.json(prefix + "/user/insert","POST",admin,
    {username,password:api.password,role:"venue",venueId:"venue-a",allowedClients:["coach-web"]});
  expect(inserted.data).toMatchObject({username,role:"venue",venueId:"venue-a",id:expect.any(Number)});
  expect((await api.snapshot()).users).toContainEqual(expect.objectContaining({id:inserted.data.id,username}));
  const list = await api.json(prefix + "/user/list","GET",admin);
  expect(list.data).toContainEqual(expect.objectContaining({id:inserted.data.id,username}));
  // Authorized success is not a security acceptance: anonymous access has separate red gates.
});

test("AC-ADMIN venue-scoped account creation is readable and authenticates on Coach only", async () => {
  const admin = await api.browser("admin-web");
  const created = (await api.json("/api/admin/venues/venue-a/users","POST",admin,
    {username:"scoped-member",password:api.password,nickname:"Fixture member"},201)).data;
  expect(created).toMatchObject({username:"scoped-member",role:"venue",venueId:"venue-a",accountNamespace:"venue-a",allowedClients:["coach-web"]});
  const list = await api.json("/api/admin/venues/venue-a/users","GET",admin);
  expect(list.data).toContainEqual(expect.objectContaining({id:created.id,username:"scoped-member"}));
  const coach = await api.browser("coach-web","scoped-member");
  expect((await api.json("/api/coach/course-packages","GET",coach)).data.activeCoursePackageId).toBe(1);
  expect((await api.snapshot()).users.find((user: any) => user.id === created.id).venueId).toBe("venue-a");
});

test("AC-COURSE action list/detail and every template detail return the saved content in selected package", async () => {
  const browser = {...await api.browser("course-web","coach"),"X-Course-Package-Id":"1"};
  const actions = (await api.json("/api/actions?coursePackageId=1","GET",browser)).data;
  expect(actions).toContainEqual(expect.objectContaining({id:1,name:"Air Squat",coursePackageIds:[1,2]}));
  const action = (await api.json("/api/actions/1?coursePackageId=1","GET",browser)).data;
  expect(action).toEqual(actions.find((item: any) => item.id === 1));
  const script = createMockCourseScript();
  for (const kind of ["warmup","cooldown","training","course"] as const) {
    const content = kind === "course" ? {script,courseName:script.metadata.name,typeIds:[1],sourceCourseId:101}
      : kind === "training" ? {videoGroup:script.training.videoGroups[0]} : {section:script.sections[kind]};
    const saved = (await api.json("/api/templates","POST",browser,
      {kind,name:"Acceptance " + kind,coursePackageIds:[1],coursePackageId:1,...content},201)).data;
    const detail = (await api.json("/api/templates/" + saved.id + "?coursePackageId=1","GET",browser)).data;
    expect(detail).toEqual(saved);
    expect((await api.json("/api/templates?coursePackageId=1","GET",browser)).data[kind])
      .toContainEqual(expect.objectContaining({id:saved.id,name:saved.name}));
  }
});

test("AC-PLAY legacy session detail/end produce persisted terminal state and scoped MQTT envelopes", async () => {
  const coach = await api.browser("coach-web","coach");
  const scope = {accountNamespace:"venue-a",venueId:"venue-a"};
  const started = await api.json("/api/tv/playback-sessions/start-from-schedule","POST",coach,
    {...scope,scheduleId:"71",courseId:101,commandId:randomUUID(),startDelayMs:5000});
  expect(started.session).toMatchObject({state:"RUNNING",scheduleId:"71",courseId:101});
  const route = "/api/tv/playback-sessions/" + encodeURIComponent(started.session.id);
  const read = await api.json(route + "?" + new URLSearchParams(scope),"GET",coach);
  expect(read.session).toEqual(read.data);
  expect(read.session).toMatchObject({id:started.session.id,state:"RUNNING",scheduleId:"71"});
  const commandId = randomUUID();
  const ended = await api.json(route + "/end","POST",coach,{...scope,commandId});
  expect(ended.session).toMatchObject({id:started.session.id,state:"ENDED",lastCommandId:commandId});
  expect((await api.snapshot()).playbackSessions.find((session: any) => session.id === started.session.id).state).toBe("ENDED");
  expect(api.published).toContainEqual({path:"/tv/control",body:expect.objectContaining({accountNamespace:"venue-a",qos:0,retain:false,
    payload:expect.objectContaining({type:"terminate_course",commandId,playbackSessionId:started.session.id})})});
  expect(api.published).toContainEqual({path:"/tv/session",body:expect.objectContaining({accountNamespace:"venue-a",qos:1,retain:false,
    payload:expect.objectContaining({type:"session_updated",sessionId:started.session.id,state:"ENDED"})})});
  expect((await api.json("/api/tv/playback-sessions/current?venueId=venue-a","GET",coach)).session).toBeNull();
});

test("AC-SCREEN legacy reassign changes slot and publishes to the correct venue", async () => {
  const device = {deviceId:"acceptance-tv",accountNamespace:"venue-a",screenNumber:1,pairToken:"ACCE1234"};
  await api.json("/api/tv/screens/bind","POST",{"X-Infini-Client":"tv-android"},device);
  const coach = await api.browser("coach-web","coach");
  const reassigned = await api.json("/api/tv/screens/reassign","POST",coach,{deviceId:device.deviceId,screenNumber:4});
  expect(reassigned).toMatchObject({ok:true,data:{deviceId:device.deviceId,screenNumber:4,accountNamespace:"venue-a"}});
  const screens = (await api.json("/api/tv/screens","GET",coach)).screens;
  expect(screens).toContainEqual(expect.objectContaining({deviceId:device.deviceId,screenNumber:4}));
  expect(screens.filter((screen: any) => screen.deviceId === device.deviceId)).toHaveLength(1);
  expect(api.published).toContainEqual({path:"/tv/control",body:expect.objectContaining({accountNamespace:"venue-a",retain:false,
    payload:expect.objectContaining({type:"assign_screen",deviceId:device.deviceId,screenNumber:4,venueId:"venue-a"})})});
});

const clients = ["course-web","coach-web","admin-web","ops-web"];
test.each(clients)("AC-COOKIE %s rejects every other client cookie and preserves independent sessions", async target => {
  const sessions = new Map<string,Record<string,string>>();
  for (const client of clients) sessions.set(client,await api.browser(client));
  const own = sessions.get(target)!;
  expect((await api.json("/api/meta","GET",own)).courses).toContainEqual(expect.objectContaining({id:101}));
  if (["course-web","admin-web"].includes(target)) {
    expect((await api.json("/api/user/info","GET",own)).data).toMatchObject({id:91,username:"acceptance-admin"});
  }
  for (const other of clients.filter(client => client !== target)) {
    const foreign = sessions.get(other)!;
    const before = (await api.snapshot()).authSessions;
    for (const Cookie of [foreign.Cookie,foreign.Cookie.replace(`infini-session-${other}=`,`infini-session-${target}=`)]) {
      expect(await api.json("/api/meta","GET",{...own,Cookie,"X-Infini-Session":foreign["X-Infini-Session"]},undefined,401))
        .toMatchObject({code:"SESSION_EXPIRED"});
    }
    expect((await api.snapshot()).authSessions).toEqual(before);
  }
  expect(await api.json("/api/meta","GET",{...own,"X-Infini-Session":"stale"},undefined,409)).toMatchObject({code:"SESSION_CHANGED"});
  await api.json(`/api/browser-auth/${target}/logout`,"POST",own,{});
  await api.json(`/api/browser-auth/${target}/refresh`,"POST",own,{},401);
  for (const other of clients.filter(client => client !== target)) {
    const headers = sessions.get(other)!;
    expect((await api.json(`/api/browser-auth/${other}/refresh`,"POST",headers,{})).data.access_token).toBe(headers["X-Infini-Session"]);
  }
  expect(api.published).toEqual([]);
});

test("AC-COLLECTIONS retained read adapters expose populated course, schedule and type collections", async () => {
  const browser = {...await api.browser("course-web","coach"),"X-Course-Package-Id":"1"};
  for (const [resource,id] of [["action-types",1],["lesson-types",1],["courses",101],["courses/options",101],["schedules",71]] as const) {
    const result = await api.json(`/api/${resource}?coursePackageId=1`,"GET",browser);
    expect(result.data).toContainEqual(expect.objectContaining({id}));
  }
});

test("AC-THUMBNAIL Course cookie reads cached JPEG successfully, including HEAD", async () => {
  const browser = {...await api.browser("course-web","coach"),"X-Course-Package-Id":"1"};
  const upload = await api.request("/api/upload/video?filename=thumbnail-source.mp4", {method:"POST",
    headers:{...browser,"Content-Type":"video/mp4"},body:Buffer.from("synthetic-thumbnail-source")});
  expect(upload.status).toBe(201);
  const {data:media} = await upload.json();
  await api.json("/api/actions/1","PUT",browser,{media});
  const action = (await api.snapshot()).actions.find((item: any) => item.id === 1);
  const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP7//2Q==","base64");
  const directory = path.join(api.root,"media","_action-thumbnails");
  await mkdir(directory,{recursive:true});
  // Seed the cache only; this proves HTTP delivery, not ffmpeg generation.
  await writeFile(path.join(directory,buildActionThumbnailKey(action) + ".jpg"),jpeg);
  for (const method of ["GET","HEAD"]) {
    const response = await api.request("/api/actions/1/thumbnail",{method,headers:{...browser,Accept:"image/jpeg"}});
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("content-length")).toBe(String(jpeg.length));
    expect(Buffer.from(await response.arrayBuffer())).toEqual(method === "HEAD" ? Buffer.alloc(0) : jpeg);
  }
});

const mediaCases = ["android-cache","flutter-cache","ios-avplayer","web-video"].flatMap(client =>
  ["standard","suffix","oversized"].map(mode => ({client,mode})));
test.each(mediaCases)("AC-MEDIA $client $mode GET/HEAD/ranges preserve exact bytes and resource metadata", async ({client,mode}) => {
  const bytes = Buffer.from("acceptance-video-fixture-0123456789");
  const checksum = createHash("sha256").update(bytes).digest("hex");
  const headers: Record<string,string> = client === "android-cache" ? {"X-Infini-Media-Intent":"cache",
    "X-Infini-Device-Id":"acceptance-tv","X-Infini-Screen-Number":"1","X-Infini-Media-Checksum":checksum,"X-Infini-App-Version":"1.0.72"}
    : client === "flutter-cache" ? {"X-Infini-Device-Id":"acceptance-tv","X-Infini-Screen-Number":"1",
      "X-Infini-Namespace":"venue-a","X-Infini-Pair-Token":"ACCE1234","X-Infini-App-Version":"0.1.0"} : {};
  const upload = await api.request("/api/upload/video?filename=acceptance.mp4",{method:"POST",
    headers:{...await api.browser("course-web","coach"),"Content-Type":"video/mp4"},body:bytes});
  expect(upload.status).toBe(201);
  const {data:media} = await upload.json();
  expect(media).toMatchObject({checksum,sizeBytes:bytes.length,type:"video/mp4",storage:"local"});
  const ranges = mode === "suffix" ? ["bytes=-4"] : mode === "oversized" ? ["bytes=0-999999"]
    : [undefined,"bytes=0-1","bytes=5-"];
  for (const method of ["GET","HEAD"]) for (const range of ranges) {
    const response = await api.request(media.url,{method,headers:{...headers,...(range ? {Range:range} : {})},
      signal:AbortSignal.timeout(2000)});
    const start = range === "bytes=5-" ? 5 : range === "bytes=-4" ? bytes.length-4 : 0;
    const end = range === "bytes=0-1" ? 1 : bytes.length-1;
    const expected = bytes.subarray(start,end+1);
    expect(response.status).toBe(range ? 206 : 200);
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect.soft(response.headers.get("content-length")).toBe(String(expected.length));
    if (range) expect.soft(response.headers.get("content-range")).toBe(`bytes ${start}-${end}/${bytes.length}`);
    // Oversized Content-Length can leave fetch waiting after the stream reaches EOF.
    const body = await response.arrayBuffer().then(value => Buffer.from(value),() => null);
    expect.soft(body !== null,"response body completed before timeout without early EOF").toBe(true);
    if (body !== null) expect.soft(body).toEqual(method === "HEAD" ? Buffer.alloc(0) : expected);
  }
  for (const method of ["GET","HEAD"]) {
    const invalid = await api.request(media.url,{method,headers:{...headers,Range:"bytes=999999-"},signal:AbortSignal.timeout(2000)});
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get("content-range")).toBe("bytes */" + bytes.length);
    const body = await invalid.arrayBuffer();
    if (method === "HEAD") expect(body.byteLength).toBe(0);
  }
  expect(api.published).toEqual([]);
});
