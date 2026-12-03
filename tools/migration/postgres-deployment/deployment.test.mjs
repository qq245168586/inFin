import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildPlan, validateSafety, readReceipt, render, GATES } from './deployment.mjs';
import { validateCiRun, validateReceipt, normalizeReport, PRODUCERS } from './reports.mjs';
import { ciContext, parseProducerOutput, saveProducerResult } from './capture-report.mjs';
import { templates, PORTS } from './templates.mjs';
import { collectSchemas, DOMAINS, OWNERS, digest } from './schema-manifest.mjs';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const approved = { commit: 'a'.repeat(40), archiveSha256: 'b'.repeat(64), repository: 'fixture/infini', runId: '123', runAttempt: '2' };
const ci = { head_sha: approved.commit, id: 123, run_attempt: 2, repository: { full_name: approved.repository },
  status: 'completed', conclusion: 'success', path: '.github/workflows/postgres.yml' };
function fixture(mode = 'prepare') {
  const manifest = { version: 1, commit: approved.commit, sourceSnapshotSha256: 'c'.repeat(64), sourceHashEncoding: 'JSON.stringify(parsedSnapshot)',
    artifact: { path: 'artifact.tgz', sha256: approved.archiveSha256 },
    topology: { kind: 'five-databases', targetId: 'isolated-test-only', assetStorage: 'local', legacyApiUnit: 'infini-json-api.service',
      apiInclude: '/etc/nginx/snippets/infini-api-selected.conf', legacyJsonSha256: 'd'.repeat(64), legacyApiSha256: 'e'.repeat(64) } };
  const gates = {
    'postgres-regressions': { scope: 'postgres-service-regressions', finalAcceptance: false, passed: 100 }, 'owner-e2e': {},
    'migration-readback': { topology: 'five-databases', domains: DOMAINS, fullSource: true, fieldReadback: true,
      productionEligible: true, sourceProvenanceAuthenticated: true,
      resourceReadback: true, referenceClaims: true, remainingGates: [], sourceSha256: manifest.sourceSnapshotSha256, sourceHashEncoding: manifest.sourceHashEncoding },
    'backup-restore': { domains: DOMAINS, restored: true, isolated: true, fieldReadback: true, resourceReadback: true, consistentCut: true,
      encryptionKeysAvailable: true, compatibleArtifact: true, archives: DOMAINS.map(owner => ({ owner, path: `${owner}.dump`, sha256: 'f'.repeat(64) })),
      writeWatermark: 'stopped-42', legacyJsonRestorable: true, legacyJsonSha256: manifest.topology.legacyJsonSha256 },
    'host-preflight': { tls443: true, wss443: true, mediaInternal: true, staticApps: true, roleIsolation: true, nginxTest: true,
      envValidated: true, candidateReady: true, preservedNginxSha256: 'e'.repeat(64), mediaRange: true, mediaHead: true,
      publicInternalDenied: true, wssUpgrade101: true, mediaAliasMatchesAssetRoot: true,
      ffmpeg: { os: { id: 'alinux', versionId: '4', prettyName: 'Alibaba Cloud Linux V4' }, binarySha256: 'f'.repeat(64), localInput: 'dev-fd', protocols: ['file'], tailMoovSeek: true, faststart: true, guardedLocalRead: true } },
    'publisher-authority': { brokerAclVerified: true, oldPublishersFenced: true, oldConnectionsRevoked: true,
      oldPublishDenied: true, newPublishVerified: true, credentialCustodyVerified: true,
      authority: ['prepare', 'open-writes'].includes(mode) ? 'new-publisher-only' : 'none', publisherStopped: true },
    'write-state': { everOpened: ['open-writes', 'recover-pg'].includes(mode), admissionClosed: true, drained: true,
      writeWatermark: 'stopped-42', initialOpenPending: true, openingCommit: manifest.commit },
  };
  return { manifest, gates, artifact: '/local/approved/artifact.tgz', legacyApi: '/local/approved/legacy.conf',
    archives: gates['backup-restore'].archives, binding: { commit: manifest.commit }, rendered: {}, schemas: {} };
}
const result = (f, mode) => { validateSafety(f.gates, f.manifest, mode); return buildPlan(f, mode); };
async function temporary(t) { const root = await mkdtemp(path.join(tmpdir(), 'infini-deployment-test-')); t.after(() => rm(root, { recursive: true, force: true })); return root; }

