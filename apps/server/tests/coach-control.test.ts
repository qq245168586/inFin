import assert from "node:assert/strict";
import { test } from "vitest";
import { materialize, serialize, transition } from "../src/services/coach-control/model.js";
import { controlMessage, sessionMessage } from "../src/services/coach-control/messages.js";
import type { SessionRecord } from "../src/services/coach-control/index.js";
import { connectedMqttTransport, type ConnectedMqttClient } from "../src/services/coach-control/mqtt-transport.js";
import { loadCoachPublisherConfig } from "../src/services/coach-control/publisher-config.js";

const publisherEnv=()=>({INFINI_COACH_PUBLISHER_MODE:"sole-publisher-no-automatic-failover",INFINI_COACH_BROKER_AUTHORITY:"exclusive-rights-externally-verified",
  INFINI_COACH_DEVICE_DISPATCH:"0",
  INFINI_COACH_PUBLISHER_ID:"coach-one",INFINI_COACH_MQTT_CLIENT_ID:"coach-sole",MQTT_URL:"mqtts://broker.internal:8883",MQTT_USERNAME:"coach",MQTT_PASSWORD:"explicit-test-secret",
  INFINI_DB_HOST:"127.0.0.1",INFINI_DB_PORT:"5432",INFINI_DB_USER:"coach_runtime",INFINI_DB_PASSWORD:"explicit-db-secret",INFINI_DB_NAME:"coach_test",INFINI_DB_ALLOW_INSECURE_LOOPBACK:"1"});
test("publisher process configuration requires dedicated explicit SQL/Broker authority and never enables anonymous/fallback",()=>{
  const env=publisherEnv();const config=loadCoachPublisherConfig(env);
  assert.equal(config.publisher.deploymentMode,"sole-publisher-no-automatic-failover");assert.equal(config.mqtt.clientId,"coach-sole");
  assert.equal(config.publisher.sendTimeoutMs,1000);
  for(const key of ["INFINI_COACH_PUBLISHER_MODE","INFINI_COACH_BROKER_AUTHORITY","INFINI_COACH_PUBLISHER_ID","MQTT_USERNAME","MQTT_PASSWORD","INFINI_DB_HOST","INFINI_DB_PASSWORD"]){
    const missing:NodeJS.ProcessEnv={...env};delete missing[key];assert.throws(()=>loadCoachPublisherConfig(missing));
  }
  for(const override of [{MQTT_URL:"mqtt://remote.internal:1883"},{MQTT_URL:"mqtts://user:password@broker.internal:8883"},
    {MQTT_URL:"http://127.0.0.1:3000"},{MQTT_ALLOW_ANONYMOUS:"1"},{INFINI_DB_USER:"postgres"},{INFINI_COACH_PUBLISHER_SEND_TIMEOUT_MS:"5000"},
    {INFINI_COACH_BROKER_AUTHORITY:"assume"},{INFINI_COACH_PUBLISHER_ID:"control\nnext"}])assert.throws(()=>loadCoachPublisherConfig({...env,...override}));
  assert.equal(loadCoachPublisherConfig({...env,MQTT_URL:"mqtt://127.0.0.1:1883",INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK:"1"}).mqtt.url,"mqtt://127.0.0.1:1883");
});

test.each([
  "wss://114.215.185.184/infini/mqtt", "wss://broker.internal/",
  "wss://broker.internal:8443/custom/mqtt/v2/", "wss://broker.internal/mqtt%20endpoint",
  "mqtts://broker.internal:8883", "mqtts://broker.internal:8883/"
])("publisher accepts secure Broker URL %s unchanged", MQTT_URL => {
  const config=loadCoachPublisherConfig({...publisherEnv(),MQTT_URL});
  assert.equal(config.mqtt.url,MQTT_URL);
});

test.each(["127.0.0.1", "[::1]"])("publisher WS requires explicit numeric loopback opt-in for %s", host => {
  const MQTT_URL=`ws://${host}:8083/infini/mqtt`;
  for(const flag of [undefined,"0","true"]) {
    assert.throws(()=>loadCoachPublisherConfig({...publisherEnv(),MQTT_URL,INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK:flag}));
  }
  assert.equal(loadCoachPublisherConfig({...publisherEnv(),MQTT_URL,INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK:"1"}).mqtt.url,MQTT_URL);
});

