import { randomBytes, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Release preflight; does not load .env, process.env, service files or databases.
 *
 * Input: { serverEnv: Record<string,string>, gatewayEnv: Record<string,string>,
 *          serverBaseUrl?: string }. Supply the two candidate EFFECTIVE process
 * environments after the caller has applied service-manager/secret overrides.
 *
 * validateRuntimeConfig(input) is pure and returns { ok, errors: [{ code }] }.
 * Server requires INFINI_COMPAT_BASIC_AUTH (full Basic header), MQTT_USERNAME,
 * MQTT_PASSWORD, MQTT_CLIENT_HTTP_TOKEN, MQTT_URL (or MQTT_WSS_URL), and
 * MQTT_CLIENT_HTTP_URL (or MQTT_GATEWAY_URL). Gateway requires MQTT_USERNAME,
 * MQTT_PASSWORD, MQTT_CLIENT_HTTP_TOKEN, MQTT_URL (or MQTT_WSS_URL).
 * MQTT_AUTH_PASSWORD is server-only, falling back to MQTT_PASSWORD ONLY when
 * undefined, as in src/main.ts. It must match both publishers' MQTT_PASSWORD.
 * Basic is not used by the gateway; if supplied there, it must match the server.
 * Distinct MQTT transport URLs are allowed (e.g. WSS ingress vs local TCP).
 * URLs may not contain userinfo, query strings or fragments. There are no
 * built-in endpoint/credential defaults. Anonymous mode is forbidden regardless
 * of NODE_ENV; MQTT_ALLOW_ANONYMOUS may only be absent, empty or "0".
 *
 * await probeRuntime(input, { fetchImpl = globalThis.fetch, timeoutMs = 5000 })
 * validates first, then requires serverBaseUrl and probes in this order:
 * GET /api/health; gateway GET /health with mqtt.connected === true;
 * POST /api/mqtt/auth with correct, incorrect and empty passwords; then gateway
 * POST /publish with deliberately malformed JSON ("{") and missing, incorrect,
 * and correct Bearer tokens. Current gateway rejects missing/wrong tokens with
 * 401 Unauthorized; a correct token reaches JSON parsing and returns the exact
 * 500 parse-error envelope, NOT 400. A generic 500 is not accepted as evidence.
 * Per src/main.ts, auth is password-only and both allow/deny return HTTP 200
 * with is_superuser:false. The allow response must echo username/clientid.
 * Probes stop on the first failure. Results add checks:[{name,ok}] and notProbed.
 * Only fixed
 * diagnostic codes are returned; no configuration, response bodies, URLs or
 * thrown error messages are logged or returned. Each request/body has a timeout;
 * redirects are forbidden. The caller must supply trusted endpoints/transport.
 *
 * The /publish payload is never valid JSON: readJsonBody rejects it before
 * routePublish can invoke publishMqtt. No MQTT publication, control/session
 * request, login/session creation, DB write or broker connection is initiated.
 * Auth requests can emit ordinary access/denial logs. Basic remains STATIC ONLY:
 * the only protected legacy routes are login/refresh, and even invalid credentials
 * there can run cleanupExpiredSessions/persist. No protected read-only success
 * endpoint exists. notProbed explicitly reports server-basic-auth with code
 * NO_READ_ONLY_BASIC_ENDPOINT. ok:true means supported probes passed, never that
 * Basic was verified live. Public health is not authentication evidence.
 * This is a deployment gate, not full APP/Web interface or hardware acceptance.
 *
 * CLI: node tools/migration/runtime-preflight.mjs [--live] < candidate.json
 * Read JSON only from stdin (max 1 MiB); never pass secrets as command arguments.
 * Default is validation only; --live additionally runs the above safe probes.
 * stdout: sanitized JSON result. Exit: 0 pass, 1 preflight failure, 2 bad input.
 * Importing this module performs no I/O. CLI never reads ambient environment.
 */

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function secret(value) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed && !trimmed.includes("REDACTED_CONFIGURE_LOCALLY") ? trimmed : undefined;
}

