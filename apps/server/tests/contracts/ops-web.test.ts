import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createMockDatabaseState } from "../fixtures/mock-db.ts";
import { startContractServer } from "../helpers/contract-server.ts";

const broker = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("mqtt", () => ({ default: broker }));
const account = { username: "ops-contract", password: "synthetic-ops-only" };
const auth = "/api/browser-auth/ops-web";
const routes = {
  overview: "/api/ops/overview", events: "/api/ops/mqtt/events",
  diagnostics: "/api/ops/tv-diagnostics", stream: "/api/ops/mqtt/stream"
};
let api: Awaited<ReturnType<typeof startContractServer>>;

beforeEach(async () => {
  const state = createMockDatabaseState();
  const passwordDigest = createHash("md5").update(account.password).digest("hex");
  state.users[0].passwordDigest = passwordDigest;
  state.users.push({ ...state.users[0], id: 92, username: account.username, role: "superadmin", passwordDigest });
  api = await startContractServer(state);
});
afterEach(async () => { vi.restoreAllMocks(); await api?.close(); });

function request(route: string, headers: Record<string, string> = {}, body?: object) {
  return api.request(route, {
    method: body === undefined ? "GET" : "POST",
    headers: { Referer: api.baseURL + "/infini/ops/", "X-Infini-Client": "ops-web", ...(body && {"Content-Type":"application/json"}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function session(client = "ops-web") {
  const response = await request("/api/browser-auth/" + client + "/login", { "X-Infini-Client": client }, account);
  expect(response.status).toBe(200);
  const cookie = response.headers.get("set-cookie") || "";
  expect(cookie).toContain("infini-session-" + client + "=");
  expect(cookie).toContain("HttpOnly");
  const { data } = await response.json();
  expect(data).toMatchObject({ username: account.username, role: "superadmin", token_type: "Session" });
  return { Cookie: cookie.split(";")[0], "X-Infini-Session": data.access_token };
}

test("OPS-01–03 authenticates, restores and revokes only the Ops browser cookie", async () => {
  for (const [body, code] of [
    [{ ...account, password: "incorrect" }, "INVALID_CREDENTIALS"],
    [{ ...account, username: "coach" }, "FORBIDDEN"]
  ] as const) {
    const denied = await request(auth + "/login", {}, body);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code });
  }
  const headers = await session();
  const renewed = await request(auth + "/refresh", headers, {});
  expect(renewed.status).toBe(200);
  expect((await renewed.json()).data.access_token).toBe(headers["X-Infini-Session"]);
  const other = await session("admin-web");
  expect((await request(routes.overview, { Cookie: other.Cookie })).status).toBe(401);
  const revoked = await request(auth + "/logout", headers, {});
  expect(revoked.status).toBe(200);
  expect(await revoked.json()).toMatchObject({ok: true});
  for (const cookies of [headers, {}]) {
    const response = await request(auth + "/refresh", cookies, {});
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({code: "SESSION_EXPIRED"});
  }
});

test("OPS-04–07 rejects unauthenticated reads, including native EventSource without custom headers", async () => {
  for (const route of [routes.overview, routes.events, routes.diagnostics]) {
    expect((await request(route)).status).toBe(401);
  }
  const stream = await api.request(routes.stream + "?browserClient=ops-web", { headers: {Referer: api.baseURL + "/infini/ops/"} });
  expect(stream.status).toBe(401);
  expect(await stream.json()).toMatchObject({code: "SESSION_EXPIRED"});
});

test("OPS-04–05 reports filtered MQTT counts and limits history to the newest matching events", async () => {
  const headers = await session();
  const date = "2025-04-21";
  const topic = "infini/tv/control/venue-a";
  const records = Array.from({length:12}, (_,i) => ({
    id: String(i), receivedAt: date + "T08:00:" + String(i).padStart(2, "0") + ".000Z",
    topic, namespace: "venue-a", deviceId: "TV-1", direction: i % 2 ? "out":"in",
    type: "start_course", payload: { seq: i }
  }));
  const directory = path.join(api.root, "mqtt-logs", date, "venue-a");
  fs.mkdirSync(directory, {recursive:true});
  fs.writeFileSync(path.join(directory, "TV-1.jsonl"), [...records, {...records[0], type: "end_course"}].map(item => JSON.stringify(item)).join("\n"));
  const filter = new URLSearchParams({date, namespace:"venue-a", deviceId:"tv-1", topic:"tv/control", type:"start", limit:"10"});
  const overview = await request(routes.overview + "?" + filter, headers);
  expect(overview.status).toBe(200);
  expect((await overview.json()).data).toMatchObject({
    filters: {date, namespace:"venue-a", deviceId:"tv-1", topic:"tv/control", type:"start"},
    mqtt: {total:12, inbound:6, outbound:6, uniqueDevices:1, namespaces:["venue-a"], topTypes:[{name:"start_course", count:12}]},
    screens: {requiresNamespace:false, summary:{slots:5}, items:[]},
    appPackages:{tv:[]}, server:{dbSafety:expect.any(Object)}
  });
  const unscoped = await request(routes.overview, headers);
  expect((await unscoped.json()).data.screens).toMatchObject({requiresNamespace:true, items:[]});
  const history = await request(routes.events + "?" + filter, headers);
  expect(history.status).toBe(200);
  expect((await history.json()).data.items).toEqual(records.slice(2).reverse());
  filter.set("namespace", "other");
  const empty = await request(routes.events + "?" + filter, headers);
  expect((await empty.json()).data.items).toEqual([]);
});

test("OPS-06 queries diagnostic records and category counts using every UI filter", async () => {
  const headers = await session();
  const { tvDiagnosticFiles } = await import("../../src/services/tv-diagnostic-files.ts");
  const identity = {source:"tv" as const, accountNamespace:"venue-a", deviceId:"TV-1", screenNumber:2, appVersion:"1.0"};
  const occurredAt = new Date().toISOString();
  const records = ["API_ERROR", "NETWORK_ERROR"].map(type => ({
    id:randomUUID(), occurredAt, type, code:"TV_API_TIMEOUT", message:"Fixture timeout", context:{httpStatus:504}
  }));
  const logId = randomUUID();
  const receipt = await tvDiagnosticFiles.receive(identity, logId, Buffer.from(records.map(row => JSON.stringify(row)).join("\n")));
  const date = new Date(Date.parse(receipt.receivedAt) + 8 * 3600_000).toISOString().slice(0,10);
  const filters = new URLSearchParams({source:"tv", namespace:"venue-a", deviceId:"TV-1", date, screenNumber:"2", type:"API_ERROR", code:"timeout", limit:"200"});
  const url = routes.diagnostics + "?";
  const response = await request(url + filters, headers);
  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(data).toMatchObject({
    summary:{total:2, filteredTotal:1, uniqueDevices:1, retentionDays:10, types:{API_ERROR:1, NETWORK_ERROR:1}, scannedFiles:1, truncated:false},
    items: [{...records[0], ...identity, receivedAt:receipt.receivedAt, logId}]
  });
  expect(data.items[0]).not.toHaveProperty("batchChecksum");
  filters.set("source", "websimulator");
  expect((await (await request(url + filters, headers)).json()).data.items).toEqual([]);
  for (const query of ["type=INVALID", "screenNumber=6"]) {
    const invalid = await request(url + query, headers);
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({code:"INVALID_DIAGNOSTIC_QUERY"});
  }
});

test("OPS-07 streams matching ingress messages and unsubscribes when EventSource closes", async () => {
  const {Cookie} = await session();
  const transport = new EventEmitter();
  broker.connect.mockReturnValue(transport);
  const log = await import("../../src/services/mqtt-ops-log.ts");
  log.startOpsMqttSubscriber();
  const subscribe = log.subscribeOpsEvents;
  const closed = vi.fn();
  vi.spyOn(log, "subscribeOpsEvents").mockImplementation(listener => {
    const unsubscribe = subscribe(listener);
    return () => { unsubscribe(); closed(); };
  });
  const controller = new AbortController();
  const query = new URLSearchParams({browserClient:"ops-web", namespace:"venue-a", deviceId:"tv-1", topic:"control", type:"start", limit:"200"});
  const stream = await api.request(routes.stream + "?" + query, {
    headers: {Cookie, Referer:api.baseURL + "/infini/ops/", Accept:"text/event-stream"}, signal:controller.signal
  });
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  // A frame may span network chunks or share a chunk with the next frame.
  let input = "";
  async function frame() {
    while (!input.includes("\n\n")) {
      const {value, done} = await reader.read();
      if (done) throw new Error("Stream ended before an SSE frame arrived");
      input += value;
    }
    const cut = input.indexOf("\n\n");
    const result = input.slice(0, cut);
    input = input.slice(cut + 2);
    return result;
  }
  try {
    expect(stream.status).toBe(200);
    expect(stream.headers.get("content-type")).toContain("text/event-stream");
    expect(stream.headers.get("x-accel-buffering")).toBe("no");
    const ready = await frame();
    expect(ready.split("\n")[0]).toBe("event: ready");
    expect(JSON.parse(ready.split("\ndata: ")[1])).toMatchObject({ok:true, now:expect.any(Number)});
    const publish = (venue:string, deviceId:string, type:string) =>
      transport.emit("message", "infini/tv/control/" + venue, Buffer.from(JSON.stringify({deviceId,type})));
    publish("venue-b", "TV-1", "start_course");
    publish("venue-a", "TV-2", "start_course");
    publish("venue-a", "TV-1", "end_course");
    publish("venue-a", "TV-1", "start_course");
    expect(JSON.parse((await frame()).replace(/^data: /, ""))).toMatchObject({
      topic:"infini/tv/control/venue-a", namespace:"venue-a", deviceId:"TV-1", type:"start_course", direction:"in",
      payload:{deviceId:"TV-1",type:"start_course"}
    });
  } finally {
    controller.abort();
    await reader.cancel().catch(() => {});
  }
  await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
});
