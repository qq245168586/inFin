import { createReadStream } from 'node:fs';
import { readFile, realpath, mkdir, writeFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectSchemas, digest, DOMAINS, OWNERS } from './schema-manifest.mjs';
import { templates, PORTS } from './templates.mjs';
import { verifyArtifact } from '../release-artifact.mjs';
import { validateCiRun, validateReceipt, normalizeReport } from './reports.mjs';

export const GATES = ['postgres-regressions', 'owner-e2e', 'migration-readback', 'backup-restore', 'host-preflight', 'publisher-authority', 'write-state'];
const MODES = ['prepare', 'open-writes', 'rollback-before-writes', 'recover-pg'];
const fail = message => { throw new Error(message); };
const check = (condition, message) => { if (!condition) fail(message); };
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exact = (value, expected) => Array.isArray(value) && value.length === expected.length && new Set(value).size === value.length && expected.every(item => value.includes(item));
const object = value => value && typeof value === 'object' && !Array.isArray(value);

async function boundedJson(file) {
  check((await stat(file)).size <= 1024 * 1024, 'JSON evidence exceeds size bound');
  return JSON.parse(await readFile(file, 'utf8'));
}
async function contained(root, name) {
  check(typeof name === 'string' && name.length > 0 && !path.isAbsolute(name) && !name.split(/[\\/]/).includes('..'), 'Evidence file must be relative');
  const base = await realpath(root), target = await realpath(path.resolve(base, name));
  check(target.startsWith(base + path.sep) && (await stat(target)).isFile(), 'Evidence file escapes bundle');
  return target;
}
export async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function readReceipt(root, kind, approved, sourceFiles, binding, now) {
  const receipt = await boundedJson(await contained(root, `${kind}.json`));
  check(receipt.kind === kind, 'Report receipt kind mismatch');
  validateReceipt(receipt, approved, sourceFiles);
  for (const [field, value] of Object.entries(binding)) check(receipt[field] === value, `Binding mismatch ${kind}.${field}`);
  const file = await contained(root, receipt.report.path);
  check(await hashFile(file) === receipt.report.sha256, `Report hash mismatch: ${kind}`);
  const created = Date.parse(receipt.createdAt);
  check(Number.isFinite(created) && created <= now && now - created <= (kind === 'write-state' ? 60_000 : 24 * 3600_000), `Stale report: ${kind}`);
  const raw = await boundedJson(file);
  if (kind === 'host-preflight') {
    check(raw.execution?.targetId === receipt.execution.targetId && raw.execution.hostnameSha256 === receipt.execution.hostnameSha256
      && raw.policySha256 === receipt.execution.policySha256 && raw.producer?.sha256 === receipt.producer.sha256, 'Native host execution/receipt mismatch');
    const observed = Date.parse(raw.createdAt);
    check(Number.isFinite(observed) && observed <= created && observed <= now && now - observed <= 15 * 60_000, 'Stale native host observation');
  }
  return normalizeReport(kind, raw);
}

