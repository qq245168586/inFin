import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { candidateFixture } from '../../apps/server/tests/fixtures/candidate-db.mjs';
import { validateRuntimeConfig } from './runtime-preflight.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const host = '127.0.0.1';
const codeError = code => Object.assign(new Error(code), { code });

// Deliberate allowlist: never spread process.env, load .env, or inherit NODE_OPTIONS.
export function candidateEnvironment(root, port, gatewayPort, brokerPort, secrets) {
  return { NODE_ENV: 'test', HOME: root, TMPDIR: root, TZ: 'UTC', HOST: host, PORT: String(port),
    INFINI_DATA_ROOT: path.join(root, 'data'),
    INFINI_COMPAT_BASIC_AUTH: secrets.basic,
    MQTT_USERNAME: 'candidate-e2e', MQTT_PASSWORD: secrets.mqtt, MQTT_AUTH_PASSWORD: secrets.mqtt,
    MQTT_URL: `mqtt://${host}:${brokerPort}`, MQTT_WSS_URL: `ws://${host}:${brokerPort}`,
    MQTT_CLIENT_HTTP_URL: `http://${host}:${gatewayPort}`, MQTT_CLIENT_HTTP_TOKEN: secrets.gateway,
    MQTT_CLIENT_FALLBACK_DIRECT: '0', MQTT_CLIENT_HTTP_TIMEOUT_MS: '800', MQTT_ALLOW_ANONYMOUS: '0',
    OSS_BUCKET: '', OSS_ENDPOINT: '', OSS_ACCESS_KEY_ID: '', OSS_ACCESS_KEY_SECRET: '' };
}

export function launch(command, args, options) {
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
    output = (output + chunk.toString()).slice(-32768);
  });
  let done = false;
  const exit = new Promise(resolve => {
    child.once('error', () => { done = true; resolve({ code: null, error: true }); });
    child.once('exit', (code, signal) => { done = true; resolve({ code, signal }); });
  });
  return { child, exit, get done() { return done; }, get output() { return output; } };
}

export async function stopProcess(processHandle) {
  if (!processHandle || processHandle.done) return;
  async function wait(ms) {
    let timer;
    try { return await Promise.race([processHandle.exit.then(() => true),
      new Promise(resolve => { timer = setTimeout(() => resolve(false), ms); })]); }
    finally { clearTimeout(timer); }
  }
  processHandle.child.kill('SIGTERM');
  if (await wait(1500)) return;
  processHandle.child.kill('SIGKILL');
  if (!await wait(1500)) throw codeError('PROCESS_CLEANUP_FAILED');
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => { server.off('error', reject); resolve(); });
  });
  return server.address().port;
}
async function close(server) {
  if (!server?.listening) return;
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections?.();
  });
}

/** Compile fresh, launch real dist/main.js, exercise HTTP, restart, and remove all temporary state.
 * CLI stdout is one sanitized JSON report. No production configuration is accepted.
 * This is a JSON runtime smoke gate, NOT 112-path/full-business, MySQL, browser UI or broker E2E.
 */