test('GitHub run matches final commit, workflow, repository, success, ID and attempt', () => {
  validateCiRun(ci, approved);
  for (const patch of [{ head_sha: '0'.repeat(40) }, { id: 124 }, { run_attempt: 1 }, { conclusion: 'failure' },
    { status: 'in_progress' }, { path: '.github/workflows/backend.yml' }, { repository: { full_name: 'other/repo' } }]) assert.throws(() => validateCiRun({ ...ci, ...patch }, approved));
});
test('CI capture accepts matching run context, no manual signer', () => {
  const env = { CI: 'true', GITHUB_SHA: approved.commit, GITHUB_REPOSITORY: approved.repository, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2' };
  assert.deepEqual(ciContext(env, approved.commit), { repository: approved.repository, id: '123', attempt: '2' });
  assert.throws(() => ciContext({ ...env, CI: 'false' }, approved.commit));
  assert.throws(() => ciContext({ ...env, GITHUB_SHA: '0'.repeat(40) }, approved.commit));
});
test('native verify-postgres output is captured once and cannot stand in for E2E', () => {
  const raw = fixture().gates['postgres-regressions'];
  assert.deepEqual(parseProducerOutput('postgres-regressions', `logs\n${JSON.stringify(raw)}\n`), raw);
  normalizeReport('postgres-regressions', raw); assert.throws(() => normalizeReport('owner-e2e', raw));
  assert.throws(() => parseProducerOutput('postgres-regressions', `${JSON.stringify(raw)}\n${JSON.stringify(raw)}`));
});
test('native independent E2E requires actual processes, DBs, broker, assertions and cleanup', () => {
  const names = ['fresh-compiled-dist', 'five-isolated-postgres-domains', 'authenticated-broker-acl',
    ...OWNERS.map(owner => `independent-${owner}-process-ready`), 'independent-gateway-process-ready', 'independent-sole-publisher-ready',
    'schedule-create-and-tv-bundle', 'asset-http-upload-and-range', 'playback-session-and-real-publisher-session-control',
    'device-heartbeat-clear-install-real-dispatch-receipts', 'failed-dependency-is-503-not-session-expiry',
    'restart-all-new-processes-retains-sessions-and-data', 'json-store-never-loaded-and-shared-pg-alive'];
  const raw = { schemaVersion: 1, scope: 'compiled-independent-services-http-mqtt', fixtureHandlers: false,
    dataBackend: 'PostgreSQL', ok: true, execution: 'completed', cleanup: { ok: true }, errors: [], finalAcceptance: false,
    topology: { owners: 7, gateway: 1, solePublisher: 1, databases: 5, runtimeRoles: 5, broker: 'authenticated-mosquitto' },
    assertions: names.map(name => ({ name, status: 'passed' })) };
  normalizeReport('owner-e2e', raw);
  assert.throws(() => normalizeReport('owner-e2e', { ...raw, fixtureHandlers: true }));
  assert.throws(() => normalizeReport('owner-e2e', { ...raw, cleanup: { ok: false } }));
  raw.assertions[0].status = 'pending'; assert.throws(() => normalizeReport('owner-e2e', raw));
});
test('current importer cannot be relabeled as a five-database migration', async () => {
  const { buildManifest } = await import('../postgres-import.mjs');
  const raw = buildManifest({ users: [], authSessions: [], venues: [], coursePackages: [], actionTypes: [], lessonTypes: [],
    actions: [], courses: [], templates: [], schedules: [], tvScreens: [], playbackSessions: [], media: [], appPackages: [] });
  assert.equal(raw.topology, 'single-database-five-schemas');
  assert.throws(() => normalizeReport('migration-readback', { ...raw, state: 'committed', committed: true }), /single-database/);
});
test('new five-database native report is understood without promoting rehearsal to production acceptance', () => {
  const f = fixture();
  const native = { schemaVersion: 1, backend: 'postgresql', topology: 'five-databases', domains: DOMAINS,
    execution: 'passed', cleanup: 'passed', sourceSnapshotSha256: f.manifest.sourceSnapshotSha256, sourceHashEncoding: f.manifest.sourceHashEncoding,
    productionEligible: false, sourceProvenanceAuthenticated: false, remainingGates: ['production-source-provenance', 'production-authorization'],
    migration: { fullSource: true, fieldReadback: true, resourceReadback: true, referenceClaims: true,
      serviceConfigurationVerified: true, distinctDatabases: 5, distinctRoles: 5 },
    backupRestore: { ...f.gates['backup-restore'], compatibleArtifact: undefined, legacyJsonRestorable: false,
      archives: f.archives.map(row => ({ ...row, sizeBytes: 128 })), fullDatabaseFingerprints: Object.fromEntries(DOMAINS.map(owner => [owner, 'a'.repeat(64)])),
      acknowledgedBusinessWritesRestored: DOMAINS, postRestoreBusinessWritesDurable: DOMAINS,
      resourceBackupPath: 'resources-backup', resourceRestorePath: 'resources-restored', resourceManifestPath: 'resource-manifest.json', probeAssetSha256: 'f'.repeat(64) } };
  const migration = normalizeReport('migration-readback', native), backup = normalizeReport('backup-restore', native);
  assert.deepEqual(migration.remainingGates, native.remainingGates); assert.equal(migration.productionEligible, false);
  assert.equal(backup.legacyJsonRestorable, false); assert.equal(backup.compatibleArtifact, false);
  f.gates['migration-readback'] = migration; f.gates['backup-restore'] = backup;
  assert.throws(() => result(f, 'prepare'), /Migration/);
  assert.throws(() => normalizeReport('backup-restore', { ...native, cleanup: 'failed' }), /cleanup/);
  assert.throws(() => normalizeReport('backup-restore', { ...native, backupRestore: { ...native.backupRestore, postRestoreBusinessWritesDurable: ['course'] } }), /write/);
  assert.throws(() => normalizeReport('migration-readback', { ...native, migration: { ...native.migration, distinctRoles: 1 } }), /readback/);
});
test('receipt binds producer source, actual report hash, commit, CI run and attempt', async t => {
  const root = await temporary(t), raw = fixture().gates['postgres-regressions'], bytes = JSON.stringify(raw);
  const sourceFiles = [{ path: PRODUCERS['postgres-regressions'], sha256: 'e'.repeat(64) }];
  const receipt = { schemaVersion: 1, kind: 'postgres-regressions', commit: approved.commit, exitCode: 0,
    run: { repository: approved.repository, id: '123', attempt: '2' }, producer: sourceFiles[0], createdAt: new Date().toISOString(),
    report: { path: 'native.json', sha256: digest(bytes) } };
  await writeFile(path.join(root, 'native.json'), bytes); await writeFile(path.join(root, 'postgres-regressions.json'), JSON.stringify(receipt));
  assert.deepEqual(await readReceipt(root, receipt.kind, approved, sourceFiles, {}, Date.now()), raw);
  assert.throws(() => validateReceipt({ ...receipt, exitCode: 1 }, approved, sourceFiles));
  assert.throws(() => validateReceipt({ ...receipt, run: { ...receipt.run, attempt: '1' } }, approved, sourceFiles));
  assert.throws(() => validateReceipt({ ...receipt, producer: { ...receipt.producer, sha256: '0'.repeat(64) } }, approved, sourceFiles));
  await assert.rejects(readReceipt(root, receipt.kind, approved, sourceFiles, { schemaSha256: 'f'.repeat(64) }, Date.now()), /Binding mismatch/);
  await assert.rejects(readReceipt(root, receipt.kind, approved, sourceFiles, {}, Date.now() + 25 * 3600_000), /Stale/);
  await assert.rejects(readReceipt(root, receipt.kind, approved, sourceFiles, {}, Date.parse(receipt.createdAt) - 1), /Stale/);
  await writeFile(path.join(root, 'native.json'), '{}'); await assert.rejects(readReceipt(root, receipt.kind, approved, sourceFiles, {}, Date.now()), /hash mismatch/);
});
test('capture refuses a non-CI or non-final checkout without emitting passing evidence', async t => {
  const root = await temporary(t);
  const options = { repo: root, out: root, kind: 'postgres-regressions', producer: PRODUCERS['postgres-regressions'],
    report: fixture().gates['postgres-regressions'], exitCode: 0, manifest: fixture().manifest };
  await assert.rejects(saveProducerResult({ ...options, env: {} }), /Final GitHub CI/);
  await assert.rejects(saveProducerResult({ ...options, env: { CI: 'true', GITHUB_SHA: approved.commit,
    GITHUB_REPOSITORY: approved.repository, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2' } }), /committed report producer/);
  assert.deepEqual(await readdir(root), []);
});
test('schema inventory hashes every current domain DDL including all lifecycle upgrade paths', async () => {
  const schemas = await collectSchemas(repo), base = path.join(repo, 'apps/server/src/services');
  const entries = await readdir(base, { recursive: true });
  const sql = entries.filter(entry => entry.endsWith('.sql')).sort();
  assert.deepEqual(Object.keys(schemas.files).sort(), sql, 'New domain DDL must be explicitly classified');
  for (const [domain, upgrade, fresh, table] of [
    ['platform', 'platform-auth/migrations/003-platform-lifecycle.sql', 'platform-auth/schema.sql', 'platform_event_deliveries'],
    ['coach', 'coach-control/004-platform-lifecycle.sql', 'coach-control/001-coach-control.sql', 'coach_platform_receipts'],
    ['device', 'device-registry/migrations/004_venue_lifecycle.sql', 'device-registry/schema.sql', 'device_venue_lifecycle_receipts'],
  ]) {
    assert.ok(schemas.upgrades[domain].includes(upgrade));
    assert.ok(!schemas.fresh[domain].includes(upgrade), 'Do not reapply upgrades to fresh schemas');
    assert.equal(schemas.files[upgrade], digest(await readFile(path.join(base, upgrade))));
    assert.match(await readFile(path.join(base, fresh), 'utf8'), new RegExp(`CREATE TABLE ${table} \\(`));
  }
  const { sha256, ...body } = schemas;
  assert.equal(sha256, digest(JSON.stringify(body)));
});
for (const gate of GATES) test(`missing ${gate} refuses command generation`, () => {
  const f = fixture(); delete f.gates[gate]; assert.throws(() => result(f, 'prepare'), /Missing report/);
});
test('prepare stages seven owners and gateway, never publisher/DDL or legacy apply', async () => {
  const p = result(fixture(), 'prepare'); assert.equal(p.executable, false);
  const start = p.commands.find(c => c.argv[0] === 'systemctl' && c.argv[1] === 'start'); assert.equal(start.argv.length, 10);
  assert.ok(!start.argv.includes('infini-publisher.service'));
  assert.ok(p.commands.every(c => !['ssh', 'psql', 'pg_restore', 'bash', 'sh'].includes(c.argv[0])));
  assert.ok(!p.commands.some(c => c.argv.includes('reload')));
  const schemas = await collectSchemas(repo); assert.ok(schemas.fresh.course.includes('course-catalog/002-course-package-references.sql'));
  assert.ok(!schemas.fresh.device.includes('device-registry/migrations/003_dispatch.sql'));
});
test('restore/resource/reference/host/Broker safety gates remain closed on missing proof', () => {
  for (const [kind, field] of [['migration-readback', 'referenceClaims'], ['migration-readback', 'resourceReadback'], ['backup-restore', 'restored'],
    ['backup-restore', 'encryptionKeysAvailable'], ['host-preflight', 'wss443'], ['host-preflight', 'mediaInternal'], ['host-preflight', 'staticApps'],
    ['host-preflight', 'roleIsolation'], ['publisher-authority', 'oldConnectionsRevoked'], ['publisher-authority', 'oldPublishDenied']]) {
    const f = fixture(); f.gates[kind][field] = false; assert.throws(() => result(f, 'prepare'));
  }
  const f = fixture(); f.gates['host-preflight'].ffmpeg.tailMoovSeek = false; assert.throws(() => result(f, 'prepare'), /FFmpeg/);
});
test('actual Linux distribution is recorded, capability checks do not require Ubuntu', () => {
  const f = fixture(); result(f, 'prepare');
  f.gates['host-preflight'].ffmpeg.os = { id: 'another-linux', versionId: '1', prettyName: 'Another Linux' }; result(f, 'prepare');
  delete f.gates['host-preflight'].ffmpeg.os.versionId; assert.throws(() => result(f, 'prepare'), /Actual OS/);
  f.gates['host-preflight'].ffmpeg.os.versionId = '1'; f.gates['host-preflight'].ffmpeg.protocols = [];
  assert.throws(() => result(f, 'prepare'), /FFmpeg/);
});
test('opened marker precedes publisher and PG recovery never starts old JSON', () => {
  const f = fixture('open-writes'), p = result(f, 'open-writes');
  assert.deepEqual(p.commands[1].argv, ['systemctl', 'start', 'infini-publisher.service']);
  f.gates['write-state'].everOpened = false; assert.throws(() => result(f, 'open-writes'), /irreversible/);
  const before = fixture('rollback-before-writes'); result(before, 'rollback-before-writes');
  before.gates['write-state'].everOpened = true; assert.throws(() => result(before, 'rollback-before-writes'), /JSON rollback forbidden/);
  const after = fixture('recover-pg'), recovery = result(after, 'recover-pg'); assert.equal(recovery.commands.filter(c => c.argv[0] === 'pg_restore').length, 5);
  assert.ok(!recovery.commands.some(c => c.argv.includes(after.manifest.topology.legacyApiUnit) || c.argv.includes('reload')));
  after.gates['backup-restore'].writeWatermark = 'older'; assert.throws(() => result(after, 'recover-pg'), /acknowledged writes/);
});
test('templates retain FFmpeg dev-fd, sole publisher, domain roles and existing Nginx boundaries', async () => {
  const files = await templates(); assert.match(files['systemd/infini-publisher.service'], /Restart=no/);
  assert.doesNotMatch(files['systemd/infini-publisher.service'], /WantedBy/);
  assert.match(files['env/asset.env.example'], /INFINI_THUMBNAIL_LOCAL_INPUT=dev-fd/);
  assert.match(files['env/asset.env.example'], /INFINI_MEDIA_X_ACCEL_PREFIX=\/_infini_media\//);
  assert.match(files['env/ops.env.example'], /MQTT_CLIENT_FALLBACK_DIRECT=0/);
  for (const owner of DOMAINS) {
    assert.match(files[`env/${owner}.env.example`], /INFINI_DB_PASSWORD=\n/);
    assert.match(files['postgres/bootstrap.sql'], new RegExp(`CREATE ROLE infini_${owner} LOGIN NOSUPERUSER`));
  }
  assert.ok(!files['env/tv-api.env.example'].includes('INFINI_DB_')); assert.equal(new Set(Object.values(PORTS)).size, 8);
  const nginx = files['nginx/api.conf'].split('\n').filter(line => !line.trim().startsWith('#')).join('\n');
  assert.doesNotMatch(nginx, /listen|ssl_certificate|alias|root |location.*\/mqtt|location.*\/_infini_media|proxy_ignore_headers/);
  assert.match(nginx, /location \^~ \/internal\//);
});
test('render never overwrites/system-writes; CLI has no execute or signing mode; report symlinks rejected', async t => {
  const root = await temporary(t), out = path.join(root, 'render'); await render(out);
  assert.ok((await readFile(path.join(out, 'env/course.env.example'), 'utf8')).includes('INFINI_DB_PASSWORD=\n'));
  await assert.rejects(render(out), /EEXIST/); await assert.rejects(render('/etc/infini-unapproved'), /forbidden/);
  const cli = fileURLToPath(new URL('./deployment.mjs', import.meta.url));
  for (const args of [['execute'], ['plan', '--trust-key', '/not-accepted'], ['plan']]) {
    const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' }); assert.equal(r.status, 1); assert.equal(r.stdout, '');
  }
  await symlink(fileURLToPath(import.meta.url), path.join(root, 'owner-e2e.json'));
  await assert.rejects(readReceipt(root, 'owner-e2e', approved, [], {}, Date.now()), /escapes/);
});
