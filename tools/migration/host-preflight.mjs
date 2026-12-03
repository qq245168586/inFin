import fs from 'node:fs/promises';
import { constants, createReadStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const HOST_PREFLIGHT_SCOPE = 'non-destructive-host-capabilities';
const POSTGRES_PROBE_OS_USERS = new Set(['infini_pg_verify']);
const RUNUSER = '/usr/sbin/runuser';
const CLEAN_ENV = '/usr/bin/env';
export const REMAINING_HOST_GATES = Object.freeze([
  'candidate-services-and-runtime-environment', 'runtime-role-isolation-and-systemd-sandbox',
  'nginx-config-and-tls-wss-media-static-end-to-end', 'broker-exclusive-publisher-authority',
  'consistent-source-cut-and-drained-write-state', 'capacity-under-real-workload', 'authenticated-host-provenance'
]);
const fail = code => { throw Object.assign(new Error(code), { code }); };
const requireThat = (ok, code) => { if (!ok) fail(code); };
const digest = value => createHash('sha256').update(value).digest('hex');
const absolute = value => typeof value === 'string' && path.isAbsolute(value) && !/[\x00-\x1f\x7f]/.test(value);
const integer = value => Number.isSafeInteger(value) && value > 0;
const name = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(value);
function exactKeys(value, keys) {
  requireThat(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key)), 'INVALID_PREFLIGHT_CONFIG');
}

/** Non-secret policy only. Existing services are observed, never contacted or stopped. */
export function alibabaLinux4Profile(targetId) {
  return { schemaVersion: 1, targetId, expectedOs: { id: 'alinux', major: '4' },
    minimums: { cpuCount: 2, totalMemoryMiB: 1024, availableMemoryMiB: 768, diskAvailableMiB: 1024 },
    binaries: { node: '/usr/bin/node', postgres: '/opt/infini-postgresql/17.9/bin/postgres',
      psql: '/opt/infini-postgresql/17.9/bin/psql', ffmpeg: '/usr/bin/ffmpeg', id: '/usr/bin/id' },
    postgres: { socketDirectory: '/run/infini-pg-verify', port: 55439, user: 'infini_pg_verify',
      database: 'postgres', socketOwner: 'infini_pg_verify', expectedMajor: 17 },
    existingPorts: [{ name: 'legacy-api', port: 3100 }, { name: 'nginx', port: 443 },
      { name: 'mqtt-gateway', port: 3205 }, { name: 'emqx-websocket', port: 8083 }],
    candidatePorts: ['platform', 'course', 'coach', 'device', 'asset', 'tv-api', 'ops', 'gateway'].map((name, i) => ({ name, port: 4410 + i })),
    systemdDirectories: ['/etc/systemd/system', '/run/systemd/system', '/usr/lib/systemd/system', '/lib/systemd/system'],
    newPaths: ['/etc/infini/owners', '/opt/infini/current'],
    requiredPaths: [{ name: 'legacy-api-directory', path: '/srv/infini-releases/20261129-97df2ff/apps/server', type: 'directory', access: 'rx' },
      { name: 'postgres-socket-directory', path: '/run/infini-pg-verify', type: 'directory', access: 'rx' },
      { name: 'systemd-install-directory', path: '/etc/systemd/system', type: 'directory', access: 'rx' }],
    diskPaths: ['/srv', '/opt', '/var/tmp'], scratchRoot: '/var/tmp' };
}

