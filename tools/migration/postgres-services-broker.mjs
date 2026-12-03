import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

const require = createRequire(new URL('../../apps/server/package.json', import.meta.url));

export async function deadline(work, ms, code) {
  let timer;
  try { return await Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(code)), ms); })]); }
  finally { clearTimeout(timer); }
}

export async function freeLoopbackPort() {
  const socket = createServer();
  await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
  const port = socket.address().port;
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
}

export async function mosquittoBinary(env) {
  const candidates = env.INFINI_TEST_MOSQUITTO_BIN !== undefined ? [env.INFINI_TEST_MOSQUITTO_BIN]
    : ['/opt/homebrew/opt/mosquitto/sbin/mosquitto', '/usr/sbin/mosquitto', '/usr/bin/mosquitto'];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) throw new Error('ABSOLUTE_TEST_MOSQUITTO_BIN_REQUIRED');
    try { if ((await fs.stat(candidate)).isFile()) { await fs.access(candidate, constants.X_OK); return candidate; } }
    catch { /* A supplied path never falls back to a different executable. */ }
  }
  throw new Error('TEST_MOSQUITTO_BIN_UNAVAILABLE');
}

export async function connectOwnedMqtt(url, credentials) {
  if (!/^mqtt:\/\/127\.0\.0\.1:\d+$/.test(url)) throw new Error('OWNED_LOOPBACK_BROKER_REQUIRED');
  const { connect } = require('mqtt');
  const client = connect(url, { ...credentials, clean: true, clientId: `infini-e2e-${randomUUID()}`, protocolVersion: 5,
    reconnectPeriod: 0, connectTimeout: 2000, queueQoSZero: false, resubscribe: false });
  try {
    await deadline(new Promise((resolve, reject) => {
      client.once('connect', resolve); client.on('error', reject);
    }), 3000, 'MQTT_CONNECT_TIMEOUT');
    return client;
  } catch (error) { await deadline(client.endAsync(true), 2000, 'MQTT_CLIENT_CLEANUP_TIMEOUT'); throw error; }
}

/** Transport/ACL evidence only. Real service-publisher events require the separate process E2E. */
export async function verifyBrokerAcl(url, roles) {
  const clients = [];
  try {
    const open = async credentials => {
      const client = await connectOwnedMqtt(url, credentials); clients.push(client); return client;
    };
    const observer = await open(roles.ops), publisher = await open(roles.publisher), tv = await open(roles.tv);
    const suffix = `rehearsal-${randomUUID()}`;
    const control = `infini/tv/control/${suffix}`, session = `infini/tv/session/${suffix}`, pairing = 'infini/tv/pairing';
    const subscribe = async (client, topics) => {
      const grants = await deadline(client.subscribeAsync(topics, { qos: 1 }), 3000, 'MQTT_SUBSCRIBE_TIMEOUT');
      if (grants.length !== topics.length || grants.some(grant => grant.qos > 1)) throw new Error('MQTT_READ_PERMISSION_MISSING');
    };
    await subscribe(observer, [control, session, pairing]); await subscribe(tv, [control, session]);
    const delivered = async (sender, receivers, topic) => {
      const payload = JSON.stringify({ type: 'rehearsal_acl_probe', nonce: randomUUID() });
      const waits = receivers.map(client => deadline(new Promise((resolve, reject) => {
        client.once('message', (actual, bytes, packet) => actual === topic && bytes.toString() === payload && !packet.retain
          ? resolve() : reject(new Error('MQTT_MESSAGE_MISMATCH')));
      }), 3000, 'MQTT_MESSAGE_TIMEOUT'));
      for (const wait of waits) void wait.catch(() => {});
      await deadline(sender.publishAsync(topic, payload, { qos: 1, retain: false }), 3000, 'MQTT_PUBLISH_TIMEOUT');
      await Promise.all(waits);
    };
    await delivered(publisher, [observer, tv], control);
    await delivered(publisher, [observer, tv], session);
    await delivered(tv, [observer], pairing);
    let forbiddenReceived = false;
    for (const client of [observer, tv]) client.on('message', () => { forbiddenReceived = true; });
    const deniedWrite = async (client, topic) => {
      let denial;
      try { await deadline(client.publishAsync(topic, 'denied-acl-probe', { qos: 1 }), 3000, 'MQTT_DENIAL_TIMEOUT'); }
      catch (error) { denial = error; }
      // MQTT 5 Not Authorized; disconnect/timeouts are not accepted as proof of an ACL.
      if (denial?.code !== 135) throw new Error('MQTT_WRITE_ACL_NOT_ENFORCED');
    };
    for (const topic of [control, session]) {
      await deniedWrite(observer, topic); await deniedWrite(tv, topic);
    }
    await deniedWrite(observer, pairing); await deniedWrite(publisher, pairing);
    await deniedWrite(publisher, `infini/unrelated/${suffix}`);
    await delay(50);
    if (forbiddenReceived) throw new Error('MQTT_FORBIDDEN_WRITE_DELIVERED');
    for (const credentials of [{}, { username: roles.ops.username, password: randomBytes(32).toString('hex') }]) {
      let denied = false;
      try { await open(credentials); } catch (error) { denied = [134, 135].includes(error?.code); }
      if (!denied) throw new Error('MQTT_AUTHENTICATION_NOT_ENFORCED');
    }
    return { scope: 'real-broker-acl-transport', authenticated: true, publisherControlSessionWriteExclusive: true,
      opsReadOnly: true, tvPairingOnlyWrite: true, servicePublisherEventsVerified: false };
  } finally {
    await Promise.all(clients.map(client => deadline(client.endAsync(true), 2000, 'MQTT_CLIENT_CLEANUP_TIMEOUT')));
  }
}

