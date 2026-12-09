import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateCandidateConfig, writeCandidateConfig } from './postgres-candidate-config.mjs';

const owners = ['platform', 'course', 'coach', 'device', 'asset', 'tv-api', 'ops'];
const oss = {
  OSS_ACCESS_KEY_ID: 'test-oss-id', OSS_ACCESS_KEY_SECRET: 'test-oss-secret-never-print',
  OSS_BUCKET: 'existing-media', OSS_ENDPOINT: 'https://oss-cn-test.example',
  OSS_PUBLIC_BASE_URL: 'https://media.example/existing', OSS_OBJECT_PREFIX: '/media/original/',
};
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'infini-candidate-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directories = Object.fromEntries(['media', 'package', 'diagnostics', 'ops', 'backup'].map(k => [k, path.join(root, k)]));
  const configRoot = path.join(root, 'config');
  for (const dir of [...Object.values(directories), configRoot, path.join(root, 'live'), path.join(root, 'artifact with spaces')]) await fs.mkdir(dir);
  await fs.writeFile(path.join(root, 'live', 'original.json'), 'unchanged');
  const input = {
    credentials: { runtime: Object.fromEntries(owners.slice(0, 5).map(name => [name, {
      host: '/run/infini-pg-verify', port: 55439, database: `infini_${name}`, user: `run_${name}`, password: `private-${name}-password`,
    }])), keyBase64: Buffer.alloc(32, 7).toString('base64'), keyId: 'import-key' },
    effectiveEnv: { INFINI_COMPAT_BASIC_AUTH: 'Basic b2xkOmNsaWVudA==', MQTT_AUTH_PASSWORD: 'old-device-password',
      MQTT_URL: 'mqtts://broker.example:8883', MQTT_USERNAME: 'old-client', MQTT_PASSWORD: 'old-outbound-password',
      INFINI_ASSET_FFMPEG_PATH: '/usr/bin/ffmpeg', INFINI_PUBLIC_BASE_URL: 'https://example.test/infini',
      INFINI_DATA_ROOT: path.join(root, 'live'), DO_NOT_COPY: 'old-secret' },
    directories, configRoot, liveDataRoots: [path.join(root, 'live')], artifactRoot: path.join(root, 'artifact with spaces'),
    publicOrigin: 'https://example.test', ports: Object.fromEntries([...owners, 'gateway'].map((k, i) => [k, 4410 + i])),
  };
  return { root, input };
}

