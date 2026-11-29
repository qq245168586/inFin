import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { validateRuntimeConfig, probeRuntime } from "./runtime-preflight.mjs";

const invalidJsonMessage = "\u8bf7\u6c42\u4f53\u4e0d\u662f\u6709\u6548 JSON\u3002";

function candidate() {
  return {
    serverBaseUrl: "http://127.0.0.1:3100",
    serverEnv: {
      INFINI_COMPAT_BASIC_AUTH: `Basic ${Buffer.from("fixture:basic-fixture-secret").toString("base64")}`,
      MQTT_USERNAME: "fixture-user", MQTT_PASSWORD: "fixture-broker-secret",
      MQTT_AUTH_PASSWORD: "fixture-broker-secret", MQTT_URL: "wss://broker.invalid/mqtt",
      MQTT_CLIENT_HTTP_URL: "http://127.0.0.1:3205", MQTT_CLIENT_HTTP_TOKEN: "fixture-gateway-secret"
    },
    gatewayEnv: {
      MQTT_USERNAME: "fixture-user", MQTT_PASSWORD: "fixture-broker-secret",
      MQTT_URL: "mqtt://127.0.0.1:1883", MQTT_CLIENT_HTTP_TOKEN: "fixture-gateway-secret"
    }
  };
}

function fakeFetch(change = () => {}) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), ...init });
      const pathname = new URL(url).pathname;
      let body;
      let status = 200;
      if (pathname === "/api/health") body = { ok: true, service: "infini-platform-server" };
      else if (pathname === "/health") body = { ok: true, service: "infini-mqtt-client", mqtt: { connected: true } };
      else if (pathname === "/publish") {
        assert.equal(init.body, "{");
        const authorized = init.headers.authorization === "Bearer fixture-gateway-secret";
        status = authorized ? 500 : 401;
        body = { ok: false, message: authorized ? invalidJsonMessage : "Unauthorized." };
      }
      else if (pathname === "/api/mqtt/auth") {
        const payload = JSON.parse(init.body);
        body = payload.password === "fixture-broker-secret"
          ? { result: "allow", is_superuser: false, client_attrs: { username: payload.username, clientid: payload.clientid } }
          : { result: "deny", is_superuser: false };
      } else throw new Error("Unexpected route");
      const response = { status, body };
      change(response, calls.at(-1), calls.length);
      return { status: response.status, json: async () => response.body };
    }
  };
}

test("pure validation accepts explicit compatible process configs without mutating them", () => {
  const input = candidate();
  const before = structuredClone(input);
  assert.deepEqual(validateRuntimeConfig(input), { ok: true, errors: [] });
  assert.deepEqual(input, before);
});

for (const [processName, keys] of [
  ["serverEnv", ["INFINI_COMPAT_BASIC_AUTH", "MQTT_USERNAME", "MQTT_PASSWORD", "MQTT_CLIENT_HTTP_TOKEN", "MQTT_URL", "MQTT_CLIENT_HTTP_URL"]],
  ["gatewayEnv", ["MQTT_USERNAME", "MQTT_PASSWORD", "MQTT_CLIENT_HTTP_TOKEN", "MQTT_URL"]]
]) {
  for (const key of keys) {
    test(`missing ${processName}.${key} fails closed`, () => {
      const input = candidate();
      delete input[processName][key];
      assert.equal(validateRuntimeConfig(input).ok, false);
    });
  }
}

for (const value of ["", "  ", "REDACTED_CONFIGURE_LOCALLY"]) {
  test(`empty or placeholder credentials fail closed (${JSON.stringify(value)})`, () => {
    for (const processName of ["serverEnv", "gatewayEnv"]) {
      for (const key of ["MQTT_USERNAME", "MQTT_PASSWORD", "MQTT_CLIENT_HTTP_TOKEN"]) {
        const input = candidate();
        input[processName][key] = value;
        assert.equal(validateRuntimeConfig(input).ok, false);
      }
    }
  });
}

test("Basic must be a complete header with nonempty, non-placeholder decoded credentials", () => {
  for (const value of ["", "Basic REDACTED_CONFIGURE_LOCALLY", "fixture:password", "Basic !!!",
    `Basic ${Buffer.from("fixture:").toString("base64")}`,
    `Basic ${Buffer.from("fixture:REDACTED_CONFIGURE_LOCALLY").toString("base64")}`]) {
    const input = candidate();
    input.serverEnv.INFINI_COMPAT_BASIC_AUTH = value;
    assert.equal(validateRuntimeConfig(input).ok, false);
  }
});

