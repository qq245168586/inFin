import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  INFINI_UNITS, createRecoverySnapshot, rehearseRecovery, runRecoveryTransaction
} from "./release-recovery.mjs";

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "infini-recovery-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const live = path.join(root, "live");
  await fs.mkdir(live);
  const sources = [];
  async function file(id, kind, text, unit) {
    const target = path.join(live, id);
    await fs.writeFile(target, text, { mode: 0o600 });
    sources.push({ id, kind, path: target, ...(unit ? { unit } : {}) });
    return id;
  }
  async function directory(id, kind, unit) {
    const target = path.join(live, id);
    await fs.mkdir(target);
    sources.push({ id, kind, path: target, ...(unit ? { unit } : {}) });
    return target;
  }
  await file("database", "database", '{"writes":0}');
  const media = await directory("media", "media");
  await fs.mkdir(path.join(media, "empty"));
  await fs.writeFile(path.join(media, "movie.mp4"), Buffer.from([0, 1, 2, 255]));
  const apk = await directory("apk", "apk");
  await fs.writeFile(path.join(apk, "tv.apk"), "fixture-apk-bytes");
  const configuration = [], runtimePointers = [];
  for (const [index, unit] of INFINI_UNITS.entries()) {
    const fragmentId = await file(`unit-${index}`, "systemd", "[Service]\nExecStart=fixture\n", unit);
    const dropInId = await file(`dropin-${index}`, "systemd", "[Service]\nRestart=always\n", unit);
    const effectiveId = await file(`effective-${index}`, "effective-systemd", "Fixture merged unit and full show output\n", unit);
    const environmentId = await file(`env-${index}`, "environment", "TEST_SECRET=fixture-only-value\n", unit);
    const runtime = await directory(`runtime-${index}`, "runtime", unit);
    await fs.writeFile(path.join(runtime, "main.js"), "// retained fixture runtime\n");
    configuration.push({ unit, fragmentId, dropInIds: [dropInId], effectiveId, environmentIds: [environmentId] });
    runtimePointers.push({ unit, sourceId: `runtime-${index}`, workingDirectory: runtime,
      entrypoint: path.join(runtime, "main.js") });
  }
  return { root, live, database: path.join(live, "database"), inventory: {
    schemaVersion: 1, services: [...INFINI_UNITS], sources, configuration, runtimePointers
  }, snapshotDirectory: path.join(root, "snapshot"), restoreDirectory: path.join(root, "restore") };
}

test("snapshot contains actual JSON/media/APK/config/runtime bytes and restores only into isolation", async t => {
  const f = await fixture(t);
  const snapshot = await createRecoverySnapshot(f);
  const manifest = JSON.parse(await fs.readFile(path.join(f.snapshotDirectory, "manifest.json"), "utf8"));
  assert.equal(manifest.inventory.runtimePointers.length, 2);
  assert.equal(await fs.readFile(path.join(f.snapshotDirectory, "payload/env-0"), "utf8"), "TEST_SECRET=fixture-only-value\n");
  assert.deepEqual(await fs.readFile(path.join(f.snapshotDirectory, "payload/media/movie.mp4")), Buffer.from([0, 1, 2, 255]));
  assert.equal((await fs.stat(f.snapshotDirectory)).mode & 0o777, 0o700);
  assert.equal((await fs.stat(path.join(f.snapshotDirectory, "manifest.json"))).mode & 0o777, 0o600);
  const result = await rehearseRecovery({ ...f, manifestSha256: snapshot.manifestSha256 });
  assert.equal(result.verified, true);
  assert.equal(result.productionEligible, false);
  assert.equal(await fs.readFile(path.join(f.restoreDirectory, "payload/database"), "utf8"), '{"writes":0}');
  assert.equal(await fs.readFile(path.join(f.restoreDirectory, "payload/runtime-1/main.js"), "utf8"), "// retained fixture runtime\n");
  assert.ok((await fs.stat(path.join(f.restoreDirectory, "payload/media/empty"))).isDirectory());
  assert.equal(await fs.readFile(f.database, "utf8"), '{"writes":0}');
});

