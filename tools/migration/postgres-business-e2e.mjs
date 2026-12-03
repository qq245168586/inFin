import { randomBytes, randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import { createRequire, registerHooks } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { launch, stopProcess } from './candidate-e2e.mjs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(repository, 'apps/server/package.json'));

// Fixture composition only. Production modules are imported from fresh dist in a child.
export const requiredCases = Object.freeze([
  'fresh-compiled-child-http', 'postgres-backend-observed', 'json-store-never-loaded',
  'sql-login-cookie', 'wrong-password-rejected', 'cross-client-cookie-rejected',
  'independent-session-logout', 'course-package-create', 'course-package-read',
  'course-package-update', 'restart-new-process', 'restart-session-and-data-retained',
  'course-package-delete', 'deleted-package-stays-deleted-after-restart',
  'database-outage-login-not-401', 'database-outage-session-not-401',
  'database-outage-write-not-401', 'database-recovery-session-valid',
  'failed-write-not-persisted', 'shared-instance-still-available'
]);

export function readTestConfig(env) {
  const host = env.INFINI_POSTGRES_HOST;
  if (typeof host !== 'string' || !host.trim()) throw new Error('INFINI_POSTGRES_HOST_REQUIRED');
  if (env.INFINI_POSTGRES_TEST_ALLOW_CREATE !== '1') throw new Error('INFINI_POSTGRES_TEST_ALLOW_CREATE_REQUIRED');
  return { host, port: /^\d+$/.test(env.INFINI_POSTGRES_PORT || '') ? Number(env.INFINI_POSTGRES_PORT) : NaN,
    adminUser: env.INFINI_POSTGRES_USER, adminPassword: env.INFINI_POSTGRES_PASSWORD ?? '',
    maintenanceDatabase: env.INFINI_POSTGRES_DATABASE ?? 'postgres', allowCreate: true };
}

export function createIsolationPlan({ host, port, adminUser, adminPassword = '', maintenanceDatabase, allowCreate }) {
  if (allowCreate !== true) throw new Error('EXPLICIT_CREATE_PERMISSION_REQUIRED');
  if (typeof host !== 'string' || /[\x00-\x20]/.test(host)
    || !(path.isAbsolute(host) || ['127.0.0.1', '::1', 'localhost'].includes(host))) {
    throw new Error('LOCAL_SOCKET_OR_LOOPBACK_HOST_REQUIRED');
  }
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('EXPLICIT_PORT_REQUIRED');
  for (const value of [adminUser, maintenanceDatabase]) {
    if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f]/.test(value)) throw new Error('EXPLICIT_ADMIN_CONFIG_REQUIRED');
  }
  const suffix = randomBytes(12).toString('hex');
  // A schema and restricted role per run, never public or another run's namespace.
  if (typeof adminPassword !== 'string') throw new Error('INVALID_ADMIN_PASSWORD');
  return { host, port, adminUser, adminPassword, maintenanceDatabase,
    schema: `infini_rehearsal_${suffix}`, runtimeRole: `infini_rehearsal_role_${suffix}`,
    runtimePassword: randomBytes(32).toString('hex'), bindHost: '127.0.0.1' };
}

/** Only drop a namespace this invocation successfully created; never discover or sweep schemas. */
export async function withOwnedSchema(admin, plan, work) {
  if (!/^infini_rehearsal_[a-f0-9]{24}$/.test(plan.schema)) throw new Error('INVALID_OWNED_SCHEMA');
  const identifier = `"${plan.schema}"`;
  await admin.query(`CREATE SCHEMA ${identifier}`);
  let failure;
  try { return await work(); }
  catch (error) { failure = error; throw error; }
  finally {
    try { await admin.query(`DROP SCHEMA ${identifier} CASCADE`); }
    catch (cleanupError) {
      if (failure) throw new AggregateError([failure, cleanupError], 'SCHEMA_WORK_AND_CLEANUP_FAILED');
      throw cleanupError;
    }
  }
}