export function validateHostConfig(input) {
  exactKeys(input, ['schemaVersion', 'targetId', 'expectedOs', 'minimums', 'binaries', 'postgres', 'existingPorts',
    'candidatePorts', 'systemdDirectories', 'newPaths', 'requiredPaths', 'diskPaths', 'scratchRoot']);
  requireThat(input.schemaVersion === 1 && name(input.targetId), 'INVALID_PREFLIGHT_CONFIG');
  exactKeys(input.expectedOs, ['id', 'major']);
  requireThat(name(input.expectedOs.id) && /^\d+$/.test(input.expectedOs.major), 'INVALID_OS_POLICY');
  exactKeys(input.minimums, ['cpuCount', 'totalMemoryMiB', 'availableMemoryMiB', 'diskAvailableMiB']);
  requireThat(['cpuCount', 'totalMemoryMiB', 'availableMemoryMiB', 'diskAvailableMiB'].every(key => integer(input.minimums[key])), 'INVALID_CAPACITY_POLICY');
  exactKeys(input.binaries, ['node', 'postgres', 'psql', 'ffmpeg', 'id']);
  requireThat(['node', 'postgres', 'psql', 'ffmpeg', 'id'].every(key => absolute(input.binaries[key])), 'EXPLICIT_BINARY_PATHS_REQUIRED');
  exactKeys(input.postgres, ['socketDirectory', 'port', 'user', 'database', 'socketOwner', 'expectedMajor', 'osUser']);
  requireThat(absolute(input.postgres.socketDirectory) && integer(input.postgres.port) && input.postgres.port <= 65535
    && ['user', 'database', 'socketOwner'].every(key => name(input.postgres[key])) && input.postgres.expectedMajor === 17, 'INVALID_POSTGRES_POLICY');
  if (Object.hasOwn(input.postgres, 'osUser')) requireThat(POSTGRES_PROBE_OS_USERS.has(input.postgres.osUser)
    && input.postgres.osUser === input.postgres.socketOwner, 'POSTGRES_OS_USER_NOT_ALLOWED');
  for (const key of ['existingPorts', 'candidatePorts']) {
    requireThat(Array.isArray(input[key]) && input[key].length > 0 && input[key].length <= 32, 'EXPLICIT_PORT_POLICY_REQUIRED');
    for (const row of input[key]) { exactKeys(row, ['name', 'port']); requireThat(name(row.name) && integer(row.port) && row.port <= 65535, 'INVALID_PORT_POLICY'); }
  }
  const ports = [...input.existingPorts, ...input.candidatePorts];
  requireThat(new Set(ports.map(row => row.port)).size === ports.length && new Set(ports.map(row => row.name)).size === ports.length, 'OVERLAPPING_PORT_POLICY');
  for (const key of ['systemdDirectories', 'newPaths', 'diskPaths']) {
    requireThat(Array.isArray(input[key]) && input[key].length > 0 && input[key].length <= 32 && input[key].every(absolute), 'INVALID_PATH_POLICY');
  }
  requireThat(absolute(input.scratchRoot) && Array.isArray(input.requiredPaths) && input.requiredPaths.length > 0 && input.requiredPaths.length <= 128, 'INVALID_PATH_POLICY');
  for (const row of input.requiredPaths) {
    exactKeys(row, ['name', 'path', 'type', 'access']);
    requireThat(name(row.name) && absolute(row.path) && ['file', 'directory'].includes(row.type) && ['r', 'rx', 'rw', 'rwx'].includes(row.access), 'INVALID_PATH_POLICY');
  }
  requireThat(new Set(input.requiredPaths.map(row => row.name)).size === input.requiredPaths.length, 'DUPLICATE_PATH_LABEL');
  return structuredClone(input);
}