export async function startTestBroker({ env = {}, signal } = {}) {
  const binary = await mosquittoBinary(env);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'infini-services-broker-'));
  let child, exit, exited = false, closePromise;
  const close = () => closePromise ??= (async () => {
    signal?.removeEventListener('abort', abort);
    try {
      if (child && !exited) {
        child.kill('SIGTERM');
        try { await deadline(exit, 2000, 'MOSQUITTO_TERM_TIMEOUT'); }
        catch { child.kill('SIGKILL'); await deadline(exit, 2000, 'MOSQUITTO_CLEANUP_FAILED'); }
      }
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  })();
  const abort = () => { void close().catch(() => {}); };
  try {
    await fs.chmod(root, 0o700);
    if (signal?.aborted) throw new Error('CANCELLED');
    const passwordBinary = env.INFINI_TEST_MOSQUITTO_PASSWD_BIN ?? path.resolve(path.dirname(binary), '../bin/mosquitto_passwd');
    if (!path.isAbsolute(passwordBinary)) throw new Error('ABSOLUTE_TEST_MOSQUITTO_PASSWD_BIN_REQUIRED');
    await fs.access(passwordBinary, constants.X_OK);
    const roles = Object.fromEntries(['publisher', 'ops', 'tv'].map(username => [username, { username, password: randomBytes(32).toString('hex') }]));
    const passwords = path.join(root, 'passwords');
    // Convert a private plaintext file in place; no password in argv, logs or the public result object.
    await fs.writeFile(passwords, Object.values(roles).map(item => `${item.username}:${item.password}`).join('\n') + '\n', { mode: 0o600 });
    const passwordProcess = spawn(passwordBinary, ['-U', passwords], { env: { HOME: root, TMPDIR: root, TZ: 'UTC' }, stdio: 'ignore' });
    const passwordExit = new Promise(resolve => {
      passwordProcess.once('error', () => resolve(null)); passwordProcess.once('close', code => resolve(code));
    });
    try { if (await deadline(passwordExit, 5000, 'MQTT_PASSWORD_SETUP_TIMEOUT') !== 0) throw new Error('MQTT_PASSWORD_SETUP_FAILED'); }
    finally {
      if (passwordProcess.exitCode === null) { passwordProcess.kill('SIGKILL'); await deadline(passwordExit, 2000, 'MQTT_PASSWORD_CLEANUP_FAILED'); }
    }
    await fs.chmod(passwords, 0o600);
    const hashes = await fs.readFile(passwords, 'utf8');
    if (Object.values(roles).some(item => hashes.includes(item.password))) throw new Error('MQTT_PASSWORDS_NOT_HASHED');
    const acl = path.join(root, 'acl');
    await fs.writeFile(acl, 'user publisher\ntopic write infini/tv/control/#\ntopic write infini/tv/session/#\n'
      + 'user ops\ntopic read infini/tv/control/#\ntopic read infini/tv/session/#\ntopic read infini/tv/pairing\n'
      + 'user tv\ntopic read infini/tv/control/#\ntopic read infini/tv/session/#\ntopic write infini/tv/pairing\n', { mode: 0o600 });
    const port = await freeLoopbackPort();
    const config = path.join(root, 'mosquitto.conf');
    await fs.writeFile(config, `listener ${port} 127.0.0.1\nallow_anonymous false\npassword_file ${passwords}\nacl_file ${acl}\npersistence false\nlog_dest stdout\nlog_type all\n`, { mode: 0o600 });
    child = spawn(binary, ['-c', config], { cwd: root, env: { HOME: root, TMPDIR: root, TZ: 'UTC' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-16384); });
    exit = new Promise(resolve => {
      child.once('error', () => { exited = true; resolve(); });
      child.once('exit', () => { exited = true; resolve(); });
    });
    signal?.addEventListener('abort', abort, { once: true });
    const started = Date.now();
    while (!/mosquitto version [\d.]+ running/.test(output)) {
      if (exited) throw new Error('MOSQUITTO_START_FAILED');
      if (signal?.aborted) throw new Error('CANCELLED');
      if (Date.now() - started > 5000) throw new Error('MOSQUITTO_START_TIMEOUT');
      await delay(25);
    }
    const url = `mqtt://127.0.0.1:${port}`;
    const evidence = await verifyBrokerAcl(url, roles);
    if (exited || signal?.aborted) throw new Error('MOSQUITTO_EXITED');
    return { pid: child.pid, root, url, close, evidence, get exited() { return exited; },
      environment(role) {
        if (!Object.hasOwn(roles, role)) throw new Error('EXPLICIT_BROKER_ROLE_REQUIRED');
        return { MQTT_URL: url, MQTT_ALLOW_ANONYMOUS: '0', MQTT_CLIENT_FALLBACK_DIRECT: '0',
          MQTT_USERNAME: roles[role].username, MQTT_PASSWORD: roles[role].password };
      } };
  } catch (error) {
    try { await close(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'MOSQUITTO_START_AND_CLEANUP_FAILED'); }
    throw error;
  }
}