export function fixtureEnvironment(temporaryRoot) {
  if (!path.isAbsolute(temporaryRoot)) throw new Error('ABSOLUTE_TEMP_ROOT_REQUIRED');
  // SQL credentials will be delivered through the child IPC channel, not argv or inherited env.
  return { NODE_ENV: 'test', HOME: temporaryRoot, TMPDIR: temporaryRoot, TZ: 'UTC',
    HOST: '127.0.0.1', INFINI_DATA_ROOT: path.join(temporaryRoot, 'forbidden-json-store') };
}

export function createReport() {
  return { schemaVersion: 1, scope: 'compiled-postgres-fixture-http-composition',
    composition: 'fixture-server', finalAcceptance: false, requestedBackend: 'PostgreSQL',
    dataBackend: null, backendEvidence: null, execution: 'not-run', ok: false,
    assertions: requiredCases.map(name => ({ name, status: 'pending' })),
    cleanup: { status: 'not-started' }, errors: [],
    notCovered: ['final-deployment-services', 'full-microservices-E2E', '112-path-coverage',
      'cross-service-reference-fencing', 'real-MQTT-broker', 'OSS', 'browser-UI', 'physical-devices'] };
}

/** Accept only live server metadata from the owned schema, never an environment/backend label. */
export function recordBackendEvidence(report, observed, plan) {
  const version = Number(observed?.serverVersionNum);
  if (!Number.isInteger(version) || version < 170000 || version >= 180000
    || !String(observed?.version || '').startsWith('PostgreSQL 17.')
    || observed?.schema !== plan.schema || observed?.currentUser !== plan.runtimeRole
    || observed?.database !== (plan.database || plan.maintenanceDatabase)) throw new Error('POSTGRES_BACKEND_EVIDENCE_INVALID');
  report.dataBackend = 'PostgreSQL';
  // No host, database name, role name, schema name or credential is included in the report.
  report.backendEvidence = { serverVersionNum: version, isolatedSchemaMatched: true, restrictedRoleMatched: true };
}

export function recordCase(report, name, ok) {
  const entry = report.assertions.find(item => item.name === name);
  if (!entry || entry.status !== 'pending' || typeof ok !== 'boolean') throw new Error('INVALID_CASE_RESULT');
  entry.status = ok ? 'passed' : 'failed';
}

export function finishReport(report) {
  report.finalAcceptance = false;
  report.ok = report.execution === 'completed' && report.dataBackend === 'PostgreSQL'
    && report.backendEvidence?.isolatedSchemaMatched === true
    && report.backendEvidence?.restrictedRoleMatched === true
    && report.cleanup.status === 'passed' && report.errors.length === 0
    && report.assertions.length === requiredCases.length
    && requiredCases.every(name => report.assertions.filter(item => item.name === name && item.status === 'passed').length === 1);
  return report;
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  return `http://127.0.0.1:${server.address().port}`;
}
async function closeServer(server) {
  if (!server?.listening) return;
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
}

