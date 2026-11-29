import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

export const INFINI_UNITS = Object.freeze(["infini-platform", "infini-mqtt-client"]);
const kinds = new Set(["database", "media", "apk", "environment", "systemd", "effective-systemd", "runtime"]);
const configKinds = new Set(["environment", "systemd", "effective-systemd", "runtime"]);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const within = (child, parent) => child === parent || child.startsWith(parent + path.sep);
const overlap = (a, b) => within(a, b) || within(b, a);
const absolute = value => typeof value === "string" && path.isAbsolute(value) && path.resolve(value) === value && value !== path.parse(value).root && !value.includes("\0");
const idPattern = /^[a-z][a-z0-9-]{0,79}$/;

function fail(code) { throw Object.assign(new Error(code), { code }); }
function demand(condition, code) { if (!condition) fail(code); }

// No shell, systemctl, network or production adapter is provided by this module.
// Main integration must discover ALL fragments/drop-ins/EnvironmentFiles and effective
// systemctl cat/show output, approve Infini-exclusive roots, check free space, and bind
// preflight/artifact evidence to this inventory. Snapshot paths contain secrets: never log
// them or publish them as CI artifacts. ACL/xattr/SELinux and original UID/GID restoration
// need a reviewed privileged adapter; isolated rehearsal verifies bytes, links and modes.
export function validateRecoveryInventory(input) {
  const code = "RECOVERY_INVENTORY";
  demand(input?.schemaVersion === 1 && isDeepStrictEqual(input.services, [...INFINI_UNITS]), code);
  demand(Array.isArray(input.sources) && input.sources.length > 0 && input.sources.length <= 1000, code);
  demand(Array.isArray(input.configuration) && input.configuration.length === 2 && Array.isArray(input.runtimePointers) && input.runtimePointers.length === 2, code);
  const ids = new Map();
  for (const source of input.sources) {
    demand(source && idPattern.test(source.id) && !ids.has(source.id) && kinds.has(source.kind) && absolute(source.path), code);
    if (source.kind === "runtime" && source.units !== undefined) {
      demand(source.unit === undefined && Array.isArray(source.units) && source.units.length > 0 &&
        new Set(source.units).size === source.units.length && source.units.every(unit => INFINI_UNITS.includes(unit)), code);
    } else {
      demand(configKinds.has(source.kind) ? INFINI_UNITS.includes(source.unit) : source.unit === undefined, code);
    }
    demand(![...ids.values()].some(other => overlap(other.path, source.path)), code);
    ids.set(source.id, source);
  }
  demand(input.sources.filter(s => s.kind === "database").length === 1, code);
  for (const kind of ["media", "apk"]) demand(input.sources.some(s => s.kind === kind), code);
  const used = new Set();
  function reference(id, kind, unit) {
    const source = ids.get(id);
    const ownerMatches = source?.unit === unit || (kind === "runtime" && source?.units?.includes(unit));
    demand(source?.kind === kind && ownerMatches && (kind === "runtime" || !used.has(id)), code);
    used.add(id);
    return source;
  }
  for (const unit of INFINI_UNITS) {
    const configurations = input.configuration.filter(item => item.unit === unit);
    const pointers = input.runtimePointers.filter(item => item.unit === unit);
    demand(configurations.length === 1 && pointers.length === 1, code);
    const config = configurations[0], pointer = pointers[0];
    reference(config.fragmentId, "systemd", unit);
    reference(config.effectiveId, "effective-systemd", unit);
    demand(Array.isArray(config.dropInIds) && Array.isArray(config.environmentIds) && config.environmentIds.length > 0, code);
    config.dropInIds.forEach(id => reference(id, "systemd", unit));
    config.environmentIds.forEach(id => reference(id, "environment", unit));
    const runtime = reference(pointer.sourceId, "runtime", unit);
    demand(absolute(pointer.workingDirectory) && within(pointer.workingDirectory, runtime.path), code);
    demand(absolute(pointer.entrypoint) && within(pointer.entrypoint, runtime.path), code);
  }
  demand(input.sources.every(s => !configKinds.has(s.kind) || used.has(s.id)), code);
  return structuredClone(input);
}

