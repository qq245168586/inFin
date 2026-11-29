import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { request as httpsRequest } from "node:https";
import { planRelease, createProductionHost } from "./production-host.mjs";
import { captureRuntimeValues, runningService, encodeEnvironment } from "./preserve-runtime-config.mjs";
import { validateRuntimeConfig, probeRuntime } from "./runtime-preflight.mjs";
import { hasActiveSession } from "./check-idle.mjs";

const flag = "/var/lib/infini/deploy-maintenance.flag";
const nginxFile = "/etc/nginx/snippets/infini-routes.conf";
const units = ["infini-platform", "infini-mqtt-client"];
const hash = value => createHash("sha256").update(value).digest("hex");
const demand = (condition, code) => { if (!condition) throw new Error(code); };
const safeFailure = error => /^[A-Z][A-Z0-9_]+$/.test(error?.message || "") ? error.message : "OPERATION_FAILED";
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function command(program, args) {
  // Command output can include runtime secrets. Keep it in memory, never inherit stdout.
  return execFileSync(program, args, { encoding: "utf8", timeout: 60000, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

export function maintenanceConfiguration(source, generation) {
  demand(/^[a-f0-9]{64}$/.test(generation || ""), "RELEASE_GENERATION");
  const guard = `\n  if (-f ${flag}) { return 503; }`;
  const existingHeaders = [...source.matchAll(/proxy_set_header X-Infini-Release ([^;]+);/g)];
  demand(existingHeaders.length <= 2 && existingHeaders.every(match => match[1] === generation), "EXISTING_PROXY_GENERATION");
  for (const marker of ["location = /infini/api/ops/mqtt/stream {", "location ^~ /infini/api/ {"]) {
    demand(source.split(marker).length === 2, "NGINX_TOPOLOGY");
    if (!source.includes(marker + guard)) source = source.replace(marker, marker + guard);
    const tagged = `${marker}${guard}\n  proxy_set_header X-Infini-Release ${generation};`;
    if (!source.includes(tagged)) {
      source = source.replace(marker + guard, tagged);
    }
  }
  return source;
}

export function assertDataRoot(env, expected, canonical = fs.realpathSync) {
  const root = env.INFINI_DATA_ROOT;
  demand(typeof root === "string" && path.isAbsolute(root) && canonical(root) === expected, "DATA_ROOT_MISMATCH");
}

export function assertBackupParent(directory, stat = fs.lstatSync, canonical = fs.realpathSync) {
  const metadata = stat(directory);
  demand(metadata.isDirectory() && metadata.uid === 0 && (metadata.mode & 0o777) === 0o700
    && canonical(directory) === directory, "BACKUP_PARENT_PRIVATE_REQUIRED");
}

export function readFreshHttps(url, headers = {}, requestImpl = httpsRequest) {
  // A pooled connection can stay attached to a pre-reload Nginx worker.
  return new Promise((resolve, reject) => {
    let timer;
    const fail = error => { clearTimeout(timer); reject(error); };
    const request = requestImpl(url, {
      agent: false, headers: { ...headers, Connection: "close" }
    }, response => {
      const chunks = []; let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > 1024 * 1024) request.destroy(new Error("HTTPS_PROBE_TOO_LARGE"));
        else chunks.push(chunk);
      });
      response.once("error", fail);
      response.once("aborted", () => fail(new Error("HTTPS_PROBE_ABORTED")));
      response.once("end", () => { clearTimeout(timer); resolve({status:response.statusCode, text:Buffer.concat(chunks).toString("utf8")}); });
    });
    timer = setTimeout(() => request.destroy(new Error("HTTPS_PROBE_TIMEOUT")), 5000);
    request.once("error", fail);
    request.end();
  });
}

export async function assertMaintenanceReady(probe = async () => (await readFreshHttps("https://114.215.185.184/infini/api/health")).status, wait = pause) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try { if (await probe() === 503) return; } catch { /* A reload can briefly reject a new connection. */ }
    if (attempt < 4) await wait(250);
  }
  throw new Error("EXTERNAL_WRITES_NOT_FENCED");
}

function logicalBytes(root) {
  const stat = fs.lstatSync(root);
  if (stat.isSymbolicLink()) return 0;
  if (stat.isDirectory()) return fs.readdirSync(root).reduce((sum, name) => sum + logicalBytes(path.join(root, name)), 0);
  demand(stat.isFile(), "BACKUP_SPECIAL_FILE");
  return stat.size;
}

