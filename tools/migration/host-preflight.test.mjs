import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { alibabaLinux4Profile, validateHostConfig, parseOsRelease, parseMemory, parseTcpListeners, systemdConflict,
  probeEnvironment, executeProbe, probeFfmpeg, runHostPreflight, REMAINING_HOST_GATES } from './host-preflight.mjs';
import { normalizeReport, validateReceipt, PRODUCERS } from './postgres-deployment/reports.mjs';
import { saveHostProducerResult } from './postgres-deployment/capture-report.mjs';
import { readReceipt, validateSafety, GATES } from './postgres-deployment/deployment.mjs';
import { DOMAINS, digest } from './postgres-deployment/schema-manifest.mjs';
import { PORTS } from './postgres-deployment/templates.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const ok = text => ({ code: 0, stdout: Buffer.from(text) });
const missing = () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); };
const mode = { uid: 987, gid: 987, mode: 0o100600, isFile: () => true, isDirectory: () => false, isSocket: () => false };
const header = '  sl  local_address rem_address   st tx_queue rx_queue\n';
const tcp = ports => header + ports.map((port, i) => ` ${i}: 00000000:${port.toString(16).padStart(4, '0')} 00000000:0000 0A 00000000:00000000\n`).join('');
const ffmpeg = { version: '6.1.1', binarySha256: 'f'.repeat(64), libraries: { libavcodec: '60.31.102' },
  protocols: ['file', 'pipe'], localInput: 'dev-fd', tailMoovSeek: true, faststart: true, jpegEncode: true,
  playlistRejected: true, testContext: 'private-generated-fixtures-as-invoking-user', runtimeSandboxVerified: false };

function fixture(overrides = {}) {
  const config = alibabaLinux4Profile('unit-test-target');
  config.requiredPaths.push({ name: 'opaque-env-access-only', path: '/never-read/credentials.env', type: 'file', access: 'r' });
  const reads = [], calls = [], accesses = [];
  const io = {
    platform: () => 'linux', cpus: () => 2, uid: () => 987, euid: () => 987, hostname: () => 'fixture-host',
    read: async filename => {
      reads.push(filename);
      if (filename === '/etc/os-release') return 'ID=alinux\nVERSION_ID="4"\nPRETTY_NAME="Alibaba Cloud Linux 4"\n';
      if (filename === '/proc/1/comm') return 'systemd\n';
      if (filename === '/proc/meminfo') return 'MemTotal: 1700000 kB\nMemAvailable: 950000 kB\n';
      if (filename === '/proc/net/tcp') return tcp([3100, 443, 3205, 8083]);
      if (filename === '/proc/net/tcp6') return header;
      throw new Error('Unexpected file content read');
    },
    stat: async filename => filename.endsWith('.env') ? mode : { ...mode, isFile: () => false, isDirectory: () => true },
    lstat: async filename => filename.includes('.s.PGSQL.') ? { ...mode, isFile: () => false, isSocket: () => true } : missing(),
    access: async (...args) => { accesses.push(args); }, readdir: async () => ['infini-json-api.service'],
    statfs: async () => ({ bavail: 1000000n, bsize: 4096n }), hash: async () => 'a'.repeat(64), ffmpeg: async () => structuredClone(ffmpeg),
    execute: async (binary, args) => {
      calls.push({ binary, args });
      if (binary === config.binaries.node) return ok('{"version":"22.15.0","registerHooks":true}');
      if (args[0] === '--version') return ok(`${path.basename(binary)} (PostgreSQL) 17.9\n`);
      if (binary === config.binaries.id) return ok('987\n');
      return ok('170009\t55439\ton\tinfini_pg_verify\n');
    }, ...overrides
  };
  return { config, io, reads, calls, accesses };
}
function rootPeerFixture() {
  const f = fixture({ uid: () => 0, euid: () => 0 });
  f.config.postgres.osUser = 'infini_pg_verify';
  const stat = f.io.stat, execute = f.io.execute;
  f.io.stat = async filename => ['/usr/sbin/runuser', '/usr/bin/env'].includes(filename)
    ? { ...mode, uid: 0, gid: 0, mode: 0o100755 } : stat(filename);
  f.io.execute = async (binary, args, options) => {
    if (binary !== '/usr/sbin/runuser') return execute(binary, args, options);
    f.calls.push({ binary, args, options });
    return args.includes('--version') ? ok('psql (PostgreSQL) 17.9\n') : ok('170009\t55439\ton\tinfini_pg_verify\n');
  };
  return f;
}
async function temporary(t) { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'infini-host-preflight-test-')); t.after(() => fs.rm(dir, { recursive: true, force: true })); return dir; }
async function passingReport() { const f = fixture(); return runHostPreflight(f.config, f.io); }
const approved = { commit: 'a'.repeat(40), archiveSha256: 'b'.repeat(64), repository: 'fixture/infini', runId: '123', runAttempt: '2' };
const ciRun = { head_sha: approved.commit, id: 123, run_attempt: 2, repository: { full_name: approved.repository },
  status: 'completed', conclusion: 'success', path: '.github/workflows/postgres.yml' };
