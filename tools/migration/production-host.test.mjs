import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { planRelease, createProductionHost } from "./production-host.mjs";

const commit = "a".repeat(40);
const units = ["infini-platform", "infini-mqtt-client"];
async function fixture(t, overrides = {}, topology = {}) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "infini-production-host-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const resolve = name => path.join(root, name);
  async function put(name, bytes, mode = 0o600) {
    await fs.mkdir(path.dirname(resolve(name)), { recursive: true, mode: 0o700 });
    await fs.writeFile(resolve(name), bytes, { mode });
  }
  const plan = planRelease({ releaseId: "test-release", approvedCommit: commit });
  await fs.mkdir(resolve("/var/lib/infini/deploy-backups"), { recursive: true, mode: 0o700 });
  await put("/var/lib/infini/db.json", '{"writes":0}\n');
  await put("/var/lib/infini/media/example.mp4", Buffer.from([0, 1, 255]));
  await put("/var/lib/infini/app-packages/example.apk", Buffer.from([80, 75, 0, 255]));
  for (const [index, unit] of units.entries()) {
    const app = index === 0 ? "server" : "mqtt-client";
    const entry = index === 0 ? "dist/main.js" : "src/server.js";
    await put(`/etc/infini/${app}.env`, "FIXTURE_ONLY=unchanged\n");
    await put(`/etc/systemd/system/${unit}.service`, `[Service]\nUser=infini\n# original ${unit}\n`);
    await put(`/etc/systemd/system/${unit}.service.d/10-original.conf`, "[Service]\nRestart=always\n");
    if (topology.existingDropIn) await put(plan.dropIns[index], "[Service]\n# old release pointer\n", 0o640);
    await put(`/srv/infini-platform/apps/${app}/${entry}`, "// old runtime\n");
    await put(`${plan.releaseDirectory}/apps/${app}/${entry}`, "// approved candidate\n");
  }
  const calls = [];
  const run = async (program, args) => {
    calls.push([program, args]);
    assert.equal(program, "systemctl");
    if (args[0] === "daemon-reload") return "";
    const unit = args[1];
    assert.ok(units.includes(unit));
    const app = unit === units[0] ? "server" : "mqtt-client";
    const entry = app === "server" ? "dist/main.js" : "src/server.js";
    if (args[0] === "cat") return "# full effective unit\n[Service]\nUser=infini\n";
    assert.equal(args[0], "show");
    const index = units.indexOf(unit);
    const dropIns = topology.noDropIns ? (args.includes("--all") ? "DropInPaths=\n" : "")
      : `DropInPaths=/etc/systemd/system/${unit}.service.d/10-original.conf${topology.existingDropIn ? " " + plan.dropIns[index] : ""}\n`;
    return `FragmentPath=/etc/systemd/system/${unit}.service\n${dropIns}EnvironmentFiles=/etc/infini/${app}.env (ignore_errors=${topology.optionalEnv ? "yes" : "no"})\nWorkingDirectory=/srv/infini-platform/apps/${app}\nExecStart={ path=/usr/bin/node ; argv[]=/usr/bin/node ${topology.relativeEntry ? entry : `/srv/infini-platform/apps/${app}/${entry}`} ; ignore_errors=no ; }\n`;
  };
  const events = [];
  const gates = {
    assertMaintenance: async ({ phase }) => { events.push(phase); return { externalWritesBlocked: true, writersQuiesced: true, emqxAuthRoutePreserved: true, tmyUnaffected: true }; },
    assertArtifact: async () => ({ approvedCommit: commit, verified: true }),
    assertOverlay: async () => ({ identitiesPreserved: true, rootOwned: true })
  };
  const host = createProductionHost({ fixtureRoot: root, run, gates: { ...gates, ...overrides } });
  return { root, resolve, put, plan, host, calls, events };
}