function processIdentity(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

async function drainBeforeOldRuntime() {
  const master = command("systemctl", ["show", "nginx", "--property=MainPID", "--value"]).trim();
  demand(/^[1-9]\d*$/.test(master), "NGINX_MASTER");
  const identity = processIdentity(master);
  const children = fs.readFileSync(`/proc/${master}/task/${master}/children`, "utf8").trim().split(/\s+/).filter(Boolean);
  const workers = children.filter(pid => fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("nginx: worker process"))
    .map(pid => ({ pid, identity: processIdentity(pid) }));
  demand(identity && workers.length && workers.every(worker => worker.identity), "NGINX_WORKERS");
  command("systemctl", ["reload", "nginx"]);
  for (let attempt = 0; attempt < 60; attempt++) {
    demand(processIdentity(master) === identity, "NGINX_MASTER_CHANGED");
    if (workers.every(worker => processIdentity(worker.pid) !== worker.identity)) return;
    await pause(1000);
  }
  throw new Error("ROLLBACK_PROXY_DRAIN_REQUIRED");
}

export function validateReleaseArguments(args) {
  const [operation, releaseId, commit, archive, archiveSha256] = args;
  demand(args.length === 5 && operation === "--apply" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(releaseId || "")
    && /^[a-f0-9]{40}$/.test(commit || "") && /^\/var\/tmp\/infini-[a-zA-Z0-9.-]+\.tgz$/.test(archive || "")
    && /^[a-f0-9]{64}$/.test(archiveSha256 || ""), "RELEASE_ARGUMENTS");
  return { releaseId, commit, archive, archiveSha256 };
}

export function assertRollbackSnapshot(before, after) {
  demand(isDeepStrictEqual(JSON.parse(before), JSON.parse(after)), "ROLLBACK_DATA_REWRITTEN");
}

function durableWrite(file, bytes, mode = 0o600) {
  const temporary = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(temporary, "wx", mode);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(temporary, file);
  const parent = fs.openSync(path.dirname(file), "r");
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}

async function readJson(url, headers = {}) {
  if (url.startsWith("https://")) {
    const response = await readFreshHttps(url, headers);
    return { status: response.status, body: JSON.parse(response.text) };
  }
  const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(5000) });
  return { status: response.status, body: await response.json() };
}

async function waitHealthy(origin) {
  for (let attempt = 0; attempt < 45; attempt++) {
    try {
      const health = await readJson(`${origin}/api/health`);
      if (health.status === 200 && health.body.ok === true && health.body.service === "infini-platform-server") return;
    } catch { /* A starting process may not yet have bound its socket. */ }
    await pause(1000);
  }
  throw new Error("API_NOT_HEALTHY");
}