const manifest = { commit: approved.commit, artifact: { sha256: approved.archiveSha256 }, sourceSnapshotSha256: 'c'.repeat(64),
  sourceHashEncoding: 'JSON.stringify(parsedSnapshot)', topology: { targetId: 'unit-test-target', kind: 'five-databases' } };

test('explicit Alibaba profile observes current ports and isolates new service slots; no credentials/config commands', () => {
  const config = alibabaLinux4Profile('acceptance-target'); validateHostConfig(config);
  assert.deepEqual(config.existingPorts.map(item => item.port), [3100, 443, 3205, 8083]);
  assert.deepEqual(Object.fromEntries(config.candidatePorts.map(row => [row.name, row.port])), PORTS);
  assert.equal(config.postgres.socketDirectory, '/run/infini-pg-verify'); assert.equal(config.postgres.port, 55439);
  assert.equal(config.binaries.postgres, '/opt/infini-postgresql/17.9/bin/postgres');
  for (const patch of [{ password: 'SECRET' }, { environment: { PGPASSWORD: 'SECRET' } }, { shell: 'systemctl stop api' }]) {
    assert.throws(() => validateHostConfig({ ...config, ...patch }), /INVALID_PREFLIGHT_CONFIG/);
  }
  assert.throws(() => validateHostConfig({ ...config, postgres: { ...config.postgres, socketDirectory: '127.0.0.1' } }), /POSTGRES_POLICY/);
  assert.throws(() => validateHostConfig({ ...config, candidatePorts: [{ name: 'candidate', port: 3100 }] }), /OVERLAPPING/);
  assert.throws(() => validateHostConfig({ ...config, requiredPaths: [...config.requiredPaths, config.requiredPaths[0]] }), /DUPLICATE/);
});

test('Linux metrics use MemAvailable, IPv4/IPv6 listeners and literal OS data, not shell evaluation', () => {
  assert.deepEqual(parseMemory('MemTotal: 2048 kB\nMemFree: 1 kB\nMemAvailable: 1024 kB\n'), { totalBytes: 2097152, availableBytes: 1048576 });
  assert.throws(() => parseMemory('MemTotal: 2048 kB\nMemFree: 1 kB\n'), /UNAVAILABLE/);
  assert.deepEqual(parseTcpListeners(tcp([443, 3100, 443])), [443, 3100]);
  assert.deepEqual(parseTcpListeners(header + '0: 00000000000000000000000001000000:113A 0:0000 0A 0\n'), [4410]);
  assert.throws(() => parseTcpListeners(''), /INVALID_PROC_TCP/);
  assert.equal(parseOsRelease('ID=alinux\nVERSION_ID=4\nPRETTY_NAME="$(do-not-execute)"').prettyName, '$(do-not-execute)');
  for (const entry of ['infini-owner@.service', 'infini-owner@course.service.d', 'infini-publisher.service', 'infini-gateway.service.d']) assert.equal(systemdConflict(entry), true);
  assert.equal(systemdConflict('infini-json-api.service'), false);
});

