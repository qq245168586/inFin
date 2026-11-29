import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Interpret only literal/env/OR constant expressions, never execute deployed source. */
export function extractConstant(ts, source, name, env) {
  const file = ts.createSourceFile("runtime.js", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const declarations = file.statements.filter(ts.isVariableStatement).flatMap(statement =>
    statement.declarationList.declarations.filter(d => ts.isIdentifier(d.name) && d.name.text === name)
      .map(d => ({d, constant: Boolean(statement.declarationList.flags & ts.NodeFlags.Const)})));
  if (declarations.length !== 1 || !declarations[0].constant) throw new Error("Expected one constant declaration: " + name);
  function read(node) {
    if (node && ts.isStringLiteral(node)) return node.text;
    if (node && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken) return read(node.left) || read(node.right);
    if (node && ts.isPropertyAccessExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === "env" && ts.isIdentifier(node.expression.expression)
      && node.expression.expression.text === "process") return env[node.name.text] || "";
    throw new Error("Unsupported expression: " + name);
  }
  return read(declarations[0].d.initializer);
}

function usable(value) {
  return typeof value === "string" && value.length > 0 && value === value.trim()
    && !value.includes("REDACTED_CONFIGURE_LOCALLY") && !/[\x00-\x1f\x7f]/.test(value);
}

/** Require existing identities to agree before emitting an unchanged compatibility overlay. */
export function preservedCredentials(ts, {apiEnv, mqttEnv, sources}) {
  const effective = (env, key, file, name = key) => env[key] || extractConstant(ts, sources[file] || "", name, env);
  const basic = effective(apiEnv, "INFINI_COMPAT_BASIC_AUTH", "basic", "compatBasicAuth");
  const auth = apiEnv.MQTT_AUTH_PASSWORD || apiEnv.MQTT_PASSWORD || extractConstant(ts, sources.main || "", "mqttAuthPassword", apiEnv);
  const publisher = ["MQTT_USERNAME", "MQTT_PASSWORD"].map(k => effective(apiEnv, k, "control"));
  const subscriber = ["MQTT_USERNAME", "MQTT_PASSWORD"].map(k => effective(apiEnv, k, "subscriber"));
  const gateway = ["MQTT_USERNAME", "MQTT_PASSWORD"].map(k => effective(mqttEnv, k, "gateway"));
  const token = apiEnv.MQTT_CLIENT_HTTP_TOKEN;
  if (![basic, auth, ...publisher, ...subscriber, ...gateway, token, mqttEnv.MQTT_CLIENT_HTTP_TOKEN].every(usable)) {
    throw new Error("Existing configuration is not usable; no configuration written");
  }
  if (!/^Basic [A-Za-z0-9+/]+={0,2}$/.test(basic)) throw new Error("Invalid existing Basic configuration");
  if (publisher[0] !== gateway[0] || publisher[0] !== subscriber[0]
    || publisher[1] !== gateway[1] || publisher[1] !== subscriber[1] || publisher[1] !== auth) {
    throw new Error("Existing MQTT identities disagree; no configuration written");
  }
  if (token !== mqttEnv.MQTT_CLIENT_HTTP_TOKEN) throw new Error("Existing gateway token mismatch");
  return {INFINI_COMPAT_BASIC_AUTH:basic, MQTT_AUTH_PASSWORD:auth, MQTT_USERNAME:publisher[0], MQTT_PASSWORD:publisher[1]};
}

/** Quote systemd EnvironmentFile values without expanding shell syntax or accepting new lines. */
export function encodeEnvironment(values) {
  return Object.entries(values).map(([name, value]) => {
    if (!/^[A-Z][A-Z0-9_]*$/.test(name) || typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value)) {
      throw new Error("Environment name or value contains control characters");
    }
    return `${name}="${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"\n`;
  }).join("");
}

export function runningService(unit) {
  if (!["infini-platform.service", "infini-mqtt-client.service"].includes(unit)) throw new Error("Unsupported service");
  const pid = execFileSync("systemctl", ["show", unit, "--property=MainPID", "--value"], {encoding:"utf8"}).trim();
  if (!/^[1-9]\d*$/.test(pid) || Number(pid) <= 1) throw new Error("Service has no active PID");
  const cwd = fs.realpathSync(`/proc/${pid}/cwd`);
  const env = Object.fromEntries(fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").filter(x => x.includes("="))
    .map(x => [x.slice(0,x.indexOf("=")),x.slice(x.indexOf("=")+1)]));
  return {pid, cwd, env};
}

export function captureRuntimeValues() {
  if (process.getuid?.() !== 0) throw new Error("Runtime configuration preservation requires root on the target host");
  const api = runningService("infini-platform.service"), mqtt = runningService("infini-mqtt-client.service");
  if (!api.cwd.endsWith("/apps/server") || !mqtt.cwd.endsWith("/apps/mqtt-client")
    || path.dirname(api.cwd) !== path.dirname(mqtt.cwd) || !api.cwd.startsWith("/srv/infini-")) throw new Error("Unexpected runtime directories");
  const require = createRequire(path.join(api.cwd,"package.json"));
  const ts = require("typescript");
  const sources = Object.fromEntries(Object.entries({
    basic:path.join(api.cwd,"dist/interfaces/http/compat-request-handler.js"),
    main:path.join(api.cwd,"dist/main.js"), control:path.join(api.cwd,"dist/services/tv-control.js"),
    subscriber:path.join(api.cwd,"dist/services/mqtt-ops-log.js"), gateway:path.join(mqtt.cwd,"src/server.js")
  }).map(([name,file]) => [name,fs.readFileSync(file,"utf8")]));
  const values = preservedCredentials(ts, {apiEnv:api.env, mqttEnv:mqtt.env, sources});
  if (runningService("infini-platform.service").pid !== api.pid || runningService("infini-mqtt-client.service").pid !== mqtt.pid) throw new Error("Runtime changed during inspection");
  return { api, mqtt, values };
}

function main(args) {
  if (!(args.length === 1 && args[0] === "--inspect") && !(args.length === 2 && args[0] === "--write-overlay")) {
    throw new Error("Usage: preserve-runtime-config.mjs --inspect | --write-overlay NEW_PROTECTED_ENV");
  }
  const { values } = captureRuntimeValues();
  if (args[0] === "--write-overlay") {
    const target = path.resolve(args[1]);
    const parent = path.dirname(target), stat = fs.lstatSync(parent);
    if (!target.startsWith("/var/lib/infini/deploy-backups/") || fs.realpathSync(parent) !== parent
      || !stat.isDirectory() || stat.uid !== 0 || (stat.mode & 0o077)) throw new Error("Overlay requires a root-owned private backup directory");
    const fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    try { fs.writeFileSync(fd,encodeEnvironment(values)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
  console.log(JSON.stringify({preserved:true, written:args[0] === "--write-overlay", keys:Object.keys(values)}));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