test.each([
  "ws://localhost:8083/mqtt", "ws://broker.internal:8083/mqtt", "ws://114.215.185.184/infini/mqtt",
  "wss://broker.internal", "wss://broker.internal/mqtt?query=1", "wss://broker.internal/mqtt?",
  "wss://broker.internal/mqtt#fragment", "wss://broker.internal/mqtt#",
  "wss://user:password@broker.internal/mqtt", "wss://user@broker.internal/mqtt", "wss://@broker.internal/mqtt",
  "wss://broker.internal/a/../mqtt", "wss://broker.internal/a/%2e%2e/mqtt", "wss://broker.internal/./mqtt",
  "wss://broker.internal/mqtt endpoint", "wss://broker.internal/mqtt\nendpoint", "wss://broker.internal/mqtt%ZZ",
  "wss://broker.internal/a\\mqtt", "wss:///mqtt", "https://broker.internal/infini/mqtt",
  "ws://127.0.0.1:8083/mqtt?query=1", "ws://user:password@127.0.0.1:8083/mqtt",
  "mqtts://broker.internal:8883/infini/mqtt", "mqtts://broker.internal:8883/?query=1",
  "mqtts://broker.internal:8883/#fragment", "mqtts://user:password@broker.internal:8883",
  "mqtt://127.0.0.1:1883/infini/mqtt", "mqtt://broker.internal:1883"
])("publisher rejects unsafe or incompatible Broker URL %s", MQTT_URL => {
  assert.throws(()=>loadCoachPublisherConfig({...publisherEnv(),MQTT_URL,INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK:"1"}));
});

const record = (): SessionRecord => ({ id: "ps_legacy_id", venueId: "venue", coursePackageId: 1, accountNamespace: "ns",
  state: "PREVIEW", version: 1, scheduleId: "42", courseId: 7, duration: 1, expectedDurationMs: 0,
  courseName: "Course", bundleChecksum: "legacy-md5", scheduledStartAtMs: 2000, serverStartAtMs: 0,
  pausedAccumulatedMs: 0, pausedAtMs: 0, endedAtMs: 0, terminatedAtMs: 0, createdBy: "coach",
  createdAtMs: 1000, updatedAtMs: 1000, startDelayMs: 0, metadata: {}, createTime: new Date(1000).toISOString(),
  updateTime: new Date(1000).toISOString(), endTime: "", lastCommandId: "", commandLog: [] });

test.each([[undefined, 6000], [0, 4000], [-100, 4000], [100000, 30000]])("start delay %s preserves legacy clamp %s", (input, expected) => {
  const s = record(); transition(s, "start", { commandId: "start", startDelayMs: input }, 1000);
  assert.equal(s.startDelayMs, expected); assert.equal(s.serverStartAtMs, 1000 + expected);
  assert.equal(s.state, "RUNNING"); assert.equal(serialize(s, 1000).elapsedMs, 0);
});

test("legacy SCHEDULED becomes RUNNING exactly at server start and ends at duration", () => {
  const s = record(); s.state = "SCHEDULED"; s.serverStartAtMs = 5000;
  assert.equal(materialize(s, 4999), false); assert.equal(materialize(s, 5000), true); assert.equal(s.version, 2);
  assert.equal(materialize(s, 64999), false); assert.equal(materialize(s, 65000), true);
  assert.equal(s.state, "ENDED"); assert.equal(s.endedAtMs, 65000); assert.equal(s.version, 3);
});