/** Fixed-host, operator-invoked JSON release. Never migrates or restores business data. */
async function applyRelease(args) {
  const approved = validateReleaseArguments(args);
  demand(process.platform === "linux" && process.getuid() === 0, "ROOT_LINUX_REQUIRED");
  const plan = planRelease({ releaseId: approved.releaseId, approvedCommit: approved.commit });
  const runtime = fs.realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
  demand(runtime === plan.releaseDirectory, "EXECUTE_FROM_STAGED_RELEASE");
  const verifyArtifact = () => {
    demand(hash(fs.readFileSync(approved.archive)) === approved.archiveSha256, "ARTIFACT_HASH");
    const approvedManifest = command("tar", ["-xOf", approved.archive, "release-manifest.json"]);
    demand(fs.readFileSync(path.join(runtime, "release-manifest.json"), "utf8") === approvedManifest, "MANIFEST_NOT_FROM_ARCHIVE");
    const manifest = JSON.parse(approvedManifest);
    demand(hash(fs.readFileSync(approved.archive)) === approved.archiveSha256 && manifest.commit === approved.commit, "ARTIFACT_HASH");
    demand(manifest.kind === "infini-json-runtime" && Array.isArray(manifest.files) && manifest.files.length > 10, "ARTIFACT_MANIFEST");
    for (const file of manifest.files) {
      demand(typeof file.path === "string" && !file.path.split("/").some(part => !part || part === "." || part === ".."), "ARTIFACT_PATH");
      const filename = path.join(runtime, file.path), stat = fs.lstatSync(filename);
      demand(stat.isFile() && !stat.isSymbolicLink() && stat.size === file.size
        && hash(fs.readFileSync(filename)) === file.sha256, "ARTIFACT_CONTENT");
    }
    return { verified: true, approvedCommit: approved.commit };
  };
  verifyArtifact();
  demand(!fs.existsSync(flag), "EXISTING_MAINTENANCE");
  demand(!fs.existsSync(plan.backupDirectory), "EXISTING_BACKUP");
  assertBackupParent(path.dirname(plan.backupDirectory));
  const captured = captureRuntimeValues();
  demand(captured.api.cwd === `${plan.oldRuntime}/apps/server` && captured.mqtt.cwd === `${plan.oldRuntime}/apps/mqtt-client`, "INITIAL_TOPOLOGY_REQUIRED");
  const generation = randomBytes(32).toString("hex");
  const overlayValues = { ...captured.values, INFINI_RELEASE_GENERATION: generation };
  const effective = { serverEnv: { ...captured.api.env, ...overlayValues }, gatewayEnv: { ...captured.mqtt.env, ...overlayValues }, serverBaseUrl: "http://127.0.0.1:3100" };
  assertDataRoot(effective.serverEnv, plan.data); assertDataRoot(effective.gatewayEnv, plan.data);
  demand(validateRuntimeConfig(effective).ok, "CONFIG_INVALID");
  demand(!hasActiveSession(JSON.parse(fs.readFileSync(`${plan.data}/db.json`, "utf8"))), "ACTIVE_PLAYBACK_SESSION");
  const stat = fs.statfsSync(plan.data);
  const backupBytes = [plan.oldRuntime, `${plan.data}/media`, `${plan.data}/app-packages`, `${plan.data}/db.json`].reduce((sum, root) => sum + logicalBytes(root), 0);
  demand(Number(stat.bavail) * Number(stat.bsize) > 3 * backupBytes + 512 * 1024 ** 2, "BACKUP_SPACE_REQUIRED");
  const originalNginx = fs.readFileSync(nginxFile, "utf8");
  const initialTmy = (await readFreshHttps("https://114.215.185.184/")).status;
  fs.mkdirSync("/run/infini-release.lock", { mode: 0o700 });
  const operator = `${plan.backupDirectory}-operator`;
  fs.mkdirSync(operator, { mode: 0o700 });
  fs.writeFileSync(`${operator}/nginx.conf`, originalNginx, { flag: "wx", mode: 0o600 });
  const oldNginxHash = hash(originalNginx);
  let fenced = false, stopped = false, configured = false, candidate, interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.once("SIGTERM", interrupt); process.once("SIGINT", interrupt);
  const checkpoint = phase => {
    durableWrite(`${operator}/phase.json`, JSON.stringify({ phase, commit: approved.commit, archiveSha256: approved.archiveSha256, at: new Date().toISOString() }));
    if (interrupted) throw new Error("RELEASE_INTERRUPTED");
  };
  const stoppedProof = () => units.every(unit => command("systemctl", ["show", unit, "--property=MainPID", "--value"]).trim() === "0");
  const host = createProductionHost({ executeLocally: true, gates: {
    assertArtifact: async () => verifyArtifact(),
    assertMaintenance: async () => {
      demand(fenced && fs.existsSync(flag) && stoppedProof(), "WRITERS_NOT_STOPPED");
      await assertMaintenanceReady();
      return { externalWritesBlocked: true, writersQuiesced: true, emqxAuthRoutePreserved: true, tmyUnaffected: true };
    },
    assertOverlay: async () => ({ identitiesPreserved: fs.readFileSync(plan.overlay, "utf8") === encodeEnvironment(overlayValues), rootOwned: fs.statSync(plan.overlay).uid === 0 })
  } });
  async function stopCandidate() {
    if (!candidate) return;
    const child = candidate; candidate = undefined;
    if (child.exitCode === null && child.signalCode === null) {
      const ended = new Promise(resolve => child.once("exit", resolve));
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      await ended; clearTimeout(timer);
    }
  }
  async function startServices() {
    command("systemctl", ["daemon-reload"]);
    command("systemctl", ["start", units[0]]);
    await waitHealthy("http://127.0.0.1:3100");
    command("systemctl", ["start", units[1]]);
  }
  async function proveOldDataCompatible() {
    const latest = fs.readFileSync(`${plan.data}/db.json`, "utf8");
    const directory = `${operator}/rollback-data`;
    fs.mkdirSync(directory, { mode: 0o700 });
    fs.writeFileSync(`${directory}/db.json`, latest, { flag: "wx", mode: 0o600 });
    const log = fs.openSync(`${operator}/rollback-probe.log`, "wx", 0o600);
    candidate = spawn("/usr/bin/node", ["dist/main.js"], { cwd: captured.api.cwd, env: {
      ...effective.serverEnv, HOST: "127.0.0.1", PORT: "13100", INFINI_DATA_ROOT: directory,
      MQTT_URL: "ws://127.0.0.1:1/mqtt", MQTT_WSS_URL: "ws://127.0.0.1:1/mqtt",
      MQTT_CLIENT_HTTP_URL: "http://127.0.0.1:1", MQTT_GATEWAY_URL: "http://127.0.0.1:1", MQTT_CLIENT_FALLBACK_DIRECT: "0"
    }, stdio: ["ignore", log, log] });
    fs.closeSync(log); candidate.on("error", () => {});
    await waitHealthy("http://127.0.0.1:13100");
    await stopCandidate();
    assertRollbackSnapshot(latest, fs.readFileSync(`${directory}/db.json`, "utf8"));
    demand(fs.readFileSync(`${plan.data}/db.json`, "utf8") === latest, "ROLLBACK_LIVE_DATA_CHANGED");
  }
  async function liveProbe() {
    for (let attempt = 0; attempt < 30; attempt++) {
      const api = runningService(`${units[0]}.service`), mqtt = runningService(`${units[1]}.service`);
      const result = await probeRuntime({ serverEnv: { ...api.env, ...captured.values }, gatewayEnv: { ...mqtt.env, ...captured.values }, serverBaseUrl: "http://127.0.0.1:3100" });
      if (result.ok) return result;
      await pause(1000);
    }
    throw new Error("AUTHENTICATED_HEALTH_FAILED");
  }
  try {
    await host.preflight(plan);
    checkpoint("fence-intent");
    durableWrite(flag, "Infini release maintenance\n", 0o644); fenced = true;
    durableWrite(nginxFile, maintenanceConfiguration(originalNginx, generation), 0o644);
    command("nginx", ["-t"]); command("systemctl", ["reload", "nginx"]);
    await assertMaintenanceReady();
    checkpoint("stop-intent");
    stopped = true;
    command("systemctl", ["stop", ...units]);
    demand(stoppedProof(), "WRITERS_NOT_STOPPED");
    const receipt = await host.prepare(plan);
    checkpoint("backup-and-isolated-restore-verified");
    durableWrite(plan.overlay, encodeEnvironment(overlayValues));

    const isolated = `${operator}/candidate-data`;
    fs.mkdirSync(isolated, { mode: 0o700 });
    fs.copyFileSync(`${receipt.rehearsal.restoreDirectory}/payload/database`, `${isolated}/db.json`, fs.constants.COPYFILE_EXCL);
    const log = fs.openSync(`${operator}/candidate.log`, "wx", 0o600);
    candidate = spawn("/usr/bin/node", ["dist/main.js"], { cwd: `${runtime}/apps/server`, env: {
      ...effective.serverEnv, HOST: "127.0.0.1", PORT: "13100", INFINI_DATA_ROOT: isolated,
      MQTT_URL: "ws://127.0.0.1:1/mqtt", MQTT_WSS_URL: "ws://127.0.0.1:1/mqtt",
      MQTT_CLIENT_HTTP_URL: "http://127.0.0.1:1", MQTT_GATEWAY_URL: "http://127.0.0.1:1", MQTT_CLIENT_FALLBACK_DIRECT: "0"
    }, stdio: ["ignore", log, log] });
    fs.closeSync(log);
    candidate.on("error", () => {});
    await waitHealthy("http://127.0.0.1:13100");
    for (const route of ["/api/meta?includeSchedules=0&includeActions=0&includeTemplates=0", "/api/courses/options"]) {
      demand((await readJson(`http://127.0.0.1:13100${route}`, {"X-Infini-Release":generation})).status === 200, "CANDIDATE_READ_FAILED");
    }
    demand((await readJson("http://127.0.0.1:13100/api/meta")).status === 503, "CANDIDATE_STALE_PROXY");
    demand((await readJson("http://127.0.0.1:13100/api/user/list", {"X-Infini-Release":generation})).status === 403, "CANDIDATE_ANONYMOUS_ADMIN");
    const tv = await readJson("http://127.0.0.1:13100/api/tv/daily-checksum", { "X-Infini-Client": "tv-android", "X-Infini-Release":generation });
    demand(tv.status === 200, "CANDIDATE_TV_HEADER");
    await stopCandidate();
    demand(isDeepStrictEqual(JSON.parse(fs.readFileSync(`${isolated}/db.json`, "utf8")),
      JSON.parse(fs.readFileSync(`${receipt.snapshot.snapshotDirectory}/payload/database`, "utf8"))), "CANDIDATE_DATA_REWRITTEN");
    demand(hash(fs.readFileSync(`${plan.data}/db.json`)) === hash(fs.readFileSync(`${receipt.snapshot.snapshotDirectory}/payload/database`)), "LIVE_DATA_CHANGED");
    checkpoint("isolated-candidate-accepted");
    configured = true;
    await host.cutover(plan);
    checkpoint("start-candidate-under-maintenance");
    await startServices();
    const api = runningService(`${units[0]}.service`), mqtt = runningService(`${units[1]}.service`);
    assertDataRoot(api.env, plan.data); assertDataRoot(mqtt.env, plan.data);
    demand(api.cwd === `${runtime}/apps/server` && mqtt.cwd === `${runtime}/apps/mqtt-client`, "WRONG_RUNTIME");
    for (const [env, expected] of [[api.env, effective.serverEnv], [mqtt.env, effective.gatewayEnv]]) {
      for (const key of [...Object.keys(overlayValues), "MQTT_CLIENT_HTTP_TOKEN"]) demand(env[key] === expected[key], "INSTALLED_CONFIG_MISMATCH");
    }
    const health = await liveProbe();
    checkpoint("authenticated-candidate-accepted");
    fs.unlinkSync(flag); fenced = false;
    await waitHealthy("https://114.215.185.184/infini");
    const publicHealth = await readJson("https://114.215.185.184/infini/api/health");
    demand(publicHealth.status === 200 && publicHealth.body.ok === true, "PUBLIC_HEALTH_FAILED");
    const publicTv = await readJson("https://114.215.185.184/infini/api/tv/daily-checksum", {"X-Infini-Client":"tv-android","X-Infini-Release":"untrusted-client-value"});
    demand(publicTv.status === 200, "PUBLIC_PROXY_GENERATION_FAILED");
    demand((await readJson("https://114.215.185.184/infini/api/user/list")).status === 403, "PUBLIC_ADMIN_GUARD_FAILED");
    const tmy = await readFreshHttps("https://114.215.185.184/");
    demand(tmy.status === initialTmy, "SHARED_SITE_CHANGED");
    checkpoint("accepted");
    console.log(JSON.stringify({ released: true, commit: approved.commit, apiPid: api.pid, mqttPid: mqtt.pid, health, backupVerified: receipt.rehearsal.verified, databaseMigrated: false }));
  } catch (error) {
    durableWrite(`${operator}/failure.json`, JSON.stringify({ reason: safeFailure(error), at: new Date().toISOString() }));
    interrupted = false;
    await stopCandidate();
    try {
      if (stopped) {
        durableWrite(flag, "Infini recovery maintenance\n", 0o644); fenced = true;
        command("systemctl", ["stop", ...units]);
        if (configured) {
          const receipt = JSON.parse(fs.readFileSync(`${plan.backupDirectory}/receipt.json`, "utf8"));
          if (["configuring", "configured"].includes(receipt.phase)) await host.rollback(plan);
        }
        await proveOldDataCompatible();
        // Old code cannot reject stale proxy generations. Never restart it until every
        // pre-rollback worker has drained; shared long-lived connections require review.
        await drainBeforeOldRuntime();
        await startServices();
        demand(runningService(`${units[0]}.service`).cwd === captured.api.cwd && runningService(`${units[1]}.service`).cwd === captured.mqtt.cwd, "ROLLBACK_RUNTIME");
        await liveProbe();
      }
      demand(hash(fs.readFileSync(`${operator}/nginx.conf`)) === oldNginxHash, "NGINX_BACKUP_CHANGED");
      durableWrite(nginxFile, originalNginx, 0o644);
      command("nginx", ["-t"]); command("systemctl", ["reload", "nginx"]);
      if (fs.existsSync(flag)) fs.unlinkSync(flag);
      checkpoint("failed-old-runtime-restored-data-retained");
      console.error("Release failed; previous runtime restored. Business data was not restored or overwritten.");
    } catch {
      await stopCandidate();
      let writersStopped = false;
      try { command("systemctl", ["stop", ...units]); writersStopped = stoppedProof(); } catch { /* Report unresolved writers explicitly. */ }
      durableWrite(flag, "Infini recovery requires operator verification\n", 0o644);
      durableWrite(`${operator}/phase.json`, JSON.stringify({ phase: "manual-recovery-required", commit: approved.commit, writersStopped }));
      console.error("Release failed; maintenance retained. Inspect the private release receipt before recovery.");
    }
    process.exitCode = 1;
  } finally {
    await stopCandidate();
    fs.rmdirSync("/run/infini-release.lock");
    process.removeListener("SIGTERM", interrupt); process.removeListener("SIGINT", interrupt);
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { await applyRelease(process.argv.slice(2)); }
  catch (error) { console.error(`Release preflight failed (${safeFailure(error)}); no cutover was attempted.`); process.exitCode = 1; }
}