test("pnpm source hardlinks become independent snapshot bytes; snapshot hardlinks remain forbidden", async t => {
  const f = await fixture(t);
  const source = path.join(f.live, "runtime-0", "main.js");
  await fs.link(source, path.join(f.live, "runtime-0", "duplicate.js"));
  await fs.link(source, path.join(f.root, "outside-store.js"));
  const snapshot = await createRecoverySnapshot(f);
  const a = path.join(f.snapshotDirectory, "payload/runtime-0/main.js");
  const b = path.join(f.snapshotDirectory, "payload/runtime-0/duplicate.js");
  assert.equal((await fs.stat(a)).nlink, 1);
  assert.equal((await fs.stat(b)).nlink, 1);
  assert.notEqual((await fs.stat(a)).ino, (await fs.stat(b)).ino);
  await rehearseRecovery({ ...f, manifestSha256: snapshot.manifestSha256 });
  const restored = path.join(f.restoreDirectory, "payload/runtime-0/main.js");
  assert.equal((await fs.stat(restored)).nlink, 1);
  await fs.writeFile(restored, "changed isolated copy");
  assert.equal(await fs.readFile(a, "utf8"), await fs.readFile(source, "utf8"));
  await fs.unlink(b); await fs.link(a, b);
  await assert.rejects(rehearseRecovery({ ...f, restoreDirectory:path.join(f.root,"restore-again"), manifestSha256:snapshot.manifestSha256 }), /RECOVERY_INTEGRITY/);
});

test("snapshot requires both Infini units, complete config mappings and retained runtime roots", async t => {
  const f = await fixture(t);
  for (const change of [
    x => { x.services.push("tmy"); },
    x => { x.configuration[0].environmentIds = []; },
    x => { x.configuration[0].effectiveId = "missing"; },
    x => { x.runtimePointers[0].workingDirectory = f.root; },
    x => { x.sources[0].id = "../escape"; },
    x => { x.sources.push({ ...x.sources[0], id: "duplicate-database" }); }
  ]) {
    const inventory = structuredClone(f.inventory);
    change(inventory);
    await assert.rejects(createRecoverySnapshot({ ...f, inventory }), /RECOVERY_INVENTORY/);
    await assert.rejects(fs.stat(f.snapshotDirectory), { code: "ENOENT" });
  }
});

test("refuses destinations in live sources, existing paths and escaped symlink payloads", async t => {
  const f = await fixture(t);
  await assert.rejects(createRecoverySnapshot({ ...f, snapshotDirectory: path.join(f.live, "media", "backup") }), /RECOVERY_DESTINATION/);
  await fs.symlink(f.database, path.join(f.live, "media", "leak"));
  await assert.rejects(createRecoverySnapshot(f), /RECOVERY_UNSAFE_SOURCE/);
  await assert.rejects(fs.stat(f.snapshotDirectory), { code: "ENOENT" });
  await fs.unlink(path.join(f.live, "media", "leak"));
  const snapshot = await createRecoverySnapshot(f);
  await assert.rejects(createRecoverySnapshot(f), /RECOVERY_DESTINATION/);
  await assert.rejects(rehearseRecovery({ ...f, restoreDirectory: f.live, manifestSha256: snapshot.manifestSha256 }), /RECOVERY_DESTINATION/);
  await assert.rejects(rehearseRecovery({ ...f, restoreDirectory: path.join(f.live, "media", "restore"), manifestSha256: snapshot.manifestSha256 }), /RECOVERY_DESTINATION/);
});

test("contained runtime symlinks survive while symlink source roots are rejected", async t => {
  const f = await fixture(t);
  await fs.symlink("main.js", path.join(f.live, "runtime-0", "entry.js"));
  const snapshot = await createRecoverySnapshot(f);
  await rehearseRecovery({ ...f, manifestSha256: snapshot.manifestSha256 });
  assert.equal(await fs.readlink(path.join(f.restoreDirectory, "payload/runtime-0/entry.js")), "main.js");
  const link = path.join(f.root, "linked-media");
  await fs.symlink(path.join(f.live, "media"), link);
  f.inventory.sources.find(s => s.kind === "media").path = link;
  await assert.rejects(createRecoverySnapshot({ ...f, snapshotDirectory: path.join(f.root, "other") }), /RECOVERY_UNSAFE_SOURCE/);
});