export async function validate({ evidenceDir, repo, mode, approved, now = Date.now() }) {
  check(MODES.includes(mode), 'Unknown deployment/recovery mode');
  const manifest = await boundedJson(await contained(evidenceDir, 'manifest.json'));
  check(manifest.version === 1 && /^[a-f0-9]{40}$/.test(manifest.commit), 'Final full commit required');
  check(approved && manifest.commit === approved.commit && manifest.artifact?.sha256 === approved.archiveSha256, 'Independent approved commit/archive hash required');
  check(sha(manifest.artifact?.sha256) && sha(manifest.sourceSnapshotSha256), 'Artifact/source hashes required');
  check(manifest.sourceHashEncoding === 'JSON.stringify(parsedSnapshot)', 'Explicit migration source hash encoding required');
  const topology = manifest.topology;
  check(topology?.kind === 'five-databases' && /^[A-Za-z0-9._-]{1,80}$/.test(topology.targetId), 'Explicit five-database target required');
  check(['local', 'oss'].includes(topology.assetStorage), 'Explicit asset storage mode required');
  check(/^infini-[a-z0-9-]+\.service$/.test(topology.legacyApiUnit) && !['infini-publisher.service', 'infini-gateway.service'].includes(topology.legacyApiUnit), 'Explicit legacy API unit required');
  check(topology.apiInclude === '/etc/nginx/snippets/infini-api-selected.conf', 'Reviewed API include slot required');
  check(sha(topology.legacyJsonSha256) && sha(topology.legacyApiSha256), 'Frozen legacy JSON/config hashes required');
  check(/\.(tgz|tar.gz)$/.test(manifest.artifact.path), 'Expected reviewed runtime archive');
  const artifact = await contained(evidenceDir, manifest.artifact.path);
  check(await hashFile(artifact) === manifest.artifact.sha256, 'Artifact hash mismatch');
  // Reuse the existing Git-object + archive/source/provenance verifier. Never run
  // the legacy JSON apply script embedded in its code-only runtime package.
  const verified = verifyArtifact({ repo, archive: artifact, expectedCommit: approved.commit, expectedSha256: approved.archiveSha256 });
  for (const entry of ['service-runtime/main.js', 'compat-gateway/main.js', 'coach-control/publisher-main.js']) {
    check(verified.provenance.files.some(file => file.path === `apps/server/dist/services/${entry}`), `Artifact lacks PG entrypoint: ${entry}`);
  }
  const ciPath = await contained(evidenceDir, manifest.ciRun.path);
  check(await hashFile(ciPath) === manifest.ciRun.sha256, 'CI run JSON hash mismatch');
  validateCiRun(await boundedJson(ciPath), approved);
  const legacyApi = await contained(evidenceDir, manifest.legacyApiPath);
  check(await hashFile(legacyApi) === topology.legacyApiSha256, 'Legacy API include hash mismatch');
  const schemas = await collectSchemas(repo), rendered = await templates();
  const templateSha256 = digest(JSON.stringify(rendered));
  const binding = { commit: manifest.commit, artifactSha256: manifest.artifact.sha256,
    sourceSnapshotSha256: manifest.sourceSnapshotSha256, sourceHashEncoding: manifest.sourceHashEncoding, schemaSha256: schemas.sha256,
    templateSha256, topologySha256: digest(JSON.stringify(topology)) };
  const gates = {};
  for (const kind of GATES) gates[kind] = await readReceipt(evidenceDir, kind, approved, verified.provenance.sourceFiles, binding, now);
  check(gates['host-preflight'].targetId === topology.targetId, 'Host capability report target differs from approved topology');
  validateSafety(gates, manifest, mode);
  const archives = [];
  for (const archive of gates['backup-restore'].archives) {
    const file = await contained(evidenceDir, archive.path);
    check(await hashFile(file) === archive.sha256, 'Backup archive hash mismatch');
    archives.push({ owner: archive.owner, path: file, sha256: archive.sha256 });
  }
  return { manifest, binding, schemas, rendered, artifact, legacyApi, archives, gates };
}