test('all nine services preserve compatibility, isolate credentials and never auto-open', async t => {
  const { input } = await fixture(t); const before = structuredClone(input);
  const result = await generateCandidateConfig(input);
  assert.deepEqual(input, before); assert.equal(Object.keys(result.env).length, 9);
  assert.equal(Object.keys(result.systemd).length, 9);
  const { platform, publisher, ops, asset, device } = result.env;
  assert.equal(platform.INFINI_PLATFORM_LIFECYCLE_ENABLED, '0');
  assert.equal(platform.INFINI_COMPAT_BASIC_AUTH, input.effectiveEnv.INFINI_COMPAT_BASIC_AUTH);
  assert.equal(platform.MQTT_AUTH_PASSWORD, 'old-device-password');
  assert.equal(platform.INFINI_PRESERVATION_KEY_HEX, Buffer.alloc(32, 7).toString('hex'));
  assert.equal(device.INFINI_DEVICE_CREDENTIAL_KEY_HEX, platform.INFINI_PRESERVATION_KEY_HEX);
  assert.deepEqual(JSON.parse(platform.INFINI_MQTT_SERVICE_CREDENTIALS), [
    { username: publisher.MQTT_USERNAME, password: publisher.MQTT_PASSWORD },
    { username: ops.MQTT_USERNAME, password: ops.MQTT_PASSWORD },
  ]);
  assert.notEqual(publisher.MQTT_USERNAME, ops.MQTT_USERNAME);
  assert.notEqual(publisher.MQTT_PASSWORD, ops.MQTT_PASSWORD);
  assert.ok(publisher.MQTT_PASSWORD.length >= 32);
  for (const name of owners.slice(0, 5)) assert.equal(result.env[name].INFINI_DB_POOL_SIZE, '2');
  for (const name of ['tv-api', 'ops', 'gateway']) assert.ok(!Object.keys(result.env[name]).some(k => k.startsWith('INFINI_DB_')));
  assert.equal(publisher.INFINI_DB_USER, result.env.coach.INFINI_DB_USER);
  assert.equal(asset.INFINI_DIAGNOSTIC_ROOT, ops.INFINI_DIAGNOSTIC_ROOT);
  assert.equal(result.users.asset, result.users.ops); assert.notEqual(result.users.asset, 'root');
  for (const name of [...owners.slice(0, 5), 'publisher']) {
    assert.equal(result.env[name].INFINI_DB_HOST, '/run/infini-pg-verify');
    assert.equal(result.env[name].INFINI_DB_PORT, '55439');
    assert.match(result.systemd[`infini-candidate-${name}.service`], /SupplementaryGroups=infini_pg_verify/);
    assert.notEqual(result.users[name], 'pgverify');
  }
  for (const name of ['tv-api', 'ops', 'gateway']) assert.doesNotMatch(result.systemd[`infini-candidate-${name}.service`], /SupplementaryGroups=/);
  assert.match(result.systemd['infini-candidate-publisher.service'], /Restart=no/);
  assert.match(result.systemd['infini-candidate-publisher.service'], /ConditionPathExists=.*open-writes-authorized/);
  assert.doesNotMatch(Object.values(result.systemd).join('\n'), /WantedBy|Wants=|Requires=|ExecStartPre/);
  assert.notEqual(publisher.INFINI_COACH_BROKER_AUTHORITY, 'exclusive-rights-externally-verified');
  assert.ok(Object.values(result.env).every(env => !('DO_NOT_COPY' in env)));
  assert.match(result.brokerAcl, new RegExp(`user ${publisher.MQTT_USERNAME}`));
  assert.equal(await fs.readFile(path.join(input.liveDataRoots[0], 'original.json'), 'utf8'), 'unchanged');
  const second = await generateCandidateConfig(input);
  assert.notEqual(second.env.publisher.MQTT_PASSWORD, publisher.MQTT_PASSWORD);
  assert.notEqual(second.env.platform.INFINI_INTERNAL_TOKEN, platform.INFINI_INTERNAL_TOKEN);
});

test('Broker fragments distinguish legacy Mosquitto from ordered EMQX publish fencing', async t => {
  const { input, root } = await fixture(t);
  const result = await generateCandidateConfig(input);
  const mosquitto = result.files['broker-acl.fragment'];
  assert.equal(mosquitto, result.brokerAcl);
  assert.match(mosquitto, /Mosquitto format.*NOT EMQX/);
  assert.ok(mosquitto.includes(`user ${result.env.publisher.MQTT_USERNAME}\n`));
  assert.ok(mosquitto.includes(`user ${result.env.ops.MQTT_USERNAME}\n`));
  const emqx = result.files['broker-emqx-acl.fragment'];
  assert.equal(emqx, result.brokerEmqxAcl);
  assert.match(emqx, /EMQX 5\.8\.9/);
  assert.match(emqx, /BEFORE.*localhost.*wildcard.*allow/);
  assert.match(emqx, /NOT a complete authorization configuration/);
  assert.match(emqx, /Never applied automatically/);
  const topics = '["infini/tv/control","infini/tv/control/#","infini/tv/session","infini/tv/session/#"]';
  assert.deepEqual(emqx.split('\n').filter(line => line && !line.startsWith('%%')), [
    `{allow,{username,"${result.env.publisher.MQTT_USERNAME}"},publish,${topics}}.`,
    `{deny,all,publish,${topics}}.`,
  ]);
  for (const value of [result.env.publisher.MQTT_PASSWORD, result.env.ops.MQTT_PASSWORD, result.env.platform.MQTT_AUTH_PASSWORD]) {
    assert.ok(!mosquitto.includes(value)); assert.ok(!emqx.includes(value));
  }
  assert.doesNotMatch(Object.values(result.systemd).join('\n'), /broker.*acl|emqx|mosquitto/i);
  const out = path.join(root, 'broker-config');
  await writeCandidateConfig(input, out);
  const written = await fs.readFile(path.join(out, 'broker-emqx-acl.fragment'), 'utf8');
  const publisherEnv = await fs.readFile(path.join(out, 'env', 'publisher.env'), 'utf8');
  const username = publisherEnv.match(/^MQTT_USERNAME="([a-zA-Z0-9_-]+)"$/m)[1];
  assert.ok(written.includes(`{username,"${username}"}`));
  assert.equal((await fs.stat(path.join(out, 'broker-emqx-acl.fragment'))).mode & 0o777, 0o600);
  assert.ok((await fs.stat(path.join(out, 'broker-acl.fragment'))).isFile());
});