test("corruption, unexpected files and manifest tampering prevent a restore", async t => {
  for (const mutate of [
    async dir => fs.writeFile(path.join(dir, "payload/apk/tv.apk"), "corrupt"),
    async dir => fs.writeFile(path.join(dir, "payload/extra"), "extra"),
    async dir => fs.appendFile(path.join(dir, "manifest.json"), " "),
    async dir => { await fs.unlink(path.join(dir, "payload/database")); await fs.symlink("/etc/passwd", path.join(dir, "payload/database")); }
  ]) {
    const f = await fixture(t);
    const snapshot = await createRecoverySnapshot(f);
    await mutate(f.snapshotDirectory);
    await assert.rejects(rehearseRecovery({ ...f, manifestSha256: snapshot.manifestSha256 }), /RECOVERY_INTEGRITY/);
    await assert.rejects(fs.stat(f.restoreDirectory), { code: "ENOENT" });
  }
});

function mockHost(f, failures = {}) {
  const calls = [];
  const host = {};
  for (const name of ["acquireLock", "releaseLock", "assertRuntimePreflight", "assertApprovedArtifact",
    "enableMaintenance", "verifyMaintenance", "quiesceServices", "verifyWriteQuiescence", "captureInventory",
    "startIsolatedCandidate", "stopIsolatedCandidate", "assertIsolatedCandidateStopped", "activateProduction",
    "prepareProtectedOverlay", "assertProtectedOverlay",
    "switchCandidate", "startServices", "verifyCandidate", "assertRollbackDataCompatible",
    "restoreConfigurationAndRuntime", "verifyRollback", "disableMaintenance", "checkpoint"]) {
    host[name] = async arg => {
      calls.push([name, arg]);
      if (failures[name]) return failures[name](arg, calls);
      if (name === "prepareProtectedOverlay") {
        const overlay = path.join(f.root, "compat.env");
        await fs.writeFile(overlay, "FIXTURE_ONLY=value\n", { flag: "wx", mode: 0o600 });
        return { path: overlay };
      }
      if (name === "captureInventory") return structuredClone(f.inventory);
      if (name === "verifyMaintenance") return { scope: "infini-only", writesBlocked: true, inFlightDrained: true, controlPublishersFenced: true, emqxAuthReachable: true };
      if (name === "verifyWriteQuiescence") return { units: [...INFINI_UNITS], writersStopped: true, emqxAuthReachable: true };
      if (name === "verifyCandidate" || name === "activateProduction") return {
        http: true, mqttConnected: true, mqttAuthenticated: true, writesIsolated: true,
        isolatedData: true, loopbackOnly: true, candidatePort: 43100, productionWritesBlocked: true, emqxAuthReachable: true, routingIsolated: true
      };
      if (name === "verifyRollback") return { configuration: true, runtime: true, currentDataCompatible: true, writersStopped: true };
    };
  }
  return { host, calls };
}

test("transaction validates isolated candidate before promotion, leaving nginx and TMY untouched", async t => {
  const f = await fixture(t);
  const { host, calls } = mockHost(f);
  const result = await runRecoveryTransaction({ ...f, host });
  assert.equal(result.status, "accepted");
  const names = calls.map(([name]) => name);
  assert.ok(names.indexOf("assertRuntimePreflight") < names.indexOf("enableMaintenance"));
  assert.ok(names.indexOf("verifyWriteQuiescence") < names.indexOf("captureInventory"));
  const switchCall = calls.find(([name]) => name === "switchCandidate")[1];
  assert.equal(switchCall.rehearsal.verified, true);
  assert.ok(names.indexOf("verifyCandidate") < names.indexOf("switchCandidate"));
  assert.ok(names.indexOf("assertIsolatedCandidateStopped") < names.indexOf("switchCandidate"));
  assert.ok(names.indexOf("switchCandidate") < names.indexOf("activateProduction"));
  const candidate = calls.find(([name]) => name === "startIsolatedCandidate")[1];
  assert.equal(candidate.restoreDirectory, f.restoreDirectory);
  assert.equal(candidate.productionPort, 3100);
  assert.equal(candidate.overlay.path, path.join(f.root, "compat.env"));
  assert.ok(names.indexOf("prepareProtectedOverlay") > names.indexOf("captureInventory"));
  assert.equal(names.at(-1), "releaseLock");
  for (const [name, args] of calls.filter(([name]) => ["enableMaintenance", "quiesceServices", "startIsolatedCandidate", "activateProduction"].includes(name))) {
    assert.deepEqual(args.units, [...INFINI_UNITS], name);
  }
});