async function canonical(filename, code) {
  demand(absolute(filename) && await fs.realpath(filename) === filename, code);
}

async function destination(directory, forbidden) {
  demand(absolute(directory) && !forbidden.some(source => overlap(directory, source)), "RECOVERY_DESTINATION");
  await canonical(path.dirname(directory), "RECOVERY_DESTINATION");
  try { await fs.lstat(directory); } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  fail("RECOVERY_DESTINATION");
}

async function fileDigest(filename, output) {
  const source = await fs.open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
  let target;
  try {
    const before = await source.stat({ bigint: true });
    demand(before.isFile(), "RECOVERY_UNSAFE_SOURCE");
    if (output) target = await fs.open(output, "wx", 0o600);
    const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024);
    let size = 0;
    for (;;) {
      const { bytesRead } = await source.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      const chunk = buffer.subarray(0, bytesRead);
      hash.update(chunk);
      if (target) await target.writeFile(chunk);
      size += bytesRead;
    }
    const after = await source.stat({ bigint: true });
    demand(before.dev === after.dev && before.ino === after.ino && before.nlink === after.nlink && before.size === after.size && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs && BigInt(size) === after.size, "RECOVERY_SOURCE_CHANGED");
    if (target) await target.sync();
    return { size, sha256: hash.digest("hex") };
  } finally {
    await target?.close();
    await source.close();
  }
}

async function walk(root, relative, boundary, entries, allowSourceHardlinks = false) {
  demand(entries.length < 200000, "RECOVERY_INVENTORY_LIMIT");
  const stat = await fs.lstat(root);
  const entry = { path: relative, mode: stat.mode & 0o777, uid: stat.uid, gid: stat.gid };
  if (stat.isSymbolicLink()) {
    const link = await fs.readlink(root);
    demand(!path.isAbsolute(link) && !link.includes("\0") && within(path.resolve(path.dirname(root), link), boundary), "RECOVERY_UNSAFE_SOURCE");
    demand(within(await fs.realpath(root), boundary), "RECOVERY_UNSAFE_SOURCE");
    entries.push({ ...entry, type: "symlink", link });
  } else if (stat.isDirectory()) {
    entries.push({ ...entry, type: "directory" });
    for (const name of (await fs.readdir(root)).sort()) {
      demand(!name.includes("\\") && !name.includes("\0"), "RECOVERY_UNSAFE_SOURCE");
      await walk(path.join(root, name), `${relative}/${name}`, boundary, entries, allowSourceHardlinks);
    }
  } else {
    demand(stat.isFile() && (allowSourceHardlinks || stat.nlink === 1) && (stat.mode & 0o7000) === 0, "RECOVERY_UNSAFE_SOURCE");
    entries.push({ ...entry, type: "file", ...await fileDigest(root) });
  }
}