test('optional postgres.osUser is explicitly allowlisted and absent from the default profile', () => {
  const config = alibabaLinux4Profile('unit-test-target');
  assert.equal(Object.hasOwn(config.postgres, 'osUser'), false);
  assert.equal(validateHostConfig({ ...config, postgres: { ...config.postgres, osUser: 'infini_pg_verify' } }).postgres.osUser, 'infini_pg_verify');
  for (const osUser of ['root', 'postgres', 'nobody', 'infini_pg_verify --shell sh', '', null]) {
    assert.throws(() => validateHostConfig({ ...config, postgres: { ...config.postgres, osUser } }), /POSTGRES_OS_USER/);
  }
});

test('explicit peer switch requires both real and effective root; nonroot never starts psql or runuser', async () => {
  for (const [uid, euid] of [[987, 987], [0, 987], [987, 0]]) {
    const f = rootPeerFixture(); f.io.uid = () => uid; f.io.euid = () => euid;
    const report = await runHostPreflight(f.config, f.io);
    assert.equal(report.ok, false);
    assert.equal(report.assertions.find(row => row.name === 'postgres-binaries-socket-owner-and-read-only-server').code, 'POSTGRES_OS_USER_REQUIRES_ROOT');
    assert.equal(f.calls.some(call => call.binary === '/usr/sbin/runuser' || call.binary === f.config.binaries.psql), false);
  }
});

test('root switches only psql via fixed runuser/env argv, preserves clean read-only settings, and records both identities', async () => {
  const f = rootPeerFixture(), report = await runHostPreflight(f.config, f.io);
  assert.equal(report.ok, true, JSON.stringify(report.assertions));
  const switched = f.calls.filter(call => call.binary === '/usr/sbin/runuser');
  assert.equal(switched.length, 2);
  const prefix = ['--user', 'infini_pg_verify', '--', '/usr/bin/env', '-i',
    ...Object.entries(probeEnvironment()).map(([key, value]) => `${key}=${value}`), f.config.binaries.psql];
  for (const call of switched) {
    assert.deepEqual(call.args.slice(0, prefix.length), prefix);
    assert.equal(call.options.processGroup, true);
    assert.equal(call.args.includes('--login'), false); assert.equal(call.args.includes('--shell'), false);
  }
  assert.deepEqual(switched[0].args.slice(prefix.length), ['--version']);
  assert.ok(switched[1].args.includes('-X') && switched[1].args.includes('-w'));
  assert.match(switched[1].args.at(-1), /^SELECT current_setting/);
  assert.equal(f.calls.some(call => call.binary === f.config.binaries.psql), false);
  assert.deepEqual(report.details.postgres.probeIdentity, { mode: 'explicit-runuser', invokingUid: 0, invokingEuid: 0,
    osUser: 'infini_pg_verify', resolvedOsUid: 987, databaseUser: 'infini_pg_verify', evidence: 'allowlisted-runuser-target-uid' });
  normalizeReport('host-preflight', report);
  report.details.postgres.probeIdentity.resolvedOsUid = 0;
  assert.throws(() => normalizeReport('host-preflight', report), /identity/);
});

test('unsafe or failed runuser refuses the PG check without direct fallback or permission repair', async () => {
  for (const scenario of ['writable-wrapper', 'uid-zero', 'dispatch-failure']) {
    const f = rootPeerFixture();
    if (scenario === 'writable-wrapper') { const stat = f.io.stat;
      f.io.stat = async filename => filename === '/usr/sbin/runuser' ? { ...mode, uid: 0, mode: 0o100775 } : stat(filename); }
    const execute = f.io.execute;
    f.io.execute = async (binary, args, options) => {
      if (scenario === 'uid-zero' && binary === f.config.binaries.id) return ok('0\n');
      if (scenario === 'dispatch-failure' && binary === '/usr/sbin/runuser') {
        f.calls.push({ binary, args, options }); return { code: 1, stdout: Buffer.from('SECRET') };
      }
      return execute(binary, args, options);
    };
    const report = await runHostPreflight(f.config, f.io);
    assert.equal(report.ok, false, scenario); assert.equal(JSON.stringify(report).includes('SECRET'), false);
    assert.equal(f.calls.some(call => call.binary === f.config.binaries.psql || /sudo|chmod|chown/.test(call.binary)), false);
  }
});