test("shared username, MQTT password and gateway token must agree", () => {
  for (const key of ["MQTT_USERNAME", "MQTT_PASSWORD", "MQTT_CLIENT_HTTP_TOKEN"]) {
    const input = candidate();
    input.gatewayEnv[key] = "different-fixture-secret";
    assert.equal(validateRuntimeConfig(input).ok, false);
  }
  const input = candidate();
  input.gatewayEnv.INFINI_COMPAT_BASIC_AUTH = `Basic ${Buffer.from("fixture:other").toString("base64")}`;
  assert.equal(validateRuntimeConfig(input).ok, false);
});

test("broker auth follows main.ts override and fallback semantics", () => {
  const input = candidate();
  delete input.serverEnv.MQTT_AUTH_PASSWORD;
  assert.equal(validateRuntimeConfig(input).ok, true);
  for (const value of ["", "REDACTED_CONFIGURE_LOCALLY", "different-fixture-secret"]) {
    input.serverEnv.MQTT_AUTH_PASSWORD = value;
    assert.equal(validateRuntimeConfig(input).ok, false);
  }
});

test("explicit runtime URL aliases are supported without built-in endpoint defaults", () => {
  const input = candidate();
  for (const env of [input.serverEnv, input.gatewayEnv]) {
    env.MQTT_WSS_URL = env.MQTT_URL;
    delete env.MQTT_URL;
  }
  input.serverEnv.MQTT_GATEWAY_URL = input.serverEnv.MQTT_CLIENT_HTTP_URL;
  delete input.serverEnv.MQTT_CLIENT_HTTP_URL;
  assert.equal(validateRuntimeConfig(input).ok, true);
});

test("production rejects anonymous mode in either process", () => {
  for (const processName of ["serverEnv", "gatewayEnv"]) {
    const input = candidate();
    input[processName].MQTT_ALLOW_ANONYMOUS = "1";
    assert.equal(validateRuntimeConfig(input).ok, false);
  }
});

test("broker and HTTP URLs reject embedded credentials, queries, fragments and invalid transports", () => {
  for (const value of ["mqtt://user:secret@broker.invalid", "mqtt://broker.invalid?token=secret",
    "mqtt://broker.invalid#secret", "https://broker.invalid", "not-a-url", "mqtt://REDACTED_CONFIGURE_LOCALLY"]) {
    for (const processName of ["serverEnv", "gatewayEnv"]) {
      const input = candidate();
      input[processName].MQTT_URL = value;
      assert.equal(validateRuntimeConfig(input).ok, false);
    }
  }
  const input = candidate();
  input.serverEnv.MQTT_CLIENT_HTTP_URL = "http://user:secret@127.0.0.1:3205";
  assert.equal(validateRuntimeConfig(input).ok, false);
});

test("invalid input yields only stable diagnostics, never echoed values", () => {
  for (const input of [null, {}, { serverEnv: null, gatewayEnv: [] }]) {
    assert.equal(validateRuntimeConfig(input).ok, false);
  }
  const input = candidate();
  input.gatewayEnv.MQTT_PASSWORD = "different-fixture-secret";
  const output = JSON.stringify(validateRuntimeConfig(input));
  assert.doesNotMatch(output, /fixture-broker-secret|different-fixture-secret|fixture-gateway-secret|broker\.invalid/);
});