async function scanSources(inventory) {
  const entries = [];
  for (const source of inventory.sources) {
    await canonical(source.path, "RECOVERY_UNSAFE_SOURCE");
    const stat = await fs.lstat(source.path);
    const directory = ["media", "apk", "runtime"].includes(source.kind);
    demand(directory ? stat.isDirectory() : stat.isFile(), "RECOVERY_UNSAFE_SOURCE");
    await walk(source.path, `payload/${source.id}`, source.path, entries, true);
  }
  for (const pointer of inventory.runtimePointers) {
    demand((await fs.stat(pointer.workingDirectory)).isDirectory() && (await fs.stat(pointer.entrypoint)).isFile(), "RECOVERY_INVENTORY");
  }
  return entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

async function syncDirectory(directory) {
  const handle = await fs.open(directory, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

async function copyEntries(entries, sourceFor, destinationRoot, restoreModes = false) {
  for (const entry of entries.filter(e => e.type === "directory")) {
    await fs.mkdir(path.join(destinationRoot, entry.path), { mode: 0o700 });
  }
  for (const entry of entries.filter(e => e.type === "file")) {
    const copied = await fileDigest(sourceFor(entry), path.join(destinationRoot, entry.path));
    demand(copied.size === entry.size && copied.sha256 === entry.sha256, "RECOVERY_SOURCE_CHANGED");
    if (restoreModes) await fs.chmod(path.join(destinationRoot, entry.path), entry.mode);
  }
  for (const entry of entries.filter(e => e.type === "symlink")) {
    demand(await fs.readlink(sourceFor(entry)) === entry.link, "RECOVERY_SOURCE_CHANGED");
    await fs.symlink(entry.link, path.join(destinationRoot, entry.path));
  }
  for (const entry of entries.filter(e => e.type === "directory").reverse()) {
    await syncDirectory(path.join(destinationRoot, entry.path));
    if (restoreModes) await fs.chmod(path.join(destinationRoot, entry.path), entry.mode);
  }
  await syncDirectory(path.join(destinationRoot, "payload"));
}

export async function createRecoverySnapshot({ inventory: input, snapshotDirectory }) {
  let created = false;
  try {
    const inventory = validateRecoveryInventory(input);
    await destination(snapshotDirectory, inventory.sources.map(s => s.path));
    const entries = await scanSources(inventory);
    await fs.mkdir(snapshotDirectory, { mode: 0o700 });
    created = true;
    await fs.mkdir(path.join(snapshotDirectory, "payload"), { mode: 0o700 });
    const roots = new Map(inventory.sources.map(s => [s.id, s.path]));
    await copyEntries(entries, entry => {
      const [, id, ...parts] = entry.path.split("/");
      return path.join(roots.get(id), ...parts);
    }, snapshotDirectory);
    demand(isDeepStrictEqual(entries, await scanSources(inventory)), "RECOVERY_SOURCE_CHANGED");
    const manifest = { schemaVersion: 1, purpose: "infini-recovery", inventory, entries };
    const bytes = JSON.stringify(manifest);
    const handle = await fs.open(path.join(snapshotDirectory, "manifest.json"), "wx", 0o600);
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    await syncDirectory(snapshotDirectory);
    await syncDirectory(path.dirname(snapshotDirectory));
    return { snapshotDirectory, manifestSha256: sha256(bytes), files: entries.filter(e => e.type === "file").length,
      bytes: entries.reduce((sum, e) => sum + (e.size || 0), 0) };
  } catch (error) {
    if (created) await fs.rm(snapshotDirectory, { recursive: true, force: true });
    fail(error.code?.startsWith("RECOVERY_") ? error.code : "RECOVERY_SNAPSHOT_FAILED");
  }
}

async function verifiedManifest(snapshotDirectory, expectedHash) {
  try {
    demand(/^[a-f0-9]{64}$/.test(expectedHash), "RECOVERY_INTEGRITY");
    await canonical(snapshotDirectory, "RECOVERY_INTEGRITY");
    const file = path.join(snapshotDirectory, "manifest.json");
    const digest = await fileDigest(file);
    demand(digest.size <= 64 * 1024 * 1024 && digest.sha256 === expectedHash, "RECOVERY_INTEGRITY");
    const bytes = await fs.readFile(file);
    demand(sha256(bytes) === expectedHash, "RECOVERY_INTEGRITY");
    const manifest = JSON.parse(bytes);
    demand(manifest.schemaVersion === 1 && manifest.purpose === "infini-recovery", "RECOVERY_INTEGRITY");
    validateRecoveryInventory(manifest.inventory);
    demand(Array.isArray(manifest.entries) && manifest.entries.length <= 200000, "RECOVERY_INTEGRITY");
    const seen = new Set();
    for (const entry of manifest.entries) {
      demand(typeof entry.path === "string" && entry.path.startsWith("payload/") && !entry.path.includes("\\") && !entry.path.includes("\0") && !seen.has(entry.path), "RECOVERY_INTEGRITY");
      demand(entry.path.split("/").every(part => part && part !== "." && part !== ".."), "RECOVERY_INTEGRITY");
      demand(["file", "directory", "symlink"].includes(entry.type) && Number.isInteger(entry.mode) && entry.mode >= 0 && entry.mode <= 0o777, "RECOVERY_INTEGRITY");
      if (entry.type === "file") demand(Number.isSafeInteger(entry.size) && entry.size >= 0 && /^[a-f0-9]{64}$/.test(entry.sha256), "RECOVERY_INTEGRITY");
      seen.add(entry.path);
    }
    await verifyPayload(snapshotDirectory, manifest.entries, false);
    return manifest;
  } catch { fail("RECOVERY_INTEGRITY"); }
}

async function verifyPayload(directory, expected, modes) {
  const actual = [], payload = path.join(directory, "payload");
  await canonical(payload, "RECOVERY_INTEGRITY");
  for (const name of (await fs.readdir(payload)).sort()) await walk(path.join(payload, name), `payload/${name}`, path.join(payload, name), actual);
  const project = entry => ({ path: entry.path, type: entry.type, size: entry.size, sha256: entry.sha256, link: entry.link,
    ...(modes && entry.type !== "symlink" ? { mode: entry.mode } : {}) });
  const sort = entries => entries.map(project).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  demand(isDeepStrictEqual(sort(actual), sort(expected)), "RECOVERY_INTEGRITY");
}

export async function rehearseRecovery({ snapshotDirectory, manifestSha256, restoreDirectory }) {
  let created = false;
  try {
    const manifest = await verifiedManifest(snapshotDirectory, manifestSha256);
    await destination(restoreDirectory, [snapshotDirectory, ...manifest.inventory.sources.map(s => s.path)]);
    await fs.mkdir(restoreDirectory, { mode: 0o700 });
    created = true;
    await fs.mkdir(path.join(restoreDirectory, "payload"), { mode: 0o700 });
    await copyEntries(manifest.entries, entry => path.join(snapshotDirectory, entry.path), restoreDirectory, true);
    await verifyPayload(restoreDirectory, manifest.entries, true);
    await syncDirectory(restoreDirectory);
    return { verified: true, productionEligible: false, manifestSha256, restoreDirectory };
  } catch (error) {
    if (created) await fs.rm(restoreDirectory, { recursive: true, force: true });
    fail(error.code === "RECOVERY_DESTINATION" ? error.code : "RECOVERY_INTEGRITY");
  }
}

export const RECOVERY_HOST_METHODS = Object.freeze(["acquireLock", "releaseLock", "assertRuntimePreflight", "assertApprovedArtifact", "enableMaintenance",
  "verifyMaintenance", "quiesceServices", "verifyWriteQuiescence", "captureInventory", "switchCandidate", "startIsolatedCandidate",
  "stopIsolatedCandidate", "assertIsolatedCandidateStopped", "activateProduction", "verifyCandidate",
  "prepareProtectedOverlay", "assertProtectedOverlay",
  "assertRollbackDataCompatible", "restoreConfigurationAndRuntime", "verifyRollback", "checkpoint"]);

// Injected host contract, NOT a production adapter. Assertions throw on any unavailable
// evidence. Maintenance must fence HTTP writes/uploads AND MQTT/control/background writers,
// drain in-flight work, affect only Infini, survive process death and remain until released.
// EMQX's HTTP authentication callback on 3100 must remain reachable throughout. Quiesce
// means all business writers are stopped, NOT that the authentication listener is killed.
// Main owns the Infini-only external routing barrier and auth-only service continuity.
// checkpoint must durably record phase transitions; main must add signal/crash recovery.
// switchCandidate is owned by the artifact module; preflight/health by runtime-preflight.
// startIsolatedCandidate uses ONLY rehearsal data and loopback !=3100, never production
// state or control publishers. External routes remain isolated without affecting TMY.
// switchCandidate installs configuration while production writers remain quiescent.
// activateProduction is the sole write-reopen boundary AFTER isolated acceptance; it
// starts only Infini and verifies authenticated readiness. A partial activation failure
// re-fences/quiesces Infini and preserves accepted writes. Rollback leaves writers fenced.
// prepareProtectedOverlay delegates to preserve-runtime-config.mjs ONLY after backup:
// return {path} in the private release backup parent. assertProtectedOverlay must prove
// root ownership, original Basic/MQTT identity preservation and systemd EnvironmentFile
// semantics. This module checks location/modes but does not extract or print credentials.
export async function runRecoveryTransaction({ host, snapshotDirectory, restoreDirectory }) {
  demand(host && RECOVERY_HOST_METHODS.every(name => typeof host[name] === "function"), "RECOVERY_HOST_CONTRACT");
  const units = () => ({ units: [...INFINI_UNITS] });
  let locked = false, maintenanceAttempted = false, fenced = false, switchAttempted = false, candidateAttempted = false;
  let inventory, snapshot, result, failure, overlay;
  async function fence() {
    fenced = false;
    const state = await host.verifyMaintenance(units());
    demand(state?.scope === "infini-only" && state.writesBlocked === true && state.inFlightDrained === true && state.controlPublishersFenced === true && state.emqxAuthReachable === true, "RECOVERY_MAINTENANCE");
    fenced = true;
  }
  async function stopped() {
    const state = await host.verifyWriteQuiescence(units());
    demand(state?.writersStopped === true && state.emqxAuthReachable === true && isDeepStrictEqual(state.units, [...INFINI_UNITS]), "RECOVERY_QUIESCENCE");
  }
  function healthy(state) {
    demand(state?.http === true && state.mqttConnected === true && state.mqttAuthenticated === true, "RECOVERY_HEALTH");
  }
  async function liveUnchanged() {
    const manifest = await verifiedManifest(snapshot.snapshotDirectory, snapshot.manifestSha256);
    demand(isDeepStrictEqual(manifest.entries, await scanSources(inventory)), "RECOVERY_SOURCE_CHANGED");
  }
  try {
    await host.acquireLock({ scope: "infini-release" });
    locked = true;
    await host.assertRuntimePreflight(units());
    await host.assertApprovedArtifact(units());
    await host.checkpoint({ phase: "maintenance-intent" });
    maintenanceAttempted = true;
    await host.enableMaintenance(units());
    await fence();
    await host.quiesceServices(units());
    await stopped();
    inventory = validateRecoveryInventory(await host.captureInventory(units()));
    snapshot = await createRecoverySnapshot({ inventory, snapshotDirectory });
    const rehearsal = await rehearseRecovery({ ...snapshot, restoreDirectory });
    await host.checkpoint({ phase: "recovery-verified", manifestSha256: snapshot.manifestSha256 });
    const prepared = await host.prepareProtectedOverlay({ ...units(), snapshot, rehearsal });
    demand(absolute(prepared?.path) && path.dirname(prepared.path) === path.dirname(snapshotDirectory) &&
      ![snapshotDirectory, restoreDirectory, ...inventory.sources.map(s => s.path)].some(root => overlap(prepared.path, root)), "RECOVERY_OVERLAY");
    await canonical(prepared.path, "RECOVERY_OVERLAY");
    demand((await fs.stat(prepared.path)).isFile() && ((await fs.stat(prepared.path)).mode & 0o777) === 0o600 &&
      ((await fs.stat(path.dirname(prepared.path))).mode & 0o777) === 0o700, "RECOVERY_OVERLAY");
    overlay = { path: prepared.path };
    await host.assertProtectedOverlay({ ...units(), overlay });
    await liveUnchanged();
    await fence();
    await stopped();
    await host.checkpoint({ phase: "isolated-candidate-intent" });
    candidateAttempted = true;
    await host.startIsolatedCandidate({ ...units(), restoreDirectory, productionPort: 3100, rehearsal, overlay });
    const candidate = await host.verifyCandidate(units());
    healthy(candidate);
    demand(candidate.writesIsolated === true && candidate.isolatedData === true && candidate.loopbackOnly === true &&
      candidate.productionWritesBlocked === true && candidate.emqxAuthReachable === true && candidate.routingIsolated === true &&
      Number.isInteger(candidate.candidatePort) && candidate.candidatePort > 1023 && candidate.candidatePort <= 65535 &&
      candidate.candidatePort !== 3100, "RECOVERY_CANDIDATE_ISOLATION");
    await host.stopIsolatedCandidate(units());
    await host.assertIsolatedCandidateStopped(units());
    candidateAttempted = false;
    await fence();
    await stopped();
    await liveUnchanged();
    await host.assertApprovedArtifact(units());
    await host.checkpoint({ phase: "switch-intent", manifestSha256: snapshot.manifestSha256 });
    switchAttempted = true;
    await host.assertProtectedOverlay({ ...units(), overlay });
    await host.switchCandidate({ ...units(), rehearsal, overlay });
    await host.assertRuntimePreflight(units());
    await fence();
    await stopped();
    await host.checkpoint({ phase: "accepted-write-reopen-intent" });
    healthy(await host.activateProduction(units()));
    await host.checkpoint({ phase: "accepted" });
    result = { status: "accepted", snapshot, rehearsal };
  } catch {
    const recovery = { rolledBack: false, maintenance: maintenanceAttempted ? "unknown" : "unchanged", manualIntervention: maintenanceAttempted };
    if (maintenanceAttempted) {
      try {
        fenced = false;
        await host.enableMaintenance(units());
        await fence();
        recovery.maintenance = "enabled";
        await host.quiesceServices(units());
        await stopped();
        if (candidateAttempted) {
          await host.stopIsolatedCandidate(units());
          await host.assertIsolatedCandidateStopped(units());
        }
        if (switchAttempted) {
          const manifest = await verifiedManifest(snapshot.snapshotDirectory, snapshot.manifestSha256);
          const database = inventory.sources.find(s => s.kind === "database").path;
          const current = await fileDigest(database);
          await host.assertRollbackDataCompatible({ ...units(), database, runtimePointers: inventory.runtimePointers });
          // Deliberately exclude database/media/APK: rollback keeps current business writes.
          const sources = manifest.inventory.sources.filter(s => configKinds.has(s.kind)).map(source => ({ ...source,
            snapshotPath: path.join(snapshot.snapshotDirectory, "payload", source.id) }));
          await host.checkpoint({ phase: "rollback-config-intent" });
          await host.restoreConfigurationAndRuntime({ ...units(), sources,
            configuration: manifest.inventory.configuration, runtimePointers: manifest.inventory.runtimePointers });
          demand(isDeepStrictEqual(current, await fileDigest(database)), "RECOVERY_ROLLBACK_DATA_CHANGED");
        }
        const rolledBack = await host.verifyRollback(units());
        demand(rolledBack?.configuration === true && rolledBack.runtime === true &&
          rolledBack.currentDataCompatible === true && rolledBack.writersStopped === true, "RECOVERY_ROLLBACK_FAILED");
        await stopped();
        await fence();
        await host.checkpoint({ phase: "rolled-back-maintenance-held" });
        recovery.rolledBack = true;
        // Restored old configuration is not permission to reopen traffic automatically.
        recovery.manualIntervention = true;
      } catch {
        // No data restoration and no reopening after failed or uncertain rollback.
        if (fenced) recovery.maintenance = "enabled";
      }
    }
    failure = Object.assign(new Error("RECOVERY_TRANSACTION_FAILED"), { code: "RECOVERY_TRANSACTION_FAILED", recovery });
  } finally {
    if (locked) {
      try { await host.releaseLock({ scope: "infini-release" }); }
      catch { failure ||= Object.assign(new Error("RECOVERY_LOCK_RELEASE_FAILED"), { code: "RECOVERY_LOCK_RELEASE_FAILED" }); }
    }
  }
  if (failure) throw failure;
  return result;
}
