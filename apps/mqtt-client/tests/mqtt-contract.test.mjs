import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { startFixture } from "./mqtt-fixture.mjs";

const course = { scheduleId: "slot-42", courseId: 42, playbackSessionId: "session-1", scheduledStartAtMs: 1700000000000 };
const device = { deviceId: "tv-a", screenNumber: 2 };
const commands = {
  refresh_checksum: { coursePackageId: "package-1" },
  show_course_plan: { ...course, courseName: "循环训练", coursePlan: { exercises: ["一", "二"] } },
  preview_course: { ...course, bundleChecksum: "checksum-1" },
  start_course: { ...course, playbackStartAtMs: 1700000003000, serverNowMs: 1700000001000, bundleChecksum: "checksum-1" },
  pause_course: { ...course, pausedAtMs: 1700000004000 },
  resume_course: { ...course, resumedAtMs: 1700000005000 },
  terminate_course: { ...course },
  assign_screen: { ...device },
  unbind_screen: { deviceId: device.deviceId },
  venue_deleted: { deviceId: device.deviceId },
  clear_cache: { ...device },
  install_app_update: { ...device, packageId: "package-apk", version: "1.2.3", downloadUrl: "/fixtures/test.apk", checksum: "digest" }
};

function assertDelivered(response, packet, { topic, payload, qos, retain }) {
  assert.equal(response.status, 200);
  assert.equal(response.json.ok, true);
  assert.equal(response.json.transport, "mqtt-client");
  assert.ok(response.json.eventId);
  for (const delivered of [packet, response.json]) {
    assert.equal(delivered.topic, topic);
    assert.equal(delivered.qos, qos);
    assert.equal(delivered.retain, retain);
  }
  assert.deepEqual(JSON.parse(packet.payload.toString("utf8")), payload);
  assert.deepEqual(response.json.payload, payload);
}

async function publishAndCheck(fixture, route, body, expected) {
  const [received, response] = await Promise.all([fixture.nextPublish(), fixture.post(route, body)]);
  assertDelivered(response, received.packet, expected);
  return response.json.eventId;
}

