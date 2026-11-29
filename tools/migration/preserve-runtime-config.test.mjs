import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { extractConstant, preservedCredentials, encodeEnvironment } from "./preserve-runtime-config.mjs";
const require = createRequire(new URL("../../apps/server/package.json", import.meta.url));
const ts = require("typescript");

const fixture = (password = "fixture-only-password") => ({
  apiEnv: { MQTT_CLIENT_HTTP_TOKEN: "fixture-gateway-token" },
  mqttEnv: { MQTT_CLIENT_HTTP_TOKEN: "fixture-gateway-token" },
  sources: {
    basic: 'const compatBasicAuth = "Basic Zml4dHVyZTpvbmx5";',
    main: `const mqttAuthPassword = process.env.MQTT_AUTH_PASSWORD || process.env.MQTT_PASSWORD || "${password}";`,
    control: `const MQTT_USERNAME = process.env.MQTT_USERNAME || "fixture"; const MQTT_PASSWORD = process.env.MQTT_PASSWORD || "${password}";`,
    subscriber: `const MQTT_USERNAME = process.env.MQTT_USERNAME || "fixture"; const MQTT_PASSWORD = process.env.MQTT_PASSWORD || "${password}";`,
    gateway: `const MQTT_USERNAME = process.env.MQTT_USERNAME || "fixture"; const MQTT_PASSWORD = process.env.MQTT_PASSWORD || "${password}";`
  }
});

test("extracts literal/env fallback without executing source", () => {
  const source = 'throw new Error("must not execute"); const V = process.env.VALUE || "fixture-fallback";';
  assert.equal(extractConstant(ts, source, "V", {}), "fixture-fallback");
  assert.equal(extractConstant(ts, source, "V", { VALUE: "existing" }), "existing");
  assert.throws(() => extractConstant(ts, 'const V = dangerous("private-value");', "V", {}), /Unsupported expression/);
});

test("duplicate or nonconstant declarations are rejected without leaking literals", () => {
  for (const source of ['const V="private-value"; const V="other";', 'let V="private-value";', 'const V = process.env["VALUE"];']) {
    assert.throws(() => extractConstant(ts, source, "V", {}), error => !error.message.includes("private-value"));
  }
});

test("preserves matching effective credentials and accepts explicit credentials on later releases", () => {
  const value = preservedCredentials(ts, fixture());
  assert.deepEqual(Object.keys(value).sort(), ["INFINI_COMPAT_BASIC_AUTH", "MQTT_AUTH_PASSWORD", "MQTT_PASSWORD", "MQTT_USERNAME"]);
  const explicit = fixture();
  explicit.apiEnv = { ...explicit.apiEnv, ...value };
  explicit.mqttEnv = { ...explicit.mqttEnv, ...value };
  explicit.sources = {};
  assert.deepEqual(preservedCredentials(ts, explicit), value);
});

test("mismatched publisher/subscriber/broker/token fails without disclosing credentials", () => {
  for (const field of ["main", "control", "subscriber", "gateway"]) {
    const input = fixture();
    input.sources[field] = input.sources[field].replaceAll("fixture-only-password", "private-mismatch");
    assert.throws(() => preservedCredentials(ts, input), error => !error.message.includes("private-mismatch"));
  }
  const input = fixture();
  input.mqttEnv.MQTT_CLIENT_HTTP_TOKEN = "private-mismatch";
  assert.throws(() => preservedCredentials(ts, input), /gateway token mismatch/);
  assert.throws(() => preservedCredentials(ts, fixture("REDACTED_CONFIGURE_LOCALLY")), /usable/);
});

test("systemd environment encoding escapes quotes/backslashes and rejects control characters", () => {
  assert.equal(encodeEnvironment({MQTT_PASSWORD:'a"b\\c$%'}), 'MQTT_PASSWORD="a\\"b\\\\c$%"\n');
  assert.throws(() => encodeEnvironment({MQTT_PASSWORD:"private\nvalue"}), /control/);
});