test("plan fixes topology and keeps old runtime, credentials and data out of cutover/rollback writes", () => {
  const plan = planRelease({ releaseId: "r1", approvedCommit: commit });
  assert.equal(plan.oldRuntime, "/srv/infini-platform");
  assert.equal(plan.releaseDirectory, "/srv/infini-releases/r1");
  assert.deepEqual(plan.units, units);
  assert.equal(plan.overlay, "/var/lib/infini/deploy-backups/r1/compat.env");
  assert.deepEqual(plan.rollbackWrites, plan.dropIns);
  assert.ok(plan.dropIns.every(file => file.startsWith("/etc/systemd/system/infini-")));
  for (const releaseId of ["../oops", "r1\nrestart", "", "a/b"]) assert.throws(() => planRelease({ releaseId, approvedCommit: commit }));
  assert.throws(() => planRelease({ releaseId: "r1", approvedCommit: "main" }));
});

test("prepare copies full data/env/systemd/runtime and proves isolated restoration before overlay exists", async t => {
  const f = await fixture(t);
  const receipt = await f.host.prepare(f.plan);
  assert.equal(receipt.phase, "prepared");
  assert.equal(receipt.rehearsal.verified, true);
  const restored = path.join(receipt.rehearsal.restoreDirectory, "payload");
  assert.deepEqual(await fs.readFile(path.join(restored, "apk/example.apk")), Buffer.from([80, 75, 0, 255]));
  assert.equal(await fs.readFile(path.join(restored, "env-0"), "utf8"), "FIXTURE_ONLY=unchanged\n");
  assert.equal(await fs.readFile(path.join(restored, "runtime/apps/server/dist/main.js"), "utf8"), "// old runtime\n");
  assert.equal(await fs.readFile(path.join(restored, "unit-0"), "utf8"), "[Service]\nUser=infini\n# original infini-platform\n");
  await assert.rejects(fs.stat(f.resolve(f.plan.overlay)), { code: "ENOENT" });
  assert.equal(f.calls.some(([, args]) => args.includes("restart") || args.includes("stop")), false);
  assert.equal((await fs.stat(f.resolve(f.plan.backupDirectory))).mode & 0o777, 0o700);
  await assert.rejects(f.host.prepare(f.plan));
});

test("cutover changes only owned drop-ins; rollback preserves current JSON/media/APK and old env", async t => {
  const f = await fixture(t);
  await f.host.prepare(f.plan);
  await f.put(f.plan.overlay, "FIXTURE_ONLY=unchanged\n");
  const applied = await f.host.cutover(f.plan);
  assert.equal(applied.phase, "configured");
  assert.equal(applied.activationRequired, true);
  for (const dropIn of f.plan.dropIns) {
    const text = await fs.readFile(f.resolve(dropIn), "utf8");
    assert.ok(text.includes(`EnvironmentFile=${f.plan.overlay}`));
    assert.ok(text.includes(f.plan.releaseDirectory));
  }
  await f.put("/var/lib/infini/db.json", '{"writes":99}\n');
  await f.put("/var/lib/infini/media/new.mp4", "new media");
  await f.put("/var/lib/infini/app-packages/new.apk", "new apk");
  const rollback = await f.host.rollback(f.plan);
  assert.equal(rollback.maintenanceHeld, true);
  for (const dropIn of f.plan.dropIns) await assert.rejects(fs.stat(f.resolve(dropIn)), { code: "ENOENT" });
  assert.equal(await fs.readFile(f.resolve("/var/lib/infini/db.json"), "utf8"), '{"writes":99}\n');
  assert.equal(await fs.readFile(f.resolve("/var/lib/infini/media/new.mp4"), "utf8"), "new media");
  assert.equal(await fs.readFile(f.resolve("/var/lib/infini/app-packages/new.apk"), "utf8"), "new apk");
  assert.equal(await fs.readFile(f.resolve("/etc/infini/server.env"), "utf8"), "FIXTURE_ONLY=unchanged\n");
  assert.equal(await fs.readFile(f.resolve("/srv/infini-platform/apps/server/dist/main.js"), "utf8"), "// old runtime\n");
  assert.equal(f.calls.some(([, args]) => args[0] === "daemon-reload"), false);
});