export function validateSafety(gates, manifest, mode) {
  check(MODES.includes(mode), 'Unknown deployment/recovery mode');
  for (const gate of GATES) check(object(gates[gate]), `Missing report gate: ${gate}`);
  const topology = manifest.topology;
  const migrated = gates['migration-readback'];
  check(migrated.topology === topology.kind && exact(migrated.domains, DOMAINS) && migrated.fullSource === true
    && migrated.fieldReadback === true && migrated.resourceReadback === true && migrated.referenceClaims === true
    && migrated.remainingGates?.length === 0 && Array.isArray(migrated.remainingGates), 'Migration/readback/reference gates incomplete');
  check(migrated.sourceSha256 === manifest.sourceSnapshotSha256 && migrated.sourceHashEncoding === manifest.sourceHashEncoding, 'Migration source mismatch');
  check(migrated.productionEligible === true && migrated.sourceProvenanceAuthenticated === true, 'Formal source provenance/production authorization incomplete');
  const restored = gates['backup-restore'];
  check(exact(restored.domains, DOMAINS) && restored.restored === true && restored.isolated === true
    && restored.fieldReadback === true && restored.resourceReadback === true && restored.consistentCut === true
    && restored.encryptionKeysAvailable === true && restored.compatibleArtifact === true, 'Actual backup restore evidence required');
  check(Array.isArray(restored.archives) && exact(restored.archives.map(item => item.owner), DOMAINS), 'Five backup archives required');
  for (const archive of restored.archives) {
    check(sha(archive.sha256) && archive.path.endsWith('.dump'), 'Backup archive hash/format required');
  }
  const preflight = gates['host-preflight'];
  check(preflight.capabilityPreflight !== true, 'Host capability preflight is not runtime/TLS/WSS/role/cutover acceptance; remaining host gates required');
  for (const field of ['tls443', 'wss443', 'mediaInternal', 'staticApps', 'roleIsolation', 'nginxTest', 'envValidated', 'candidateReady',
    'mediaRange', 'mediaHead', 'publicInternalDenied', 'wssUpgrade101', 'mediaAliasMatchesAssetRoot']) {
    check(preflight[field] === true, `Host preflight missing: ${field}`);
  }
  check(sha(preflight.preservedNginxSha256), 'Preserved TLS/WSS/static/media config digest required');
  const ffmpeg = preflight.ffmpeg;
  check(object(ffmpeg?.os) && ['id', 'versionId', 'prettyName'].every(field => typeof ffmpeg.os[field] === 'string' && ffmpeg.os[field].trim())
    && sha(ffmpeg.binarySha256) && ['dev-fd', 'fd'].includes(ffmpeg.localInput)
    && ffmpeg.tailMoovSeek === true && ffmpeg.faststart === true && ffmpeg.guardedLocalRead === true
    && Array.isArray(ffmpeg.protocols) && ffmpeg.protocols.includes(ffmpeg.localInput === 'fd' ? 'fd' : 'file'), 'Actual OS and seekable FFmpeg capability proof required');
  if (topology.assetStorage === 'oss') check(ffmpeg.httpsSource === true && ffmpeg.tlsPeerVerified === true
    && ['https', 'tls', 'tcp'].every(protocol => ffmpeg.protocols.includes(protocol)), 'OSS FFmpeg HTTPS/TLS capability proof required');
  const authority = gates['publisher-authority'];
  check(authority.brokerAclVerified === true && authority.oldPublishersFenced === true && authority.oldConnectionsRevoked === true
    && authority.oldPublishDenied === true && authority.newPublishVerified === true && authority.credentialCustodyVerified === true,
  'Broker ACL exclusive publish/deny/custody evidence required');
  const state = gates['write-state'];
  check(typeof state.everOpened === 'boolean' && state.admissionClosed === true && state.drained === true
    && typeof state.writeWatermark === 'string' && state.writeWatermark.length > 0, 'Closed/drained write state report required');
  if (mode === 'prepare') {
    check(state.everOpened === false, 'Initial release cannot overwrite an already writable PG deployment');
    check(authority.authority === 'new-publisher-only', 'Exclusive new publisher ACL required');
  } else if (mode === 'open-writes') {
    check(state.everOpened === true && state.initialOpenPending === true && state.openingCommit === manifest.commit,
      'Persist irreversible opened marker for this commit BEFORE starting publisher or admitting writes');
    check(authority.authority === 'new-publisher-only', 'Exclusive new publisher ACL required');
  } else {
    check(authority.authority === 'none' && authority.publisherStopped === true, 'All publishers must be stopped and fenced for recovery');
  }
  if (mode === 'rollback-before-writes') {
    check(state.everOpened === false && restored.legacyJsonRestorable === true && restored.legacyJsonSha256 === topology.legacyJsonSha256,
      'Old JSON rollback forbidden after opening PG writes or without frozen JSON restore proof');
  }
  if (mode === 'recover-pg') {
    check(restored.writeWatermark === state.writeWatermark, 'Restore must include all acknowledged writes through the drained watermark');
  }
}