function equal(left, right) {
  if (!left || !right) return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function validBasic(value) {
  const header = secret(value);
  const match = header?.match(/^Basic ([A-Za-z0-9+/]+={0,2})$/);
  if (!match) return false;
  const bytes = Buffer.from(match[1], "base64");
  if (bytes.toString("base64") !== match[1]) return false;
  const decoded = bytes.toString("utf8");
  const colon = decoded.indexOf(":");
  return colon > 0 && Boolean(secret(decoded.slice(0, colon)))
    && Boolean(secret(decoded.slice(colon + 1))) && !/[\x00-\x1f\x7f]/.test(decoded);
}

function safeUrl(value, protocols) {
  if (!secret(value)) return null;
  try {
    const url = new URL(value.trim());
    if (!protocols.includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

const brokerProtocols = ["mqtt:", "mqtts:", "ws:", "wss:"];
const httpProtocols = ["http:", "https:"];

export function validateRuntimeConfig(input) {
  const errors = [];
  const fail = code => errors.push({ code });
  if (!record(input) || !record(input.serverEnv) || !record(input.gatewayEnv)) {
    return { ok: false, errors: [{ code: "CONFIG_INPUT_INVALID" }] };
  }
  const { serverEnv, gatewayEnv } = input;
  if (!validBasic(serverEnv.INFINI_COMPAT_BASIC_AUTH)) fail("SERVER_BASIC_INVALID");
  if (gatewayEnv.INFINI_COMPAT_BASIC_AUTH !== undefined
    && (!validBasic(gatewayEnv.INFINI_COMPAT_BASIC_AUTH)
      || !equal(secret(serverEnv.INFINI_COMPAT_BASIC_AUTH), secret(gatewayEnv.INFINI_COMPAT_BASIC_AUTH)))) {
    fail("BASIC_MISMATCH");
  }
  for (const [name, env] of [["SERVER", serverEnv], ["GATEWAY", gatewayEnv]]) {
    for (const key of ["MQTT_USERNAME", "MQTT_PASSWORD", "MQTT_CLIENT_HTTP_TOKEN"]) {
      if (!secret(env[key])) fail(`${name}_${key}_INVALID`);
    }
    if (env.MQTT_ALLOW_ANONYMOUS !== undefined && !["", "0"].includes(env.MQTT_ALLOW_ANONYMOUS)) {
      fail(`${name}_ANONYMOUS_FORBIDDEN`);
    }
    const broker = env.MQTT_URL || env.MQTT_WSS_URL;
    if (!safeUrl(broker, brokerProtocols)
      || ["MQTT_URL", "MQTT_WSS_URL"].some(key => env[key] && !safeUrl(env[key], brokerProtocols))) {
      fail(`${name}_BROKER_URL_INVALID`);
    }
  }
  for (const key of ["MQTT_USERNAME", "MQTT_PASSWORD", "MQTT_CLIENT_HTTP_TOKEN"]) {
    if (!equal(secret(serverEnv[key]), secret(gatewayEnv[key]))) fail(`${key}_MISMATCH`);
  }
  const auth = secret(serverEnv.MQTT_AUTH_PASSWORD !== undefined ? serverEnv.MQTT_AUTH_PASSWORD : serverEnv.MQTT_PASSWORD);
  if (!auth) fail("BROKER_AUTH_PASSWORD_INVALID");
  else if (!equal(auth, secret(serverEnv.MQTT_PASSWORD)) || !equal(auth, secret(gatewayEnv.MQTT_PASSWORD))) {
    fail("BROKER_AUTH_PASSWORD_MISMATCH");
  }
  const gatewayUrl = serverEnv.MQTT_CLIENT_HTTP_URL || serverEnv.MQTT_GATEWAY_URL;
  if (!safeUrl(gatewayUrl, httpProtocols)
    || ["MQTT_CLIENT_HTTP_URL", "MQTT_GATEWAY_URL"].some(key => serverEnv[key] && !safeUrl(serverEnv[key], httpProtocols))) {
    fail("HTTP_GATEWAY_URL_INVALID");
  }
  return { ok: errors.length === 0, errors };
}

export async function probeRuntime(input, { fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
  const validation = validateRuntimeConfig(input);
  const checks = [];
  const notProbed = [{ name: "server-basic-auth", code: "NO_READ_ONLY_BASIC_ENDPOINT" }];
  if (!validation.ok) return { ...validation, checks, notProbed };
  const failed = code => ({ ok: false, errors: [{ code }], checks, notProbed });
  const server = safeUrl(input.serverBaseUrl, httpProtocols);
  if (!server) return failed("SERVER_PROBE_URL_INVALID");
  if (typeof fetchImpl !== "function" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) {
    return failed("PROBE_OPTIONS_INVALID");
  }
  const gateway = safeUrl(input.serverEnv.MQTT_CLIENT_HTTP_URL || input.serverEnv.MQTT_GATEWAY_URL, httpProtocols);
  const username = "infini-runtime-preflight";
  const clientid = "infini-runtime-preflight";
  const password = secret(input.gatewayEnv.MQTT_PASSWORD);
  let wrongPassword = `preflight-invalid-${randomBytes(24).toString("hex")}`;
  if (equal(wrongPassword, password)) wrongPassword += "-invalid";
  const httpToken = secret(input.serverEnv.MQTT_CLIENT_HTTP_TOKEN);
  let wrongToken = `preflight-invalid-${randomBytes(24).toString("hex")}`;
  if (equal(wrongToken, httpToken)) wrongToken += "-invalid";
  const auth = value => ({ username, clientid, password: value });
  const steps = [
    { name: "server-health", code: "SERVER_HEALTH_FAILED", url: new URL("/api/health", server),
      accept: body => body?.ok === true && body.service === "infini-platform-server" },
    { name: "gateway-health", code: "GATEWAY_HEALTH_FAILED", url: new URL("/health", gateway),
      accept: body => body?.ok === true && body.service === "infini-mqtt-client" && body.mqtt?.connected === true },
    { name: "broker-auth-allow", code: "BROKER_AUTH_ALLOW_FAILED", url: new URL("/api/mqtt/auth", server), body: auth(password),
      accept: body => body?.result === "allow" && body.is_superuser === false
        && body.client_attrs?.username === username && body.client_attrs?.clientid === clientid },
    { name: "broker-auth-deny", code: "BROKER_AUTH_DENY_FAILED", url: new URL("/api/mqtt/auth", server), body: auth(wrongPassword),
      accept: body => body?.result === "deny" && body.is_superuser === false },
    { name: "broker-auth-empty-deny", code: "BROKER_AUTH_EMPTY_DENY_FAILED", url: new URL("/api/mqtt/auth", server), body: auth(""),
      accept: body => body?.result === "deny" && body.is_superuser === false },
    { name: "gateway-token-missing-deny", code: "GATEWAY_TOKEN_MISSING_DENY_FAILED", url: new URL("/publish", gateway),
      rawBody: "{", status: 401,
      accept: body => body?.ok === false && body.message === "Unauthorized." },
    { name: "gateway-token-wrong-deny", code: "GATEWAY_TOKEN_WRONG_DENY_FAILED", url: new URL("/publish", gateway),
      rawBody: "{", status: 401, headers: { authorization: `Bearer ${wrongToken}` },
      accept: body => body?.ok === false && body.message === "Unauthorized." },
    { name: "gateway-token-accepted", code: "GATEWAY_TOKEN_ACCEPT_FAILED", url: new URL("/publish", gateway),
      rawBody: "{", status: 500, headers: { authorization: `Bearer ${httpToken}` },
      accept: body => body?.ok === false && body.message === "\u8bf7\u6c42\u4f53\u4e0d\u662f\u6709\u6548 JSON\u3002" }
  ];
  for (const step of steps) {
    const controller = new AbortController();
    let timer;
    let ok = false;
    try {
      ok = await Promise.race([
        (async () => {
          const body = step.rawBody ?? (step.body === undefined ? undefined : JSON.stringify(step.body));
          const response = await fetchImpl(step.url, {
            method: body === undefined ? "GET" : "POST", redirect: "error", credentials: "omit", cache: "no-store",
            signal: controller.signal,
            ...(body === undefined ? {} : { headers: { "content-type": "application/json", ...step.headers }, body })
          });
          return response.status === (step.status ?? 200) && step.accept(await response.json());
        })(),
        new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve(false); }, timeoutMs); })
      ]);
    } catch {
      // Transport/JSON errors may contain secrets or full URLs; never propagate them.
    } finally {
      clearTimeout(timer);
    }
    checks.push({ name: step.name, ok: Boolean(ok) });
    if (!ok) return failed(step.code);
  }
  return { ok: true, errors: [], checks, notProbed };
}

async function main() {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length === 1 && args[0] !== "--live")) throw new Error();
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 1024 * 1024) throw new Error();
      chunks.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const result = args[0] === "--live" ? await probeRuntime(input) : validateRuntimeConfig(input);
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exitCode = result.ok ? 0 : 1;
  } catch {
    process.stdout.write(`${JSON.stringify({ ok: false, errors: [{ code: "PREFLIGHT_INPUT_ERROR" }] })}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
