import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify, isDeepStrictEqual } from "node:util";
import { INFINI_UNITS, createRecoverySnapshot, rehearseRecovery } from "./release-recovery.mjs";

const exec = promisify(execFile);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const fail = code => { throw new Error(`PRODUCTION_HOST_${code}`); };
const demand = (condition, code) => { if (!condition) fail(code); };
const apps = ["server", "mqtt-client"];
const entries = ["dist/main.js", "src/server.js"];

// Narrow local primitives, not a deployment runner. No stop/start/restart/reload,
// nginx changes, credential extraction, health claims or traffic reopening here.
// Main owns a cross-process deployment lock, space/ownership/ACL preflight, durable
// crash recovery and actual maintenance/health. Quiescence must cover ALL writers,
// not just HTTP 503. Preserve EMQX's direct auth route to 3100; during stopped
// snapshots it need not respond. Main probes actual authentication after startup.
export function planRelease({ releaseId, approvedCommit } = {}) {
  demand(typeof releaseId === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(releaseId), "RELEASE_ID");
  demand(typeof approvedCommit === "string" && /^[a-f0-9]{40}$/.test(approvedCommit), "COMMIT");
  const backupDirectory = `/var/lib/infini/deploy-backups/${releaseId}`;
  const dropIns = INFINI_UNITS.map(unit => `/etc/systemd/system/${unit}.service.d/90-infini-json-release.conf`);
  return { schemaVersion: 1, releaseId, approvedCommit, units: [...INFINI_UNITS],
    oldRuntime: "/srv/infini-platform", releaseDirectory: `/srv/infini-releases/${releaseId}`,
    data: "/var/lib/infini", backupDirectory, overlay: `${backupDirectory}/compat.env`,
    environmentFiles: ["/etc/infini/server.env", "/etc/infini/mqtt-client.env"],
    dropIns, rollbackWrites: [...dropIns] };
}