test("failed candidate rolls back binaries/config, retains new JSON and keeps maintenance closed", async t => {
  const f = await fixture(t);
  const { host, calls } = mockHost(f, {
    switchCandidate: async () => fs.writeFile(f.database, '{"writes":1}'),
    activateProduction: async () => ({ http: true, mqttConnected: false, mqttAuthenticated: false })
  });
  await assert.rejects(runRecoveryTransaction({ ...f, host }), error => {
    assert.equal(error.code, "RECOVERY_TRANSACTION_FAILED");
    assert.equal(error.recovery.rolledBack, true);
    assert.equal(error.recovery.maintenance, "enabled");
    return true;
  });
  assert.equal(await fs.readFile(f.database, "utf8"), '{"writes":1}');
  const rollback = calls.find(([name]) => name === "restoreConfigurationAndRuntime")[1];
  assert.ok(rollback.sources.every(s => ["systemd", "effective-systemd", "environment", "runtime"].includes(s.kind)));
  assert.ok(!JSON.stringify(rollback).includes('"kind":"database"'));
  assert.equal(calls.some(([name]) => name === "startServices" || name === "disableMaintenance"), false);
});

test("preflight failure never stops services; failed maintenance proof never permits switching", async t => {
  for (const failures of [
    { assertRuntimePreflight: async () => { throw new Error("fixture-private-value"); } },
    { verifyMaintenance: async () => ({ scope: "all-services", writesBlocked: false }) }
  ]) {
    const f = await fixture(t);
    const { host, calls } = mockHost(f, failures);
    await assert.rejects(runRecoveryTransaction({ ...f, host }), error => {
      assert.ok(!String(error).includes("fixture-private-value"));
      return true;
    });
    assert.equal(calls.some(([name]) => name === "switchCandidate"), false);
    assert.equal(calls.some(([name]) => name === "quiesceServices"), false);
  }
});

test("rollback failure or incompatible current data leaves writes fenced and reports intervention", async t => {
  for (const failure of ["restoreConfigurationAndRuntime", "assertRollbackDataCompatible", "verifyRollback"]) {
    const f = await fixture(t);
    const { host, calls } = mockHost(f, {
      activateProduction: async () => { throw new Error("fixture activation failed"); },
      [failure]: async () => { throw new Error("fixture rollback failed"); }
    });
    await assert.rejects(runRecoveryTransaction({ ...f, host }), error => {
      assert.equal(error.recovery.manualIntervention, true);
      assert.equal(error.recovery.rolledBack, false);
      return true;
    });
    assert.equal(calls.some(([name]) => name === "disableMaintenance"), false);
  }
});

test("an adapter that overwrites live JSON during rollback is rejected before old services start", async t => {
  const f = await fixture(t);
  const { host, calls } = mockHost(f, {
    switchCandidate: async () => fs.writeFile(f.database, '{"writes":2}'),
    activateProduction: async () => { throw new Error("activation failed"); },
    restoreConfigurationAndRuntime: async () => fs.writeFile(f.database, '{"writes":0}')
  });
  await assert.rejects(runRecoveryTransaction({ ...f, host }), error => error.recovery.manualIntervention === true);
  const index = calls.findIndex(([name]) => name === "restoreConfigurationAndRuntime");
  assert.equal(calls.slice(index + 1).some(([name]) => name === "startServices"), false);
});