test('root without explicit osUser preserves direct psql behavior and never auto-switches', async () => {
  const f = fixture({ uid: () => 0, euid: () => 0 });
  const report = await runHostPreflight(f.config, f.io);
  assert.equal(report.ok, true); assert.equal(report.details.postgres.probeIdentity.mode, 'direct');
  assert.equal(report.details.postgres.probeIdentity.resolvedOsUid, 0);
  assert.equal(f.calls.some(call => call.binary === '/usr/sbin/runuser'), false);
  assert.equal(f.calls.filter(call => call.binary === f.config.binaries.psql).length, 2);
});

test('fixture host producer uses fixed read-only probes and never reads required environment file contents', async () => {
  const f = fixture(), report = await runHostPreflight(f.config, f.io);
  assert.equal(report.ok, true); assert.equal(report.finalAcceptance, false); assert.equal(report.readOnly, true);
  assert.deepEqual(report.remainingGates, REMAINING_HOST_GATES);
  assert.equal(f.reads.includes('/never-read/credentials.env'), false);
  assert.ok(f.accesses.some(([filename]) => filename === '/never-read/credentials.env'));
  assert.equal(report.details.postgres.runtimeRoleIsolationVerified, false);
  assert.equal(report.execution.hostIdentityAuthenticated, false);
  assert.equal(report.details.portsReserved, false); assert.equal(report.details.serviceStateChanged, false);
  const sql = f.calls.find(call => call.args.includes('-c')).args.at(-1);
  assert.match(sql, /^SELECT current_setting\('server_version_num'\)/);
  assert.doesNotMatch(sql, /INSERT|UPDATE|DELETE|CREATE|ALTER|DROP/i);
  assert.ok(f.calls.every(call => !/systemctl|nginx|pg_ctl|sudo|bash|sh$/.test(call.binary)));
  const psql = f.calls.find(call => call.args.includes('-c'));
  assert.ok(psql.args.includes('-X') && psql.args.includes('-w')); assert.equal(psql.args.includes('-W'), false);
});

test('capacity, missing files, busy ports and existing systemd drop-ins fail closed with no mutations', async () => {
  for (const [name, patch, failed] of [
    ['ram', { read: async filename => filename === '/proc/meminfo' ? 'MemTotal: 1700000 kB\nMemAvailable: 1 kB\n' : fixture().io.read(filename) }, 'available-cpu-memory'],
    ['disk', { statfs: async () => ({ bavail: 1n, bsize: 4096n }) }, 'disk-space-0'],
    ['cpu', { cpus: () => 1 }, 'available-cpu-memory'],
    ['ports', { read: async filename => filename === '/proc/net/tcp6' ? tcp([4410]) : fixture().io.read(filename) }, 'observed-listeners-and-unoccupied-candidate-ports'],
    ['missing-listener', { read: async filename => filename === '/proc/net/tcp' ? tcp([443]) : fixture().io.read(filename) }, 'observed-listeners-and-unoccupied-candidate-ports'],
    ['systemd', { readdir: async () => ['infini-owner@asset.service.d'] }, 'systemd-unit-and-new-directory-conflicts'],
    ['broken-symlink', { lstat: async filename => filename === '/opt/infini/current' ? mode : fixture().io.lstat(filename) }, 'systemd-unit-and-new-directory-conflicts'],
    ['access', { access: async () => { throw Object.assign(new Error('SECRET'), { code: 'EACCES' }); } }, 'file-access-legacy-api-directory'],
    ['pid1', { read: async filename => filename === '/proc/1/comm' ? 'not-systemd' : fixture().io.read(filename) }, 'actual-systemd-manager']
  ]) {
    const f = fixture(patch), report = await runHostPreflight(f.config, f.io);
    assert.equal(report.ok, false, name); assert.equal(report.assertions.find(item => item.name === failed)?.status, 'failed', name);
    assert.equal(JSON.stringify(report).includes('SECRET'), false); assert.throws(() => normalizeReport('host-preflight', report));
  }
});

