import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createNetServer } from "node:net";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { connectAsync, type MqttClient } from "mqtt";
import { createServer } from "node:http";
import { once } from "node:events";
import { beforeAll, afterAll, describe, test } from "vitest";
import pg from "pg";
import { createPgUnitOfWork, type PgUnitOfWork } from "../src/data/postgres/index.js";
import { CoachControlService, type CoachReadPorts, type ScheduleSnapshot } from "../src/services/coach-control/index.js";
import { PostgresOutboxRepository } from "../src/services/outbox/postgres.js";
import { OutboxRelay } from "../src/services/outbox/index.js";
import { createCoachHttpHandler } from "../src/services/coach-control/http.js";
import { importCoachVenue } from "../src/services/coach-control/import.js";
import { readSession } from "../src/services/coach-control/storage.js";
import type { IdentityPort } from "../src/services/service-runtime/identity.js";
import { GATEWAY_ROUTES, resolveGatewayRoute } from "../src/services/compat-gateway/routes.js";
import { CoachSolePublisher } from "../src/services/coach-control/publisher.js";
import { CoachInternalReads,createCoachInternalHandler,COACH_ACTIVE_PACKAGE_PATH,COACH_VENUE_PACKAGES_PATH } from "../src/services/coach-control/http-internal.js";
import { setTimeout as delay } from "node:timers/promises";
import { createCoachOwner } from "../src/services/coach-control/owner.js";
import { InternalRpcClient } from "../src/services/service-runtime/internal.js";
import { COACH_DEPENDENCY_RPC } from "../src/services/coach-control/dependency-rpc.js";
import { flushCoachReferenceReleases, reserveImportedCoachBindings } from "../src/services/coach-control/references.js";
import { PgUnitOfWorkError } from "../src/data/postgres/unit-of-work.js";
import { createCourseOwner } from "../src/services/course-catalog/owner.js";
import { CoursePackageRepository } from "../src/services/course-catalog/repository.js";
import { DurableCoursePackageReferences } from "../src/services/course-catalog/references.js";
import { CourseContentRepository } from "../src/services/course-content/index.js";
import { createPostgresCourseSchedulesService } from "../src/services/course-schedules/index.js";
import { createMockCourseScript } from "./fixtures/mock-db.js";
import { createCoachRemotePorts } from "../src/services/coach-control/dependency-rpc.js";
import type { OwnerApplication } from "../src/services/service-runtime/context.js";
import { startCoachPublisherProcess } from "../src/services/coach-control/publisher-main.js";
import { CoachDeviceDispatcher, type DeviceDispatchPort } from "../src/services/coach-control/device-dispatch.js";
import { CoachPlatformLifecycle, COACH_PLATFORM_LIFECYCLE_PATH, type CoachPlatformEvent } from "../src/services/coach-control/platform-lifecycle.js";

const configured = ["HOST", "PORT", "USER", "PASSWORD", "DATABASE", "TEST_ALLOW_CREATE"]
  .some(name => process.env[`INFINI_POSTGRES_${name}`] !== undefined);