/** Returns argv/data only. Archive verification uses the existing local read-only Git/tar inspector; no deployment execution. */
export async function plan(options) {
  return buildPlan(await validate(options), options.mode);
}
export function buildPlan(checked, mode) {
  const { manifest, artifact, legacyApi, archives } = checked;
  const release = `/opt/infini/releases/${manifest.commit}`;
  const review = `${release}/deployment`;
  const units = [...OWNERS.map(owner => `infini-owner@${owner}.service`), 'infini-gateway.service'];
  const commands = [], actions = [];
  const command = (phase, ...argv) => commands.push({ phase, argv });
  if (mode === 'prepare') {
    command('stage', 'install', '-d', '-m', '0755', release);
    command('stage', 'tar', '--extract', '--gzip', '--no-same-owner', '--no-same-permissions', '--file', artifact, '--directory', release);
    command('stage', 'pnpm', '--dir', `${release}/apps/server`, 'install', '--frozen-lockfile', '--prod');
    actions.push('Verify archive paths and installed tree against CI inventory; do not overwrite an existing release directory.',
      `Materialize the returned templates into ${review}; provision OS users, root:root 0600 real env files and ACLs separately.`,
      'Only use an already-reviewed initial cutover: no active PG writer may depend on /opt/infini/current.',
      'Review/apply explicit schema manifest and import outside service startup; this plan never runs DDL.');
    command('stage', 'ln', '-sfn', release, '/opt/infini/current');
    for (const name of ['infini-owner@.service', 'infini-gateway.service', 'infini-publisher.service']) {
      command('stage', 'install', '-m', '0644', `${review}/systemd/${name}`, `/etc/systemd/system/${name}`);
    }
    for (const owner of ['asset', 'ops']) {
      command('stage', 'install', '-d', `/etc/systemd/system/infini-owner@${owner}.service.d`);
      command('stage', 'install', '-m', '0644', `${review}/systemd/${owner}-paths.conf`, `/etc/systemd/system/infini-owner@${owner}.service.d/paths.conf`);
    }
    command('stage', 'systemctl', 'daemon-reload');
    command('candidate-only', 'systemctl', 'start', ...units);
    actions.push('Keep public API admission fenced; run actual owner readiness and candidate HTTP checks before requesting fresh open-writes evidence.');
  } else if (mode === 'open-writes') {
    command('fence-old', 'systemctl', 'stop', manifest.topology.legacyApiUnit);
    command('publisher', 'systemctl', 'start', 'infini-publisher.service');
    command('publisher', 'systemctl', 'is-active', 'infini-publisher.service', ...units);
    actions.push('Verify Broker exclusive rights and publisher-ready event, not merely systemctl active.',
      'The irreversible everOpened marker must already be durably persisted and checked; any ambiguous switch also counts as opened.',
      'The existing server must already include the reviewed API slot; preserve all TLS/WSS/static/media blocks byte-for-byte.');
    command('route', 'install', '-m', '0644', `${review}/nginx/infini-pg-legacy-api.conf`, '/etc/nginx/snippets/infini-pg-legacy-api.conf');
    command('route', 'install', '-m', '0644', `${review}/nginx/api.conf`, manifest.topology.apiInclude);
    command('route', 'nginx', '-t');
    command('route', 'systemctl', 'reload', 'nginx');
  } else {
    command('fence', 'systemctl', 'stop', 'infini-publisher.service', ...units);
    if (mode === 'rollback-before-writes') {
      actions.push('Recheck durable never-opened record immediately before routing; ambiguity forbids JSON rollback.',
        'Verify original JSON/resources unchanged against the frozen snapshot; enable legacy Broker publishing only after a separate fenced authority handoff.');
      command('legacy-only-before-writes', 'systemctl', 'start', manifest.topology.legacyApiUnit);
      command('legacy-only-before-writes', 'install', '-m', '0644', legacyApi, manifest.topology.apiInclude);
      command('legacy-only-before-writes', 'nginx', '-t');
      command('legacy-only-before-writes', 'systemctl', 'reload', 'nginx');
    } else {
      actions.push('Never restart the old JSON API. Restore to five NEW empty candidate databases, not over current data.',
        'PGSERVICEFILE/PGPASSFILE must be operator-provisioned and pinned to isolated recovery targets with owner DDL roles.',
        'Restore matching media/resources and encryption keys; read back all fields and claims, check compatible artifact/schema and reconcile publisher authority.',
        'No automatic reopen is generated. Main operator must approve verified PG recovery and retain the permanent everOpened=true record.');
      for (const archive of archives) command('isolated-restore', 'pg_restore', '--exit-on-error', '--single-transaction', '--no-owner', '--no-acl',
        '--dbname', `service=infini_recovery_${archive.owner}`, archive.path);
    }
  }
  return { executable: false, mode, binding: checked.binding, release,
    requiredManualActions: actions, commands, schemas: checked.schemas, templates: checked.rendered,
    warning: 'Evidence is valid only at planning time. Revalidate before each phase; this tool never executes its output.' };
}