for (const mqttUrl of [undefined, 'wss://114.215.185.184/infini/mqtt', 'ws://127.0.0.1:8083/mqtt'])
test(`generated environments satisfy actual runtime loaders and reserved MQTT auth: ${mqttUrl ?? 'mqtts'}`, async t => {
  const { input } = await fixture(t);
  if (mqttUrl) input.mqttUrl = mqttUrl;
  if (mqttUrl?.startsWith('ws:')) input.effectiveEnv.INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK = '1';
  const result = await generateCandidateConfig(input);
  assert.equal(result.env.publisher.MQTT_URL, mqttUrl ?? input.effectiveEnv.MQTT_URL);
  assert.equal(result.env.ops.MQTT_URL, result.env.publisher.MQTT_URL);
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  const script = `
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import { loadOwnerProcessConfig, ownerRpc } from './src/services/service-runtime/config.ts';
    import { loadGatewayConfig } from './src/services/compat-gateway/config.ts';
    import { loadCoachPublisherConfig } from './src/services/coach-control/publisher-config.ts';
    import { createMqttPasswordGuard } from './src/services/platform-auth/mqtt-auth.ts';
    const env = JSON.parse(readFileSync(0, 'utf8'));
    for (const owner of ${JSON.stringify(owners)}) {
      const config = loadOwnerProcessConfig(env[owner]);
      for (const peer of ${JSON.stringify(owners)}) ownerRpc(config, peer);
    }
    loadGatewayConfig(env.gateway);
    assert.throws(() => loadCoachPublisherConfig(env.publisher));
    loadCoachPublisherConfig({ ...env.publisher, INFINI_COACH_BROKER_AUTHORITY: 'exclusive-rights-externally-verified' });
    const auth = createMqttPasswordGuard(env.platform);
    assert.equal(auth('old-device', env.platform.MQTT_AUTH_PASSWORD), true);
    for (const role of ['publisher', 'ops']) {
      assert.equal(auth(env[role].MQTT_USERNAME, env[role].MQTT_PASSWORD), true);
      assert.equal(auth(env[role].MQTT_USERNAME, env.platform.MQTT_AUTH_PASSWORD), false);
    }
  `;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: path.join(repo, 'apps/server'), input: JSON.stringify(result.env), encoding: 'utf8', timeout: 15000,
  });
  assert.equal(run.status, 0, run.stderr);
});

test('3100 ingress keeps public origin and resource prefix without generating Nginx or old alias changes', async t => {
  const { input } = await fixture(t);
  input.ports.gateway = 3100; input.publicOrigin = 'https://114.215.185.184';
  input.effectiveEnv.INFINI_PUBLIC_BASE_URL = 'https://114.215.185.184/infini';
  input.effectiveEnv.INFINI_MEDIA_X_ACCEL_PREFIX = '/_infini_media/';
  const result = await generateCandidateConfig(input);
  assert.equal(result.env.gateway.INFINI_GATEWAY_PORT, '3100');
  assert.equal(result.env.gateway.INFINI_GATEWAY_PUBLIC_ORIGIN, input.publicOrigin);
  assert.equal(result.env.asset.INFINI_PUBLIC_BASE_URL, input.effectiveEnv.INFINI_PUBLIC_BASE_URL);
  assert.equal(result.env.asset.INFINI_MEDIA_X_ACCEL_PREFIX, '');
  assert.ok(Object.keys(result.files).every(k => !k.includes('nginx')));
  assert.ok(Object.values(result.systemd).every(s => s.includes(`EnvironmentFile=${input.configRoot}/env/`)));
});

