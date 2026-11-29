import fs from "node:fs";
import { Readable } from "node:stream";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import net from "node:net";
import { once } from "node:events";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createIsolatedDataRoot } from "./helpers/store.ts";
import { createMockDatabaseState } from "./fixtures/mock-db.ts";

const placeholder = "REDACTED_CONFIGURE_LOCALLY";
const envKeys = ["INFINI_SEED_13689547720_PASSWORD", "INFINI_SEED_ZHIYOU_PASSWORD",
  "MQTT_PASSWORD", "MQTT_USERNAME", "MQTT_AUTH_PASSWORD", "MQTT_ALLOW_ANONYMOUS",
  "MQTT_CLIENT_HTTP_URL", "MQTT_GATEWAY_URL", "MQTT_CLIENT_HTTP_TOKEN", "MQTT_URL"];
const connect = vi.hoisted(() => vi.fn());
vi.mock("mqtt", () => ({ default: { connect } }));
let root: string;

beforeEach(() => {
  vi.resetModules();
  connect.mockReset();
  envKeys.forEach(key => vi.stubEnv(key, undefined));
  root = createIsolatedDataRoot("config-security");
  vi.stubEnv("INFINI_DATA_ROOT", root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

test.each([undefined, "", "  ", placeholder, ` ${placeholder} `])(
  "does not seed publicly known or missing credentials (%s)", async password => {
    vi.stubEnv("INFINI_SEED_13689547720_PASSWORD", password);
    vi.stubEnv("INFINI_SEED_ZHIYOU_PASSWORD", password);
    const core = await import("../src/data/json-store/core.ts");
    expect(core.state.users.map(user => user.username)).toEqual(["coach"]);
    expect(core.createDefaultState().users).toEqual([]);
  }
);

test("only explicitly configured seed accounts are created, without persisting plaintext", async () => {
  vi.stubEnv("INFINI_SEED_ZHIYOU_PASSWORD", "fixture-seed-password");
  const core = await import("../src/data/json-store/core.ts");
  expect(core.state.users.map(user => user.username)).toEqual(["coach", "zhiyou"]);
  expect(core.state.users[1].passwordDigest).toBe(core.normalizePassword("fixture-seed-password"));
  expect(fs.readFileSync(`${root}/db.json`, "utf8")).not.toContain("fixture-seed-password");
  core.reloadStoreState();
  expect(core.state.users).toHaveLength(2);
});

test.each([undefined, "", "persisted-fixture-digest"])(
  "never fills or replaces an existing seed account digest (%s)", async digest => {
    const data = createMockDatabaseState();
    data.users[0] = { ...data.users[0], username: "zhiyou", accountNamespace: "zhiyou",
      passwordDigest: digest, passwordPlain: "existing-fixture-plaintext" } as any;
    fs.writeFileSync(`${root}/db.json`, JSON.stringify(data));
    vi.stubEnv("INFINI_SEED_ZHIYOU_PASSWORD", "different-fixture-password");
    const core = await import("../src/data/json-store/core.ts");
    expect(core.state.users).toHaveLength(1);
    expect(core.state.users[0].passwordDigest).toBe(digest);
    expect(core.state.users[0].passwordPlain).toBe("existing-fixture-plaintext");
    core.reloadStoreState();
    expect(core.state.users[0].passwordDigest).toBe(digest);
  }
);

test("existing legacy and browser sessions survive credential configuration changes and reload", async () => {
  vi.stubEnv("INFINI_SEED_ZHIYOU_PASSWORD", "original-fixture-password");
  const core = await import("../src/data/json-store/core.ts");
  const legacy = await import("../src/data/json-store/admin-store.ts");
  const browser = await import("../src/data/json-store/browser-session-store.ts");
  const legacyLogin = legacy.loginConsoleUser("zhiyou", "original-fixture-password", "editor-web");
  const browserLogin = browser.loginBrowserSession("course-web", "zhiyou", "original-fixture-password") as any;
  expect(legacyLogin).toHaveProperty("token.refresh_token");
  expect(browserLogin).toHaveProperty("token");
  core.reloadStoreState();
  const savedUsers = structuredClone(core.state.users);
  const savedSessions = structuredClone(core.state.authSessions);
  for (const password of [undefined, "changed-fixture-password", placeholder]) {
    vi.stubEnv("INFINI_SEED_ZHIYOU_PASSWORD", password);
    core.reloadStoreState();
    expect(core.state.users).toEqual(savedUsers);
    expect(core.state.authSessions).toEqual(savedSessions);
    expect(legacy.getUserByAccessToken(legacyLogin.token.access_token)).toHaveProperty("username", "zhiyou");
    expect(browser.resolveBrowserSession("course-web", browserLogin.token)).toHaveProperty("data");
  }
  expect(legacy.refreshConsoleUser(legacyLogin.token.refresh_token)).toHaveProperty("access_token");
  expect(browser.resolveBrowserSession("course-web", browserLogin.token)).toHaveProperty("data");
});

test.each([undefined, "", placeholder])("MQTT publish and subscriber fail closed without a usable password (%s)", async password => {
  vi.stubEnv("MQTT_PASSWORD", password);
  vi.stubEnv("MQTT_USERNAME", "fixture");
  vi.stubEnv("MQTT_URL", "mqtt://127.0.0.1:1");
  const tv = await import("../src/services/tv-control.ts");
  await expect(tv.publishTvControl({ type: "fixture" }, "fixture")).rejects.toThrow(/MQTT/);
  const ops = await import("../src/services/mqtt-ops-log.ts");
  ops.startOpsMqttSubscriber();
  expect(connect).not.toHaveBeenCalled();
});

test.each([undefined, placeholder])("HTTP gateway is not used without a usable token (%s)", async token => {
  vi.stubEnv("MQTT_CLIENT_HTTP_URL", "http://127.0.0.1:1");
  vi.stubEnv("MQTT_CLIENT_HTTP_TOKEN", token);
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("fixture gateway unavailable"));
  const tv = await import("../src/services/tv-control.ts");
  await expect(tv.publishTvControl({ type: "fixture" }, "fixture")).rejects.toThrow(/MQTT/);
  expect(fetch).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
});

test("MQTT connection configuration requires credentials or explicit loopback-only anonymous mode", async () => {
  const { mqttConnectionCredentials } = await import("../src/config/runtime-secrets.ts");
  expect(() => mqttConnectionCredentials("mqtt://127.0.0.1", {})).toThrow(/MQTT/);
  expect(() => mqttConnectionCredentials("mqtt://127.0.0.1", { MQTT_PASSWORD: "fixture" })).toThrow(/MQTT/);
  expect(mqttConnectionCredentials("mqtt://example.test", { MQTT_USERNAME: "fixture", MQTT_PASSWORD: "fixture-secret" }))
    .toEqual({ username: "fixture", password: "fixture-secret" });
  for (const url of ["mqtt://127.0.0.1", "ws://localhost/mqtt", "mqtt://[::1]"]) {
    expect(mqttConnectionCredentials(url, { MQTT_ALLOW_ANONYMOUS: "1" })).toEqual({});
  }
  for (const url of ["mqtt://example.test", "mqtt://127.0.0.1.example.test", "mqtt://user:pass@127.0.0.1"]) {
    expect(() => mqttConnectionCredentials(url, { MQTT_ALLOW_ANONYMOUS: "1" })).toThrow(/MQTT/);
  }
  expect(() => mqttConnectionCredentials("mqtt://127.0.0.1", { MQTT_ALLOW_ANONYMOUS: "1", MQTT_PASSWORD: placeholder })).toThrow(/MQTT/);
});

test("compat Basic authentication requires an explicitly configured full header", async () => {
  const { hasConfiguredCompatBasicAuth } = await import("../src/config/runtime-secrets.ts");
  const header = `Basic ${Buffer.from("fixture:fixture-secret").toString("base64")}`;
  expect(hasConfiguredCompatBasicAuth(header, { INFINI_COMPAT_BASIC_AUTH: header })).toBe(true);
  for (const configured of [undefined, "", "  ", placeholder, `Basic ${placeholder}`, "fixture:fixture-secret"]) {
    expect(hasConfiguredCompatBasicAuth(configured || "", { INFINI_COMPAT_BASIC_AUTH: configured })).toBe(false);
  }
  for (const supplied of ["", "Basic wrong", `${header}x`, `${header.slice(0, -1)}A`, undefined]) {
    expect(hasConfiguredCompatBasicAuth(supplied, { INFINI_COMPAT_BASIC_AUTH: header })).toBe(false);
  }
});

test.each([
  [{}, placeholder, false],
  [{ MQTT_AUTH_PASSWORD: placeholder }, placeholder, false],
  [{ MQTT_PASSWORD: placeholder }, placeholder, false],
  [{ MQTT_PASSWORD: "fixture-broker" }, "fixture-broker", true],
  [{ MQTT_AUTH_PASSWORD: "fixture-auth" }, "fixture-auth", true],
  [{ MQTT_AUTH_PASSWORD: placeholder, MQTT_PASSWORD: "fixture-broker" }, "fixture-broker", false],
  [{ MQTT_AUTH_PASSWORD: "", MQTT_PASSWORD: "fixture-broker" }, "fixture-broker", false],
  [{ MQTT_ALLOW_ANONYMOUS: "1" }, "", false]
])("broker auth preserves wire responses and denies invalid configuration %#", async (env, password, allowed) => {
  Object.entries(env).forEach(([key, value]) => vi.stubEnv(key, value));
  const app = { use: vi.fn(), listen: vi.fn() };
  vi.doMock("@nestjs/core", () => ({ NestFactory: { create: async () => app } }));
  vi.doMock("../src/app.module.js", () => ({ AppModule: class {} }));
  vi.doMock("../src/runtime/http-request-runtime.js", () => ({ createCompatRequestHandler: async () => vi.fn() }));
  try {
    await import("../src/main.ts");
    await vi.waitFor(() => expect(app.use).toHaveBeenCalledOnce());
    const request = Object.assign(Readable.from([JSON.stringify({ username: "fixture", clientid: "fixture", password })]), {
      method: "POST", url: "/api/mqtt/auth"
    });
    const body = await new Promise<string>(resolve => {
      const response = { statusCode: 0, setHeader: vi.fn(), end: (text: string) => {
        expect(response.statusCode).toBe(200); resolve(text);
      } };
      app.use.mock.calls[0][0](request, response);
    });
    expect(JSON.parse(body)).toEqual(allowed
      ? { result: "allow", is_superuser: false, client_attrs: { username: "fixture", clientid: "fixture" } }
      : { result: "deny", is_superuser: false });
  } finally {
    vi.doUnmock("@nestjs/core");
    vi.doUnmock("../src/app.module.js");
    vi.doUnmock("../src/runtime/http-request-runtime.js");
  }
});

test.each([
  {},
  { MQTT_USERNAME: "fixture", MQTT_PASSWORD: placeholder, MQTT_CLIENT_HTTP_TOKEN: "fixture-token" },
  { MQTT_USERNAME: "fixture", MQTT_PASSWORD: "fixture", MQTT_CLIENT_HTTP_TOKEN: placeholder },
  { MQTT_CLIENT_HTTP_TOKEN: "fixture-token" },
  { MQTT_ALLOW_ANONYMOUS: "1", MQTT_PASSWORD: placeholder, MQTT_CLIENT_HTTP_TOKEN: "fixture-token" },
  { MQTT_ALLOW_ANONYMOUS: "1", MQTT_URL: "mqtt://fixture:fixture@127.0.0.1", MQTT_CLIENT_HTTP_TOKEN: "fixture-token" },
  { MQTT_ALLOW_ANONYMOUS: "1", MQTT_URL: "mqtt://example.test", MQTT_CLIENT_HTTP_TOKEN: "fixture-token" }
])("standalone MQTT gateway rejects unsafe startup configuration %#", env => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("../../mqtt-client/src/server.js", import.meta.url))], {
    env: { HOST: "127.0.0.1", PORT: "0", INFINI_DATA_ROOT: root, MQTT_URL: "mqtt://127.0.0.1:1", ...env },
    encoding: "utf8", timeout: 1500
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/Error: MQTT_/);
  expect(result.stdout).not.toContain("service listening");
});