test("candidate must prove isolated data, loopback port, write isolation and reachable EMQX authentication", async t => {
  for (const invalid of [{ isolatedData: false }, { loopbackOnly: false }, { candidatePort: 3100 },
    { productionWritesBlocked: false }, { routingIsolated: false }, { emqxAuthReachable: false }, { mqttAuthenticated: false }]) {
    const f = await fixture(t);
    const { host, calls } = mockHost(f, { verifyCandidate: async () => ({ http: true, mqttConnected: true,
      mqttAuthenticated: true, writesIsolated: true, isolatedData: true, loopbackOnly: true,
      candidatePort: 43100, productionWritesBlocked: true, emqxAuthReachable: true, routingIsolated: true, ...invalid }) });
    await assert.rejects(runRecoveryTransaction({ ...f, host }));
    assert.equal(calls.some(([name]) => name === "switchCandidate" || name === "activateProduction"), false);
    assert.equal(calls.some(([name]) => name === "startServices"), false);
  }
});

test("shared retained monorepo runtime is snapshotted once for both Infini units", async t => {
  const f = await fixture(t);
  const shared = f.inventory.sources.find(s => s.id === "runtime-0");
  delete shared.unit;
  shared.units = [...INFINI_UNITS];
  f.inventory.sources = f.inventory.sources.filter(s => s.id !== "runtime-1");
  f.inventory.runtimePointers[1] = { ...f.inventory.runtimePointers[0], unit: INFINI_UNITS[1] };
  const snapshot = await createRecoverySnapshot(f);
  const result = await rehearseRecovery({ ...f, manifestSha256: snapshot.manifestSha256 });
  assert.equal(result.verified, true);
});

test("a copied media tree and its restore have identical inventory, modes and content", async t => {
  const f = await fixture(t);
  const movie = path.join(f.live, "media", "movie.mp4");
  await fs.chmod(movie, 0o640);
  const snapshot = await createRecoverySnapshot(f);
  await rehearseRecovery({ ...f, manifestSha256: snapshot.manifestSha256 });
  const restored = path.join(f.restoreDirectory, "payload/media/movie.mp4");
  assert.equal((await fs.stat(restored)).mode & 0o777, 0o640);
  assert.deepEqual(await fs.readFile(restored), await fs.readFile(movie));
  await assert.rejects(rehearseRecovery({ ...f, manifestSha256: snapshot.manifestSha256 }), /RECOVERY_DESTINATION/);
});

test("protected overlay is prepared after recovery proof and never rewrites the old environment", async t => {
  const f = await fixture(t);
  const original = await fs.readFile(path.join(f.live, "env-0"));
  const { host, calls } = mockHost(f, { prepareProtectedOverlay: async args => {
    assert.equal(args.rehearsal.verified, true);
    assert.deepEqual(await fs.readFile(path.join(f.snapshotDirectory, "payload/env-0")), original);
    assert.deepEqual(await fs.readFile(path.join(f.restoreDirectory, "payload/env-0")), original);
    const target = path.join(f.root, "compat.env");
    await fs.writeFile(target, "FIXTURE_ONLY=value\n", { mode: 0o600 });
    return { path: target };
  } });
  await runRecoveryTransaction({ ...f, host });
  assert.deepEqual(await fs.readFile(path.join(f.live, "env-0")), original);
  assert.ok(calls.some(([name]) => name === "assertProtectedOverlay"));
});

test("unsafe overlays and any live-source mutation during isolated acceptance prevent promotion", async t => {
  for (const variant of ["public-overlay", "old-environment", "live-json"]) {
    const f = await fixture(t);
    const failures = variant === "live-json" ? {
      startIsolatedCandidate: async () => fs.writeFile(f.database, '{"unexpected-write":true}')
    } : {
      prepareProtectedOverlay: async () => {
        if (variant === "old-environment") return { path: path.join(f.live, "env-0") };
        const target = path.join(f.root, "compat.env");
        await fs.writeFile(target, "FIXTURE_ONLY=value\n", { mode: 0o644 });
        return { path: target };
      }
    };
    const { host, calls } = mockHost(f, failures);
    await assert.rejects(runRecoveryTransaction({ ...f, host }));
    assert.equal(calls.some(([name]) => name === "switchCandidate" || name === "activateProduction"), false);
  }
});