export function parseOsRelease(text) {
  const result = {};
  for (const line of text.split('\n')) {
    const match = /^(ID|VERSION_ID|PRETTY_NAME)=(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2];
    if (/^".*"$|^'.*'$/.test(value)) value = value.slice(1, -1).replace(/\\(["\\$`])/g, '$1');
    requireThat(!/[\x00-\x1f\x7f]/.test(value), 'INVALID_OS_RELEASE'); result[match[1]] = value;
  }
  requireThat(result.ID && result.VERSION_ID && result.PRETTY_NAME, 'INCOMPLETE_OS_RELEASE');
  return { id: result.ID, versionId: result.VERSION_ID, prettyName: result.PRETTY_NAME };
}

export function parseMemory(text) {
  const read = key => {
    const match = new RegExp(`^${key}:\\s+(\\d+) kB$`, 'm').exec(text);
    requireThat(match, 'MEMORY_METRIC_UNAVAILABLE'); const value = Number(match[1]) * 1024;
    requireThat(integer(value), 'INVALID_MEMORY_METRIC'); return value;
  };
  return { totalBytes: read('MemTotal'), availableBytes: read('MemAvailable') };
}

export function parseTcpListeners(text) {
  requireThat(/^\s*sl\s+local_address\s+rem(?:ote)?_address\s+st\s/m.test(text), 'INVALID_PROC_TCP');
  const ports = new Set();
  for (const line of text.trim().split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/);
    requireThat(fields.length >= 4 && /^[0-9A-Fa-f]+:[0-9A-Fa-f]{4}$/.test(fields[1]), 'INVALID_PROC_TCP');
    if (fields[3] === '0A') ports.add(parseInt(fields[1].split(':')[1], 16));
  }
  return [...ports].sort((a, b) => a - b);
}

export function systemdConflict(entry) {
  return /^infini-owner@[^/]*\.service(?:\.d)?$/.test(entry)
    || /^infini-(gateway|publisher)\.service(?:\.d)?$/.test(entry);
}

export function probeEnvironment(extra = {}) {
  return { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C', HOME: '/nonexistent',
    PGPASSFILE: '/dev/null', PGSERVICEFILE: '/dev/null', PGSYSCONFDIR: '/nonexistent', PSQL_HISTORY: '/dev/null',
    PGCONNECT_TIMEOUT: '3', PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=3000 -c lock_timeout=1000', ...extra };
}

/** Fixed argv only, no shell; output and runtime bounded, child is reaped before return. */
export async function executeProbe(binary, args, { fd, timeoutMs = 10000, maxBytes = 2 * 1024 * 1024, scratch, signal, processGroup = false } = {}) {
  if (signal?.aborted) return { code: null, error: 'PROBE_ABORTED', stdout: Buffer.alloc(0) };
  return new Promise(resolve => {
    const child = spawn(binary, args, { env: probeEnvironment(scratch ? { TMPDIR: scratch } : {}), detached: processGroup,
      stdio: ['ignore', 'pipe', 'pipe', ...(fd === undefined ? [] : [fd])] });
    let stdout = [], count = 0, error;
    const terminate = code => {
      error ||= code;
      // runuser forks psql; kill only the new, owned process group on timeout/abort.
      if (processGroup && child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch (issue) { if (issue.code !== 'ESRCH') child.kill('SIGKILL'); } }
      else child.kill('SIGKILL');
    };
    const abort = () => terminate('PROBE_ABORTED'); signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => terminate('PROBE_TIMEOUT'), timeoutMs);
    child.stdout.on('data', bytes => { count += bytes.length; if (count > maxBytes) terminate('PROBE_OUTPUT_LIMIT'); else stdout.push(bytes); });
    child.stderr.on('data', bytes => { count += bytes.length; if (count > maxBytes) terminate('PROBE_OUTPUT_LIMIT'); });
    child.on('error', () => { error ||= 'PROBE_START_FAILED'; });
    child.once('close', code => { clearTimeout(timer); signal?.removeEventListener('abort', abort); resolve({ code, error, stdout: Buffer.concat(stdout) }); });
  });
}

async function hashBinary(filename) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}
async function readBounded(filename, maxBytes = 1024 * 1024) {
  const file = await fs.open(filename, 'r');
  try { const buffer = Buffer.alloc(maxBytes + 1); let length = 0;
    while (length < buffer.length) { const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
      if (!bytesRead) break; length += bytesRead; }
    requireThat(length <= maxBytes, 'PROBE_INPUT_LIMIT'); return buffer.subarray(0, length).toString('utf8');
  } finally { await file.close(); }
}
function checked(result) { requireThat(!result.error && result.code === 0, result.error || 'PROBE_EXIT_FAILED'); return result.stdout.toString('utf8'); }
const flagsContain = (text, value) => text.split('\n').some(line => line.trim().split(/\s+/)[1]?.split(',').includes(value));
export function parseProtocols(text) {
  let section = '', inputs = [];
  for (const line of text.split('\n')) {
    if (line.trim() === 'Input:') section = 'input';
    else if (line.trim() === 'Output:') section = 'output';
    else if (section === 'input' && /^\s+[a-z][a-z0-9_]*\s*$/.test(line)) inputs.push(line.trim());
  }
  return [...new Set(inputs)].sort();
}

/** Private generated files only. The default /dev/fd protocol works on FFmpeg 6. */
export async function probeFfmpeg(binary, scratchRoot, signal) {
  const scratch = await fs.mkdtemp(path.join(scratchRoot, 'infini-host-capability-'));
  try {
    await fs.chmod(scratch, 0o700);
    const run = async args => executeProbe(binary, ['-nostdin', '-hide_banner', ...args], { scratch, timeoutMs: 30000, signal });
    const version = checked(await run(['-version']));
    const match = /^ffmpeg version (\S+)/.exec(version); requireThat(match, 'FFMPEG_VERSION_UNAVAILABLE');
    const libraries = {};
    for (const line of version.split('\n')) {
      const lib = /^(lib(?:av\w+|sw\w+|postproc))\s+(\d+)\.\s*(\d+)\.\s*(\d+)/.exec(line);
      if (lib) libraries[lib[1]] = `${lib[2]}.${lib[3]}.${lib[4]}`;
    }
    const protocols = parseProtocols(checked(await run(['-protocols'])));
    requireThat(protocols.includes('file'), 'FFMPEG_FILE_PROTOCOL_REQUIRED');
    const encoders = checked(await run(['-encoders'])), decoders = checked(await run(['-decoders']));
    const filters = checked(await run(['-filters'])), demuxers = checked(await run(['-demuxers']));
    requireThat(flagsContain(encoders, 'mpeg4') && flagsContain(encoders, 'mjpeg') && flagsContain(decoders, 'mpeg4')
      && flagsContain(filters, 'testsrc2') && flagsContain(filters, 'scale') && flagsContain(demuxers, 'mov') && libraries.libavcodec, 'FFMPEG_REQUIRED_CODEC_UNAVAILABLE');
    const tail = path.join(scratch, 'tail.mp4'), fast = path.join(scratch, 'fast.mp4');
    checked(await run(['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=12', '-t', '3',
      '-c:v', 'mpeg4', '-q:v', '2', '-threads', '1', '-y', tail]));
    checked(await run(['-loglevel', 'error', '-i', tail, '-c', 'copy', '-movflags', '+faststart', '-y', fast]));
    const tailBytes = await fs.readFile(tail), fastBytes = await fs.readFile(fast);
    requireThat(tailBytes.length > 256 * 1024 && tailBytes.lastIndexOf('moov') > tailBytes.indexOf('mdat'), 'FFMPEG_TAIL_MOOV_FIXTURE_INVALID');
    requireThat(fastBytes.indexOf('moov') > 0 && fastBytes.indexOf('moov') < fastBytes.indexOf('mdat'), 'FFMPEG_FASTSTART_FIXTURE_INVALID');
    const decode = async filename => {
      const before = await fs.lstat(filename); requireThat(before.isFile() && !before.isSymbolicLink(), 'UNSAFE_PROBE_FILE');
      const handle = await fs.open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await handle.stat(); requireThat(stat.isFile() && stat.ino === before.ino && stat.dev === before.dev, 'UNSAFE_PROBE_FILE');
        return await executeProbe(binary, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1',
          '-protocol_whitelist', 'file', '-format_whitelist', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0',
          '-i', '/dev/fd/3', '-frames:v', '1', '-vf', 'scale=160:-2', '-c:v', 'mjpeg', '-threads', '1', '-f', 'image2pipe', 'pipe:1'],
        { fd: handle.fd, timeoutMs: 15000, scratch, signal });
      } finally { await handle.close(); }
    };
    for (const filename of [tail, fast]) {
      const result = await decode(filename); checked(result);
      requireThat(result.stdout.length > 100 && result.stdout.subarray(0, 3).toString('hex') === 'ffd8ff', 'FFMPEG_JPEG_INVALID');
    }
    const playlist = path.join(scratch, 'playlist.txt');
    await fs.writeFile(playlist, `ffconcat version 1.0\nfile '${tail}'\n`, { mode: 0o600 });
    const rejected = await decode(playlist);
    requireThat(!rejected.error && rejected.code !== 0 && rejected.stdout.length === 0, 'FFMPEG_PLAYLIST_NOT_REJECTED');
    return { version: match[1], binarySha256: await hashBinary(binary), libraries, protocols, localInput: 'dev-fd',
      tailMoovSeek: true, faststart: true, jpegEncode: true, playlistRejected: true,
      testContext: 'private-generated-fixtures-as-invoking-user', runtimeSandboxVerified: false };
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}