test.each([false, true])("standalone gateway connects to local broker with explicit anonymous mode=%s and still protects publish", async anonymous => {
  const require = createRequire(new URL("../../mqtt-client/package.json", import.meta.url));
  const mqttPacket = require("mqtt-packet");
  const sockets = new Set<net.Socket>();
  const packets: any[] = [];
  const broker = net.createServer(socket => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    const parser = mqttPacket.parser({ protocolVersion: 4 });
    parser.on("error", (error: Error) => socket.destroy(error));
    parser.on("packet", (packet: any) => {
      packets.push(packet);
      if (packet.cmd === "connect") socket.write(mqttPacket.generate({ cmd: "connack", returnCode: 0, sessionPresent: false }));
    });
    socket.on("data", chunk => parser.parse(chunk));
  });
  let child: ReturnType<typeof spawn> | undefined;
  try {
    broker.listen(0, "127.0.0.1");
    await once(broker, "listening");
    const port = (broker.address() as net.AddressInfo).port;
    const credentials = anonymous ? { MQTT_ALLOW_ANONYMOUS: "1" } : { MQTT_USERNAME: "fixture", MQTT_PASSWORD: "fixture-password" };
    child = spawn(process.execPath, [fileURLToPath(new URL("../../mqtt-client/src/server.js", import.meta.url))], {
      env: { HOST: "127.0.0.1", PORT: "0", MQTT_URL: `mqtt://127.0.0.1:${port}`, INFINI_DATA_ROOT: root,
        MQTT_CLIENT_HTTP_TOKEN: "fixture-token", ...credentials },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    child.stdout!.on("data", chunk => { output += chunk; });
    child.stderr!.on("data", () => {});
    await vi.waitFor(() => {
      expect(child!.exitCode).toBeNull();
      expect(output).toMatch(/service listening on http:\/\/127\.0\.0\.1:\d+/);
      expect(packets.some(packet => packet.cmd === "connect")).toBe(true);
    }, { timeout: 4000 });
    const packet = packets.find(packet => packet.cmd === "connect");
    expect(packet.username).toBe(anonymous ? undefined : "fixture");
    expect(packet.password?.toString()).toBe(anonymous ? undefined : "fixture-password");
    const origin = output.match(/service listening on (http:\/\/127\.0\.0\.1:\d+)/)![1];
    const rejected = await fetch(`${origin}/publish`, { method: "POST", body: "{}", signal: AbortSignal.timeout(2000) });
    expect(rejected.status).toBe(401);
    const published = await fetch(`${origin}/publish`, { method: "POST", signal: AbortSignal.timeout(2000),
      headers: { authorization: "Bearer fixture-token", "content-type": "application/json" },
      body: JSON.stringify({ topic: "infini/fixture", payload: { type: "fixture" } }) });
    expect(published.status).toBe(200);
    expect(await published.json()).toMatchObject({ ok: true, topic: "infini/fixture", payload: { type: "fixture" } });
  } finally {
    if (child && child.exitCode === null && !child.signalCode) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
    sockets.forEach(socket => socket.destroy());
    if (broker.listening) await new Promise<void>(resolve => broker.close(() => resolve()));
  }
}, 10000);