test("repeat start/pause/resume preserve version but record new commands; duplicates preserve touch time", () => {
  const s = record(); transition(s, "start", { commandId: "start" }, 1000);
  transition(s, "start", { commandId: "start-again" }, 2000); assert.equal(s.version, 2); assert.equal(s.serverStartAtMs, 7000);
  transition(s, "pause", { commandId: "pause" }, 3000); transition(s, "pause", { commandId: "pause-again" }, 4000);
  assert.equal(s.version, 3); assert.equal(s.pausedAtMs, 7000);
  transition(s, "resume", { commandId: "resume" }, 6000); transition(s, "resume", { commandId: "resume-again" }, 6100);
  assert.equal(s.version, 4); assert.equal(s.pausedAccumulatedMs, 0);
  transition(s, "resume", { commandId: "resume-again" }, 6200); assert.equal(s.updatedAtMs, 6100);
});

test("session DTO and MQTT envelopes keep legacy fields with no internal venue/package/order fields", () => {
  const s = record(); transition(s, "start", { commandId: "go" }, 1000);
  const dto = serialize(s, 2000);
  assert.ok(!("venueId" in dto)); assert.ok(!("coursePackageId" in dto)); assert.ok(!("commandLog" in dto));
  assert.equal(dto.expectedDurationMs, 60000); assert.equal(dto.expectedEndAtMs, 67000);
  assert.deepEqual(sessionMessage(dto), { type: "session_updated", accountNamespace: "ns", sessionId: "ps_legacy_id",
    version: 2, state: "RUNNING", commandId: "go", lastCommandId: "go", scheduleId: "42", courseId: 7,
    bundleChecksum: "legacy-md5", serverStartAtMs: 7000, playbackStartAtMs: 7000, startDelayMs: 6000,
    pausedAccumulatedMs: 0, pausedAtMs: 0, endedAtMs: 0, terminatedAtMs: 0,
    expectedDurationMs: 60000, serverNowMs: 2000, updatedAtMs: 1000 });
  assert.deepEqual(controlMessage("start_course", dto, "go"), { type: "start_course", source: "coach-web", commandId: "go",
    accountNamespace: "ns", venueId: "ns", sessionId: "ps_legacy_id", playbackSessionId: "ps_legacy_id", sessionVersion: 2,
    state: "RUNNING", scheduleId: "42", courseId: 7, courseName: "Course", scheduledStartAtMs: 2000,
    bundleChecksum: "legacy-md5", timingMode: "server_session", serverStartAtMs: 7000, playbackStartAtMs: 7000,
    expectedDurationMs: 60000, expectedEndAtMs: 67000, pausedAccumulatedMs: 0, pausedAtMs: 0, endedAtMs: 0,
    terminatedAtMs: 0, elapsedMs: 0, serverNowMs: 2000, requestedAt: 2000, startDelayMs: 6000 });
});

test("connected MQTT adapter admits synchronously, preserves QoS/retain and never sends after disconnect/stop", async () => {
  const calls: unknown[]=[]; let ends=0;
  const client: ConnectedMqttClient={connected:true,options:{clean:true,reconnectPeriod:0,queueQoSZero:false},
    publish:(topic,payload,options,callback)=>{calls.push({topic,payload,options});callback();},end:()=>{ends++;}};
  const transport=connectedMqttTransport(client);
  const result=transport.publishNow({topic:"infini/tv/control/a",payload:'{"type":"refresh_checksum"}',qos:0,retain:false});
  assert.equal(calls.length,1); await result;
  await transport.publishNow({topic:"infini/tv/session/a",payload:'{"type":"session_updated"}',qos:1,retain:false});
  assert.deepEqual(calls.map((c:any)=>c.options),[{qos:0,retain:false},{qos:1,retain:false}]);
  client.connected=false;
  await assert.rejects(transport.publishNow({topic:"t",payload:"{}",qos:1,retain:false}),/disconnected/);
  client.connected=true;
  await assert.rejects(transport.publishNow({topic:"t",payload:"{}",qos:1,retain:false}),/revoked/);
  transport.stop();assert.equal(ends,1);assert.equal(calls.length,2);
});

test.each([{reconnectPeriod:1000},{queueQoSZero:true},{clean:false}])("MQTT adapter rejects buffering/reconnect configuration %j", override=>{
  assert.throws(()=>connectedMqttTransport({connected:true,options:{clean:true,reconnectPeriod:0,queueQoSZero:false,...override},publish:()=>{},end:()=>{}}));
});