const PG_QUERY = "SELECT current_setting('server_version_num'),current_setting('port'),current_setting('transaction_read_only'),current_user";
export async function runHostPreflight(input, dependencies = {}) {
  const config = validateHostConfig(input);
  const signal = dependencies.signal;
  const io = { read: readBounded, stat: fs.stat, lstat: fs.lstat, access: fs.access, readdir: fs.readdir,
    statfs: fs.statfs, execute: (binary, args, options) => executeProbe(binary, args, { ...options, signal }),
    ffmpeg: (binary, scratch) => probeFfmpeg(binary, scratch, signal), hash: hashBinary,
    cpus: () => os.availableParallelism(), hostname: () => os.hostname(), uid: () => process.getuid?.() ?? null,
    euid: () => process.geteuid?.() ?? null,
    platform: () => process.platform, ...dependencies };
  const report = { schemaVersion: 1, kind: 'host-preflight', scope: HOST_PREFLIGHT_SCOPE, readOnly: true, finalAcceptance: false,
    createdAt: new Date().toISOString(), policy: config, policySha256: digest(JSON.stringify(config)), ok: false,
    producer: { path: 'tools/migration/host-preflight.mjs', sha256: await hashBinary(fileURLToPath(import.meta.url)) },
    execution: { location: 'target-host', targetId: config.targetId, hostnameSha256: digest(io.hostname()),
      invokingUid: io.uid(), invokingEuid: io.euid(), hostIdentityAuthenticated: false },
    assertions: [], details: { accessContext: 'invoking-user-only', serviceStateChanged: false, credentialContentsRead: false,
      portsReserved: false, observedOnly: true }, remainingGates: [...REMAINING_HOST_GATES] };
  const check = async (name, work) => {
    try { requireThat(!signal?.aborted, 'PREFLIGHT_ABORTED'); await work(); report.assertions.push({ name, status: 'passed' }); }
    catch (error) { report.assertions.push({ name, status: 'failed', code: /^[A-Z][A-Z0-9_]+$/.test(error.code || '') ? error.code : 'CHECK_FAILED' }); }
  };
  await check('actual-linux-os', async () => {
    requireThat(io.platform() === 'linux', 'LINUX_TARGET_REQUIRED');
    report.details.os = parseOsRelease(await io.read('/etc/os-release'));
    requireThat(report.details.os.id === config.expectedOs.id && report.details.os.versionId.split('.')[0] === config.expectedOs.major, 'OS_POLICY_MISMATCH');
  });
  await check('actual-systemd-manager', async () => {
    requireThat((await io.read('/proc/1/comm')).trim() === 'systemd'
      && (await io.stat('/run/systemd/system')).isDirectory(), 'SYSTEMD_MANAGER_UNAVAILABLE');
    report.details.systemdManager = 'systemd-pid-1';
  });
  await check('available-cpu-memory', async () => {
    const memory = parseMemory(await io.read('/proc/meminfo')), cpuCount = io.cpus();
    report.details.resources = { cpuCount, ...memory, minimums: config.minimums };
    requireThat(cpuCount >= config.minimums.cpuCount && memory.totalBytes >= config.minimums.totalMemoryMiB * 1024 ** 2
      && memory.availableBytes >= config.minimums.availableMemoryMiB * 1024 ** 2, 'INSUFFICIENT_CPU_OR_MEMORY');
  });
  report.details.disks = [];
  for (const [index, filename] of config.diskPaths.entries()) await check(`disk-space-${index}`, async () => {
    const stat = await io.statfs(filename, { bigint: true }); const availableBytes = Number(stat.bavail * stat.bsize);
    report.details.disks.push({ path: filename, availableBytes });
    requireThat(Number.isSafeInteger(availableBytes) && availableBytes >= config.minimums.diskAvailableMiB * 1024 ** 2, 'INSUFFICIENT_DISK_SPACE');
  });
  await check('observed-listeners-and-unoccupied-candidate-ports', async () => {
    const tcp = parseTcpListeners(await io.read('/proc/net/tcp'));
    let tcp6 = []; try { tcp6 = parseTcpListeners(await io.read('/proc/net/tcp6')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const listeners = new Set([...tcp, ...tcp6]);
    report.details.ports = { existing: config.existingPorts.map(row => ({ ...row, listening: listeners.has(row.port) })),
      candidate: config.candidatePorts.map(row => ({ ...row, listening: listeners.has(row.port) })),
      postgresTcpListening: listeners.has(config.postgres.port), protocol: 'proc-net-tcp-and-tcp6-listen-snapshot' };
    requireThat(report.details.ports.existing.every(row => row.listening), 'EXPECTED_LISTENER_ABSENT');
    requireThat(report.details.ports.candidate.every(row => !row.listening) && !listeners.has(config.postgres.port), 'CANDIDATE_PORT_CONFLICT');
  });
  await check('systemd-unit-and-new-directory-conflicts', async () => {
    const conflicts = [], inspectedDirectories = [];
    for (const directory of config.systemdDirectories) {
      try { const entries = await io.readdir(directory); inspectedDirectories.push(directory);
        for (const entry of entries.filter(systemdConflict)) conflicts.push(path.join(directory, entry));
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    for (const filename of config.newPaths) { try { await io.lstat(filename); conflicts.push(filename); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
    report.details.conflicts = { inspectedDirectories, paths: conflicts };
    requireThat(inspectedDirectories.length > 0, 'SYSTEMD_DIRECTORIES_UNAVAILABLE');
    requireThat(conflicts.length === 0, 'EXISTING_CANDIDATE_PATH_CONFLICT');
  });
  report.details.paths = [];
  for (const item of config.requiredPaths) await check(`file-access-${item.name}`, async () => {
    const stat = await io.stat(item.path);
    requireThat(item.type === 'file' ? stat.isFile() : stat.isDirectory(), 'REQUIRED_PATH_TYPE_MISMATCH');
    await io.access(item.path, (item.access.includes('r') ? constants.R_OK : 0) | (item.access.includes('w') ? constants.W_OK : 0)
      | (item.access.includes('x') ? constants.X_OK : 0));
    report.details.paths.push({ name: item.name, path: item.path, type: item.type, access: item.access, uid: stat.uid, gid: stat.gid, mode: stat.mode & 0o777 });
  });
  await check('node-version-and-register-hooks', async () => {
    const result = checked(await io.execute(config.binaries.node, ['--input-type=module', '-e',
      'import{registerHooks}from"node:module";process.stdout.write(JSON.stringify({version:process.versions.node,registerHooks:typeof registerHooks==="function"}))']));
    const value = JSON.parse(result), [major, minor] = String(value.version).split('.').map(Number);
    requireThat(/^\d+\.\d+\.\d+$/.test(value.version) && value.registerHooks === true && (major > 22 || major === 22 && minor >= 15), 'NODE_RUNTIME_INCOMPATIBLE');
    report.details.node = { version: value.version, registerHooks: true, binarySha256: await io.hash(config.binaries.node) };
  });
  await check('postgres-binaries-socket-owner-and-read-only-server', async () => {
    const osUser = config.postgres.osUser;
    let targetUid, psql = args => io.execute(config.binaries.psql, args);
    if (osUser !== undefined) {
      requireThat(io.uid() === 0 && io.euid() === 0, 'POSTGRES_OS_USER_REQUIRES_ROOT');
      requireThat(io.platform() === 'linux', 'POSTGRES_OS_USER_REQUIRES_LINUX');
      for (const binary of [RUNUSER, CLEAN_ENV]) {
        const stat = await io.stat(binary);
        requireThat(stat.isFile() && stat.uid === 0 && (stat.mode & 0o022) === 0, 'UNTRUSTED_PEER_SWITCH_EXECUTABLE');
        await io.access(binary, constants.X_OK);
      }
      targetUid = Number(checked(await io.execute(config.binaries.id, ['-u', osUser])).trim());
      requireThat(Number.isSafeInteger(targetUid) && targetUid > 0, 'POSTGRES_OS_USER_UID_INVALID');
      const prefix = ['--user', osUser, '--', CLEAN_ENV, '-i',
        ...Object.entries(probeEnvironment()).map(([key, value]) => `${key}=${value}`), config.binaries.psql];
      psql = args => io.execute(RUNUSER, [...prefix, ...args], { processGroup: true });
    }
    const probeIdentity = { mode: osUser === undefined ? 'direct' : 'explicit-runuser', invokingUid: io.uid(), invokingEuid: io.euid(),
      osUser: osUser ?? null, resolvedOsUid: targetUid ?? io.euid(), databaseUser: null,
      evidence: osUser === undefined ? 'invoking-effective-uid' : 'allowlisted-runuser-target-uid' };
    report.details.postgres = { probeIdentity };
    const versions = {};
    for (const key of ['postgres', 'psql']) {
      const output = checked(await (key === 'psql' ? psql(['--version']) : io.execute(config.binaries[key], ['--version'])));
      const match = /\(PostgreSQL\) (\d+\.\d+(?:\.\d+)?)/.exec(output);
      requireThat(match && Number(match[1].split('.')[0]) === config.postgres.expectedMajor, 'POSTGRES_BINARY_VERSION_MISMATCH'); versions[key] = match[1];
    }
    const socket = path.join(config.postgres.socketDirectory, `.s.PGSQL.${config.postgres.port}`), stat = await io.lstat(socket);
    requireThat(stat.isSocket(), 'POSTGRES_SOCKET_REQUIRED');
    const owner = targetUid ?? Number(checked(await io.execute(config.binaries.id, ['-u', config.postgres.socketOwner])).trim());
    requireThat(Number.isSafeInteger(owner) && owner >= 0 && stat.uid === owner, 'POSTGRES_SOCKET_OWNER_MISMATCH');
    const values = checked(await psql(['-X', '-w', '-A', '-t', '-F', '\t', '-h', config.postgres.socketDirectory,
      '-p', String(config.postgres.port), '-U', config.postgres.user, '-d', config.postgres.database, '-c', PG_QUERY])).trim().split('\t');
    requireThat(values.length === 4 && Math.floor(Number(values[0]) / 10000) === config.postgres.expectedMajor
      && Number(values[1]) === config.postgres.port && values[2] === 'on' && values[3] === config.postgres.user, 'POSTGRES_SERVER_PROBE_MISMATCH');
    probeIdentity.databaseUser = values[3];
    report.details.postgres = { probeIdentity, binaryVersions: versions, serverVersionNum: Number(values[0]), port: Number(values[1]),
      readOnlyTransaction: true, socketOwnerUid: owner, credentialSource: 'none-no-password-prompt-no-passfile', runtimeRoleIsolationVerified: false };
  });
  await check('ffmpeg-real-seekable-mp4-jpeg-and-playlist-rejection', async () => {
    report.details.ffmpeg = await io.ffmpeg(config.binaries.ffmpeg, config.scratchRoot);
  });
  report.ok = report.assertions.every(item => item.status === 'passed');
  return report;
}

async function main(args) {
  if (args.length === 2 && args[0] === '--print-alibaba-linux4-profile') {
    requireThat(name(args[1]), 'INVALID_TARGET_ID'); process.stdout.write(JSON.stringify(alibabaLinux4Profile(args[1]), null, 2) + '\n'); return;
  }
  requireThat(args.length === 2 && args[0] === '--config' && absolute(args[1]), 'USAGE_HOST_PREFLIGHT_CONFIG_ABSOLUTE_PATH');
  const controller = new AbortController(), abort = () => controller.abort();
  process.once('SIGTERM', abort); process.once('SIGINT', abort);
  const timeout = setTimeout(abort, 240000); timeout.unref();
  try {
    const report = await runHostPreflight(JSON.parse(await readBounded(args[1], 64 * 1024)), { signal: controller.signal });
    process.stdout.write(JSON.stringify(report, null, 2) + '\n'); process.exitCode = report.ok ? 0 : 1;
  } finally { clearTimeout(timeout); process.off('SIGTERM', abort); process.off('SIGINT', abort); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { process.stderr.write(`Host preflight refused: ${/^[A-Z0-9_]+$/.test(error.code || '') ? error.code : 'PREFLIGHT_FAILED'}\n`); process.exitCode = 1; });
}