async function fixtureServer() {
  if (!process.send) throw new Error('IPC_REQUIRED');
  const config = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('IPC_TIMEOUT')), 5000);
    process.once('message', value => { clearTimeout(timer); resolve(value); });
  });
  let jsonAttempts = 0;
  registerHooks({ resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    if (/\/data\/(json-store\/|store\.js)/.test(resolved.url)) {
      jsonAttempts++; throw new Error('JSON_STORE_FORBIDDEN');
    }
    return resolved;
  } });
  const fromDist = relative => import(pathToFileURL(path.join(config.dist, relative)).href);
  const { createPgUnitOfWork } = await fromDist('data/postgres/index.js');
  const { PostgresBrowserSessionAdapter } = await fromDist('services/platform-auth/postgres-browser-session.js');
  const { CoursePackageRepository } = await fromDist('services/course-catalog/repository.js');
  const { handleBrowserAuthentication, browserCookie } = await fromDist('interfaces/http/browser-session-auth.js');
  const { readJsonBody, sendJson } = await fromDist('utils/http.js');
  const { createGatewayServer } = await fromDist('services/compat-gateway/server.js');
  const uow = createPgUnitOfWork(config.pg);
  // Fixture-only reference ports: no venue/schedule owner exists in this composition.
  const sessions = new PostgresBrowserSessionAdapter(uow, { findVenue: async () => null });
  const packages = new CoursePackageRepository(uow, { withDeletionGuard: async (_id, work) =>
    work({ hasVenueBindings: false, hasSchedules: false, hasOwnedCourses: false }) });
  const servers = [];
  const owner = kind => createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (!req.headers['x-infini-client']) { sendJson(res, 400, { code: 'INVALID_CLIENT' }); return; }
      if (await handleBrowserAuthentication(req, res, url, sessions)) return;
      const auth = await sessions.resolve(req.headers['x-infini-client'], browserCookie(req, req.headers['x-infini-client']));
      if (!('data' in auth) || auth.data.role !== 'superadmin') { sendJson(res, 403, { code: 'FORBIDDEN' }); return; }
      const base = '/api/admin/course-packages';
      const id = Number(url.pathname.slice(base.length + 1));
      if (kind !== 'course') { sendJson(res, 404, {}); return; }
      if (req.method === 'GET' && url.pathname === base) sendJson(res, 200, { data: await packages.list() });
      else if (req.method === 'POST' && url.pathname === base) sendJson(res, 201, { data: await packages.save(await readJsonBody(req)) });
      else if (req.method === 'PATCH' && id > 0) sendJson(res, 200, { data: await packages.save({ ...await readJsonBody(req), id }) });
      else if (req.method === 'DELETE' && id > 0) sendJson(res, 200, await packages.delete(id));
      else sendJson(res, 404, {});
    })().catch(() => {
      // This explicit fixture policy is not evidence of production service error mapping.
      if (!res.headersSent) sendJson(res, 503, { code: 'FIXTURE_DEPENDENCY_UNAVAILABLE' });
      else res.destroy();
    });
  });
  const platform = owner('platform'), course = owner('course');
  servers.push(platform, course);
  const platformURL = await listen(platform), courseURL = await listen(course);
  const gateway = createGatewayServer({ origins: { platform: platformURL, course: courseURL }, timeoutMs: 3000 });
  servers.push(gateway);
  const baseURL = await listen(gateway);
  process.on('message', async message => {
    if (message?.type !== 'inspect') return;
    try {
      const info = await uow.transaction(async tx => (await tx.query(`SELECT version() AS version,
        current_setting('server_version_num') AS "serverVersionNum", current_schema() AS schema,
        current_user AS "currentUser", current_database() AS database,
        (SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname = current_user) AS privileged`)).rows[0]);
      process.send({ type: 'inspection', info, jsonAttempts });
    } catch { process.send({ type: 'inspection-failed' }); }
  });
  let closing = false;
  const shutdown = async () => {
    if (closing) return; closing = true;
    await Promise.all(servers.map(closeServer));
    await uow.close(); process.disconnect();
  };
  process.on('SIGTERM', () => { void shutdown().catch(() => process.exit(1)); });
  process.on('disconnect', () => { if (!closing) void shutdown().catch(() => process.exit(1)); });
  process.send({ type: 'ready', baseURL });
}