test("healthy live probe uses health, broker auth and malformed gateway requests only", async () => {
  const input = candidate();
  const before = structuredClone(input);
  const mock = fakeFetch();
  const result = await probeRuntime(input, { fetchImpl: mock.fetchImpl });
  assert.equal(result.ok, true);
  assert.deepEqual(input, before);
  assert.deepEqual(mock.calls.map(call => [call.method, new URL(call.url).pathname]), [
    ["GET", "/api/health"], ["GET", "/health"],
    ["POST", "/api/mqtt/auth"], ["POST", "/api/mqtt/auth"], ["POST", "/api/mqtt/auth"],
    ["POST", "/publish"], ["POST", "/publish"], ["POST", "/publish"]
  ]);
  for (const call of mock.calls) {
    assert.equal(call.redirect, "error");
    assert.ok(call.signal instanceof AbortSignal);
    if (new URL(call.url).pathname !== "/publish") assert.equal(call.headers?.authorization, undefined);
  }
  const passwords = mock.calls.slice(2, 5).map(call => JSON.parse(call.body).password);
  assert.equal(passwords[0], input.gatewayEnv.MQTT_PASSWORD);
  assert.notEqual(passwords[1], passwords[0]);
  assert.equal(passwords[2], "");
  assert.equal(mock.calls[5].headers.authorization, undefined);
  assert.notEqual(mock.calls[6].headers.authorization, "Bearer fixture-gateway-secret");
  assert.equal(mock.calls[7].headers.authorization, "Bearer fixture-gateway-secret");
  assert.deepEqual(result.notProbed, [{ name: "server-basic-auth", code: "NO_READ_ONLY_BASIC_ENDPOINT" }]);
  assert.doesNotMatch(JSON.stringify(result), /fixture-broker-secret|fixture-gateway-secret|broker\.invalid/);
});

test("gateway public health cannot substitute for effective token authentication", async () => {
  for (const [number, status, body] of [
    [6, 500, { ok: false, message: invalidJsonMessage }],
    [7, 500, { ok: false, message: invalidJsonMessage }],
    [8, 401, { ok: false, message: "Unauthorized." }],
    [8, 500, { ok: false, message: "Unrelated failure" }],
    [8, 200, { ok: true }],
    [8, 400, { ok: false, message: invalidJsonMessage }]
  ]) {
    const mock = fakeFetch((response, _call, count) => {
      if (count === number) Object.assign(response, { status, body });
    });
    const result = await probeRuntime(candidate(), { fetchImpl: mock.fetchImpl });
    assert.equal(result.ok, false);
    assert.equal(mock.calls.length, number);
  }
});

test("real isolated gateway rejects malformed probes without publishing or recording events", async t => {
  const { startFixture, token } = await import("../../apps/mqtt-client/tests/mqtt-fixture.mjs");
  const gateway = await startFixture(t);
  const input = candidate();
  input.serverEnv.MQTT_CLIENT_HTTP_TOKEN = token;
  input.gatewayEnv.MQTT_CLIENT_HTTP_TOKEN = token;
  const mock = fakeFetch();
  const result = await probeRuntime(input, { fetchImpl: async (url, init) => {
    if (new URL(url).origin !== input.serverEnv.MQTT_CLIENT_HTTP_URL) return mock.fetchImpl(url, init);
    const response = await gateway.request(new URL(url).pathname, init);
    return { status: response.status, json: async () => response.json };
  } });
  assert.equal(result.ok, true);
  assert.equal(gateway.count, 0);
  assert.deepEqual((await gateway.request("/events")).json.data, []);
  assert.ok(!mock.calls.some(call => /\/app\/(login|refresh)/.test(new URL(call.url).pathname)));
});

test("configuration failure prevents all live requests", async () => {
  const input = candidate();
  input.gatewayEnv.MQTT_CLIENT_HTTP_TOKEN = "wrong-fixture-token";
  const mock = fakeFetch();
  assert.equal((await probeRuntime(input, { fetchImpl: mock.fetchImpl })).ok, false);
  assert.equal(mock.calls.length, 0);
});

test("unsafe server endpoint prevents credential-bearing probes", async () => {
  for (const url of [undefined, "http://secret:secret@localhost", "https://app.invalid?token=secret", "file:///secret"]) {
    const mock = fakeFetch();
    assert.equal((await probeRuntime({ ...candidate(), serverBaseUrl: url }, { fetchImpl: mock.fetchImpl })).ok, false);
    assert.equal(mock.calls.length, 0);
  }
});

for (const connected of [false, undefined, "true"]) {
  test(`gateway disconnected or unverified (${connected}) blocks release`, async () => {
    const mock = fakeFetch((response, call) => {
      if (new URL(call.url).pathname === "/health") response.body.mqtt.connected = connected;
    });
    assert.equal((await probeRuntime(candidate(), { fetchImpl: mock.fetchImpl })).ok, false);
    assert.equal(mock.calls.length, 2);
  });
}