test("HTTP to MQTT publishing contract", async (t) => {
  const fixture = await startFixture(t);
  for (const [type, fields] of Object.entries(commands)) {
    await t.test("MQTT-CTRL-" + type, async () => {
      const payload = { type, ...fields };
      await publishAndCheck(fixture, "/tv/control", { accountNamespace: " Venue-A ", payload, source: "server" }, {
        topic: "infini/tv/control/venue-a",
        payload: { ...payload, accountNamespace: "venue-a", venueId: "venue-a" },
        qos: 0, retain: false
      });
    });
  }
  await t.test("MQTT-NS-01 derives topic and preserves an existing venue identifier", async () => {
    const payload = { type: "refresh_checksum", venueId: "VENUE-B" };
    await publishAndCheck(fixture, "/tv/control", { payload }, {
      topic: "infini/tv/control/venue-b", payload: { ...payload, accountNamespace: "venue-b" }, qos: 0, retain: false
    });
  });
  await t.test("MQTT-NS-02 unbound assignment preserves target venue", async () => {
    const payload = { type: "assign_screen", ...device, accountNamespace: "venue-b", venueId: "venue-b" };
    await publishAndCheck(fixture, "/tv/control", { accountNamespace: "__unbound__", payload }, {
      topic: "infini/tv/control/__unbound__", payload, qos: 0, retain: false
    });
  });
  await t.test("MQTT-SESSION-01 waits for broker PUBACK and preserves the server notification", async () => {
    const payload = {
      type: "session_updated", accountNamespace: "venue-a", sessionId: "s1", version: 4,
      state: "TERMINATED", commandId: "cmd-4", lastCommandId: "cmd-4", scheduleId: "slot-42", courseId: 42,
      bundleChecksum: "digest", serverStartAtMs: 1000, playbackStartAtMs: 1000, startDelayMs: 0,
      pausedAccumulatedMs: 20, pausedAtMs: 0, endedAtMs: 0, terminatedAtMs: 1400,
      expectedDurationMs: 3600000, serverNowMs: 1500, updatedAtMs: 1400
    };
    fixture.autoAck = false;
    try {
      const receive = fixture.nextPublish();
      let returned = false;
      const response = fixture.post("/tv/session", { payload, source: "server" }).then((value) => {
        returned = true;
        return value;
      });
      const { packet, acknowledge } = await receive;
      await delay(40);
      assert.equal(returned, false, "session publish must wait for QoS 1 acknowledgement");
      acknowledge();
      assertDelivered(await response, packet, { topic: "infini/tv/session/venue-a", payload, qos: 1, retain: false });
    } finally {
      fixture.autoAck = true;
    }
  });
  await t.test("MQTT-SESSION-02 missing account routes to unbound", async () => {
    const payload = { type: "session_updated", state: "PREVIEW", version: 1 };
    await publishAndCheck(fixture, "/tv/session", { payload }, {
      topic: "infini/tv/session/__unbound__", qos: 1, retain: false, payload
    });
  });
  await t.test("MQTT-GENERIC-01 and MQTT-STATUS-01 match the wire message, event and JSONL record", async () => {
    const topic = "fixture/notice";
    const payload = { type: "notice", deviceId: "box-z", accountNamespace: "venue-z" };
    const id = await publishAndCheck(fixture, "/publish", { topic, payload, qos: 1, retain: true, source: "monitor" },
      { topic, payload, qos: 1, retain: true });
    const health = await fixture.request("/health");
    assert.equal(health.status, 200);
    assert.equal(health.json.service, "infini-mqtt-client");
    assert.equal(health.json.mqtt.connected, true);
    assert.ok(Date.parse(health.json.mqtt.lastConnectAt));
    const { status, json } = await fixture.request("/events?limit=1");
    assert.equal(status, 200);
    assert.equal(json.data.length, 1);
    const [event] = json.data;
    assert.deepEqual(event, {
      id, receivedAt: event.receivedAt, direction: "out", source: "monitor", topic, namespace: "venue-z",
      deviceId: "BOX-Z", type: "notice", qos: 1, retain: true, payload
    });
    const dayDirectories = await readdir(path.join(fixture.root, "mqtt-logs"));
    const day = dayDirectories.sort().at(-1);
    const file = path.join(fixture.root, "mqtt-logs", day, "venue-z", "BOX-Z.jsonl");
    assert.deepEqual(JSON.parse((await readFile(file, "utf8")).trim()), event);
  });
  await t.test("MQTT-AUTH-01 and MQTT-BAD-01 rejected requests publish and log nothing", async () => {
    const before = await fixture.request("/events");
    const count = fixture.count;
    for (const route of ["/tv/control", "/tv/session", "/publish"]) {
      const denied = await fixture.post(route, { payload: { type: "test" } }, "");
      assert.deepEqual(denied, { status: 401, json: { ok: false, message: "Unauthorized." } });
    }
    const invalid = await fixture.post("/publish", {});
    assert.deepEqual(invalid, { status: 500, json: { ok: false, message: "topic 不能为空。" } });
    const badBody = await fixture.request("/publish", {
      method: "POST", headers: { authorization: "Bearer test-publisher" }, body: "{"
    });
    assert.deepEqual(badBody, { status: 500, json: { ok: false, message: "请求体不是有效 JSON。" } });
    assert.equal(fixture.count, count);
    assert.deepEqual(await fixture.request("/events"), before);
  });
  await t.test("MQTT-HTTP-01 preflight and unknown route", async () => {
    assert.equal((await fixture.request("/publish", { method: "OPTIONS" })).status, 204);
    assert.deepEqual(await fixture.request("/unknown"), { status: 404, json: { ok: false, message: "Route not found." } });
  });
});

test("MQTT-BROKER-01 refused connection produces a failed request and no outbound event", async (t) => {
  const fixture = await startFixture(t, { refuseConnection: true });
  const result = await fixture.post("/tv/control", { accountNamespace: "venue-a", payload: { type: "refresh_checksum" } });
  assert.equal(result.status, 500);
  assert.equal(result.json.ok, false);
  assert.ok(result.json.message);
  assert.equal(fixture.count, 0);
  assert.deepEqual((await fixture.request("/events")).json, { ok: true, data: [] });
  assert.equal((await fixture.request("/health")).json.mqtt.connected, false);
});