function startChild(config, root) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--fixture-server'], {
    cwd: root, env: fixtureEnvironment(root), stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let done = false;
  const exit = new Promise(resolve => {
    child.once('error', () => { done = true; resolve({ code: null }); });
    child.once('exit', (code, signal) => { done = true; resolve({ code, signal }); });
  });
  child.stdout.resume(); child.stderr.resume();
  function message(type, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error('CHILD_MESSAGE_TIMEOUT')); }, timeout);
      const receive = value => { if (value.type === type) { cleanup(); resolve(value); } };
      const exited = () => { cleanup(); reject(new Error('CHILD_EXITED')); };
      function cleanup() { clearTimeout(timer); child.off('message', receive); child.off('exit', exited); child.off('error', exited); }
      child.on('message', receive); child.once('exit', exited); child.once('error', exited);
    });
  }
  const ready = message('ready');
  child.send(config, () => {});
  return { child, exit, ready, message, get done() { return done; } };
}

export async function runPostgresBusinessE2E(env = process.env, { signal } = {}) {
  const report = createReport();
  let root, build, child, admin, setup, plan, databaseCreated = false, roleCreated = false;
  let stage = 'configuration';
  const cleanupFailures = [];
  const check = (name, ok) => { recordCase(report, name, Boolean(ok)); if (!ok) throw new Error('ASSERTION_FAILED'); };
  const cancel = () => { if (signal?.aborted) throw new Error('CANCELLED'); };
  const abort = () => { child?.child.kill('SIGTERM'); build?.child.kill('SIGTERM'); };
  signal?.addEventListener('abort', abort);
  try {
    plan = createIsolationPlan(readTestConfig(env));
    plan.database = plan.schema;
    cancel();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'infini-pg-http-'));
    await fs.chmod(root, 0o700);
    const dist = path.join(root, 'dist');
    await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}');
    await fs.symlink(path.join(repository, 'apps/server/node_modules'), path.join(root, 'node_modules'));
    stage = 'compile';
    build = launch(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', path.join(repository, 'apps/server/tsconfig.json'),
      '--outDir', dist, '--noEmitOnError'], { cwd: root, env: fixtureEnvironment(root) });
    const deadline = Date.now() + 60000;
    while (!build.done && Date.now() < deadline) { cancel(); await delay(50); }
    if (!build.done) throw new Error('COMPILE_TIMEOUT');
    report.build = { exitCode: (await build.exit).code, diagnostics: [...new Set(build.output.match(/TS\d+/g) || [])] };
    if (report.build.exitCode !== 0) throw new Error('COMPILE_FAILED');
    stage = 'database-setup';
    const { Client } = require('pg');
    const adminConfig = { host: plan.host, port: plan.port, user: plan.adminUser, password: plan.adminPassword,
      database: plan.maintenanceDatabase, ssl: false, options: '-c timezone=UTC',
      connectionTimeoutMillis: 3000, query_timeout: 4000, statement_timeout: 3000 };
    admin = new Client(adminConfig); await admin.connect();
    const version = await admin.query('SHOW server_version_num');
    if (Number(version.rows[0].server_version_num) < 170000 || Number(version.rows[0].server_version_num) >= 180000) throw new Error('PG17_REQUIRED');
    const role = `"${plan.runtimeRole}"`, database = `"${plan.database}"`, schema = `"${plan.schema}"`;
    // Generated identifiers and password are restricted to a known safe alphabet.
    await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${plan.runtimePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`);
    roleCreated = true;
    await admin.query(`CREATE DATABASE ${database}`); databaseCreated = true;
    await admin.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${database} TO ${role}`);
    await admin.query(`ALTER ROLE ${role} IN DATABASE ${database} SET search_path TO ${schema}`);
    setup = new Client({ ...adminConfig, database: plan.database }); await setup.connect();
    await setup.query(`CREATE SCHEMA ${schema}`);
    await setup.query(`SET search_path TO ${schema}`);
    for (const file of ['platform-auth/schema.sql', 'course-catalog/001-course-packages.sql']) {
      await setup.query(await fs.readFile(path.join(repository, 'apps/server/src/services', file), 'utf8'));
    }
    const credentials = { username: `fixture-${randomUUID()}`, password: randomUUID() };
    await setup.query("INSERT INTO users (id, username, role, account_namespace) VALUES (1,$1,'superadmin','fixture')", [credentials.username]);
    await setup.query('INSERT INTO user_credentials (user_id,password_digest) VALUES (1,$1)', [createHash('md5').update(credentials.password).digest('hex')]);
    await setup.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
    await setup.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${schema} TO ${role}`);
    await setup.query(`REVOKE ALL ON platform_legacy_fields FROM ${role}`);
    await setup.query(`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO ${role}`);
    const config = { dist, pg: { host: plan.host, port: plan.port, database: plan.database,
      user: plan.runtimeRole, password: plan.runtimePassword, allowInsecureLoopback: true,
      connectTimeoutMs: 1000, acquireTimeoutMs: 1500, operationTimeoutMs: 1500, transactionTimeoutMs: 2500 } };
    let baseURL;
    async function start() { cancel(); child = startChild(config, root); baseURL = (await child.ready).baseURL; }
    async function inspect() { const response = child.message('inspection', 4000); child.child.send({ type: 'inspect' }, () => {}); return response; }
    async function request(route, { method = 'GET', body, cookie = '', client = 'admin-web' } = {}) {
      cancel();
      const response = await fetch(new URL(route, baseURL), { method, redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { origin: baseURL, 'x-infini-client': client, cookie, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] || '',
        cookieHeader: response.headers.get('set-cookie') || '' };
    }
    const login = (client = 'admin-web', body = credentials) => request(`/api/browser-auth/${client}/login`, { method: 'POST', body, client });
    const list = '/api/admin/course-packages';
    stage = 'http'; report.execution = 'running';
    await start();
    check('fresh-compiled-child-http', child.child.pid !== process.pid && (await request('/api/health')).body.service === 'infini-compat-gateway');
    const inspected = await inspect(); recordBackendEvidence(report, inspected.info, plan);
    check('postgres-backend-observed', inspected.info.privileged === false);
    const a = await login(), b = await login(), c = await login('course-web');
    check('sql-login-cookie', a.status === 200 && b.status === 200 && c.status === 200 && a.cookie !== b.cookie
      && a.cookieHeader.includes('HttpOnly; SameSite=Strict'));
    const wrong = await login('admin-web', { ...credentials, password: randomUUID() });
    check('wrong-password-rejected', wrong.status === 403 && wrong.body.code === 'INVALID_CREDENTIALS');
    check('cross-client-cookie-rejected', (await request(list, { cookie: `infini-session-admin-web=${c.cookie.split('=')[1]}` })).status === 401);
    await request('/api/browser-auth/admin-web/logout', { method: 'POST', body: {}, cookie: a.cookie });
    const initialLogoutIsolated = (await request(list, { cookie: a.cookie })).status === 401
      && (await request(list, { cookie: b.cookie })).status === 200;
    const saved = await request(list, { method: 'POST', cookie: b.cookie, body: { name: 'PG HTTP original' } });
    check('course-package-create', saved.status === 201 && saved.body.data?.id > 0);
    const id = saved.body.data.id;
    const read = await request(list, { cookie: b.cookie });
    check('course-package-read', read.status === 200 && read.body.data.some(item => item.id === id && item.name === 'PG HTTP original'));
    const updated = await request(`${list}/${id}`, { method: 'PATCH', cookie: b.cookie, body: { name: 'PG HTTP durable' } });
    check('course-package-update', updated.status === 200 && updated.body.data.name === 'PG HTTP durable');
    const pid = child.child.pid; await stopProcess(child); await start();
    check('restart-new-process', child.child.pid !== pid);
    const retained = await request(list, { cookie: b.cookie });
    check('restart-session-and-data-retained', retained.status === 200 && retained.body.data.some(item => item.id === id && item.name === 'PG HTTP durable'));
    stage = 'database-outage';
    await admin.query(`ALTER ROLE ${role} NOLOGIN`);
    await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND usename=$2', [plan.database, plan.runtimeRole]);
    const isDependency = result => result.status === 503 && result.body.code === 'FIXTURE_DEPENDENCY_UNAVAILABLE';
    check('database-outage-login-not-401', isDependency(await login()));
    check('database-outage-session-not-401', isDependency(await request(list, { cookie: b.cookie })));
    check('database-outage-write-not-401', isDependency(await request(list, { method: 'POST', cookie: b.cookie, body: { name: 'must-not-exist' } })));
    await admin.query(`ALTER ROLE ${role} LOGIN`);
    const recovered = await request(list, { cookie: b.cookie });
    check('database-recovery-session-valid', recovered.status === 200 && recovered.body.data.some(item => item.id === id));
    check('failed-write-not-persisted', recovered.body.data.every(item => item.name !== 'must-not-exist'));
    stage = 'delete-and-restart';
    const deleted = await request(`${list}/${id}`, { method: 'DELETE', cookie: b.cookie });
    check('course-package-delete', deleted.status === 200 && deleted.body.ok === true);
    await stopProcess(child); await start();
    const afterDelete = await request(list, { cookie: b.cookie });
    check('deleted-package-stays-deleted-after-restart', afterDelete.status === 200 && !afterDelete.body.data.some(item => item.id === id));
    const finalLogout = await request('/api/browser-auth/admin-web/logout', { method: 'POST', body: {}, cookie: b.cookie });
    check('independent-session-logout', initialLogoutIsolated && finalLogout.status === 200
      && (await request(list, { cookie: b.cookie })).status === 401
      && (await request(list, { cookie: a.cookie })).status === 401
      && (await request('/api/browser-auth/course-web/refresh', { method: 'POST', body: {}, client: 'course-web', cookie: c.cookie })).status === 200);
    check('json-store-never-loaded', (await inspect()).jsonAttempts === 0
      && !await fs.stat(path.join(root, 'forbidden-json-store')).then(() => true, () => false));
    check('shared-instance-still-available', (await admin.query('SELECT 1 AS ok')).rows[0].ok === 1);
    report.execution = 'completed';
  } catch (error) {
    report.errors.push({ stage, code: /^[A-Z][A-Z0-9_]{2,80}$/.test(error.message || '') ? error.message
      : /^[A-Z0-9_]{2,40}$/.test(error.code || '') ? error.code : 'E2E_OPERATION_FAILED' });
  } finally {
    signal?.removeEventListener('abort', abort);
    const clean = async (name, fn) => { try { await fn(); } catch { cleanupFailures.push(name); } };
    await clean('child', () => stopProcess(child)); await clean('compiler', () => stopProcess(build));
    await clean('setup-connection', async () => { if (setup) await setup.end(); });
    if (databaseCreated) await clean('database', () => admin.query(`DROP DATABASE "${plan.database}" WITH (FORCE)`));
    if (roleCreated) await clean('role', () => admin.query(`DROP ROLE "${plan.runtimeRole}"`));
    await clean('admin-connection', async () => { if (admin) await admin.end(); });
    if (root && !cleanupFailures.includes('child') && !cleanupFailures.includes('compiler')) await clean('temporary-files', () => fs.rm(root, { recursive: true, force: true }));
    report.cleanup = { status: cleanupFailures.length ? 'failed' : 'passed', failures: cleanupFailures };
  }
  return finishReport(report);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--fixture-server') {
    try { await fixtureServer(); } catch { process.exitCode = 1; process.disconnect?.(); }
  } else {
    const controller = new AbortController();
    const abort = () => controller.abort(); process.on('SIGTERM', abort); process.on('SIGINT', abort);
    const report = await runPostgresBusinessE2E(process.env, { signal: controller.signal });
    process.off('SIGTERM', abort); process.off('SIGINT', abort);
    process.stdout.write(`${JSON.stringify(report)}\n`); process.exitCode = report.ok ? 0 : 1;
  }
}