test('systemd scalar paths are literal while ExecStart and path lists retain word quoting', async t => {
  const { input, root } = await fixture(t);
  input.configRoot = path.join(root, 'config with spaces');
  input.directories.diagnostics = path.join(root, 'diagnostics with spaces');
  const result = await generateCandidateConfig(input);
  for (const name of [...owners, 'gateway', 'publisher']) {
    const text = result.systemd[`infini-candidate-${name}.service`];
    const values = Object.fromEntries(text.split('\n').filter(line => line.includes('=')).map(line => {
      const index = line.indexOf('='); return [line.slice(0, index), line.slice(index + 1)];
    }));
    assert.equal(values.WorkingDirectory, `${input.artifactRoot}/apps/server`);
    assert.equal(values.EnvironmentFile, `${input.configRoot}/env/${name}.env`);
    if (name === 'publisher') assert.equal(values.ConditionPathExists, `${input.configRoot}/open-writes-authorized`);
    else assert.equal(values.ConditionPathExists, undefined);
    const entry = name === 'gateway' ? 'compat-gateway/main.js' : name === 'publisher' ? 'coach-control/publisher-main.js' : 'service-runtime/main.js';
    assert.equal(values.ExecStart, `/usr/bin/node "${input.artifactRoot}/apps/server/dist/services/${entry}"`);
    assert.equal(values.ReadOnlyPaths, [input.artifactRoot, input.configRoot, input.directories.backup, ...input.liveDataRoots]
      .map(p => `"${p}"`).join(' '));
    const writes = name === 'asset' ? [input.directories.media, input.directories.package, input.directories.diagnostics]
      : name === 'ops' ? [input.directories.ops, input.directories.diagnostics] : [];
    assert.equal(values.ReadWritePaths, writes.length ? writes.map(p => `"${p}"`).join(' ') : undefined);
  }
});

function assertCleanSystemdVerification(run) {
  assert.equal(run.error, undefined, 'systemd-analyze could not execute');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr.trim(), '', 'systemd-analyze emitted diagnostics despite successful exit');
}

test('systemd verification rejects exit-zero warnings as well as nonzero exits', () => {
  assertCleanSystemdVerification({ status: 0, stderr: '' });
  for (const directive of ['WorkingDirectory', 'EnvironmentFile', 'ConditionPathExists']) {
    assert.throws(() => assertCleanSystemdVerification({ status: 0,
      stderr: `unit.service: ${directive}= path is not absolute: "/opt/infini/candidate"\n` }));
  }
  assert.throws(() => assertCleanSystemdVerification({ status: 1, stderr: '' }));
  assert.throws(() => assertCleanSystemdVerification({ status: null, stderr: '', error: new Error('spawn failed') }));
});

const parserExecutable = '#!/bin/sh\n# Parser fixture only; systemd-analyze must never execute this.\nexit 99\n';
async function nativeSystemdFixture(root, result) {
  const isolatedRoot = path.join(root, 'systemd-root');
  const inside = absolute => path.join(isolatedRoot, absolute.slice(1));
  const unitDirectory = inside('/etc/systemd/system');
  const { artifactRoot, configRoot, directories, live } = result.layout;
  for (const directory of [unitDirectory, inside('/usr/bin'), inside('/run'), inside('/var'),
    inside(`${artifactRoot}/apps/server`), inside(`${configRoot}/env`),
    ...Object.values(directories).map(inside), ...live.map(inside)]) {
    await fs.mkdir(directory, { recursive: true });
  }
  // Offline verify checks executable access, not execution. Never provision the host /usr/bin/node.
  const executable = inside('/usr/bin/node');
  await fs.writeFile(executable, parserExecutable, { mode: 0o755 });
  await fs.writeFile(inside('/etc/os-release'), 'ID=infini-parser-fixture\n');
  for (const name of ['sysinit', 'basic', 'shutdown', 'network-online', 'sockets', 'local-fs']) {
    await fs.writeFile(path.join(unitDirectory, `${name}.target`),
      `[Unit]\nDescription=Isolated ${name} target\nDefaultDependencies=no\n`);
  }
  await fs.writeFile(path.join(unitDirectory, 'system.slice'),
    '[Unit]\nDescription=Isolated system slice\nDefaultDependencies=no\n[Slice]\n');
  for (const [name, text] of Object.entries(result.systemd)) {
    await fs.writeFile(path.join(unitDirectory, name), text);
  }
  for (const [name, text] of Object.entries(result.files)) {
    if (name.startsWith('env/')) await fs.writeFile(inside(`${configRoot}/${name}`), text, { mode: 0o600 });
  }
  for (const entry of ['service-runtime/main.js', 'compat-gateway/main.js', 'coach-control/publisher-main.js']) {
    const file = inside(`${artifactRoot}/apps/server/dist/services/${entry}`);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '// Parser fixture only; never executed.\n');
  }
  return { isolatedRoot, unitDirectory, executable };
}