export function createProductionHost({ fixtureRoot, run, gates, executeLocally = false } = {}) {
  demand(gates && ["assertMaintenance", "assertArtifact", "assertOverlay"].every(key => typeof gates[key] === "function"), "GATES");
  if (fixtureRoot !== undefined) {
    demand(path.isAbsolute(fixtureRoot) && path.resolve(fixtureRoot) === fixtureRoot && fixtureRoot !== "/" && typeof run === "function", "FIXTURE_ROOT");
  } else {
    demand(executeLocally === true && process.platform === "linux" && process.getuid?.() === 0, "LOCAL_ROOT_REQUIRED");
  }
  const local = name => fixtureRoot ? path.join(fixtureRoot, name) : name;
  const command = run || (async (program, args) => (await exec(program, args, { encoding: "utf8", timeout: 15000, maxBuffer: 8 * 1024 * 1024 })).stdout);
  const checkPlan = plan => demand(isDeepStrictEqual(plan, planRelease(plan)), "PLAN");
  async function regular(file) {
    const stat = await fs.lstat(file);
    demand(stat.isFile() && stat.nlink === 1 && await fs.realpath(file) === file, "FILE");
    return stat;
  }
  async function read(file) {
    await regular(file);
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try { return await handle.readFile(); } finally { await handle.close(); }
  }
  async function privateDirectory(directory, create = false) {
    if (create) await fs.mkdir(directory, { mode: 0o700 });
    const stat = await fs.lstat(directory);
    demand(stat.isDirectory() && await fs.realpath(directory) === directory && (stat.mode & 0o777) === 0o700 &&
      (fixtureRoot !== undefined || stat.uid === 0), "PRIVATE_DIRECTORY");
  }
  async function write(file, bytes, exclusive = false, mode = 0o600) {
    const parent = path.dirname(file);
    demand(await fs.realpath(parent) === parent, "PATH");
    const target = exclusive ? file : `${file}.${randomUUID()}.tmp`;
    const handle = await fs.open(target, "wx", mode);
    try { await handle.writeFile(bytes); await handle.chmod(mode); await handle.sync(); } finally { await handle.close(); }
    if (!exclusive) await fs.rename(target, file);
    const directory = await fs.open(parent, "r");
    try { await directory.sync(); } finally { await directory.close(); }
  }
  async function maintenance(phase) {
    const proof = await gates.assertMaintenance({ phase, units: [...INFINI_UNITS] });
    demand(proof?.externalWritesBlocked === true && proof.writersQuiesced === true &&
      proof.emqxAuthRoutePreserved === true && proof.tmyUnaffected === true, "MAINTENANCE");
  }
  async function artifact(plan) {
    const proof = await gates.assertArtifact({ releaseDirectory: plan.releaseDirectory, approvedCommit: plan.approvedCommit });
    demand(proof?.verified === true && proof.approvedCommit === plan.approvedCommit, "ARTIFACT");
  }
  async function state(plan) {
    checkPlan(plan);
    await privateDirectory(local(plan.backupDirectory));
    const result = JSON.parse((await read(local(`${plan.backupDirectory}/receipt.json`))).toString());
    demand(isDeepStrictEqual(result.plan, plan), "RECEIPT");
    return result;
  }
  async function save(plan, receipt) {
    await write(local(`${plan.backupDirectory}/receipt.json`), JSON.stringify(receipt));
  }
  async function inspect(plan, capture = true) {
    const sources = [
      { id: "database", kind: "database", path: local(`${plan.data}/db.json`) },
      { id: "media", kind: "media", path: local(`${plan.data}/media`) },
      { id: "apk", kind: "apk", path: local(`${plan.data}/app-packages`) },
      { id: "runtime", kind: "runtime", path: local(plan.oldRuntime), units: [...INFINI_UNITS] }
    ];
    const configuration = [], runtimePointers = [], configurations = [], nodeBinaries = [];
    for (const [index, unit] of INFINI_UNITS.entries()) {
      const shown = await command("systemctl", ["show", unit, "--no-pager", "--all"]);
      const cat = await command("systemctl", ["cat", unit, "--no-pager"]);
      const properties = new Map(shown.split("\n").filter(line => line.includes("=")).map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
      const fragment = properties.get("FragmentPath"), drops = properties.get("DropInPaths")?.split(" ").filter(Boolean);
      demand([`/etc/systemd/system/${unit}.service`, `/usr/lib/systemd/system/${unit}.service`, `/lib/systemd/system/${unit}.service`].includes(fragment), "UNIT_TOPOLOGY");
      demand(Array.isArray(drops) && drops.every(file => new RegExp(`^/etc/systemd/system/${unit}\\.service\\.d/[a-zA-Z0-9_.-]+\\.conf$`).test(file)), "DROPIN_TOPOLOGY");
      demand(["yes", "no"].some(flag => properties.get("EnvironmentFiles") === `${plan.environmentFiles[index]} (ignore_errors=${flag})`), "ENV_TOPOLOGY");
      const cwd = `${plan.oldRuntime}/apps/${apps[index]}`, entry = `${cwd}/${entries[index]}`;
      demand(properties.get("WorkingDirectory") === cwd, "RUNTIME_TOPOLOGY");
      // Only the observed direct-node form is supported; wrappers/extra arguments need review.
      const start = properties.get("ExecStart") || "";
      const node = /^\{ path=(\/usr\/(?:local\/)?bin\/node) ; argv\[\]=/.exec(start)?.[1];
      demand(node && [entry, entries[index]].some(script => start.startsWith(`{ path=${node} ; argv[]=${node} ${script} ; `)) &&
        (start.match(/\{/g) || []).length === 1 && (start.match(/\}/g) || []).length === 1, "EXEC_TOPOLOGY");
      nodeBinaries.push(node);
      const effective = local(`${plan.backupDirectory}/effective-${index}`);
      if (capture) await write(effective, `${cat}\n# systemctl show\n${shown}`, true);
      const files = [[`unit-${index}`, "systemd", fragment], [`env-${index}`, "environment", plan.environmentFiles[index]],
        ...drops.map((file, drop) => [`drop-${index}-${drop}`, "systemd", file])];
      for (const [id, kind, name] of files) {
        const filename = local(name), stat = await regular(filename);
        demand(fixtureRoot !== undefined || stat.uid === 0, "CONFIG_OWNER");
        sources.push({ id, kind, path: filename, unit });
        configurations.push({ name, id, mode: stat.mode & 0o777, sha256: hash(await read(filename)) });
      }
      sources.push({ id: `effective-${index}`, kind: "effective-systemd", path: effective, unit });
      configuration.push({ unit, fragmentId: `unit-${index}`, effectiveId: `effective-${index}`,
        environmentIds: [`env-${index}`], dropInIds: drops.map((_, drop) => `drop-${index}-${drop}`) });
      runtimePointers.push({ unit, sourceId: "runtime", workingDirectory: local(cwd), entrypoint: local(entry) });
    }
    return { inventory: { schemaVersion: 1, services: [...INFINI_UNITS], sources, configuration, runtimePointers }, configurations, nodeBinaries };
  }
  async function checkOriginal(receipt, excludeOwned = false) {
    for (const file of receipt.configurations) {
      if (excludeOwned && receipt.plan.dropIns.includes(file.name)) continue;
      demand(hash(await read(local(file.name))) === file.sha256, "CONFIG_DRIFT");
    }
  }
  async function reprove(receipt) {
    const restoreDirectory = local(`${receipt.plan.backupDirectory}/verify-${randomUUID()}`);
    const proof = await rehearseRecovery({ ...receipt.snapshot, restoreDirectory });
    return proof;
  }
  const guard = operation => async plan => {
    try { checkPlan(plan); return await operation(plan); }
    catch (error) {
      const code = error.message?.startsWith("PRODUCTION_HOST_") ? error.message.slice(16) : error.message;
      fail(/^[A-Z][A-Z0-9_]+$/.test(code || "") ? code : "OPERATION_FAILED");
    }
  };
  return {
    preflight: guard(async plan => {
      await artifact(plan);
      await privateDirectory(local(path.dirname(plan.backupDirectory)));
      await inspect(plan, false);
      return { validated: true };
    }),
    prepare: guard(async plan => {
      await maintenance("prepare");
      await artifact(plan);
      // Parent must be provisioned by main. Never recursively mkdir through live paths.
      const parent = local(path.dirname(plan.backupDirectory));
      await privateDirectory(parent);
      await privateDirectory(local(plan.backupDirectory), true);
      const captured = await inspect(plan);
      const snapshot = await createRecoverySnapshot({ inventory: captured.inventory, snapshotDirectory: local(`${plan.backupDirectory}/snapshot`) });
      const rehearsal = await rehearseRecovery({ ...snapshot, restoreDirectory: local(`${plan.backupDirectory}/restore`) });
      await maintenance("prepared");
      const receipt = { plan, phase: "prepared", snapshot, rehearsal,
        configurations: captured.configurations, nodeBinaries: captured.nodeBinaries, installed: {} };
      await save(plan, receipt);
      return receipt;
    }),
    cutover: guard(async plan => {
      const receipt = await state(plan);
      demand(receipt.phase === "prepared", "PHASE");
      await maintenance("cutover");
      await artifact(plan);
      await checkOriginal(receipt);
      const overlayStat = await regular(local(plan.overlay));
      demand((overlayStat.mode & 0o777) === 0o600 && (fixtureRoot !== undefined || overlayStat.uid === 0), "OVERLAY");
      const proof = await gates.assertOverlay({ path: plan.overlay, approvedCommit: plan.approvedCommit });
      demand(proof?.identitiesPreserved === true && proof.rootOwned === true, "OVERLAY");
      const restoration = await reprove(receipt);
      await fs.rm(restoration.restoreDirectory, { recursive: true });
      for (const file of plan.dropIns) {
        if (receipt.configurations.some(item => item.name === file)) continue;
        try { await fs.lstat(local(file)); fail("CONFIG_DRIFT"); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
      }
      for (const [index, file] of plan.dropIns.entries()) {
        const cwd = `${plan.releaseDirectory}/apps/${apps[index]}`;
        await regular(local(`${cwd}/${entries[index]}`));
        receipt.installed[file] = `[Service]\nWorkingDirectory=${cwd}\nExecStart=\nExecStart=${receipt.nodeBinaries[index]} ${cwd}/${entries[index]}\nEnvironmentFile=${plan.overlay}\n`;
      }
      receipt.phase = "configuring";
      await maintenance("cutover-write");
      await artifact(plan);
      await checkOriginal(receipt);
      await save(plan, receipt);
      // Intent is durable before either file changes. On interruption main calls rollback.
      for (const file of plan.dropIns) {
        const parent = local(path.dirname(file));
        try { await fs.mkdir(parent, { mode: 0o755 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
        await write(local(file), receipt.installed[file]);
      }
      receipt.phase = "configured";
      await save(plan, receipt);
      return { phase: receipt.phase, activationRequired: true, daemonReloadRequired: true, maintenanceHeld: true };
    }),
    rollback: guard(async plan => {
      const receipt = await state(plan);
      demand(["configuring", "configured"].includes(receipt.phase), "PHASE");
      await maintenance("rollback");
      await checkOriginal(receipt, true);
      const restoration = await reprove(receipt);
      try {
        await maintenance("rollback-write");
        await checkOriginal(receipt, true);
        // Revalidate BOTH owned destinations before restoring either. Never touch env/data/runtime.
        for (const file of plan.dropIns) {
          let current;
          try { current = await read(local(file)); } catch (error) { if (error.code !== "ENOENT") throw error; }
          const original = receipt.configurations.find(item => item.name === file);
          demand(current === undefined ? !original : current.toString() === receipt.installed[file] ||
            (original && hash(current) === original.sha256), "CONFIG_DRIFT");
        }
        for (const file of plan.dropIns) {
          const original = receipt.configurations.find(item => item.name === file);
          if (original) await write(local(file), await read(path.join(restoration.restoreDirectory, "payload", original.id)), false, original.mode);
          else await fs.rm(local(file), { force: true });
        }
        receipt.phase = "rolled-back";
        await save(plan, receipt);
        return { phase: receipt.phase, daemonReloadRequired: true, maintenanceHeld: true, oldRuntime: plan.oldRuntime };
      } finally { await fs.rm(restoration.restoreDirectory, { recursive: true }); }
    })
  };
}
