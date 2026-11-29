import fs from "node:fs";
import { recordReplay } from "../../scripts/contracts/replay-coverage.mjs";
import { Readable } from "node:stream";
import { beforeAll, afterAll, expect, test, vi } from "vitest";
import { gatewayRoutes, routeSnapshot } from "../../scripts/contracts/gateway-routes.mjs";
import { startContractServer } from "../helpers/contract-server.ts";

test("GW-ROUTES-01 real ingress methods, legacy aliases and dispatch precedence match the reviewed contract", () => {
  const expected = fs.readFileSync(new URL("./gateway-routes.txt", import.meta.url), "utf8");
  expect(routeSnapshot(gatewayRoutes())).toBe(expected);
});

let fixture: Awaited<ReturnType<typeof startContractServer>>;
beforeAll(async () => { fixture = await startContractServer(); });
afterAll(async () => { await fixture?.close(); });

test("GW-HEALTH-01 health and preflight use the existing wire status and content type", async () => {
  const health = await fixture.request("/api/health");
  expect(health.status).toBe(200);
  expect(health.headers.get("content-type")).toContain("application/json");
  const json = await health.json();
  expect(json).toMatchObject({ ok: true, service: "infini-platform-server", now: expect.any(String) });
  expect(Number.isFinite(Date.parse(json.now))).toBe(true);

  const preflight = await fixture.request("/api/health", { method: "OPTIONS" });
  expect(preflight.status).toBe(204);
  expect(await preflight.text()).toBe("");
});

test("GW-BOOTSTRAP-01 both editor bootstrap aliases honor filters and return the same payload", async () => {
  const query = "?coursePackageId=1&includeActions=false&includeSchedules=false&includeTemplates=false&courseDetail=full&courseId=101";
  const [primary, alias] = await Promise.all(["/api/meta", "/api/editor/bootstrap"].map(p => fixture.request(p + query)));
  expect(primary.status).toBe(200);
  expect(alias.status).toBe(200);
  const result = await primary.json();
  expect(await alias.json()).toEqual(result);
  expect(result).toMatchObject({
    coursesMode: "mixed",
    courses: expect.arrayContaining([expect.objectContaining({ id: 101, script: expect.any(Object) })]),
    actions: [], templates: { warmup: [], cooldown: [], training: [], course: [] },
    schedules: { currentWeek: [], lastWeek: [], history: [] }
  });
});

test.each(["/user/list", "/api/user/list"])("GW-USERS-01 legacy %s has the original success envelope", async endpoint => {
  const res = await fixture.request(endpoint);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    code: 200, message: "success", msg: "success", data: expect.arrayContaining([expect.objectContaining({ username: "coach" })])
  });
});

test.each(["/user/info", "/api/user/info"])("GW-USERINFO-01 signed-out legacy %s returns its documented envelope", async endpoint => {
  const res = await fixture.request(endpoint);
  expect(res.status).toBe(403);
  const body = await res.json();
  expect(body).toMatchObject({ code: 403, message: expect.any(String), msg: body.message });
});

test("GW-404-01 an unknown API path and unsupported method retain the old JSON 404", async () => {
  for (const [method, endpoint] of [["GET","/api/contract-fixture-absent"], ["POST","/api/health"]]) {
    const res = await fixture.request(endpoint, { method });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ message: "Route not found." });
  }
});

test("GW-CURRENT-01 a new display with no session receives a null session and a server timestamp", async () => {
  const res = await fixture.request("/api/tv/playback-sessions/current?deviceId=fixture-screen&screenNumber=1");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ ok: true, session: null, data: null, serverNowMs: expect.any(Number) });
});

// Capture the middleware registered by the real Nest bootstrap. No listener, broker,
// package defaults or production store are required for this EMQX ingress contract.
test("GW-MQTT-01 installed Nest middleware answers broker auth and delegates other requests", async () => {
  const app = { use: vi.fn(), listen: vi.fn() };
  const compat = vi.fn();
  vi.stubEnv("MQTT_AUTH_PASSWORD", "gateway-fixture-broker");
  vi.doMock("@nestjs/core", () => ({ NestFactory: { create: async () => app } }));
  vi.doMock("../../src/app.module.js", () => ({ AppModule: class {} }));
  vi.doMock("../../src/runtime/http-request-runtime.js", () => ({ createCompatRequestHandler: async () => compat }));
  try {
    await import("../../src/main.ts");
    await vi.waitFor(() => expect(app.use).toHaveBeenCalledTimes(1));
    const middleware = app.use.mock.calls[0][0];

    for (const [password, allowed] of [["gateway-fixture-broker", true], ["wrong", false]] as const) {
      const request = Object.assign(Readable.from([JSON.stringify({ username: "fixture-tv", clientid: "fixture-client", password })]), {
        method: "POST", url: "/api/mqtt/auth?transport=wss"
      });
      const headers = new Map<string, string>();
      let complete!: (text: string) => void;
      const ended = new Promise<string>(resolve => { complete = resolve; });
      const response = { statusCode: 0, setHeader: (k: string, v: unknown) => headers.set(k, String(v)), end: complete };
      middleware(request, response);
      const body = await ended;
      recordReplay(request.method, "/api/mqtt/auth", response.statusCode);
      expect(response.statusCode).toBe(200);
      expect(headers.get("content-type")).toContain("application/json");
      expect(Number(headers.get("content-length"))).toBe(Buffer.byteLength(body));
      expect(JSON.parse(body)).toEqual(allowed
        ? { result: "allow", is_superuser: false, client_attrs: { username: "fixture-tv", clientid: "fixture-client" } }
        : { result: "deny", is_superuser: false });
    }
    expect(compat).not.toHaveBeenCalled();
    const next = { method: "GET", url: "/api/health" }, sink = {};
    middleware(next, sink);
    expect(compat).toHaveBeenCalledWith(next, sink);
  } finally {
    vi.unstubAllEnvs();
    vi.doUnmock("@nestjs/core");
    vi.doUnmock("../../src/app.module.js");
    vi.doUnmock("../../src/runtime/http-request-runtime.js");
  }
});