test('native parser fixture supplies executable and dependencies without changing generated units', async t => {
  const { input, root } = await fixture(t);
  const result = await generateCandidateConfig(input);
  const sandbox = await nativeSystemdFixture(root, result);
  assert.equal(result.layout.configRoot, path.join(root, 'config'));
  assert.ok(Object.values(result.systemd).every(text => !text.includes('/etc/infini/pg-candidate')));
  assert.equal(await fs.readFile(sandbox.executable, 'utf8'), parserExecutable);
  assert.equal((await fs.stat(sandbox.executable)).mode & 0o111, 0o111);
  assert.ok(sandbox.executable.startsWith(root + path.sep));
  for (const [name, text] of Object.entries(result.systemd)) {
    assert.equal(await fs.readFile(path.join(sandbox.unitDirectory, name), 'utf8'), text);
  }
  for (const name of ['sysinit.target', 'basic.target', 'shutdown.target', 'network-online.target', 'sockets.target', 'local-fs.target', 'system.slice']) {
    assert.ok((await fs.stat(path.join(sandbox.unitDirectory, name))).isFile());
  }
  await assert.rejects(fs.stat(path.join(sandbox.isolatedRoot, result.layout.configRoot.slice(1), 'open-writes-authorized')), { code: 'ENOENT' });
});

test('native systemd-analyze verifies all units without stderr diagnostics when available', async t => {
  const probe = spawnSync('systemd-analyze', ['--version'], { encoding: 'utf8', timeout: 5000 });
  if (probe.error?.code === 'ENOENT' && process.platform !== 'linux') {
    t.skip('systemd-analyze is not installed on this non-Linux host'); return;
  }
  assertCleanSystemdVerification(probe);
  const { input, root } = await fixture(t);
  const result = await generateCandidateConfig(input);
  const sandbox = await nativeSystemdFixture(root, result);
  const options = { encoding: 'utf8', timeout: 15000,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C',
      SYSTEMD_LOG_LEVEL: 'warning', SYSTEMD_COLORS: '0', SYSTEMD_URLIFY: '0' } };
  const verify = names => spawnSync('systemd-analyze', ['--root', sandbox.isolatedRoot, '--man=no', 'verify', ...names], options);
  assertCleanSystemdVerification(verify(Object.keys(result.systemd)));
  // Prove executable verification remains active inside the root, rather than suppressing missing-command errors.
  await fs.unlink(sandbox.executable);
  const missingExecutable = verify(['infini-candidate-platform.service']);
  assert.match(missingExecutable.stderr, /\/usr\/bin\/node.*(?:not executable|No such file)/);
  assert.throws(() => assertCleanSystemdVerification(missingExecutable));
  await fs.writeFile(sandbox.executable, parserExecutable, { mode: 0o755 });
  // Exercise the actual parser, not just exit status: these malformed scalar values may only warn.
  for (const directive of ['WorkingDirectory', 'EnvironmentFile', 'ConditionPathExists']) {
    const file = path.join(sandbox.unitDirectory, 'infini-candidate-publisher.service');
    const malformed = result.systemd['infini-candidate-publisher.service']
      .replace(new RegExp(`^${directive}=(.+)$`, 'm'), `${directive}="$1"`);
    await fs.writeFile(file, malformed);
    const run = verify(['infini-candidate-publisher.service']);
    assert.ok(run.stderr.includes(directive), `native parser did not report malformed ${directive}`);
    assert.throws(() => assertCleanSystemdVerification(run));
  }
});

test('raw five-domain credentials and legacy MQTT_PASSWORD fallback remain supported', async t => {
  const { input } = await fixture(t);
  input.credentials = input.credentials.runtime;
  delete input.effectiveEnv.MQTT_AUTH_PASSWORD;
  for (const prefix of ['INFINI_PRESERVATION', 'INFINI_DEVICE_CREDENTIAL']) {
    input.effectiveEnv[`${prefix}_KEY_HEX`] = 'b'.repeat(64);
    input.effectiveEnv[`${prefix}_KEY_ID`] = 'explicit-key';
  }
  input.effectiveEnv.MQTT_URL = 'mqtt://127.0.0.1:1883';
  const result = await generateCandidateConfig(input);
  assert.equal(result.env.platform.MQTT_AUTH_PASSWORD, input.effectiveEnv.MQTT_PASSWORD);
  assert.equal(result.env.publisher.INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK, '1');
  assert.equal(result.env.ops.MQTT_ALLOW_ANONYMOUS, undefined);
  delete input.effectiveEnv.INFINI_PUBLIC_BASE_URL;
  assert.equal((await generateCandidateConfig(input)).env.asset.INFINI_PUBLIC_BASE_URL, 'https://example.test/infini');
});