test("maintenance/auth route and final artifact gates fail closed before backup or config mutation", async t => {
  for (const override of [
    { assertMaintenance: async () => ({ externalWritesBlocked: true, writersQuiesced: true, emqxAuthRoutePreserved: false, tmyUnaffected: true }) },
    { assertArtifact: async () => ({ approvedCommit: "b".repeat(40), verified: true }) }
  ]) {
    const f = await fixture(t, override);
    await assert.rejects(f.host.prepare(f.plan), /PRODUCTION_HOST_/);
    await assert.rejects(fs.stat(f.resolve(f.plan.backupDirectory)), { code: "ENOENT" });
  }
  assert.throws(() => createProductionHost({}), /PRODUCTION_HOST_/);
});

test("observed optional env files and relative node entrypoints are equivalent to required/absolute forms", async t => {
  const f = await fixture(t, {}, { optionalEnv: true, relativeEntry: true });
  assert.equal((await f.host.prepare(f.plan)).phase, "prepared");
  await f.put(f.plan.overlay, "FIXTURE_ONLY=unchanged\n");
  await f.host.cutover(f.plan);
  const text = await fs.readFile(f.resolve(f.plan.dropIns[0]), "utf8");
  assert.ok(text.includes(`ExecStart=/usr/bin/node ${f.plan.releaseDirectory}/apps/server/dist/main.js`));
});

test("units without drop-ins are inspected read-only before downtime", async t => {
  const f = await fixture(t, {}, {noDropIns:true, optionalEnv:true, relativeEntry:true});
  assert.deepEqual(await f.host.preflight(f.plan), {validated:true});
  await assert.rejects(fs.stat(f.resolve(f.plan.backupDirectory)), {code:"ENOENT"});
  assert.deepEqual(f.events, []);
  const receipt = await f.host.prepare(f.plan);
  assert.equal(receipt.phase, "prepared");
  assert.ok(f.calls.filter(([,args])=>args[0]==="show").every(([,args])=>args.includes("--all")));
});

test("rollback restores a previous owned drop-in byte-for-byte with its original mode", async t => {
  const f = await fixture(t, {}, { existingDropIn: true });
  await f.host.prepare(f.plan);
  await f.put(f.plan.overlay, "FIXTURE_ONLY=unchanged\n");
  await f.host.cutover(f.plan);
  await f.host.rollback(f.plan);
  for (const file of f.plan.dropIns) {
    assert.equal(await fs.readFile(f.resolve(file), "utf8"), "[Service]\n# old release pointer\n");
    assert.equal((await fs.stat(f.resolve(file))).mode & 0o777, 0o640);
  }
});

test("uninventoried owned drop-in or changed base configuration blocks cutover", async t => {
  for (const file of ["/etc/infini/server.env", "/etc/systemd/system/infini-platform.service.d/90-infini-json-release.conf"]) {
    const f = await fixture(t);
    await f.host.prepare(f.plan);
    await f.put(f.plan.overlay, "FIXTURE_ONLY=unchanged\n");
    await f.put(file, "changed after backup\n");
    await assert.rejects(f.host.cutover(f.plan), /PRODUCTION_HOST_CONFIG_DRIFT/);
    assert.equal(await fs.readFile(f.resolve(file), "utf8"), "changed after backup\n");
    await assert.rejects(fs.stat(f.resolve(f.plan.dropIns[1])), { code: "ENOENT" });
  }
});

test("snapshot corruption blocks rollback and never writes over live business data", async t => {
  const f = await fixture(t);
  const receipt = await f.host.prepare(f.plan);
  await f.put(f.plan.overlay, "FIXTURE_ONLY=unchanged\n");
  await f.host.cutover(f.plan);
  await fs.writeFile(path.join(receipt.snapshot.snapshotDirectory, "payload/env-0"), "corrupted");
  await assert.rejects(f.host.rollback(f.plan), /PRODUCTION_HOST_/);
  assert.equal(await fs.readFile(f.resolve("/var/lib/infini/db.json"), "utf8"), '{"writes":0}\n');
  assert.ok((await fs.readFile(f.resolve(f.plan.dropIns[0]), "utf8")).includes(f.plan.releaseDirectory));
});