export async function render(out) {
  const requested = path.resolve(out);
  const target = path.join(await realpath(path.dirname(requested)), path.basename(requested));
  const systemPath = /^\/(?:private\/)?(etc|opt|srv|usr|var\/lib)(\/|$)/;
  check(!systemPath.test(requested) && !systemPath.test(target), 'Rendering into deployment/system paths is forbidden');
  await mkdir(target, { recursive: false, mode: 0o700 });
  for (const [file, body] of Object.entries(await templates())) {
    const destination = path.join(target, file);
    await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    await writeFile(destination, body, { flag: 'wx', mode: 0o600 });
  }
  return { rendered: target, containsRealSecrets: false, executed: false };
}

async function main(args) {
  const action = args.shift(), flags = {};
  check(['schemas', 'render', 'plan', 'check'].includes(action), 'Use schemas|render|plan|check with explicit flags');
  while (args.length) {
    const flag = args.shift(), value = args.shift();
    check(['--repo', '--out', '--mode', '--evidence-dir', '--expected-commit', '--expected-sha256', '--repository', '--run-id', '--run-attempt'].includes(flag) && value && !value.startsWith('--') && !Object.hasOwn(flags, flag), 'Invalid/duplicate argument');
    flags[flag] = value;
  }
  let result;
  if (action === 'schemas') { check(flags['--repo'], '--repo required'); result = await collectSchemas(flags['--repo']); }
  else if (action === 'render') { check(flags['--out'], '--out required'); result = await render(flags['--out']); }
  else {
    for (const name of ['--repo', '--mode', '--evidence-dir', '--expected-commit', '--expected-sha256', '--repository', '--run-id', '--run-attempt']) check(flags[name], `${name} required`);
    const options = { repo: flags['--repo'], mode: flags['--mode'], evidenceDir: flags['--evidence-dir'],
      approved: { commit: flags['--expected-commit'], archiveSha256: flags['--expected-sha256'], repository: flags['--repository'], runId: flags['--run-id'], runAttempt: flags['--run-attempt'] } };
    result = action === 'plan' ? await plan(options) : { valid: Boolean(await validate(options)), executed: false };
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { process.stderr.write(`Deployment gate refused: ${error.message}\n`); process.exitCode = 1; });
}