test('version, peer ownership, read-only state and FFmpeg failures never become passing host evidence', async () => {
  for (const output of ['160009\t55439\ton\tinfini_pg_verify', '170009\t55439\toff\tinfini_pg_verify', '170009\t55439\ton\twrong']) {
    const f = fixture({ execute: async (binary, args) => args.includes('-c') ? ok(output) : fixture().io.execute(binary, args) });
    const report = await runHostPreflight(f.config, f.io);
    assert.equal(report.ok, false); assert.equal(report.assertions.find(row => row.code === 'POSTGRES_SERVER_PROBE_MISMATCH')?.status, 'failed');
  }
  const f = fixture({ ffmpeg: async () => { throw new Error('credential=SECRET must not enter report'); },
    execute: async (binary, args) => binary.endsWith('/node') ? ok('{"version":"20.9.0","registerHooks":false}') : fixture().io.execute(binary, args) });
  const report = await runHostPreflight(f.config, f.io);
  assert.equal(report.ok, false); assert.equal(JSON.stringify(report).includes('SECRET'), false);
});

test('probe processes do not inherit credentials, preload flags or user psql configuration', async () => {
  const old = process.env.PGPASSWORD; process.env.PGPASSWORD = 'SECRET';
  try {
    const result = await executeProbe(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.env))']);
    assert.equal(result.code, 0); const env = JSON.parse(result.stdout.toString());
    assert.equal(env.PGPASSWORD, undefined); assert.equal(env.NODE_OPTIONS, undefined); assert.equal(env.PGPASSFILE, '/dev/null');
    assert.match(env.PGOPTIONS, /default_transaction_read_only=on/); assert.equal(env.HOME, '/nonexistent');
    assert.equal(probeEnvironment().MQTT_PASSWORD, undefined);
  } finally { if (old === undefined) delete process.env.PGPASSWORD; else process.env.PGPASSWORD = old; }
});

test('probe timeout, output limit and abort reap their own child before returning', async () => {
  const timer = await executeProbe(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { timeoutMs: 30 });
  assert.equal(timer.error, 'PROBE_TIMEOUT');
  const oversized = await executeProbe(process.execPath, ['-e', 'process.stdout.write("x".repeat(65536))'], { maxBytes: 100 });
  assert.equal(oversized.error, 'PROBE_OUTPUT_LIMIT');
  const controller = new AbortController(); const promise = executeProbe(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { signal: controller.signal });
  controller.abort(); assert.equal((await promise).error, 'PROBE_ABORTED');
});

test('owned process-group timeout also terminates the dispatched grandchild', async t => {
  const scratch = await temporary(t), marker = path.join(scratch, 'must-not-be-written');
  const grandchild = `import{writeFileSync}from'node:fs';setTimeout(()=>writeFileSync(${JSON.stringify(marker)},'orphan'),400);`;
  const parent = `import{spawn}from'node:child_process';const c=spawn(process.execPath,['--input-type=module','-e',${JSON.stringify(grandchild)}],{stdio:'ignore'});process.stdout.write(String(c.pid));setInterval(()=>{},1000);`;
  const result = await executeProbe(process.execPath, ['--input-type=module', '-e', parent], { processGroup: true, timeoutMs: 200 });
  assert.equal(result.error, 'PROBE_TIMEOUT'); assert.ok(Number(result.stdout.toString()) > 0);
  await new Promise(resolve => setTimeout(resolve, 600));
  await assert.rejects(fs.stat(marker), { code: 'ENOENT' });
});