test('private CA and SQL TLS are carried explicitly rather than bypassed', async t => {
  const { input, root } = await fixture(t);
  input.credentials.runtime.course.host = 'db.example';
  input.credentials.runtime.course.tls = { ca: 'test CA contents\nsecond line' };
  input.effectiveEnv.INFINI_COACH_MQTT_TLS_CA = 'test broker CA';
  await assert.rejects(generateCandidateConfig(input), /ops CA file/);
  input.effectiveEnv.NODE_EXTRA_CA_CERTS = path.join(root, 'broker-ca.pem');
  const result = await generateCandidateConfig(input);
  assert.equal(result.env.course.INFINI_DB_TLS_CA, input.credentials.runtime.course.tls.ca);
  assert.equal(result.env.ops.NODE_EXTRA_CA_CERTS, input.effectiveEnv.NODE_EXTRA_CA_CERTS);
  assert.equal(result.env.publisher.INFINI_COACH_MQTT_TLS_CA, 'test broker CA');
});

for (const [name, mutate] of [
  ['missing live inventory', i => { i.liveDataRoots = []; }],
  ['live directory', i => { i.directories.media = i.liveDataRoots[0]; }],
  ['overlapping roots', i => { i.directories.package = i.directories.media; }],
  ['artifact writable', i => { i.directories.media = i.artifactRoot; }],
  ['port collision', i => { i.ports.gateway = i.ports.platform; }],
  ['missing owner', i => { delete i.credentials.runtime.asset; }],
  ['shared DB role', i => { i.credentials.runtime.asset.user = i.credentials.runtime.coach.user; }],
  ['shared database', i => { i.credentials.runtime.asset.database = i.credentials.runtime.coach.database; }],
  ['root role', i => { i.credentials.runtime.asset.user = 'root'; }],
  ['insecure database', i => { i.credentials.runtime.asset.host = '127.0.0.1'; }],
  ['missing Basic', i => { delete i.effectiveEnv.INFINI_COMPAT_BASIC_AUTH; }],
  ['empty auth overriding fallback', i => { i.effectiveEnv.MQTT_AUTH_PASSWORD = ''; }],
  ['public WS publisher', i => { i.mqttUrl = 'ws://114.215.185.184:8083/mqtt'; i.effectiveEnv.INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK = '1'; }],
  ['implicit loopback WS', i => { i.mqttUrl = 'ws://127.0.0.1:8083/mqtt'; }],
  ['non-numeric loopback WS', i => { i.mqttUrl = 'ws://localhost:8083/mqtt'; i.effectiveEnv.INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK = '1'; }],
  ['MQTTS path', i => { i.mqttUrl = 'mqtts://broker.example/path'; }],
  ['WSS URL credentials', i => { i.mqttUrl = 'wss://user:private@example.test/mqtt'; }],
  ['WSS query', i => { i.mqttUrl = 'wss://example.test/mqtt?token=private'; }],
  ['WSS missing path', i => { i.mqttUrl = 'wss://example.test'; }],
  ['WSS repaired dot path', i => { i.mqttUrl = 'wss://example.test/a/../mqtt'; }],
  ['WSS repaired whitespace', i => { i.mqttUrl = 'wss://example.test/my mqtt'; }],
  ['WSS malformed escape', i => { i.mqttUrl = 'wss://example.test/%xx'; }],
  ['WSS backslash', i => { i.mqttUrl = 'wss://example.test/a\\mqtt'; }],
  ['custom topics unsupported by ops', i => { i.effectiveEnv.MQTT_TOPIC_CONTROL = 'custom/control'; }],
  ['wrong import key', i => { i.effectiveEnv.INFINI_PRESERVATION_KEY_HEX = 'a'.repeat(64); }],
  ['anonymous broker', i => { i.effectiveEnv.MQTT_ALLOW_ANONYMOUS = '1'; }],
  ['unknown asset storage', i => { i.assetStorage = 'unknown'; }],
  ['null asset storage', i => { i.assetStorage = null; }],
]) test(`refuses ${name}`, async t => {
  const { input } = await fixture(t); mutate(input);
  await assert.rejects(generateCandidateConfig(input));
});