test("HTTP status, health service identity and ok flag are verified", async () => {
  for (const change of [response => { response.status = 503; }, response => { response.body.ok = false; },
    response => { response.body.service = "wrong-service"; }]) {
    const mock = fakeFetch(change);
    assert.equal((await probeRuntime(candidate(), { fetchImpl: mock.fetchImpl })).ok, false);
    assert.equal(mock.calls.length, 1);
  }
});

test("broker allow and both deny responses must follow the actual API contract", async () => {
  for (const [number, change] of [
    [3, response => { response.body.result = "deny"; }],
    [3, response => { response.body.is_superuser = true; }],
    [3, response => { response.body.client_attrs.clientid = "wrong"; }],
    [4, response => { response.status = 401; }],
    [4, response => { response.body.result = "allow"; }],
    [5, response => { response.body.result = "allow"; }]
  ]) {
    const mock = fakeFetch((response, _call, count) => { if (count === number) change(response); });
    const result = await probeRuntime(candidate(), { fetchImpl: mock.fetchImpl });
    assert.equal(result.ok, false);
    assert.equal(mock.calls.length, number);
  }
});

test("network and response errors never expose passwords, tokens, URLs or response bodies", async () => {
  const sensitive = "fixture-broker-secret fixture-gateway-secret https://secret.invalid?token=secret";
  for (const fetchImpl of [async () => { throw new Error(sensitive); },
    async () => ({ status: 200, json: async () => { throw new Error(sensitive); } }),
    async () => ({ status: 500, json: async () => ({ error: sensitive }) })]) {
    const result = await probeRuntime(candidate(), { fetchImpl });
    assert.equal(result.ok, false);
    assert.doesNotMatch(JSON.stringify(result), /fixture-|secret\.invalid|token=secret/);
  }
});

test("hung transport and JSON parsing time out, abort and stop later probes", async () => {
  for (const hangBody of [false, true]) {
    let signal;
    let calls = 0;
    const never = () => new Promise(() => {});
    const result = await probeRuntime(candidate(), { timeoutMs: 10, fetchImpl: async (_url, init) => {
      signal = init.signal;
      calls++;
      return hangBody ? { status: 200, json: never } : never();
    } });
    assert.equal(result.ok, false);
    assert.equal(result.errors[0].code, "SERVER_HEALTH_FAILED");
    assert.equal(signal.aborted, true);
    assert.equal(calls, 1);
  }
});

test("redirect responses are rejected and never followed by credential requests", async () => {
  const mock = fakeFetch(response => { response.status = 302; });
  assert.equal((await probeRuntime(candidate(), { fetchImpl: mock.fetchImpl })).ok, false);
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].redirect, "error");
});

test("invalid probe options fail without network calls", async () => {
  for (const timeoutMs of [0, -1, Infinity, 120001, "5000"]) {
    const mock = fakeFetch();
    const result = await probeRuntime(candidate(), { fetchImpl: mock.fetchImpl, timeoutMs });
    assert.equal(result.ok, false);
    assert.equal(result.errors[0].code, "PROBE_OPTIONS_INVALID");
    assert.equal(mock.calls.length, 0);
  }
  assert.equal((await probeRuntime(candidate(), { fetchImpl: null })).ok, false);
});

test("CLI accepts only stdin JSON and emits sanitized validation results", () => {
  const script = fileURLToPath(new URL("./runtime-preflight.mjs", import.meta.url));
  const good = spawnSync(process.execPath, [script], { input: JSON.stringify(candidate()), encoding: "utf8", env: {} });
  assert.equal(good.status, 0);
  assert.equal(JSON.parse(good.stdout).ok, true);
  assert.equal(good.stderr, "");
  const input = candidate();
  input.gatewayEnv.MQTT_PASSWORD = "wrong-secret";
  const bad = spawnSync(process.execPath, [script], { input: JSON.stringify(input), encoding: "utf8", env: {} });
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stdout).ok, false);
  assert.doesNotMatch(bad.stdout + bad.stderr, /fixture-|wrong-secret|broker\.invalid/);
  const malformed = spawnSync(process.execPath, [script], { input: "{secret", encoding: "utf8", env: {} });
  assert.equal(malformed.status, 2);
  assert.doesNotMatch(malformed.stdout + malformed.stderr, /\{secret/);
});