test('real local FFmpeg tail-moov/faststart decode and JPEG encode, playlist rejection, temporary cleanup', async t => {
  const scratch = await temporary(t);
  const binary = process.env.INFINI_TEST_FFMPEG || ['/opt/homebrew/bin/ffmpeg', '/usr/bin/ffmpeg'].find(existsSync);
  assert.ok(binary, 'A real ffmpeg binary is required; this test must not silently skip');
  const result = await probeFfmpeg(binary, scratch);
  assert.equal(result.tailMoovSeek, true); assert.equal(result.faststart, true); assert.equal(result.playlistRejected, true);
  assert.equal(result.runtimeSandboxVerified, false); assert.match(result.binarySha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(await fs.readdir(scratch), []);
  await assert.rejects(probeFfmpeg('/usr/bin/true', scratch), /FFMPEG_VERSION_UNAVAILABLE/);
  assert.deepEqual(await fs.readdir(scratch), []);
});

test('native report normalizes as capability-only and cannot claim host runtime or Broker/write acceptance', async () => {
  const raw = await passingReport(), normalized = normalizeReport('host-preflight', raw);
  assert.equal(normalized.capabilityPreflight, true); assert.equal(normalized.releaseReady, false);
  assert.equal(normalized.tls443, undefined); assert.equal(normalized.brokerAclVerified, undefined); assert.equal(normalized.consistentCut, undefined);
  for (const change of [{ ok: false }, { policySha256: '0'.repeat(64) }, { remainingGates: [] },
    { assertions: raw.assertions.slice(1) }, { execution: { ...raw.execution, location: 'github-runner' } }]) {
    assert.throws(() => normalizeReport('host-preflight', { ...raw, ...change }));
  }
  const gates = Object.fromEntries(GATES.map(kind => [kind, {}]));
  gates['migration-readback'] = { topology: 'five-databases', domains: DOMAINS, fullSource: true, fieldReadback: true, resourceReadback: true,
    referenceClaims: true, remainingGates: [], sourceSha256: manifest.sourceSnapshotSha256, sourceHashEncoding: manifest.sourceHashEncoding,
    productionEligible: true, sourceProvenanceAuthenticated: true };
  gates['backup-restore'] = { domains: DOMAINS, restored: true, isolated: true, fieldReadback: true, resourceReadback: true,
    consistentCut: true, encryptionKeysAvailable: true, compatibleArtifact: true, archives: DOMAINS.map(owner => ({ owner, path: `${owner}.dump`, sha256: 'e'.repeat(64) })) };
  gates['host-preflight'] = normalized;
  assert.throws(() => validateSafety(gates, manifest, 'prepare'), /capability preflight is not runtime/);
});

test('target-host receipt references approved CI provenance without requiring GitHub runner environment', async t => {
  const out = await temporary(t), report = await passingReport();
  const receipt = await saveHostProducerResult({ repo, report, exitCode: 0, manifest, approved, ciRun, out });
  assert.equal(receipt.execution.location, 'target-host'); assert.deepEqual(receipt.run, { repository: approved.repository, id: '123', attempt: '2' });
  const sources = [{ path: PRODUCERS['host-preflight'], sha256: report.producer.sha256 }];
  validateReceipt(receipt, approved, sources);
  const native = await readReceipt(out, 'host-preflight', approved, sources, {}, Date.now());
  assert.equal(native.releaseReady, false); assert.equal(native.capabilityPreflight, true);
  assert.throws(() => validateReceipt({ ...receipt, execution: { ...receipt.execution, location: 'github-runner' } }, approved, sources));
  await assert.rejects(readReceipt(out, 'host-preflight', approved, sources, {}, Date.now() + 16 * 60_000), /Stale native/);
  const changed = JSON.parse(await fs.readFile(path.join(out, 'host-preflight.report.json'), 'utf8'));
  changed.execution.targetId = 'wrong-host';
  const bytes = JSON.stringify(changed); await fs.writeFile(path.join(out, 'host-preflight.report.json'), bytes);
  await fs.writeFile(path.join(out, 'host-preflight.json'), JSON.stringify({ ...receipt, report: { ...receipt.report, sha256: digest(bytes) } }));
  await assert.rejects(readReceipt(out, 'host-preflight', approved, sources, {}, Date.now()), /execution\/receipt mismatch/);
});

test('failed, wrong-target, stale or wrong-source host reports cannot emit passing receipts', async t => {
  for (const [change, expected] of [
    [{ exitCode: 1 }, /exit/], [{ manifest: { ...manifest, topology: { targetId: 'another' } } }, /target/],
    [{ now: Date.now() + 6 * 60_000 }, /Stale/], [{ ciRun: { ...ciRun, conclusion: 'failure' } }, /Successful/]
  ]) {
    const out = await temporary(t), report = await passingReport();
    await assert.rejects(saveHostProducerResult({ repo, report, exitCode: 0, manifest, approved, ciRun, out, ...change }), expected);
    assert.deepEqual(await fs.readdir(out), []);
  }
  const out = await temporary(t), report = await passingReport();
  report.producer.sha256 = '0'.repeat(64);
  await assert.rejects(saveHostProducerResult({ repo, report, exitCode: 0, manifest, approved, ciRun, out }), /source changed/);
  assert.deepEqual(await fs.readdir(out), []);
});