test('explicit OSS mode copies only the six allowlisted values to asset and keeps original URLs', async t => {
  const { input } = await fixture(t);
  input.assetStorage = 'oss';
  Object.assign(input.effectiveEnv, oss, { OSS_SECURITY_TOKEN: 'not-allowed', OSS_OTHER_SECRET: 'not-allowed' });
  const before = structuredClone(input);
  const result = await generateCandidateConfig(input);
  assert.deepEqual(input, before);
  assert.equal(result.env.asset.INFINI_ASSET_STORAGE, 'oss');
  assert.deepEqual(Object.fromEntries(Object.entries(result.env.asset).filter(([k]) => k.startsWith('OSS_'))), oss);
  for (const [name, env] of Object.entries(result.env)) {
    if (name !== 'asset') assert.ok(!Object.keys(env).some(k => k.startsWith('OSS_')));
  }
  for (const [file, text] of Object.entries(result.files)) {
    if (file !== 'env/asset.env') for (const value of Object.values(oss)) assert.ok(!text.includes(value));
  }
  assert.equal(result.env.asset.INFINI_ASSET_MEDIA_ROOT, input.directories.media);
  input.directories.diagnostics = input.liveDataRoots[0];
  await assert.rejects(generateCandidateConfig(input), /overlap/);
});

test('local remains default and never implicitly inherits OSS credentials or mode', async t => {
  const { input } = await fixture(t);
  Object.assign(input.effectiveEnv, oss, { INFINI_ASSET_STORAGE: 'oss' });
  const result = await generateCandidateConfig(input);
  assert.equal(result.env.asset.INFINI_ASSET_STORAGE, 'local');
  assert.ok(Object.values(result.env).every(env => !Object.keys(env).some(k => k.startsWith('OSS_'))));
});

test('OSS validation agrees with configuredOss including optional prefix and HTTPS public subpath', async t => {
  const { input } = await fixture(t); input.assetStorage = 'oss';
  const variations = [
    oss, { ...oss, OSS_OBJECT_PREFIX: undefined }, { ...oss, OSS_OBJECT_PREFIX: '' },
    { ...oss, OSS_ENDPOINT: 'https://oss.example:443', OSS_PUBLIC_BASE_URL: 'https://cdn.example:8443/old/media/' },
    ...Object.keys(oss).filter(k => k !== 'OSS_OBJECT_PREFIX').map(k => ({ ...oss, [k]: undefined })),
    ...Object.keys(oss).filter(k => k !== 'OSS_OBJECT_PREFIX').map(k => ({ ...oss, [k]: ' ' })),
    ...['AB-bucket', '-bad', 'ab', 'a'.repeat(64)].map(OSS_BUCKET => ({ ...oss, OSS_BUCKET })),
    ...['http://oss.example', 'https://user:secret@oss.example', 'https://oss.example/path',
      'https://oss.example:8443', 'https://oss.example?q=secret', 'https://oss.example/#secret', 'secret-invalid-url']
      .map(OSS_ENDPOINT => ({ ...oss, OSS_ENDPOINT })),
    ...['http://cdn.example', 'https://user:secret@cdn.example', 'https://cdn.example?q=secret', 'https://cdn.example/#secret']
      .map(OSS_PUBLIC_BASE_URL => ({ ...oss, OSS_PUBLIC_BASE_URL })),
    ...['a/../b', './x', 'a\\b', 'a\nb'].map(OSS_OBJECT_PREFIX => ({ ...oss, OSS_OBJECT_PREFIX })),
  ].map(row => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)));
  const script = `
    import { readFileSync } from 'node:fs';
    import { configuredOss } from './src/services/asset-registry/oss.ts';
    const results = JSON.parse(readFileSync(0, 'utf8')).map(env => {
      try { return { ok: true, publicBase: configuredOss(env).publicBase.href }; }
      catch { return { ok: false }; }
    });
    process.stdout.write(JSON.stringify(results));
  `;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: fileURLToPath(new URL('../../apps/server/', import.meta.url)), input: JSON.stringify(variations), encoding: 'utf8', timeout: 15000,
  });
  assert.equal(run.status, 0, 'configuredOss parity helper failed');
  const expected = JSON.parse(run.stdout);
  const original = { ...input.effectiveEnv };
  for (let i = 0; i < variations.length; i++) {
    input.effectiveEnv = { ...original, ...variations[i] };
    if (expected[i].ok) {
      const result = await generateCandidateConfig(input);
      assert.equal(new URL(result.env.asset.OSS_PUBLIC_BASE_URL).href, expected[i].publicBase);
      assert.equal(result.env.asset.OSS_OBJECT_PREFIX, variations[i].OSS_OBJECT_PREFIX);
    } else {
      await assert.rejects(generateCandidateConfig(input), error => {
        for (const value of Object.values(variations[i])) {
          if (value.length > 2) assert.ok(!error.message.includes(value), 'validation error exposed an OSS value');
        }
        return true;
      });
    }
  }
});