export async function runCandidateE2E({ buildTimeoutMs = 60000, startupTimeoutMs = 15000, signal } = {}) {
  const report = { schemaVersion: 1, dataBackend: 'JSON', finalAcceptance: false, entrypoint: 'apps/server/dist/main.js',
    scope: 'compiled-runtime-http-smoke', ok: false, assertions: [], errors: [],
    notCovered: ['full-business-workflows', '112-path-coverage', 'PostgreSQL', 'MySQL', 'real-MQTT-broker',
      'OSS', 'browser-UI', 'physical-devices', 'production-deployment'], cleanup: { ok: false } };
  let root, gateway, broker, running, build;
  let stage = 'setup';
  const require = createRequire(path.join(repository, 'apps/server/package.json'));
  const check = (name, ok, details = {}) => {
    report.assertions.push({ name, ok: Boolean(ok), ...details });
    if (!ok) throw codeError('ASSERTION_FAILED');
  };
  const cancelled = () => { if (signal?.aborted) throw codeError('CANCELLED'); };
  const abort = () => { running?.child.kill('SIGTERM'); build?.child.kill('SIGTERM'); };
  signal?.addEventListener('abort', abort);
  try {
    cancelled();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'infini-candidate-e2e-'));
    await fs.chmod(root, 0o700);
    const serverRoot = path.join(root, 'apps/server');
    await fs.mkdir(serverRoot, { recursive: true });
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ type: 'module' }));
    await fs.symlink(path.join(repository, 'apps/server/node_modules'), path.join(serverRoot, 'node_modules'), 'dir');
    await fs.mkdir(path.join(root, 'packages'), { recursive: true });
    await fs.cp(path.join(repository, 'packages/shared/src'), path.join(root, 'packages/shared/src'), { recursive: true });
    const { credentials, state } = candidateFixture();
    const data = path.join(root, 'data');
    await fs.mkdir(data);
    await fs.writeFile(path.join(data, 'db.json'), JSON.stringify(state), { mode: 0o600 });
    for (const directory of ['media', 'backups', 'app-packages']) {
      await fs.mkdir(path.join(data, directory));
      await fs.writeFile(path.join(data, directory, '.candidate-fixture'), 'isolated');
    }
    const secrets = { basic: `Basic ${Buffer.from(`candidate:${randomUUID()}`).toString('base64')}`,
      mqtt: randomUUID(), gateway: randomUUID() };
    let gatewayFailure = false;
    const captured = [];
    gateway = createServer(async (req, res) => {
      try {
        if (req.headers.authorization !== `Bearer ${secrets.gateway}`) { res.writeHead(401).end(); return; }
        if (req.method !== 'POST' || req.url !== '/tv/control') { res.writeHead(404).end(); return; }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        captured.push(body);
        res.writeHead(gatewayFailure ? 503 : 200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(gatewayFailure ? { ok: false, message: 'candidate dependency unavailable' }
          : { ok: true, topic: 'candidate/control', payload: body.payload }));
      } catch { res.writeHead(400).end(); }
    });
    const gatewayPort = await listen(gateway);
    // Owned TCP rejector, not a broker: even background MQTT retries stay on loopback.
    broker = createTcpServer(socket => socket.destroy());
    const brokerPort = await listen(broker);
    const env = candidateEnvironment(root, 0, gatewayPort, brokerPort, secrets);
    check('explicit-isolated-runtime-config', validateRuntimeConfig({ serverEnv: env, gatewayEnv: env }).ok);
    stage = 'compile';
    cancelled();
    build = launch(process.execPath, [require.resolve('typescript/bin/tsc'), '-p',
      path.join(repository, 'apps/server/tsconfig.json'), '--outDir', path.join(serverRoot, 'dist'),
      '--noEmitOnError'], { cwd: root, env });
    const deadline = Date.now() + buildTimeoutMs;
    while (!build.done && Date.now() < deadline) { cancelled(); await delay(50); }
    if (!build.done) throw codeError('BUILD_TIMEOUT');
    const result = await build.exit;
    report.build = { exitCode: result.code,
      diagnosticCodes: [...new Set(build.output.match(/TS\d{4,5}/g) || [])] };
    check('independent-compilation', result.code === 0);
    report.build.entrypointSha256 = createHash('sha256').update(await fs.readFile(path.join(serverRoot, 'dist/main.js'))).digest('hex');
    let base;
    async function request(route, { client = 'admin-web', cookie = '', body, headers = {} } = {}) {
      cancelled();
      const url = new URL(route, base);
      if (url.origin !== base) throw codeError('NON_LOOPBACK_REQUEST');
      const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', redirect: 'error',
        signal: AbortSignal.timeout(2500), headers: { origin: base, 'x-infini-client': client,
          cookie, 'content-type': 'application/json', ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json(),
        cookie: response.headers.get('set-cookie')?.split(';')[0] || '',
        cookieHeader: response.headers.get('set-cookie') || '' };
    }
    async function start() {
      // main.ts prints the configured port, not the assigned port, so reserve then release one.
      const reservation = createTcpServer();
      const port = await listen(reservation);
      await close(reservation);
      base = `http://${host}:${port}`;
      running = launch(process.execPath, [path.join(serverRoot, 'dist/main.js')],
        { cwd: serverRoot, env: { ...env, PORT: String(port) } });
      const until = Date.now() + startupTimeoutMs;
      while (Date.now() < until) {
        cancelled();
        if (running.done) throw codeError('RUNTIME_EXITED_BEFORE_READY');
        // Associate readiness with this child, not an unrelated listener winning the port race.
        if (running.output.includes(`Infini server listening on ${base}`)) {
          try {
            const health = await request('/api/health', { client: '' });
            if (health.status === 200 && health.body.ok && health.body.service === 'infini-platform-server') return;
          } catch { /* bounded startup polling */ }
        }
        await delay(50);
      }
      throw codeError('RUNTIME_STARTUP_TIMEOUT');
    }
    stage = 'startup';
    await start();
    check('compiled-process-health', true);
    stage = 'login';
    const login = (client = 'admin-web', body = credentials) => request(`/api/browser-auth/${client}/login`, { client, body });
    const a = await login();
    check('login-cookie', a.status === 200 && Boolean(a.cookie) && a.cookieHeader.includes('HttpOnly; SameSite=Strict'));
    const b = await login();
    const course = await login('course-web');
    check('independent-logins', b.status === 200 && course.status === 200 && a.cookie !== b.cookie);
    const bad = await login('admin-web', { ...credentials, password: randomUUID() });
    check('wrong-password-rejected', bad.status === 403 && bad.body.code === 'INVALID_CREDENTIALS' && !bad.cookie);
    const legacyBody = { ...credentials, client: 'editor-web' };
    const missingBasic = await request('/api/app/login', { client: '', body: legacyBody });
    const wrongBasic = await request('/api/app/login', { client: '', body: legacyBody,
      headers: { authorization: `Basic ${Buffer.from(`wrong:${randomUUID()}`).toString('base64')}` } });
    check('legacy-missing-and-wrong-basic-rejected', missingBasic.status === 403 && wrongBasic.status === 403
      && missingBasic.body.code === 403 && wrongBasic.body.code === 403);
    const legacy = await request('/api/app/login', { client: '', body: legacyBody,
      headers: { authorization: secrets.basic } });
    check('legacy-configured-basic-login', legacy.status === 200 && Boolean(legacy.body.data?.access_token));
    const list = '/api/admin/course-packages';
    const cross = await request(list, { cookie: `infini-session-admin-web=${course.cookie.split('=')[1]}` });
    check('cross-client-cookie-rejected', cross.status === 401 && cross.body.code === 'SESSION_EXPIRED');
    const stale = await request(list, { cookie: b.cookie, headers: { 'x-infini-session': a.body.data.access_token } });
    check('different-session-identity-rejected', stale.status === 409 && stale.body.code === 'SESSION_CHANGED');
    const logout = await request('/api/browser-auth/admin-web/logout', { cookie: a.cookie, body: {} });
    const revoked = await request(list, { cookie: a.cookie });
    check('logout-revokes-only-own-session', logout.status === 200 && revoked.status === 401
      && (await request(list, { cookie: b.cookie })).status === 200
      && (await request('/api/browser-auth/course-web/refresh', { client: 'course-web', cookie: course.cookie, body: {} })).status === 200);
    stage = 'business-write';
    const name = `candidate-package-${randomUUID()}`;
    const saved = await request(list, { cookie: b.cookie, body: { name, description: 'runtime E2E fixture', courseIds: [] } });
    check('business-write', saved.status === 201 && saved.body.data?.name === name && Boolean(saved.body.data?.id));
    const id = saved.body.data.id;
    const persisted = JSON.parse(await fs.readFile(path.join(data, 'db.json'), 'utf8'));
    check('json-durable-write', persisted.coursePackages.some(item => item.id === id && item.name === name));
    stage = 'gateway';
    const control = { accountNamespace: 'candidate-e2e', payload: { type: 'PAUSE', marker: randomUUID() } };
    const sent = await request('/api/admin/tv-control', { cookie: b.cookie, body: control });
    check('http-gateway-captured', sent.status === 200 && sent.body.ok === true && captured.length === 1
      && captured[0].payload?.marker === control.payload.marker);
    gatewayFailure = true;
    const failed = await request('/api/admin/tv-control', { cookie: b.cookie, body: control });
    check('dependency-failure-not-auth-failure', failed.status === 502 && captured.length === 2, { observedStatus: failed.status });
    check('session-valid-after-dependency-failure', (await request(list, { cookie: b.cookie })).status === 200);
    stage = 'restart';
    const oldPid = running.child.pid;
    await stopProcess(running);
    await start();
    check('new-process-after-restart', running.child.pid !== oldPid);
    const readback = await request(list, { cookie: b.cookie });
    check('session-and-business-readback-after-restart', readback.status === 200
      && readback.body.data?.some(item => item.id === id && item.name === name && item.description === 'runtime E2E fixture'));
    check('revoked-session-stays-revoked', (await request(list, { cookie: a.cookie })).status === 401);
    check('fresh-login-after-restart', (await login()).status === 200);
    report.ok = true;
  } catch (error) {
    report.errors.push({ stage, code: ['ASSERTION_FAILED', 'CANCELLED', 'BUILD_TIMEOUT', 'EPERM', 'EACCES', 'ENOENT', 'EADDRINUSE',
      'RUNTIME_EXITED_BEFORE_READY', 'RUNTIME_STARTUP_TIMEOUT', 'PROCESS_CLEANUP_FAILED'].includes(error.code)
      ? error.code : 'HARNESS_OPERATION_FAILED' });
  } finally {
    signal?.removeEventListener('abort', abort);
    const failures = [];
    for (const [name, cleanup] of [
      ['runtime', () => stopProcess(running)], ['compiler', () => stopProcess(build)],
      ['gateway', () => close(gateway)], ['broker-rejector', () => close(broker)]
    ]) { try { await cleanup(); } catch { failures.push(name); } }
    // Never remove data while a process may still be using it.
    if (root && !failures.length) {
      try { await fs.rm(root, { recursive: true, force: true }); } catch { failures.push('temporary-files'); }
    }
    report.cleanup = { ok: failures.length === 0, failures };
    if (failures.length) report.ok = false;
  }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.on('SIGINT', abort); process.on('SIGTERM', abort);
  const report = process.argv.length === 2 ? await runCandidateE2E({ signal: controller.signal })
    : { ok: false, dataBackend: 'JSON', errors: [{ code: 'UNSUPPORTED_ARGUMENTS' }] };
  process.off('SIGINT', abort); process.off('SIGTERM', abort);
  process.stdout.write(`${JSON.stringify(report)}\n`);
  process.exitCode = report.ok ? 0 : 1;
}