describe.skipIf(!configured && process.env.CI !== "true")("coach control PostgreSQL", () => {
  const suffix = randomBytes(8).toString("hex");
  const database = `infini_rehearsal_coach_${suffix}`, user = `coach_${suffix}`, password = randomBytes(24).toString("hex");
  const host = process.env.INFINI_POSTGRES_HOST!, port = Number(process.env.INFINI_POSTGRES_PORT);
  const adminConfig = { host, port, user: process.env.INFINI_POSTGRES_USER, password: process.env.INFINI_POSTGRES_PASSWORD,
    database: process.env.INFINI_POSTGRES_DATABASE || "postgres" };
  const config = { host, port, user, password, database, allowInsecureLoopback: true };
  let admin: pg.Client, observer: pg.Client, uow: PgUnitOfWork;
  let createdDatabase = false, createdRole = false;
  const units: PgUnitOfWork[] = [];
  let now = Date.now();
  let failCourse = false;
  let onSchedule: (() => Promise<void>) | undefined;
  const snapshot: ScheduleSnapshot = { scheduleId: "42", courseId: 7, courseName: "Legacy course", coursePackageId: 1,
    duration: 20, estimatedDurationMs: 120_000, scheduledStartAtMs: now + 10000, contentChecksum: "original-content-md5", bundleChecksum: "original-bundle-md5" };
  const ports: CoachReadPorts = {
    references:{reserve:async()=>{},release:async()=>{}},
    venues: { get: async id => ({ id, name: id, accountNamespace: `ns-${id}` }) },
    packages: { get: async id => id === 1 || id === 2 ? { id, name: `Package ${id}` } : null },
    courses: { schedule: async (id, packageId) => {
      if (failCourse) throw new Error("course unavailable");
      await onSchedule?.();
      return id === "42" ? { ...snapshot, coursePackageId: packageId } : null;
    } }
  };
  const service = (unit = uow) => new CoachControlService(unit, ports, { now: () => now });
  const rows = async (sql: string, params: unknown[] = []) => (await observer.query(sql, params)).rows;
  const prepare = async (venue: string) => { await service().bind(venue, 1); return service(); };
  const request = (commandId: string) => ({ commandId, scheduleId: "42", createdBy: "coach" });

  beforeAll(async () => {
    assert.equal(process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE, "1");
    assert.ok(host && port > 0 && adminConfig.user && adminConfig.password !== undefined);
    admin = new pg.Client(adminConfig); await admin.connect();
    assert.equal(Math.floor(Number((await admin.query("SHOW server_version_num")).rows[0].server_version_num) / 10000), 17);
    await admin.query(`CREATE DATABASE "${database}"`); createdDatabase = true;
    await admin.query(`CREATE ROLE "${user}" LOGIN PASSWORD '${password}'`); createdRole = true;
    observer = new pg.Client({ ...adminConfig, database }); await observer.connect();
    for (const file of ["outbox/001-outbox.sql", "coach-control/001-coach-control.sql"]) {
      await observer.query(await readFile(new URL(`../src/services/${file}`, import.meta.url), "utf8"));
    }
    await observer.query(`GRANT USAGE ON SCHEMA public TO "${user}"`);
    await observer.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${user}"`);
    uow = createPgUnitOfWork(config); units.push(uow);
  }, 20000);
  afterAll(async () => {
    try { await Promise.all(units.map(unit => unit.close())); }
    finally {
      try { await observer?.end(); }
      finally {
        if (admin) {
          try { if (createdDatabase) await admin.query(`DROP DATABASE "${database}"`); }
          finally { try { if (createdRole) await admin.query(`DROP ROLE "${user}"`); } finally { await admin.end(); } }
        }
      }
    }
  });

  test("real Mosquitto admission: original wire bytes/QoS, terminal supersedes old start, one process authority, disconnect stops replay", async () => {
    now=Date.now();const s=await prepare("broker");
    const preview=await s.preview("broker",request("broker-preview"));
    await s.command("broker",preview.id,"start",{commandId:"obsolete-start"});
    await s.command("broker",preview.id,"terminate",{commandId:"stop-before-relay"});
    const dir=await mkdtemp(join(tmpdir(),"infini-coach-broker-")),secret=randomBytes(24).toString("hex");
    let broker:ChildProcess|undefined,subscriber:MqttClient|undefined,running:Awaited<ReturnType<typeof startCoachPublisherProcess>>|undefined;
    const waitFor=async(predicate:()=>boolean)=>{const end=Date.now()+5000;while(!predicate()){if(Date.now()>end)throw new Error("Broker observation timed out");await delay(20);}};
    const received:Array<{topic:string;payload:string;qos:number;retain:boolean}>=[];
    try{
      const reservation=createNetServer();reservation.listen(0,"127.0.0.1");await once(reservation,"listening");
      const brokerPort=(reservation.address() as {port:number}).port;await new Promise<void>(resolve=>reservation.close(()=>resolve()));
      execFileSync(process.env.INFINI_MOSQUITTO_PASSWD_BIN||"mosquitto_passwd",["-b","-c",join(dir,"passwords"),"publisher",secret]);
      execFileSync(process.env.INFINI_MOSQUITTO_PASSWD_BIN||"mosquitto_passwd",["-b",join(dir,"passwords"),"observer",secret]);
      await writeFile(join(dir,"acl"),"user publisher\ntopic write infini/tv/control/#\ntopic write infini/tv/session/#\nuser observer\ntopic read infini/tv/control/#\ntopic read infini/tv/session/#\n",{mode:0o600});
      await writeFile(join(dir,"mosquitto.conf"),`listener ${brokerPort} 127.0.0.1\nallow_anonymous false\npassword_file ${join(dir,"passwords")}\nacl_file ${join(dir,"acl")}\npersistence false\nlog_dest stdout\n`,{mode:0o600});
      broker=spawn(process.env.INFINI_MOSQUITTO_BIN||"mosquitto",["-c",join(dir,"mosquitto.conf")],{stdio:["ignore","pipe","pipe"]});
      await new Promise<void>((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(new Error("Test broker startup timed out")),5000);
        const onData=(chunk:Buffer)=>{if(chunk.toString().includes(" running")){clearTimeout(timeout);resolve();}};
        broker!.stdout!.on("data",onData);broker!.stderr!.on("data",onData);
        broker!.once("error",error=>{clearTimeout(timeout);reject(error);});broker!.once("exit",code=>{clearTimeout(timeout);reject(new Error(`Test broker exited ${code}`));});
      });
      const url=`mqtt://127.0.0.1:${brokerPort}`;
      subscriber=await connectAsync(url,{username:"observer",password:secret,clientId:`observer-${randomBytes(4).toString("hex")}`,clean:true,reconnectPeriod:0},false);
      subscriber.on("error",()=>{});subscriber.on("message",(topic,payload,packet)=>received.push({topic,payload:payload.toString(),qos:packet.qos,retain:packet.retain}));
      await subscriber.subscribeAsync(["infini/tv/control/ns-broker","infini/tv/session/ns-broker"],{qos:1});
      const env:NodeJS.ProcessEnv={INFINI_SERVICE_NAME:"coach",INFINI_SERVICE_BIND_HOST:"127.0.0.1",INFINI_SERVICE_PORT:"0",INFINI_PUBLIC_ORIGIN:"http://127.0.0.1",
        INFINI_INTERNAL_TOKEN:randomBytes(32).toString("hex"),INFINI_DB_HOST:host,INFINI_DB_PORT:String(port),INFINI_DB_USER:user,INFINI_DB_PASSWORD:password,INFINI_DB_NAME:database,
        INFINI_OWNER_COURSE_ORIGIN:"http://127.0.0.1:1",INFINI_OWNER_PLATFORM_ORIGIN:"http://127.0.0.1:1",INFINI_OWNER_DEVICE_ORIGIN:"http://127.0.0.1:1",
        INFINI_DB_ALLOW_INSECURE_LOOPBACK:"1",INFINI_COACH_PUBLISHER_MODE:"sole-publisher-no-automatic-failover",INFINI_COACH_BROKER_AUTHORITY:"exclusive-rights-externally-verified",
        INFINI_COACH_DEVICE_DISPATCH:"0",INFINI_COACH_PUBLISHER_ID:"test-sole",INFINI_COACH_MQTT_CLIENT_ID:"test-sole",INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK:"1",
        MQTT_URL:url,MQTT_USERNAME:"publisher",MQTT_PASSWORD:secret,INFINI_COACH_PUBLISHER_POLL_MS:"10"};
      running=await startCoachPublisherProcess(env);await running.readiness();
      await assert.rejects(startCoachPublisherProcess({...env,INFINI_COACH_MQTT_CLIENT_ID:"second-process"}),/Another coach publishing authority/);
      await waitFor(()=>received.some(item=>JSON.parse(item.payload).commandId==="stop-before-relay"&&JSON.parse(item.payload).type==="terminate_course"));
      assert.equal(received.some(item=>JSON.parse(item.payload).type==="start_course"),false);
      assert.equal(received.some(item=>item.qos===1&&JSON.parse(item.payload).type==="session_updated"),true);
      assert.ok(received.every(item=>!item.retain));
      const stored=await rows("SELECT topic,payload FROM outbox_events WHERE aggregate_id='broker'");
      assert.ok(received.every(item=>stored.some(row=>row.topic===item.topic&&row.payload===item.payload)));
      now=Date.now();const next=await s.preview("broker",request("next-preview"));
      await s.command("broker",next.id,"start",{commandId:"delivered-start"});
      await waitFor(()=>received.some(item=>JSON.parse(item.payload).commandId==="delivered-start"&&JSON.parse(item.payload).type==="start_course"));
      await s.command("broker",next.id,"terminate",{commandId:"delivered-stop"});
      await waitFor(()=>received.some(item=>JSON.parse(item.payload).commandId==="delivered-stop"&&JSON.parse(item.payload).type==="terminate_course"));
      const startAt=received.findIndex(item=>JSON.parse(item.payload).type==="start_course"),stopAt=received.findIndex(item=>JSON.parse(item.payload).commandId==="delivered-stop");
      assert.ok(startAt>=0&&stopAt>startAt);await delay(100);assert.equal(received.slice(stopAt+1).some(item=>JSON.parse(item.payload).type==="start_course"),false);
      // Explicit controlled shutdown lets a namespace event cancel an unsent old
      // start; restarting the sole runtime must emit only the new namespace refresh.
      await running.close();now=Date.now();const oldNamespace=await s.preview("broker",request("rename-preview"));
      await s.command("broker",oldNamespace.id,"start",{commandId:"rename-obsolete-start"});
      const beforeRename=received.length;
      await new CoachPlatformLifecycle(uow).apply({eventId:randomUUID(),revision:"1",kind:"venue.updated",venueId:"broker",name:"Renamed broker venue",
        accountNamespace:"ns-broker-new",previousAccountNamespace:"ns-broker"});
      await subscriber.subscribeAsync("infini/tv/control/ns-broker-new",{qos:1});
      running=await startCoachPublisherProcess(env);
      await waitFor(()=>received.slice(beforeRename).some(item=>item.topic==="infini/tv/control/ns-broker-new"));
      assert.equal(received.slice(beforeRename).some(item=>item.topic.endsWith("/ns-broker")),false);
      assert.equal((await s.session("broker",oldNamespace.id))!.state,"TERMINATED");
      const exited=once(broker,"exit");broker.kill("SIGTERM");await exited;
      await waitFor(()=>running!.stopped);assert.equal((await running.completion).failed,true);
      const before=received.length;now=Date.now();await s.preview("broker",request("offline-preview"));await delay(100);
      assert.equal(received.length,before);assert.ok((await rows("SELECT 1 FROM outbox_events WHERE aggregate_id='broker' AND status='pending'")).length>0);
    }finally{
      await running?.close();await subscriber?.endAsync(true);
      if(broker&&broker.exitCode===null&&broker.signalCode===null){const exited=once(broker,"exit");broker.kill("SIGTERM");await exited;}
      await rm(dir,{recursive:true,force:true});
    }
  },30000);

  test("factory uses real SQL and HTTP RPC; legacy Android/Flutter public current is read-only without diagnostic headers", async () => {
    now=Date.now();await prepare("owner");
    const token=randomBytes(32).toString("hex");let failCourse=false,malformed=false;
    const requests:Array<{path:string;input:Record<string,unknown>}>=[];
    const remote=createServer(async(req,res)=>{
      if(req.headers["x-infini-service-token"]!==token){res.writeHead(403);res.end();return;}
      const chunks:Buffer[]=[];for await(const part of req)chunks.push(Buffer.from(part));
      const input=JSON.parse(Buffer.concat(chunks).toString());requests.push({path:req.url!,input});
      if(failCourse&&req.url?.startsWith("/internal/course")){res.writeHead(503);res.end();return;}
      let data:unknown=null;
      if(req.url==="/internal/platform/venues/read")data=input.namespace==="absent"?null:input.namespace==="unbound"?{id:"unbound",name:"Unbound",accountNamespace:"unbound"}:{id:"owner",name:"Owner",accountNamespace:"ns-owner"};
      else if(req.url===COACH_DEPENDENCY_RPC.package)data={id:input.coursePackageId,name:"Package"};
      else if(req.url===COACH_DEPENDENCY_RPC.schedule)data=malformed?{...snapshot,coursePackageId:999}:{...snapshot};
      else if(req.url===COACH_DEPENDENCY_RPC.plan)data={name:"Plan",plan:{sections:[]}};
      else if(req.url==="/internal/device/lookup")data=input.deviceId==="UNKNOWN"?null:{deviceId:"ANDROID-TV",accountNamespace:"ns-owner",screenNumber:2,playbackSessionId:"",previewMode:true};
      else {res.writeHead(404);res.end();return;}
      res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({data}));
    });
    remote.listen(0,"127.0.0.1");await once(remote,"listening");
    const rpc=new InternalRpcClient({origin:`http://127.0.0.1:${(remote.address() as {port:number}).port}`,token});
    const identity:IdentityPort={login:async()=>null,logout:async()=>{},resolve:async()=>({error:"SESSION_EXPIRED"}),
      resolveBearer:async value=>value==="coach"?{id:2,username:"coach",role:"coach",venueId:"owner",accountNamespace:"ns-owner"}:null};
    let server:ReturnType<typeof createServer>|undefined;
    const applications:Array<{close?:()=>Promise<void>}>=[];
    try{
      const app=await createCoachOwner({uow,identity,rpc:()=>rpc,config:{name:"coach",host:"127.0.0.1",port:0,publicOrigin:"http://127.0.0.1",internalToken:token,env:{}}});
      applications.push(app);
      await app.readiness();
      server=createServer((req,res)=>{void(async()=>{const url=new URL(req.url!,"http://localhost");for(const handler of app.handlers)if(await handler(req,res,url))return;res.writeHead(404);res.end();})().catch(()=>{res.writeHead(503);res.end();});});
      server.listen(0,"127.0.0.1");await once(server,"listening");
      const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
      const call=async(path:string,body?:unknown,bearer="coach",headers:Record<string,string>={})=>{
        const response=await fetch(base+path,{method:body===undefined?"GET":"POST",headers:{...(bearer?{authorization:`Bearer ${bearer}`}:{ }),"content-type":"application/json",...headers},body:body===undefined?undefined:JSON.stringify(body)});
        return {status:response.status,data:await response.json()};
      };
      const created=await call("/api/tv/playback-sessions/preview",request("owner-preview"));assert.equal(created.status,200);const sid=created.data.session.id;
      assert.equal((await call("/internal/coach/ops/database-status",{},"")).status,403);
      const databaseStatus=await call("/internal/coach/ops/database-status",{},"",{"x-infini-service-token":token});
      assert.equal(databaseStatus.status,200);assert.equal(databaseStatus.data.data.owner,"coach");
      assert.equal(databaseStatus.data.data.databaseSizeBytes,Number((await rows("SELECT pg_database_size(current_database()) AS n"))[0].n));
      const lifecycle:CoachPlatformEvent={eventId:randomUUID(),revision:"1",kind:"venue.created",venueId:"owner-event",name:"From platform",accountNamespace:"owner-event",previousAccountNamespace:""};
      assert.equal((await call(COACH_PLATFORM_LIFECYCLE_PATH,lifecycle,"admin")).status,403);
      const applied=await call(COACH_PLATFORM_LIFECYCLE_PATH,lifecycle,"",{"x-infini-service-token":token});
      assert.equal(applied.status,200);assert.deepEqual(applied.data,{data:{eventId:lifecycle.eventId,revision:"1",status:"applied"}});
      assert.equal((await call(COACH_PLATFORM_LIFECYCLE_PATH,{...lifecycle,name:"Conflicting reuse"},"",{"x-infini-service-token":token})).status,409);
      // Actual client shapes: query selectors plus common headers, no pair token or diagnostic identity.
      for(const fixture of [
        {query:"accountNamespace=ns-owner&deviceId=android-tv&screenNumber=2",headers:{"x-infini-client":"tv-android","x-infini-app-version":"1.0.0"}},
        {query:"accountNamespace=ns-owner&deviceId=flutter-tv&screenNumber=1",headers:{"x-infini-app-version":"1.0.0"}},
      ]){
        const result=await call(`/api/tv/playback-sessions/current?${fixture.query}`,undefined,"",fixture.headers);
        assert.equal(result.status,200);assert.equal(result.data.session.id,sid);assert.deepEqual(result.data.session,result.data.data);
        assert.ok([400,403].includes((await call(`/api/tv/playback-sessions/${sid}/terminate`,{commandId:"forbidden"},"",fixture.headers)).status));
      }
      const capturedFixture=JSON.parse(await readFile(new URL("../../infini-tv-flutter/test_support/fixtures/cases/SESSION-01/fixture.json",import.meta.url),"utf8"));
      const capturedRequest=capturedFixture.variants[0].http[0].request;
      const capturedHeaders=Object.fromEntries(Object.entries(capturedRequest.headers).filter(([key])=>key.toLowerCase()!=="host")) as Record<string,string>;
      assert.equal(Object.keys(capturedHeaders).some(key=>key.toLowerCase()==="x-infini-pair-token"),false);
      const fixtureResult=await call(capturedRequest.target.replace(/^\/infini\//,"/"),undefined,"",capturedHeaders);
      assert.equal(fixtureResult.status,200);assert.equal(fixtureResult.data.session.id,sid);
      assert.equal((await call("/api/tv/playback-sessions/current?deviceId=android-tv",undefined,"",{"x-infini-client":"coach-web",origin:base,cookie:"infini-session-coach-web=expired"})).status,401);
      assert.equal(requests.some(item=>item.path.includes("diagnostics")),false);
      assert.equal((await call("/api/tv/playback-sessions/current?accountNamespace=absent&deviceId=unknown",undefined,"")).data.session,null);
      const unbound=await call("/api/tv/playback-sessions/current?accountNamespace=unbound&deviceId=unknown",undefined,"");
      assert.equal(unbound.status,200);assert.equal(unbound.data.session,null);
      assert.equal((await call("/api/tv/course-plan/show",{commandId:"plan",courseId:7})).status,200);
      assert.equal((await call(`/api/tv/playback-sessions/${sid}/terminate`,{commandId:"end"})).status,200);
      malformed=true;assert.equal((await call("/api/tv/playback-sessions/preview",request("bad-dto"))).status,503);malformed=false;
      failCourse=true;assert.equal((await call("/api/coach/course-packages")).status,503);
      // Imported/persisted state reads do not depend on course availability.
      assert.equal((await call("/api/tv/playback-sessions/current?deviceId=android-tv",undefined,"")).data.session.state,"TERMINATED");
      assert.equal((await rows("SELECT count(*)::int AS n FROM coach_sessions WHERE venue_id='owner'"))[0].n,1);
      const restarted=await createCoachOwner({uow,identity,rpc:()=>rpc,config:{name:"coach",host:"127.0.0.1",port:0,publicOrigin:"http://127.0.0.1",internalToken:token,env:{}}});applications.push(restarted);await restarted.readiness();
    }finally{
      for(const app of applications)await app.close?.();
      if(server)await new Promise<void>((resolve,reject)=>server!.close(error=>error?reject(error):resolve()));
      await new Promise<void>((resolve,reject)=>remote.close(error=>error?reject(error):resolve()));
    }
  });

  test("durable reservation compensation: rollback releases, uncertain commits retain; release ACK loss survives restart", async () => {
    const reserved:Array<{packageId:number;ownerId:string;operationId:string}>=[];
    const released:string[]=[];let loseAck=false;
    const references={reserve:async(input:typeof reserved[number])=>{reserved.push(input);},release:async(input:typeof reserved[number])=>{
      released.push(input.operationId);if(loseAck)throw new Error("release ACK lost");
    }};
    const custom={...ports,references};const s=new CoachControlService(uow,custom,{now:()=>now});
    await assert.rejects(new CoachControlService(uow,{...ports,references:undefined}).bind("no-reference",1),/reservation port/);
    await s.bind("refs",1);const first=reserved.at(-1)!;
    assert.equal((await rows("SELECT reservation_operation_id FROM coach_bindings WHERE venue_id='refs'"))[0].reservation_operation_id,first.operationId);
    await s.bind("refs",1);const unused=reserved.at(-1)!;
    assert.notEqual(unused.operationId,first.operationId);
    assert.equal((await rows("SELECT reason FROM coach_reference_releases WHERE operation_id=$1",[unused.operationId]))[0].reason,"bind_rolled_back");
    await s.bind("refs",2);const second=reserved.at(-1)!;
    await s.unbind("refs",2);
    assert.equal((await rows("SELECT reason FROM coach_reference_releases WHERE operation_id=$1",[second.operationId]))[0].reason,"unbind_committed");
    const p=await s.preview("refs",request("reference-preview"));
    await assert.rejects(s.bind("refs",2),/正在上课/);const rollback=reserved.at(-1)!;
    assert.equal((await rows("SELECT reason FROM coach_reference_releases WHERE operation_id=$1",[rollback.operationId]))[0].reason,"bind_rolled_back");
    await s.command("refs",p.id,"terminate",{commandId:"done"});
    // Hide a successful COMMIT reply after executing against real PostgreSQL.
    let unknown=true;
    const uncertain={transaction:async<T>(work:Parameters<typeof uow.transaction<T>>[0])=>{
      const value=await uow.transaction(work);if(unknown){unknown=false;throw new PgUnitOfWorkError("PG_COMMIT_UNKNOWN","unknown");}return value;
    }};
    await assert.rejects(new CoachControlService(uncertain,custom).bind("refs-unknown",1),/COMMIT_UNKNOWN/);
    const retained=reserved.at(-1)!;
    assert.equal((await rows("SELECT reservation_operation_id FROM coach_bindings WHERE venue_id='refs-unknown'"))[0].reservation_operation_id,retained.operationId);
    assert.equal((await rows("SELECT * FROM coach_reference_releases WHERE operation_id=$1",[retained.operationId])).length,0);
    // Isolate this worker's batch from other tests' independently created intents.
    await observer.query("UPDATE coach_reference_releases SET completed_at=clock_timestamp() WHERE venue_id NOT IN ('refs','refs-unknown')");
    loseAck=true;await assert.rejects(flushCoachReferenceReleases(uow,references),/ACK lost/);
    assert.equal((await rows("SELECT * FROM coach_reference_releases WHERE venue_id='refs' AND completed_at IS NULL")).length,3);
    const restart=createPgUnitOfWork(config);units.push(restart);loseAck=false;
    assert.equal(await flushCoachReferenceReleases(restart,references),3);
    assert.equal(released.length,4);assert.equal(released.includes(first.operationId),false);assert.equal(released.includes(retained.operationId),false);
    assert.equal(await flushCoachReferenceReleases(restart,references),0);
  });

  test("two PostgreSQL owners over HTTP: reserve/bind, real course snapshot/plan, unbind/release/delete and course outage", async () => {
    const name=`infini_rehearsal_coach_course_${randomBytes(8).toString("hex")}`;
    const role=`coach_course_${randomBytes(8).toString("hex")}`,secret=randomBytes(24).toString("hex"),token=randomBytes(32).toString("hex");
    let dbCreated=false,roleCreated=false,ddl:pg.Client|undefined,courseUow:PgUnitOfWork|undefined;
    const servers:ReturnType<typeof createServer>[]=[],apps:OwnerApplication[]=[];
    const identity:IdentityPort={login:async()=>null,logout:async()=>{},resolve:async()=>({error:"SESSION_EXPIRED"}),
      resolveBearer:async value=>value==="admin"?{id:1,username:"admin",role:"superadmin",venueId:"joint",accountNamespace:"ns-joint"}:null};
    const listen=async(server:ReturnType<typeof createServer>)=>{servers.push(server);server.listen(0,"127.0.0.1");await once(server,"listening");return `http://127.0.0.1:${(server.address() as {port:number}).port}`;};
    const hostApp=(app:OwnerApplication)=>createServer((req,res)=>{void(async()=>{for(const handler of app.handlers)if(await handler(req,res,new URL(req.url!,"http://localhost")))return;res.writeHead(404);res.end();})().catch(()=>{res.writeHead(503);res.end();});});
    try{
      await admin.query(`CREATE DATABASE "${name}"`);dbCreated=true;
      await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${secret}' NOSUPERUSER NOCREATEDB NOCREATEROLE`);roleCreated=true;
      ddl=new pg.Client({...adminConfig,database:name});await ddl.connect();
      for(const path of ["course-catalog/001-course-packages.sql","course-content/001-course-content.sql","course-schedules/001-course-schedules.sql","course-catalog/002-course-package-references.sql"]){
        await ddl.query(await readFile(new URL(`../src/services/${path}`,import.meta.url),"utf8"));
      }
      await ddl.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
      await ddl.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
      await ddl.query(`GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
      courseUow=createPgUnitOfWork({host,port,user:role,password:secret,database:name,allowInsecureLoopback:true});
      const references=new DurableCoursePackageReferences(courseUow),catalog=new CoursePackageRepository(courseUow,references);
      await catalog.insertRecord({id:1,name:"Scoped package",accessScope:"PACKAGE_ONLY",courseIds:[7]},0);
      await catalog.insertRecord({id:2,name:"Unreferenced spare",accessScope:"PACKAGE_ONLY",courseIds:[]},1);
      const content=new CourseContentRepository(courseUow);
      await content.importRecords("courses",[{id:7,name:"Joint course",version:"original-v1",coursePackageId:1,script:createMockCourseScript()}]);
      const schedule=await createPostgresCourseSchedulesService(courseUow).saveSchedule({courseId:7,coursePackageId:1,date:"2026-12-03",duration:30},{username:"admin",role:"superadmin",coursePackageIds:[1]});
      assert.ok(schedule);
      // Only platform directory/asset media are doubles here; both business owners and reservation guard are actual SQL+HTTP.
      const ancillary=await listen(createServer(async(req,res)=>{
        if(req.headers["x-infini-service-token"]!==token){res.writeHead(403);res.end();return;}
        req.resume();res.writeHead(200,{"content-type":"application/json"});
        res.end(JSON.stringify({data:req.url?.startsWith("/internal/platform/")?{id:"joint",name:"Joint",accountNamespace:"ns-joint"}:[]}));
      }));
      const ancillaryRpc=new InternalRpcClient({origin:ancillary,token});
      const baseConfig={host:"127.0.0.1" as const,port:0,publicOrigin:"http://127.0.0.1",internalToken:token,env:{}};
      const courseApp=await createCourseOwner({uow:courseUow,identity,rpc:()=>ancillaryRpc,config:{...baseConfig,name:"course"}});apps.push(courseApp);
      const courseServer=hostApp(courseApp),courseOrigin=await listen(courseServer);
      const courseRpc=new InternalRpcClient({origin:courseOrigin,token});
      const coachApp=await createCoachOwner({uow,identity,rpc:owner=>owner==="course"?courseRpc:ancillaryRpc,config:{...baseConfig,name:"coach"}});apps.push(coachApp);
      const coachOrigin=await listen(hostApp(coachApp));
      const call=async(path:string,input?:unknown,method=input===undefined?"GET":"POST")=>{
        const response=await fetch(coachOrigin+path,{method,headers:{authorization:"Bearer admin","content-type":"application/json"},body:input===undefined?undefined:JSON.stringify(input)});
        const data=await response.json();assert.equal(response.status,200,JSON.stringify(data));return data;
      };
      await call("/api/admin/venues/joint/course-packages",{coursePackageId:1});
      await call("/api/admin/venues/joint/course-packages",{coursePackageId:2});
      assert.equal((await ddl.query("SELECT count(*)::int AS n FROM course_package_references WHERE owner_id='joint' AND state='reserved'")).rows[0].n,2);
      assert.equal((await catalog.delete(2)).ok,false);
      const prepared=await call("/api/tv/playback-sessions/preview",{commandId:"joint-preview",scheduleId:String(schedule.id)});
      assert.equal(prepared.session.courseName,"Joint course");assert.match(prepared.session.bundleChecksum,/^[a-f0-9]{40}$/);
      assert.equal(prepared.session.scheduleId,String(schedule.id));assert.ok(prepared.session.expectedDurationMs>0);
      const plan=await call("/api/tv/course-plan/show",{commandId:"joint-plan",courseId:7});assert.equal(plan.data.queued,true);
      const sid=prepared.session.id;
      await call(`/api/tv/playback-sessions/${sid}/start`,{commandId:"joint-start"});
      await call(`/api/tv/playback-sessions/${sid}/pause`,{commandId:"joint-pause"});
      await call(`/api/tv/playback-sessions/${sid}/resume`,{commandId:"joint-resume"});
      await call(`/api/tv/playback-sessions/${sid}/end`,{commandId:"joint-end"});
      await call("/api/admin/venues/joint/course-packages/2",undefined,"DELETE");
      const remote=createCoachRemotePorts(courseRpc,ancillaryRpc,ancillaryRpc);
      await flushCoachReferenceReleases(uow,remote.reads.references!);
      assert.equal((await catalog.delete(2)).ok,true);
      assert.equal((await ddl.query("SELECT state FROM course_package_references WHERE owner_id='joint' AND package_id=1")).rows[0].state,"reserved");
      await new Promise<void>((resolve,reject)=>courseServer.close(error=>error?reject(error):resolve()));
      const outage=await fetch(coachOrigin+"/api/coach/course-packages",{headers:{authorization:"Bearer admin"}});assert.equal(outage.status,503);
      assert.equal((await call(`/api/tv/playback-sessions/${sid}/terminate`,{commandId:"joint-stop-offline"})).session.state,"ENDED");
    }finally{
      for(const app of apps.reverse())await app.close?.();
      for(const server of servers.reverse())if(server.listening)await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
      await courseUow?.close();await ddl?.end();
      if(dbCreated)await admin.query(`DROP DATABASE "${name}"`);if(roleCreated)await admin.query(`DROP ROLE "${role}"`);
    }
  },30000);

  test("bindings, active package and refresh share transaction and preserve response shape", async () => {
    const s = await prepare("packages"); await s.bind("packages", 2);
    const result = await s.setActivePackage("packages", 2, "switch-package");
    assert.equal(result.activeCoursePackageId, 2); assert.equal(result.venue.activeCoursePackageId, 2);
    assert.deepEqual(result.items.map(p => p.id), [1, 2]); assert.deepEqual(result.items, result.packages);
    const events = await rows("SELECT payload, status FROM outbox_events WHERE aggregate_id = $1 ORDER BY sequence", ["packages"]);
    assert.equal(JSON.parse(events.at(-1)!.payload).type, "refresh_checksum");
    assert.deepEqual(JSON.parse(events.at(-1)!.payload), { type: "refresh_checksum", source: "coach-web", accountNamespace: "ns-packages",
      commandId: "switch-package", reason: "course_package_changed", coursePackageId: 2, venueId: "ns-packages", requestedAt: now });
    assert.equal((await s.unbind("packages", 2)).activeCoursePackageId, 1);
    await assert.rejects(s.unbind("packages", 1), /至少/);
    await assert.rejects(s.setActivePackage("packages", 2), /未绑定/);
  });

  test("device admission holds coach lock through send; active playback blocks destructive job; uncertainty stops shared authority", async () => {
    now=Date.now();const s=await prepare("device-admit");
    await observer.query("UPDATE outbox_events SET status='superseded' WHERE aggregate_id='device-admit'");
    let stopped=false,admissions=0,sends=0,available=true;
    let admitted!:()=>void,sendFinished!:()=>void;
    const entered=new Promise<void>(resolve=>{admitted=resolve;}),finish=new Promise<void>(resolve=>{sendFinished=resolve;});
    const claim={jobId:randomBytes(16).toString("hex"),claimToken:randomBytes(16).toString("hex"),leaseUntilMs:Date.now()+30000,expiresAtMs:Date.now()+30000,
      deviceId:"TV-1",bindingRevision:"8",venueId:"device-admit",accountNamespace:"ns-device-admit",commandType:"clear_cache"};
    const payload=JSON.stringify({type:"clear_cache",deviceId:"TV-1",accountNamespace:"ns-device-admit"});
    const outcomes:string[]=[];
    const port:DeviceDispatchPort={claim:async()=>{if(!available)return null;available=false;return claim;},
      admit:async()=>{admissions++;return {jobId:claim.jobId,claimToken:claim.claimToken,expiresAtMs:claim.expiresAtMs,topic:"infini/tv/control/ns-device-admit",payload,qos:0,retain:false};},
      settle:async value=>{outcomes.push(value.outcome);return {settled:true};}};
    const options={publisherId:"test-device",leaseMs:5000,sendTimeoutMs:1000,controlTopic:"infini/tv/control",isStopped:()=>stopped,stop:()=>{stopped=true;}};
    const dispatcher=new CoachDeviceDispatcher(uow,s,port,{stop:()=>{stopped=true;},publishNow:()=>{sends++;admitted();return finish;}},options);
    const dispatch=dispatcher.tick();await entered;
    let previewDone=false;const preview=s.preview("device-admit",request("after-device")).then(value=>{previewDone=true;return value;});
    await delay(30);assert.equal(previewDone,false);sendFinished();assert.equal(await dispatch,"published");await preview;
    assert.equal(sends,1);assert.deepEqual(outcomes,["published"]);
    available=true;assert.equal(await dispatcher.tick(),"blocked");assert.equal(admissions,1);assert.equal(outcomes.at(-1),"not-sent");
    const current=await s.current("device-admit");await s.command("device-admit",current!.id,"terminate",{commandId:"allow-device"});
    await observer.query("UPDATE outbox_events SET status='superseded' WHERE aggregate_id='device-admit'");
    available=true;
    const uncertain=new CoachDeviceDispatcher(uow,s,port,{stop:()=>{stopped=true;},publishNow:async()=>{sends++;throw new Error("Broker acknowledgement uncertain");}},options);
    await assert.rejects(uncertain.tick(),/uncertain/);assert.equal(stopped,true);assert.equal(outcomes.at(-1),"unknown");
    await assert.rejects(uncertain.tick(),/stopped/);assert.equal(sends,2);
  });

  test("device reassignment preserves __unbound__ topic rather than replacing it with the coach guard namespace", async () => {
    now=Date.now();const s=await prepare("device-route");await observer.query("UPDATE outbox_events SET status='superseded' WHERE aggregate_id='device-route'");
    const claim={jobId:"job",claimToken:"claim",leaseUntilMs:Date.now()+5000,expiresAtMs:Date.now()+5000,deviceId:"TV-2",bindingRevision:"1",venueId:"device-route",accountNamespace:"ns-device-route",commandType:"assign_screen"};
    const payload=JSON.stringify({type:"assign_screen",deviceId:"TV-2",accountNamespace:"ns-device-route",screenNumber:2});
    let published="";
    const dispatcher=new CoachDeviceDispatcher(uow,s,{claim:async()=>claim,admit:async()=>({jobId:"job",claimToken:"claim",expiresAtMs:claim.expiresAtMs,topic:"infini/tv/control/__unbound__",payload,qos:0,retain:false}),settle:async()=>({settled:true})},
      {stop:()=>{},publishNow:async message=>{published=message.topic;}},{publisherId:"test",leaseMs:5000,sendTimeoutMs:1000,controlTopic:"infini/tv/control",isStopped:()=>false,stop:()=>{}});
    assert.equal(await dispatcher.tick(),"published");assert.equal(published,"infini/tv/control/__unbound__");
  });

  test("platform lifecycle inbox is ordered/idempotent; namespace change terminates without old-topic replay; delete retains history and releases bindings", async()=>{
    now=Date.now();const receiver=new CoachPlatformLifecycle(uow);
    const created:CoachPlatformEvent={eventId:randomUUID(),revision:"1",kind:"venue.created",venueId:"lifecycle",name:"Original venue",accountNamespace:"ns-lifecycle",previousAccountNamespace:""};
    assert.deepEqual(await receiver.apply(created),{eventId:created.eventId,revision:"1",status:"applied"});
    const s=service();await s.bind("lifecycle",1);await s.bind("lifecycle",2);
    const original=await s.preview("lifecycle",request("lifecycle-preview"));
    const nameOnly:CoachPlatformEvent={...created,eventId:randomUUID(),revision:"2",kind:"venue.updated",name:"Name only",previousAccountNamespace:"ns-lifecycle"};
    await receiver.apply(nameOnly);assert.equal((await s.current("lifecycle"))!.state,"PREVIEW");
    const renamed:CoachPlatformEvent={...nameOnly,eventId:randomUUID(),revision:"3",name:"Renamed",accountNamespace:"new-lifecycle"};
    await receiver.apply(renamed);
    assert.equal(await s.venueForNamespace("ns-lifecycle"),null);assert.equal(await s.venueForNamespace("new-lifecycle"),"lifecycle");
    assert.equal(await s.current("lifecycle"),null);
    const historical=(await rows("SELECT state,account_namespace,bundle_checksum FROM coach_sessions WHERE id=$1",[original.id]))[0];
    assert.equal(historical.state,"TERMINATED");assert.equal(historical.account_namespace,"ns-lifecycle");assert.equal(historical.bundle_checksum,original.bundleChecksum);
    const pendingEvents=await rows("SELECT topic,payload FROM outbox_events WHERE aggregate_id='lifecycle' AND status='pending'");
    assert.equal(pendingEvents.length,1);assert.equal(pendingEvents[0].topic,"infini/tv/control/new-lifecycle");assert.equal(JSON.parse(pendingEvents[0].payload).type,"refresh_checksum");
    const counts=await rows("SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id='lifecycle'");
    await receiver.apply(renamed);assert.deepEqual(await rows("SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id='lifecycle'"),counts);
    await assert.rejects(receiver.apply({...renamed,name:"Same ID changed body"}),/CONFLICT/);
    await assert.rejects(receiver.apply({...renamed,eventId:randomUUID()}),/CONFLICT/);
    await assert.rejects(receiver.apply({...renamed,eventId:randomUUID(),revision:"5"}),/CONFLICT/);
    const next=await s.preview("lifecycle",request("new-namespace-preview"));assert.equal(next.accountNamespace,"new-lifecycle");
    const deleted:CoachPlatformEvent={...renamed,eventId:randomUUID(),revision:"4",kind:"venue.deleted",previousAccountNamespace:"new-lifecycle"};
    await receiver.apply(deleted);await receiver.apply(deleted);await receiver.apply(created);
    assert.equal(await s.current("lifecycle"),null);assert.equal(await s.venueForNamespace("new-lifecycle"),null);
    assert.deepEqual(await new CoachInternalReads(uow).venuePackages("lifecycle"),{coursePackageIds:[],activeCoursePackageId:0,revision:"0"});
    assert.equal((await rows("SELECT deleted,platform_revision::text FROM coach_venues WHERE venue_id='lifecycle'"))[0].deleted,true);
    assert.equal((await rows("SELECT * FROM coach_bindings WHERE venue_id='lifecycle'")).length,0);
    assert.equal((await rows("SELECT * FROM coach_reference_releases WHERE venue_id='lifecycle' AND reason='unbind_committed'")).length,2);
    assert.equal((await rows("SELECT * FROM outbox_events WHERE aggregate_id='lifecycle' AND status='pending'")).length,0);
    assert.deepEqual((await rows("SELECT state FROM coach_sessions WHERE venue_id='lifecycle'")).map(row=>row.state),["TERMINATED","TERMINATED"]);
    await assert.rejects(receiver.apply({...created,eventId:randomUUID(),revision:"5"}),/CONFLICT/);
    await assert.rejects(s.bind("lifecycle",1),/场馆不存在/);
  });

  test("platform lifecycle bootstrap, concurrent duplicates and late SQL failure preserve atomic apply/receipt",async()=>{
    now=Date.now();const s=await prepare("lifecycle-rollback");const session=await s.preview("lifecycle-rollback",request("before-delete"));
    const event:CoachPlatformEvent={eventId:randomUUID(),revision:"1",kind:"venue.deleted",venueId:"lifecycle-rollback",name:"Imported venue",accountNamespace:"ns-lifecycle-rollback",previousAccountNamespace:"ns-lifecycle-rollback"};
    const failed=new CoachPlatformLifecycle({transaction:work=>uow.transaction(tx=>work({query:async(sql,params)=>{
      if(sql.startsWith("INSERT INTO coach_platform_receipts"))throw new Error("late lifecycle receipt failure");return tx.query(sql,params);
    }}))});
    await assert.rejects(failed.apply(event),/receipt failure/);
    assert.equal((await s.current(event.venueId))!.state,"PREVIEW");
    assert.equal((await rows("SELECT * FROM coach_bindings WHERE venue_id=$1",[event.venueId])).length,1);
    assert.equal((await rows("SELECT * FROM coach_reference_releases WHERE venue_id=$1",[event.venueId])).length,0);
    assert.equal((await rows("SELECT * FROM coach_platform_receipts WHERE venue_id=$1",[event.venueId])).length,0);
    const receiver=new CoachPlatformLifecycle(uow);const acks=await Promise.all([receiver.apply(event),receiver.apply(event)]);
    assert.deepEqual(acks[0],acks[1]);assert.equal((await rows("SELECT * FROM coach_platform_receipts WHERE venue_id=$1",[event.venueId])).length,1);
    assert.equal((await rows("SELECT state FROM coach_sessions WHERE id=$1",[session.id]))[0].state,"TERMINATED");
    const unknown={...event,eventId:randomUUID(),venueId:"unknown-delete",accountNamespace:"unknown-delete",previousAccountNamespace:"unknown-delete"};
    await receiver.apply(unknown);assert.equal((await rows("SELECT deleted FROM coach_venues WHERE venue_id='unknown-delete'"))[0].deleted,true);
  });

  test("platform lifecycle cannot erase a claimed/unknown publication, including after a normal terminate",async()=>{
    now=Date.now();const s=await prepare("lifecycle-uncertain"),receiver=new CoachPlatformLifecycle(uow);
    const session=await s.preview("lifecycle-uncertain",request("uncertain-preview"));
    const repo=new PostgresOutboxRepository(uow),claim=await repo.claimHead("lifecycle-uncertain","claim-owner",Date.now(),5000);assert.ok(claim);
    const event:CoachPlatformEvent={eventId:randomUUID(),revision:"1",kind:"venue.deleted",venueId:"lifecycle-uncertain",name:"Uncertain",accountNamespace:"ns-lifecycle-uncertain",previousAccountNamespace:"ns-lifecycle-uncertain"};
    await assert.rejects(receiver.apply(event),/PENDING/);
    assert.equal(await repo.settle(claim.lease,{status:"superseded"},Date.now()),true);
    const publisher=new CoachSolePublisher(uow,s,{publishNow:async()=>{throw new Error("uncertain admission");},stop:()=>{}},
      {owner:"uncertain-owner",deploymentMode:"sole-publisher-no-automatic-failover"});
    try{await assert.rejects(publisher.tick(event.venueId),/uncertain admission/);}finally{await publisher.close();}
    await assert.rejects(receiver.apply(event),/PENDING/);
    await s.command(event.venueId,session.id,"terminate",{commandId:"stop-after-unknown"});
    await assert.rejects(receiver.apply(event),/PENDING/);
    assert.equal((await rows("SELECT * FROM coach_platform_receipts WHERE venue_id=$1",[event.venueId])).length,0);
    assert.equal((await rows("SELECT deleted FROM coach_venues WHERE venue_id=$1",[event.venueId]))[0].deleted,false);
    assert.equal((await rows("SELECT outcome FROM outbox_claims WHERE aggregate_id=$1 ORDER BY token DESC LIMIT 1",[event.venueId]))[0].outcome,"unknown");
  });

  test("internal snapshots are authenticated, transaction-consistent and never advance playback clocks/revision", async () => {
    const s=await prepare("internal-read");await s.bind("internal-read",2);
    const p=await s.preview("internal-read",request("p"));now=p.updatedAtMs+7_200_001;
    const reads=new CoachInternalReads(uow), before=await reads.activePackage("ns-internal-read");
    const events=Number((await rows("SELECT count(*) AS n FROM outbox_events WHERE aggregate_id='internal-read'"))[0].n);
    assert.deepEqual(await reads.activePackage(" NS-INTERNAL-READ "),before);
    assert.deepEqual(await reads.venuePackages("internal-read"),{coursePackageIds:[1,2],activeCoursePackageId:1,revision:before.revision});
    assert.equal((await rows("SELECT state FROM coach_sessions WHERE id=$1",[p.id]))[0].state,"PREVIEW");
    assert.equal(Number((await rows("SELECT count(*) AS n FROM outbox_events WHERE aggregate_id='internal-read'"))[0].n),events);
    assert.deepEqual(await reads.activePackage("absent"),{coursePackageId:0,revision:"0"});
    assert.deepEqual(await reads.venuePackages("absent"),{coursePackageIds:[],activeCoursePackageId:0,revision:"0"});
    const failing=new CoachInternalReads({transaction:async()=>{throw new Error("db unavailable");}});
    await assert.rejects(failing.activePackage("absent"),/unavailable/);
    let fail=false;
    const handler=createCoachInternalHandler({activePackage:ns=>fail?failing.activePackage(ns):reads.activePackage(ns),venuePackages:id=>reads.venuePackages(id)},async req=>req.headers["x-test-token"]==="internal");
    assert.throws(()=>createCoachInternalHandler(reads,undefined as never),/authorization/);
    const server=createServer((req,res)=>{void handler(req,res,new URL(req.url!,"http://localhost")).then(handled=>{if(!handled){res.writeHead(404);res.end();}}).catch(error=>{res.writeHead(error instanceof SyntaxError?400:503);res.end();});});
    server.listen(0,"127.0.0.1");await once(server,"listening");const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
    const call=(path:string,body:unknown,token="internal",method="POST")=>fetch(base+path,{method,headers:{"x-test-token":token,"content-type":"application/json"},body:method==="POST"?JSON.stringify(body):undefined});
    try{
      assert.equal((await call(COACH_ACTIVE_PACKAGE_PATH,{namespace:"ns-internal-read"},"wrong")).status,403);
      const response=await call(COACH_ACTIVE_PACKAGE_PATH,{namespace:"ns-internal-read"});
      assert.equal(response.headers.get("cache-control"),"no-store");assert.deepEqual(await response.json(),{data:before});
      assert.deepEqual(await (await call(COACH_VENUE_PACKAGES_PATH,{venueId:"internal-read"})).json(),{data:{coursePackageIds:[1,2],activeCoursePackageId:1,revision:before.revision}});
      assert.equal((await call(COACH_ACTIVE_PACKAGE_PATH,{namespace:3})).status,400);
      assert.equal((await call(COACH_ACTIVE_PACKAGE_PATH,{},"internal","GET")).status,405);
      fail=true;assert.equal((await call(COACH_ACTIVE_PACKAGE_PATH,{namespace:"absent"})).status,503);fail=false;
      await s.setActivePackage("internal-read",2);
      const after=await reads.activePackage("ns-internal-read");assert.equal(after.coursePackageId,2);assert.notEqual(after.revision,before.revision);
    } finally{server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
  });

  test("explicit import preserves original IDs, times, bindings/order and commands without replay; collision is atomic", async () => {
    const s = await prepare("import-source"); const p = await s.preview("import-source", request("legacy-preview"));
    const source = (await uow.transaction(tx => readSession(tx,"import-source",p.id)))!;
    const legacy = { ...source,id:"ps_original_legacy",venueId:"imported",accountNamespace:"legacy-ns",
      metadata:{ untouched:{ historic:true } },createTime:"legacy-create-time",updateTime:"legacy-update-time" };
    const input = {venue:{venueId:"imported",venueName:"Imported",accountNamespace:"legacy-ns",activeCoursePackageId:1,revision:17,currentSessionId:legacy.id},bindings:[2,1],sessions:[legacy]};
    await importCoachVenue(uow,input,"empty-only");
    assert.deepEqual(await uow.transaction(tx => readSession(tx,"imported",legacy.id)),legacy);
    assert.deepEqual((await s.packages("imported")).items.map(x=>x.id),[2,1]);
    assert.equal((await rows("SELECT * FROM outbox_events WHERE aggregate_id='imported'")).length,0);
    await assert.rejects(importCoachVenue(uow,input,"empty-only"));
    const collision = {venue:{...input.venue,venueId:"failed-import",accountNamespace:"failed-import"},bindings:[1],sessions:[{...legacy,venueId:"failed-import",accountNamespace:"failed-import"}]};
    await assert.rejects(importCoachVenue(uow,collision,"empty-only"));
    assert.equal((await rows("SELECT * FROM coach_venues WHERE venue_id='failed-import'")).length,0);
    await assert.rejects(importCoachVenue(uow,{...input,bindings:[1,1]},"empty-only"),/Invalid/);
    const beforeBackfill=await new CoachInternalReads(uow).venuePackages(input.venue.venueId);
    const beforeSession=await uow.transaction(tx=>readSession(tx,input.venue.venueId,legacy.id));
    const references:{operationId:string;ownerId:string;packageId:number}[]=[];
    const port={reserve:async(value:typeof references[number])=>{references.push(value);},release:async()=>{}};
    assert.equal(await reserveImportedCoachBindings(uow,port,input.venue.venueId),input.bindings.length);
    assert.equal(await reserveImportedCoachBindings(uow,port,input.venue.venueId),0);
    assert.equal(references.length,input.bindings.length);
    assert.deepEqual(await new CoachInternalReads(uow).venuePackages(input.venue.venueId),beforeBackfill);
    assert.deepEqual(await uow.transaction(tx=>readSession(tx,input.venue.venueId,legacy.id)),beforeSession);
    assert.equal((await rows("SELECT * FROM outbox_events WHERE aggregate_id=$1",[input.venue.venueId])).length,0);
  });

  test("real PG HTTP owner covers every coach route, scopes identity, preserves envelopes and queues only after commit", async () => {
    now = Date.now(); const s = await prepare("http"); await prepare("http-foreign");
    let identityDown = false;
    const identity: IdentityPort = {
      login: async () => null, logout: async () => {},
      resolve: async (_client,token) => token === "cookie" ? {data:{access_token:"public"},accessToken:"coach"} : {error:"SESSION_EXPIRED"},
      resolveBearer: async token => {
        if(identityDown) throw new Error("identity password must not leak");
        return token === "admin" ? {id:1,username:"admin",role:"superadmin",venueId:"http",accountNamespace:"ns-http"}
          : token === "coach" ? {id:2,username:"coach",role:"coach",venueId:"http",accountNamespace:"ns-http"} : null;
      }
    };
    const handler = createCoachHttpHandler({identity,control:s,now:()=>now,
      devices:{resolve:async req=> req.headers["x-test-device"] === "verified" ? {venueId:"http"} : null},
      plans:{read:async (_venue,_pkg,id)=>id===7 ? {name:"Course",plan:{sections:[]}}:null}});
    const covered = new Set<string>();
    const server = createServer((req,res)=> { void handler(req,res,new URL(req.url!,"http://localhost")).then(handled=>{if(!handled){res.writeHead(404);res.end();}}).catch(()=>{res.writeHead(500);res.end();}); });
    server.listen(0,"127.0.0.1"); await once(server,"listening");
    const base = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
    const call = async (path:string,method="GET",payload?:unknown,token="coach",status=200,headers:Record<string,string>={}) => {
      const response = await fetch(base+path,{method,headers:{...(token?{authorization:`Bearer ${token}`}:{ }),"content-type":"application/json",...headers},body:payload===undefined?undefined:JSON.stringify(payload)});
      const value = await response.json(); assert.equal(response.status,status,`${path}: ${JSON.stringify(value)}`);
      if(response.ok){const route=resolveGatewayRoute(method,new URL(base+path).pathname);if(route)covered.add(`${route.method} ${route.path}`);}
      return value;
    };
    try {
      await call("/api/coach/course-packages","GET",undefined,"",403);
      await call("/api/admin/venues/http/course-packages","GET",undefined,"coach",403);
      await call("/api/coach/course-packages","GET",undefined,"",401,{"x-infini-client":"coach-web",origin:base});
      await call("/api/coach/course-packages","GET",undefined,"",200,{"x-infini-client":"coach-web",origin:base,cookie:"infini-session-coach-web=cookie"});
      await call("/api/coach/course-packages","GET",undefined,"",403,{"x-infini-client":"coach-web",origin:"https://attacker.invalid",cookie:"infini-session-coach-web=cookie"});
      identityDown=true; await call("/api/coach/course-packages","GET",undefined,"coach",503); identityDown=false;
      assert.equal((await call("/api/coach/course-packages?venueId=http-foreign")).data.venueId,"http");
      await call("/api/admin/venues/http/course-packages","GET",undefined,"admin");
      await call("/api/admin/venues/http/course-packages","POST",{coursePackageId:2},"admin");
      await call("/api/admin/venues/http/active-course-package","POST",{coursePackageId:2},"admin");
      await call("/api/coach/active-course-package","POST",{coursePackageId:1,venueId:"http-foreign"});
      await call("/api/admin/venues/http/course-packages/2","DELETE",undefined,"admin");
      await call("/api/admin/tv-control","POST",{accountNamespace:"ns-http",payload:{type:"refresh_checksum"}},"admin");
      await call("/api/tv/control","POST",{type:"refresh_checksum",accountNamespace:"ns-http-foreign"});
      const plan=await call("/api/tv/course-plan/show","POST",{courseId:7,commandId:"plan",scheduleId:"42"});
      assert.equal(plan.data.transport,"outbox"); assert.deepEqual(plan.data.payload.coursePlan,{sections:[]});
      await call("/api/tv/playback-sessions/preview","POST",{scheduleId:"42"},"coach",400);
      const p=await call("/api/tv/playback-sessions/preview","POST",request("preview-http"));
      assert.equal(p.data.id,p.session.id); assert.equal(p.mqtt.queued,true);
      const route=`/api/tv/playback-sessions/${encodeURIComponent(p.session.id)}`;
      await call(route); await call(route+"/start","POST",{commandId:"start-http"});
      await call(route+"/pause","POST",{commandId:"pause-http"}); await call(route+"/resume","POST",{commandId:"resume-http"});
      await call(route+"/end","POST",{commandId:"end-http"});
      assert.equal((await call("/api/tv/playback-sessions/current")).session,null);
      assert.equal((await call("/api/tv/playback-sessions/current?deviceId=forged&accountNamespace=ns-http","GET",undefined,"")).session,null);
      assert.equal((await call("/api/tv/playback-sessions/current?deviceId=tv","GET",undefined,"",200,{"x-test-device":"verified"})).session.state,"ENDED");
      const started=await call("/api/tv/playback-sessions/start-from-schedule","POST",request("direct-http"));
      await call(`/api/tv/playback-sessions/${started.session.id}/terminate`,"POST",{commandId:"stop-http"});
      await call("/api/tv/playback-sessions/missing","GET",undefined,"coach",404);
      assert.equal((await fetch(base+"/not-coach")).status,404);
      assert.deepEqual([...covered].sort(),GATEWAY_ROUTES.filter(r=>r.owner==="coach").map(r=>`${r.method} ${r.path}`).sort());
      const queued=await rows("SELECT payload FROM outbox_events WHERE aggregate_id='http' ORDER BY sequence");
      assert.ok(queued.length>10); assert.ok(queued.every(row=>JSON.parse(row.payload).accountNamespace==="ns-http"));
    } finally { server.closeAllConnections(); await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve())); }
  });

  test("sole publisher checks current intent under venue locks through transport admission; stop waits, old start cannot follow it", async () => {
    now=Date.now(); const s=await prepare("sole"); const running=await s.startFromSchedule("sole",request("sole-start"));
    let release!:()=>void, admitted!:()=>void;
    const held=new Promise<void>(resolve=>{release=resolve;}), signal=new Promise<void>(resolve=>{admitted=resolve;});
    const sent:Record<string,any>[]=[];
    const publisher=new CoachSolePublisher(uow,s,{publishNow:message=>{
      const payload=JSON.parse(message.payload); sent.push(payload); admitted(); return sent.length===1?held:Promise.resolve();
    },stop:()=>{}},{owner:"sole",deploymentMode:"sole-publisher-no-automatic-failover"});
    try {
      assert.equal(await publisher.tick("sole"),"superseded"); // old package refresh revision
      const first=publisher.tick("sole"), duplicate=publisher.tick("sole");
      assert.equal(first,duplicate);
      await signal;
      let stopCommitted=false;
      const stop=s.command("sole",running.id,"terminate",{commandId:"sole-stop"}).then(v=>{stopCommitted=true;return v;});
      await delay(30); assert.equal(stopCommitted,false,"venue mutation must wait for in-flight admission/result");
      release(); await first; await stop;
      for(let i=0;i<4;i++)await publisher.tick("sole");
      assert.equal(sent[0].state,"RUNNING");
      assert.ok(sent.slice(1).every(p=>p.state==="TERMINATED"));
      assert.ok(!sent.some(p=>p.type==="start_course"));
    } finally {release();await publisher.close();}
  });

  test("sole publisher times out closed, does not retry uncertain admitted frame, and releases venue lock", async () => {
    now=Date.now(); const s=await prepare("timeout-publisher");
    let sends=0,stops=0;
    const publisher=new CoachSolePublisher(uow,s,{publishNow:()=>{sends++;return new Promise(()=>{});},stop:()=>{stops++;}},
      {owner:"timeout",deploymentMode:"sole-publisher-no-automatic-failover",sendTimeoutMs:30,leaseMs:500});
    try {
      await assert.rejects(publisher.tick("timeout-publisher"),/deadline/);
      await assert.rejects(publisher.tick("timeout-publisher"),/stopped/);
      assert.equal(sends,1); assert.equal(stops,1);
      assert.equal((await rows("SELECT outcome FROM outbox_claims WHERE aggregate_id='timeout-publisher'"))[0].outcome,"unknown");
      await s.bind("timeout-publisher",2);
    } finally {await publisher.close();}
  });

  test("sole publisher drops expired/stale-session frames and never replays before start", async () => {
    now=Date.now(); const s=await prepare("sole-stale"); const p=await s.preview("sole-stale",request("old"));
    await s.command("sole-stale",p.id,"start",{commandId:"new"});
    const messages:Record<string,any>[]=[];
    const publisher=new CoachSolePublisher(uow,s,{publishNow:async message=>{messages.push(JSON.parse(message.payload));},stop:()=>{}},
      {owner:"stale",deploymentMode:"sole-publisher-no-automatic-failover"});
    try {
      for(let i=0;i<6;i++)await publisher.tick("sole-stale");
      assert.deepEqual(messages.map(p=>p.type),["session_updated","start_course"]);
      assert.ok(messages.every(p=>p.state==="RUNNING"));
      await prepare("sole-expired");
      await observer.query("UPDATE outbox_events SET occurred_at_ms=$1,expires_at_ms=$2 WHERE aggregate_id='sole-expired'",[Date.now()-2000,Date.now()-1000]);
      assert.equal(await publisher.tick("sole-expired"),"expired"); assert.equal(messages.length,2);
    } finally {await publisher.close();}
  });

  test("sole publisher stops on transaction uncertainty after admission; explicit recovery records possible duplicate", async () => {
    now=Date.now();const s=await prepare("sole-uncertain");let sends=0,stops=0,fail=false;
    const broken={transaction:<T>(work:Parameters<PgUnitOfWork["transaction"]>[0])=>uow.transaction(async tx=>{
      const result=await work(tx);if(fail)throw new Error("lost guard commit");return result;
    }) as Promise<T>};
    const publisher=new CoachSolePublisher(broken,s,{publishNow:async()=>{sends++;fail=true;},stop:()=>{stops++;}},
      {owner:"uncertain",deploymentMode:"sole-publisher-no-automatic-failover",leaseMs:150,sendTimeoutMs:50});
    await assert.rejects(publisher.tick("sole-uncertain"),/lost guard commit/);
    assert.equal(sends,1);assert.equal(stops,1);await publisher.close();
    await delay(170);
    const recovered=new CoachSolePublisher(uow,s,{publishNow:async()=>{sends++;},stop:()=>{}},
      {owner:"explicit-recovery",deploymentMode:"sole-publisher-no-automatic-failover"});
    try {
      assert.equal(await recovered.tick("sole-uncertain"),"published"); assert.equal(sends,2);
      assert.deepEqual((await rows("SELECT outcome FROM outbox_claims WHERE aggregate_id='sole-uncertain' ORDER BY token")).map(r=>r.outcome),["unknown","published"]);
    } finally {await recovered.close();}
  });

  test("preview/start/pause/resume/end use SQL sessions and both real outbox channels", async () => {
    const s = await prepare("playback-cycle");
    const preview = await s.preview("playback-cycle", request("preview"));
    assert.match(preview.id, /^ps_[a-z0-9]+_[a-zA-Z0-9_-]{10}$/);
    assert.equal(preview.bundleChecksum, snapshot.contentChecksum); assert.equal(preview.expectedDurationMs, 120_000);
    assert.equal(preview.courseId, 7); assert.equal(preview.lastCommand?.action, "preview");
    const start = (await s.command("playback-cycle", preview.id, "start", { commandId: "start", startDelayMs: 5000 }))!;
    assert.equal(start.serverStartAtMs, now + 6000); assert.equal(start.state, "RUNNING"); assert.equal(start.version, 2);
    const pause = (await s.command("playback-cycle", preview.id, "pause", { commandId: "pause" }))!;
    assert.equal(pause.pausedAtMs, start.serverStartAtMs); assert.equal(pause.elapsedMs, 0);
    now += 8000;
    const resume = (await s.command("playback-cycle", preview.id, "resume", { commandId: "resume" }))!;
    assert.equal(resume.pausedAccumulatedMs, 2000); assert.equal(resume.expectedEndAtMs, start.serverStartAtMs + 122000);
    const end = (await s.command("playback-cycle", preview.id, "end", { commandId: "end" }))!;
    assert.equal(end.state, "ENDED"); assert.equal(end.version, 5); assert.equal(end.endedAtMs, now);
    assert.equal((await s.current("playback-cycle"))!.id, preview.id);
    const events = await rows("SELECT channel,payload FROM outbox_events WHERE aggregate_id = 'playback-cycle' ORDER BY sequence");
    assert.equal(events.filter(e => e.channel === "session").length, 5);
    assert.equal(events.filter(e => e.channel === "control").length, 6);
    const controls = events.filter(e => e.channel === "control").map(e => JSON.parse(e.payload));
    assert.equal(controls.at(-1).type, "terminate_course"); assert.equal(controls.at(-1).playbackSessionId, preview.id);
    assert.equal(controls.at(-1).venueId, "ns-playback-cycle");
    assert.ok(!("sequence" in controls.at(-1))); assert.ok(!("screenMapping" in controls.at(-1)));
  });

  test("same preview keeps identity; duplicate command still notifies without extending TTL/version", async () => {
    const s = await prepare("repeat"); const first = await s.preview("repeat", request("same"));
    now += 100;
    const duplicate = await s.preview("repeat", request("same"));
    assert.equal(duplicate.id, first.id); assert.equal(duplicate.updatedAtMs, first.updatedAtMs); assert.equal(duplicate.version, 1);
    const again = await s.preview("repeat", request("different"));
    assert.equal(again.id, first.id); assert.equal(again.version, 2); assert.equal(again.updatedAtMs, now);
    assert.equal((await rows("SELECT * FROM outbox_events WHERE aggregate_id = 'repeat' AND channel = 'session'")).length, 3);
    await assert.rejects(s.setActivePackage("repeat", 1), /正在上课/);
  });

  test("terminal intent cancels pending start, fences its SQL claim, and duplicate start cannot revive it", async () => {
    const s = await prepare("priority"); const running = await s.startFromSchedule("priority", request("start"));
    const repo = new PostgresOutboxRepository(uow);
    // Retire initial refresh, then claim the session start notification.
    const refresh = (await repo.claimHead("priority", "worker", 0, 5000))!;
    await repo.settle(refresh.lease, { status: "published" }, 0);
    const old = (await repo.claimHead("priority", "worker", 0, 5000))!;
    const ended = (await s.command("priority", running.id, "terminate", { commandId: "stop" }))!;
    assert.equal(ended.state, "TERMINATED");
    assert.equal(await repo.isCurrent(old.lease, 0), false);
    assert.equal(await repo.settle(old.lease, { status: "published" }, 0), false);
    const retry = (await s.command("priority", running.id, "start", { commandId: "start" }))!;
    assert.equal(retry.state, "TERMINATED");
    await assert.rejects(s.command("priority", running.id, "start", { commandId: "new-start" }), /不允许/);
    const pending = await rows("SELECT payload FROM outbox_events WHERE aggregate_id = 'priority' AND status = 'pending' ORDER BY sequence");
    assert.ok(pending.every(e => JSON.parse(e.payload).state === "TERMINATED"));
  });

  test("same venue concurrent starts serialize to one session; command IDs remain session-scoped", async () => {
    const s = await prepare("concurrent");
    const results = await Promise.allSettled([s.startFromSchedule("concurrent", request("a")), s.startFromSchedule("concurrent", request("b"))]);
    assert.ok(results.some(r => r.status === "fulfilled"));
    assert.equal((await rows("SELECT * FROM coach_sessions WHERE venue_id = 'concurrent'")).length, 1);
    const current = (await s.current("concurrent"))!;
    await s.command("concurrent", current.id, "terminate", { commandId: "end" });
    const next = await s.startFromSchedule("concurrent", request("a")); assert.notEqual(next.id, current.id);
  });

  test("racing start and terminate cannot leave an active session or a pending stale start", async () => {
    const s = await prepare("start-stop"); const p = await s.preview("start-stop", request("p"));
    const results = await Promise.allSettled([
      s.command("start-stop", p.id, "start", { commandId: "start" }),
      s.command("start-stop", p.id, "terminate", { commandId: "terminate" })
    ]);
    assert.equal(results[1].status, "fulfilled");
    assert.equal((await s.current("start-stop"))!.state, "TERMINATED");
    const pending = await rows("SELECT e.payload FROM outbox_events e JOIN coach_outbox_intents i ON i.event_id=e.event_id WHERE i.session_id=$1 AND e.status='pending'", [p.id]);
    assert.ok(pending.length > 0); assert.ok(pending.every(e => JSON.parse(e.payload).state === "TERMINATED"));
  });

  test("external course read holds no venue lock and revision race rejects stale package snapshot", async () => {
    const s = await prepare("revision"); await s.bind("revision", 2);
    onSchedule = async () => { onSchedule = undefined; await s.setActivePackage("revision", 2); };
    await assert.rejects(s.preview("revision", request("stale")), /CONTROL_CHANGED/);
    assert.equal(await s.current("revision"), null);
    assert.equal((await s.packages("revision"))!.activeCoursePackageId, 2);
  });

  test("outbox insertion failure rolls back session, command and current pointer", async () => {
    const s = await prepare("rollback");
    const broken = { transaction: <T>(work: Parameters<PgUnitOfWork["transaction"]>[0]) => uow.transaction(tx => work({
      query: async (sql: string, values?: readonly unknown[]) => {
        if (sql.startsWith("INSERT INTO outbox_events")) throw new Error("injected outbox failure");
        return tx.query(sql, values);
      }
    })) as Promise<T> };
    const failing = new CoachControlService(broken, ports, { now: () => now });
    await assert.rejects(failing.startFromSchedule("rollback", request("fail")), /injected/);
    assert.equal(await s.current("rollback"), null);
    assert.equal((await rows("SELECT * FROM coach_sessions WHERE venue_id = 'rollback'")).length, 0);
    assert.equal((await rows("SELECT * FROM outbox_events WHERE aggregate_id = 'rollback'")).length, 1);
    await s.bind("rollback", 2);
    await assert.rejects(failing.setActivePackage("rollback", 2), /injected/);
    assert.equal((await s.packages("rollback")).activeCoursePackageId, 1);
  });

  test("failed start on expired preview commits its terminal clock transition and cancels pending preview", async () => {
    const s = await prepare("expired-command"); const first = await s.preview("expired-command", request("p"));
    now = first.updatedAtMs + 7_200_001;
    await assert.rejects(s.command("expired-command", first.id, "start", { commandId: "late" }), /不允许/);
    assert.equal((await rows("SELECT state FROM coach_sessions WHERE id=$1", [first.id]))[0].state, "TERMINATED");
    const pending = await rows("SELECT e.payload FROM outbox_events e JOIN coach_outbox_intents i ON i.event_id=e.event_id WHERE i.session_id=$1 AND e.status='pending'", [first.id]);
    assert.equal(pending.length, 1); assert.equal(JSON.parse(pending[0].payload).state, "TERMINATED");
  });

  test("commands retain the old 30-entry session window and old session cannot control a newer current", async () => {
    const s = await prepare("history"); const first = await s.preview("history", request("first"));
    for (let i = 0; i < 31; i++) await s.preview("history", request(`repeat-${i}`));
    assert.equal((await rows("SELECT * FROM coach_commands WHERE session_id=$1", [first.id])).length, 30);
    assert.equal((await s.preview("history", request("first"))).version, 33);
    await s.command("history", first.id, "terminate", { commandId: "stop" });
    const current = await s.startFromSchedule("history", request("new"));
    const count = Number((await rows("SELECT count(*) AS count FROM outbox_events WHERE aggregate_id='history'"))[0].count);
    await s.command("history", first.id, "terminate", { commandId: "old-stop" });
    assert.equal((await s.current("history"))!.id, current.id);
    assert.equal(Number((await rows("SELECT count(*) AS count FROM outbox_events WHERE aggregate_id='history'"))[0].count), count);
  });

  test("preview expiry strict boundary, terminal retention boundary, paused duration and automatic end", async () => {
    const s = await prepare("expiry"); const first = await s.preview("expiry", request("p"));
    now = first.updatedAtMs + 7_200_000;
    assert.equal((await s.current("expiry"))!.state, "PREVIEW");
    now++; const expired = (await s.current("expiry"))!;
    assert.equal(expired.state, "TERMINATED"); assert.equal(expired.metadata.expiredReason, "preview_timeout");
    now += 900_000; assert.ok(await s.current("expiry")); now++; assert.equal(await s.current("expiry"), null);
    const running = await s.startFromSchedule("expiry", { ...request("run"), expectedDurationMs: 1000, startDelayMs: 0 });
    assert.equal(running.startDelayMs, 4000);
    now = running.serverStartAtMs;
    await s.command("expiry", running.id, "pause", { commandId: "pause" }); now += 1_000_000;
    assert.equal((await s.current("expiry"))!.state, "PAUSED");
    await s.command("expiry", running.id, "resume", { commandId: "resume" }); now += 1000;
    assert.equal((await s.expire("expiry"))!.state, "ENDED");
  });

  test("current and terminate work during course outage; new preview fails closed", async () => {
    const s = await prepare("outage"); const preview = await s.preview("outage", request("p")); failCourse = true;
    try {
      assert.equal((await s.current("outage"))!.id, preview.id);
      assert.equal((await s.command("outage", preview.id, "terminate", { commandId: "stop" }))!.state, "TERMINATED");
      await assert.rejects(s.preview("outage", request("new")), /course unavailable/);
    } finally { failCourse = false; }
  });

  test("prepared session starts without course read and foreign venue cannot read or mutate it", async () => {
    const s = await prepare("prepared"); await prepare("foreign");
    const p = await s.preview("prepared", { ...request("p"), scheduleId: "0042" });
    failCourse = true;
    try {
      const started = await s.startFromSchedule("prepared", request("go")); assert.equal(started.id, p.id);
      assert.equal(started.state, "RUNNING");
      await assert.rejects(s.startFromSchedule("prepared", { ...request("conflict"), scheduleId: "43" }), /未结束/);
      assert.equal(await s.session("foreign", p.id), null);
      assert.equal(await s.command("foreign", p.id, "terminate", { commandId: "foreign-stop" }), null);
      assert.equal((await s.session("prepared", p.id))!.state, "RUNNING");
      now = started.serverStartAtMs + started.expectedDurationMs;
      assert.equal((await s.session("prepared", p.id))!.state, "ENDED");
      now += 900001;
      assert.equal(await s.current("prepared"), null);
      assert.equal((await s.session("prepared", p.id))!.id, p.id);
    } finally { failCourse = false; }
  });

  test("both channels relay after commit with unchanged QoS/payload and reopen preserves current session", async () => {
    // Return test clock to wall time so the real outbox lease clock can dispatch.
    now = Date.now(); const s = await prepare("delivery"); const expected = await s.startFromSchedule("delivery", request("go"));
    const messages: Array<{ qos: number; retain: boolean; payload: string; topic: string }> = [];
    const relay = new OutboxRelay(new PostgresOutboxRepository(uow), { publish: async message => {
      assert.equal((await s.current("delivery"))!.id, expected.id); messages.push(message); return "accepted";
    } }, { withCurrentState: async (_event, send) => send() }, { owner: "test", now: Date.now, leaseMs: 2000, retryMs: 50, maxAttempts: 3 });
    for (let i = 0; i < 3; i++) assert.equal(await relay.tick("delivery"), "published");
    assert.deepEqual(messages.map(m => [m.qos, m.retain]), [[0, false], [1, false], [0, false]]);
    assert.equal(JSON.parse(messages[1].payload).type, "session_updated");
    assert.equal(JSON.parse(messages[2].payload).type, "start_course");
    await uow.close(); uow = createPgUnitOfWork(config); units.push(uow);
    assert.deepEqual(await service().current("delivery"), expected);
  });
});