test('OSS CLI does not print credentials on success or invalid URL failure', async t => {
  const { input, root } = await fixture(t); input.assetStorage = 'oss';
  Object.assign(input.effectiveEnv, oss);
  const file = path.join(root, 'oss-input.json');
  const script = fileURLToPath(new URL('./postgres-candidate-config.mjs', import.meta.url));
  for (const invalid of [false, true]) {
    if (invalid) input.effectiveEnv.OSS_ENDPOINT = `https://${oss.OSS_ACCESS_KEY_SECRET}@oss.example`;
    await fs.writeFile(file, JSON.stringify(input), { mode: 0o600 });
    const run = spawnSync(process.execPath, [script, '--input', file, '--out', path.join(root, invalid ? 'invalid' : 'oss-out')],
      { encoding: 'utf8', timeout: 5000 });
    assert.equal(run.status, invalid ? 1 : 0);
    for (const value of Object.values(oss)) assert.ok(!(run.stdout + run.stderr).includes(value));
  }
});

test('resolves symlink ancestors before checking live root overlap', async t => {
  const { input, root } = await fixture(t);
  await fs.symlink(input.liveDataRoots[0], path.join(root, 'alias'));
  input.directories.media = path.join(root, 'alias', 'new-media');
  await assert.rejects(generateCandidateConfig(input), /overlap/);
});

test('rejects dangling symlinks and regular files as data directories', async t => {
  const { input, root } = await fixture(t);
  await fs.symlink(path.join(root, 'absent'), path.join(root, 'dangling'));
  input.directories.media = path.join(root, 'dangling');
  await assert.rejects(generateCandidateConfig(input));
  input.directories.media = path.join(input.liveDataRoots[0], 'original.json');
  await assert.rejects(generateCandidateConfig(input));
});

test('CLI prints only a non-secret result and never overwrites existing output', async t => {
  const { input, root } = await fixture(t);
  const file = path.join(root, 'input.json');
  await fs.writeFile(file, JSON.stringify(input), { mode: 0o600 });
  const script = fileURLToPath(new URL('./postgres-candidate-config.mjs', import.meta.url));
  const args = [script, '--input', file, '--out', path.join(root, 'cli-out')];
  const run = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 5000 });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).autoStart, false);
  assert.doesNotMatch(run.stdout, /password|Basic |keyBase64|PRIVATE/);
  const again = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 5000 });
  assert.equal(again.status, 1); assert.equal(again.stdout, '');
  assert.doesNotMatch(again.stderr, /old-device-password|private-platform-password/);
});

test('writer creates only a new private directory; no overwrite, live writes or secret stdout', async t => {
  const { input, root } = await fixture(t);
  input.credentials.runtime.course.password = 'quote"slash\\dollar$ space';
  const result = await generateCandidateConfig(input);
  const out = path.join(root, 'generated');
  await writeCandidateConfig(input, out);
  assert.equal((await fs.stat(out)).mode & 0o777, 0o700);
  assert.equal((await fs.stat(path.join(out, 'env', 'course.env'))).mode & 0o777, 0o600);
  const content = await fs.readFile(path.join(out, 'env', 'course.env'), 'utf8');
  assert.ok(content.includes('quote\\"slash\\\\dollar$ space'));
  await assert.rejects(writeCandidateConfig(input, out));
  await assert.rejects(writeCandidateConfig(input, path.join(input.liveDataRoots[0], 'config')), /overlap/);
  await assert.rejects(writeCandidateConfig(input, path.join(input.directories.media, 'config')), /overlap/);
  assert.equal(result.phase, 'prepare');
});
