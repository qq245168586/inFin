import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { readTestConfig, createIsolationPlan } from './postgres-business-e2e.mjs';
import { DOMAIN_DDL } from './postgres-import.mjs';
import { parseRouteInventory, runPostgresClientContracts } from './postgres-client-contracts.mjs';
import { startTestBroker, connectOwnedMqtt, freeLoopbackPort, deadline } from './postgres-services-broker.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'apps/server/package.json'));
const owners = ['platform', 'course', 'coach', 'device', 'asset', 'tv-api', 'ops'];
const sqlOwners = owners.slice(0, 5);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const keyName = name => name.toUpperCase().replaceAll('-', '_');

export function createMainRouteEvidence(inventory) {
  const cases = [];
  let current;
  const canonical = (method, route) => {
    if (method === 'OPTIONS' && inventory.includes('OPTIONS *')) return 'OPTIONS *';
    const pathname = new URL(route, 'http://route.invalid').pathname;
    const exact = `${method} ${pathname}`;
    if (inventory.includes(exact)) return exact;
    const parts = pathname.split('/');
    for (const entry of inventory) {
      const [verb, pattern] = entry.split(' '), segments = pattern.split('/');
      if (verb === method && segments.length === parts.length && segments.every((item, index) =>
        item.startsWith(':') ? Boolean(parts[index]) : item === parts[index])) return entry;
    }
    throw new Error('UNRECOGNIZED_AUDITED_ROUTE');
  };
  return {
    canonical,
    begin(name) {
      if (current) throw new Error('NESTED_ROUTE_CASE');
      current = { name, status: 'running', requests: [], excluded: name.startsWith('client-contract-') };
    },
    record(method, route, status) {
      if (!current || current.excluded) return;
      current.requests.push({ route: canonical(method, route), status });
    },
    finish(passed) {
      if (!current) throw new Error('MISSING_ROUTE_CASE');
      if (!current.excluded && current.requests.length) cases.push({ name: current.name,
        status: passed ? 'passed' : 'failed', requests: current.requests });
      current = undefined;
    },
    report(clientRoutes = []) {
      if (clientRoutes.some(route => !inventory.includes(route))) throw new Error('UNRECOGNIZED_CLIENT_ROUTE');
      const mainRoutes = [...new Set(cases.filter(item => item.status === 'passed').flatMap(item =>
        item.requests.filter(request => request.status >= 200 && request.status < 300).map(request => request.route)))].sort();
      const union = [...new Set([...mainRoutes, ...clientRoutes])].sort();
      return { scope: 'successful-business-request-route-union', finalAcceptance: false, exhaustiveBranchCoverage: false,
        definition: 'Only 2xx requests in completed business assertions; main and client evidence are deduplicated. Route presence is not full behavioral or branch coverage.',
        inventoryCount: inventory.length, mainValidatedRoutes: mainRoutes, clientValidatedRoutes: [...clientRoutes].sort(),
        validatedSuccessfulRoutes: union, remainingRoutes: inventory.filter(route => !union.includes(route)), mainCases: structuredClone(cases) };
    }
  };
}

export function isolatedEnvironment(temp) {
  return { NODE_ENV: 'test', HOME: temp, TMPDIR: temp, TZ: 'UTC', INFINI_DATA_ROOT: path.join(temp, 'data'),
    INFINI_DIAGNOSTIC_ROOT: path.join(temp, 'diagnostics'), INFINI_POSTGRES_BACKUP_ROOT: path.join(temp, 'backups') };
}

export function boundedSseReader(body, { signal, maxBytes = 128 * 1024, maxFrames = 64, timeoutMs = 8000 } = {}) {
  const reader = body.getReader(), decoder = new TextDecoder();
  let buffer = '', bytes = 0, frames = 0;
  const closed = reader.closed.then(() => ({ state: 'closed' }), error => ({ state: 'aborted', name: error.name }));
  return {
    closed,
    async next() {
      while (true) {
        signal?.throwIfAborted();
        const boundary = buffer.indexOf('\n\n');
        if (boundary >= 0) {
          const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
          if (++frames > maxFrames) throw new Error('SSE_FRAME_LIMIT');
          const lines = frame.split('\n'), data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
          if (!data) continue;
          return { event: lines.find(line => line.startsWith('event:'))?.slice(6).trim() || 'message', data: JSON.parse(data) };
        }
        const chunk = await deadline(reader.read(), timeoutMs, 'SSE_READ_TIMEOUT');
        if (chunk.done) throw new Error('SSE_EARLY_EOF');
        bytes += chunk.value.byteLength;
        if (bytes > maxBytes) throw new Error('SSE_BYTE_LIMIT');
        buffer += decoder.decode(chunk.value, { stream: true });
      }
    },
    async close() {
      try { await deadline(reader.cancel(), 2000, 'SSE_CANCEL_TIMEOUT'); }
      catch (error) { if (error.name !== 'AbortError') throw error; }
      finally { reader.releaseLock(); }
    }
  };
}

function processHandle(binary, args, options) {
  const child = spawn(binary, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  let done = false, output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output = (output + data).slice(-65536); });
  const exit = new Promise(resolve => {
    child.once('error', () => { done = true; resolve({ code: null }); });
    child.once('exit', (code, signal) => { done = true; resolve({ code, signal }); });
  });
  return { child, exit, get done() { return done; }, get output() { return output; } };
}
async function stop(handle) {
  if (!handle || handle.done) return;
  handle.child.kill('SIGTERM');
  try { await deadline(handle.exit, 6500, 'PROCESS_TERM_TIMEOUT'); }
  catch { handle.child.kill('SIGKILL'); await deadline(handle.exit, 2000, 'PROCESS_CLEANUP_FAILED'); }
}
async function waitFor(work, signal, timeout = 15000) {
  const end = Date.now() + timeout;
  while (true) {
    signal?.throwIfAborted();
    const result = await work(); if (result) return result;
    if (Date.now() > end) throw new Error('OBSERVATION_TIMEOUT');
    await delay(30);
  }
}

/** Synthetic source data only. Production request handlers and ports are never replaced. */
async function seedDomains(dist, configs, key, keyId) {
  const load = relative => import(pathToFileURL(path.join(dist, relative)).href);
  const { createPgUnitOfWork } = await load('data/postgres/index.js');
  const { tsImport } = await import(pathToFileURL(require.resolve('tsx/esm/api')).href);
  const { createMockCourseScript } = await tsImport(pathToFileURL(path.join(root, 'apps/server/tests/fixtures/mock-db.ts')).href, import.meta.url);
  const script = createMockCourseScript({ metadata: { name: 'Runtime rehearsal', version: '1' } });
  const password = randomBytes(24).toString('hex'), pairToken = randomBytes(24).toString('hex');
  const units = Object.fromEntries(sqlOwners.map(name => [name, createPgUnitOfWork(configs[name])]));
  const seed = { username: 'runtime-rehearsal', password, pairToken, venueId: 'rehearsal-venue', namespace: 'rehearsal',
    deviceId: 'REHEARSAL-TV', packageId: 7, courseId: 11, script };
  try {
    const platform = await load('services/platform-auth/index.js');
    await new platform.PostgresLegacySessionImporter(units.platform, new platform.AesGcmProtectedFields(key, keyId)).importSnapshot({
      users: [{ id: 19, username: seed.username, passwordDigest: createHash('md5').update(password).digest('hex'), role: 'superadmin', userType: 'CONSOLE',
        venueId: seed.venueId, accountNamespace: seed.namespace, allowedClients: ['course-web', 'coach-web'], coursePackageIds: [7] }],
      authSessions: [], venues: [{ id: seed.venueId, name: 'Runtime rehearsal', accountNamespace: seed.namespace, themeConfig: {} }]
    });
    const { DurableCoursePackageReferences } = await load('services/course-catalog/references.js');
    const references = new DurableCoursePackageReferences(units.course);
    const { CoursePackageRepository } = await load('services/course-catalog/repository.js');
    await new CoursePackageRepository(units.course, references).insertRecord({ id: 7, name: 'Runtime package', courseIds: [11], accessScope: 'PACKAGE_ONLY' });
    const { CourseContentRepository } = await load('services/course-content/repository.js');
    const content = new CourseContentRepository(units.course);
    await content.importRecords('actionTypes', [{ id: 1, name: 'Movement', coursePackageIds: [7] }]);
    await content.importRecords('lessonTypes', [{ id: 1, name: 'Lesson', coursePackageIds: [7] }]);
    await content.importRecords('actions', [1, 2, 3].map(id => ({ id, name: `Action ${id}`, typeIds: [1], coursePackageIds: [7],
      media: { filename: 'seed.mp4', url: '/api/media/seed.mp4', checksum: sha('synthetic-media'), sizeBytes: 15, type: 'video/mp4' } })));
    await content.importRecords('courses', [{ id: 11, name: 'Runtime rehearsal', version: '1', coursePackageId: 7, typeIds: [1], script }]);
    await content.importRecords('templates', []);
    const { ScheduleRepository } = await load('services/course-schedules/repository.js');
    await new ScheduleRepository(units.course).importSchedules([]);
    const { importCoachVenue } = await load('services/coach-control/import.js');
    await importCoachVenue(units.coach, { venue: { venueId: seed.venueId, venueName: 'Runtime rehearsal', accountNamespace: seed.namespace,
      activeCoursePackageId: 7, revision: 0, currentSessionId: null }, bindings: [7], sessions: [] }, 'empty-only');
    const { reserveImportedCoachBindings } = await load('services/coach-control/references.js');
    await reserveImportedCoachBindings(units.coach, { reserve: input => references.reserveReference(input),
      release: (input, reason) => references.releaseReference(input, reason) }, seed.venueId);
    const { PostgresDeviceImporter } = await load('services/device-registry/import.js');
    const { DeviceCredentialProtection } = await load('services/device-registry/model.js');
    const capability = Object.freeze({});
    await new PostgresDeviceImporter(units.device, { authorize: async (actor, operation) => actor === capability && operation === 'import' },
      new DeviceCredentialProtection(key, keyId)).importSnapshot(capability, [{ id: 23, deviceId: seed.deviceId,
      accountNamespace: seed.namespace, screenNumber: 1, pairToken, pairUpdatedAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(), playbackState: 'IDLE' }]);
    const { AssetRegistryRepository } = await load('services/asset-registry/repository.js');
    await new AssetRegistryRepository(units.asset).importRecords([{ id: 29, filename: 'seed.mp4', url: '/api/media/seed.mp4',
      checksum: sha('synthetic-media'), sizeBytes: 15, type: 'video/mp4' }], []);
    return seed;
  } finally { await Promise.all(Object.values(units).map(unit => unit.close())); }
}

export async function runServicesE2E({ env = process.env, signal, onProgress = () => {} } = {}) {
  const report = { schemaVersion: 1, scope: 'compiled-independent-services-http-mqtt', finalAcceptance: false,
    fixtureHandlers: false, syntheticSource: true, dataBackend: null, ok: false, assertions: [], errors: [],
    topology: { owners: 7, gateway: 1, solePublisher: 1, broker: 'authenticated-mosquitto', databases: 5, schemas: 5, runtimeRoles: 5 },
    notCovered: ['production-snapshot-provenance', 'full-source-resource-migration', 'backup-restore', 'real-Nginx-X-Accel',
      'OSS', 'physical-TV-execution', 'browser-UI', 'exhaustive-client-and-branch-behavior', 'network-partition-failover', 'production-deployment'],
    cleanup: { ok: false } };
  let temp, admin, broker, observer, build, stage = 'configuration';
  const routeEvidence = createMainRouteEvidence(parseRouteInventory(await fs.readFile(path.join(root, 'apps/server/tests/contracts/gateway-routes.txt'), 'utf8')));
  const running = new Map(), history = [], databases = [], roles = [], ddl = new Map();
  const assertCase = async (name, work) => {
    stage = name;
    routeEvidence.begin(name);
    let passed = false;
    onProgress({ case: name, status: 'running' });
    try { await work(); onProgress({ case: name, status: 'passed' }); report.assertions.push({ name, status: 'passed' }); passed = true; }
    catch (error) {
      report.assertions.push({ name, status: 'failed', ...(error.httpStatus ? { httpStatus: error.httpStatus, route: error.route } : {}) });
      throw error;
    } finally { routeEvidence.finish(passed); }
  };
  const abort = () => { for (const handle of running.values()) handle.child.kill('SIGTERM'); build?.child.kill('SIGTERM'); };
  signal?.addEventListener('abort', abort);
  try {
    const config = readTestConfig(env); createIsolationPlan(config); signal?.throwIfAborted();
    const { Client } = require('pg');
    const basePg = { host: config.host, port: config.port, user: config.adminUser, password: config.adminPassword,
      database: config.maintenanceDatabase, connectionTimeoutMillis: 5000, query_timeout: 10000 };
    temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'infini-services-e2e-'))); await fs.chmod(temp, 0o700);
    const clean = isolatedEnvironment(temp);
    const dist = path.join(temp, 'apps/server/dist');
    await fs.mkdir(path.dirname(dist), { recursive: true });
    await fs.writeFile(path.join(temp, 'package.json'), '{"type":"module"}');
    await fs.symlink(path.join(root, 'apps/server/node_modules'), path.join(temp, 'apps/server/node_modules'), 'dir');
    await fs.cp(path.join(root, 'packages/shared/src'), path.join(temp, 'packages/shared/src'), { recursive: true });
    const guard = path.join(temp, 'deny-json.mjs');
    await fs.writeFile(guard, `import {registerHooks} from 'node:module';registerHooks({resolve(s,c,n){const r=n(s,c);if(/\\/data\\/(json-store\\/|store\\.js)/.test(r.url))throw new Error('JSON_STORE_FORBIDDEN');return r;}});`);
    await assertCase('fresh-compiled-dist', async () => {
      build = processHandle(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', path.join(root, 'apps/server/tsconfig.json'),
        '--outDir', dist, '--noEmitOnError'], { cwd: root, env: clean });
      if ((await deadline(build.exit, 90000, 'BUILD_TIMEOUT')).code !== 0) throw Object.assign(new Error('COMPILE_FAILED'), { diagnostic: build.output.slice(-4000) });
    });
    const configs = {}, key = randomBytes(32), keyId = 'services-e2e';
    admin = new Client(basePg); await admin.connect();
    await assertCase('five-isolated-postgres-domains', async () => {
      for (const name of sqlOwners) {
        const suffix = randomBytes(9).toString('hex');
        const database = `infini_rehearsal_${name}_${suffix}`, role = `infini_rehearsal_role_${suffix}`, schema = `owner_${name}`;
        const password = randomBytes(32).toString('hex');
        await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`); roles.push(role);
        await admin.query(`CREATE DATABASE "${database}"`); databases.push(database);
        await admin.query(`REVOKE CONNECT,TEMPORARY ON DATABASE "${database}" FROM PUBLIC`);
        await admin.query(`GRANT CONNECT ON DATABASE "${database}" TO "${role}"`);
        await admin.query(`ALTER ROLE "${role}" IN DATABASE "${database}" SET search_path TO "${schema}",pg_catalog`);
        const client = new Client({ ...basePg, database }); await client.connect(); ddl.set(name, client);
        await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
        await client.query(`CREATE SCHEMA "${schema}"`); await client.query(`SET search_path TO "${schema}",pg_catalog`);
        for (const file of DOMAIN_DDL[name]) await client.query(await fs.readFile(path.join(root, 'apps/server/src/services', file), 'utf8'));
        await client.query(`GRANT USAGE ON SCHEMA "${schema}" TO "${role}"`);
        await client.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA "${schema}" TO "${role}"`);
        await client.query(`GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA "${schema}" TO "${role}"`);
        configs[name] = { host: config.host, port: config.port, database, user: role, password, allowInsecureLoopback: true };
        const runtime = new Client({ ...configs[name], connectionTimeoutMillis: 3000 }); await runtime.connect();
        try {
          const evidence = (await runtime.query(`SELECT current_user AS role,current_schema() AS schema,current_setting('server_version_num')::int AS version,
            (SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname=current_user) AS privileged`)).rows[0];
          assert.equal(evidence.role, role); assert.equal(evidence.schema, schema); assert.equal(evidence.privileged, false);
          assert.ok(evidence.version >= 170000 && evidence.version < 180000);
          await assert.rejects(runtime.query(`CREATE TABLE "${schema}".forbidden(id int)`), { code: '42501' });
        } finally { await runtime.end(); }
      }
      report.dataBackend = 'PostgreSQL';
    });
    let seed;
    await assertCase('compiled-owner-importers-and-reference-backfill', async () => { seed = await seedDomains(dist, configs, key, keyId); });
    for (const name of sqlOwners) {
      await ddl.get(name).query(`REVOKE UPDATE ON ALL SEQUENCES IN SCHEMA "owner_${name}" FROM "${configs[name].user}"`);
      for (const other of sqlOwners.filter(other => other !== name)) {
        assert.equal((await admin.query('SELECT has_database_privilege($1,$2,\'CONNECT\') AS allowed', [configs[name].user, configs[other].database])).rows[0].allowed, false);
      }
    }
    await ddl.get('platform').query(`REVOKE ALL ON platform_legacy_fields FROM "${configs.platform.user}"`);
    await ddl.get('device').query(`REVOKE ALL ON device_import_preservation FROM "${configs.device.user}"`);
    const mediaRoot = path.join(temp, 'media'), packageRoot = path.join(temp, 'apk');
    for (const directory of [clean.INFINI_DATA_ROOT, clean.INFINI_DIAGNOSTIC_ROOT, clean.INFINI_POSTGRES_BACKUP_ROOT, mediaRoot, packageRoot,
      ...sqlOwners.map(name => path.join(clean.INFINI_POSTGRES_BACKUP_ROOT, name))]) await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(mediaRoot, 'seed.mp4'), 'synthetic-media');
    await fs.writeFile(path.join(clean.INFINI_POSTGRES_BACKUP_ROOT, 'manifest.json'), '{"version":1,"backups":[]}');
    await assertCase('authenticated-broker-acl', async () => {
      broker = await startTestBroker({ env, signal }); assert.equal(broker.evidence.publisherControlSessionWriteExclusive, true);
    });
    const ports = {}, origins = {};
    for (const name of [...owners, 'gateway']) { ports[name] = await freeLoopbackPort(); origins[name] = `http://127.0.0.1:${ports[name]}`; }
    assert.equal(new Set(Object.values(ports)).size, 8);
    const internalToken = randomBytes(32).toString('hex');
    const ffmpeg = env.INFINI_TEST_FFMPEG || (process.platform === 'darwin' ? '/opt/homebrew/bin/ffmpeg' : '/usr/bin/ffmpeg');
    assert.ok(path.isAbsolute(ffmpeg)); await fs.access(ffmpeg);
    const common = { ...clean, INFINI_INTERNAL_TOKEN: internalToken, INFINI_PUBLIC_ORIGIN: origins.gateway,
      INFINI_SERVICE_BIND_HOST: '127.0.0.1', INFINI_ASSET_MEDIA_ROOT: mediaRoot, INFINI_ASSET_PACKAGE_ROOT: packageRoot,
      INFINI_ASSET_STORAGE: 'local', INFINI_ASSET_FFMPEG_PATH: ffmpeg, INFINI_THUMBNAIL_LOCAL_INPUT: 'dev-fd',
      INFINI_PRESERVATION_KEY_HEX: key.toString('hex'), INFINI_PRESERVATION_KEY_ID: keyId,
      INFINI_DEVICE_CREDENTIAL_KEY_HEX: key.toString('hex'), INFINI_DEVICE_CREDENTIAL_KEY_ID: keyId,
      INFINI_DEVICE_DELIVERY_TIMEOUT_MS: '6000',
      ...Object.fromEntries(owners.map(name => [`INFINI_OWNER_${keyName(name)}_ORIGIN`, origins[name]])) };
    const processEnvs = {};
    const mqttAuthPassword = randomBytes(32).toString('hex');
    seed.compatBasicAuthorization = `Basic ${Buffer.from(`${randomUUID()}:${randomBytes(32).toString('hex')}`).toString('base64')}`;
    for (const name of owners) {
      const pg = configs[name];
      processEnvs[name] = { ...common, INFINI_SERVICE_NAME: name, INFINI_SERVICE_PORT: String(ports[name]),
        ...(name === 'ops' ? broker.environment('ops') : {}),
        ...(name === 'platform' ? { INFINI_COMPAT_BASIC_AUTH: seed.compatBasicAuthorization, MQTT_AUTH_PASSWORD: mqttAuthPassword } : {}),
        ...(pg ? { INFINI_DB_HOST: pg.host, INFINI_DB_PORT: String(pg.port), INFINI_DB_NAME: pg.database,
          INFINI_DB_USER: pg.user, INFINI_DB_PASSWORD: pg.password, INFINI_DB_POOL_SIZE: '2', INFINI_DB_ALLOW_INSECURE_LOOPBACK: '1' } : {}) };
    }
    processEnvs.gateway = { ...clean, INFINI_GATEWAY_HOST: '127.0.0.1', INFINI_GATEWAY_PORT: String(ports.gateway),
      INFINI_GATEWAY_PUBLIC_ORIGIN: origins.gateway, INFINI_GATEWAY_TIMEOUT_MS: '10000', INFINI_GATEWAY_STREAM_TIMEOUT_MS: '15000',
      ...Object.fromEntries(owners.map(name => [`INFINI_GATEWAY_${keyName(name)}_ORIGIN`, origins[name]])) };
    processEnvs.publisher = { ...processEnvs.coach, ...broker.environment('publisher'), INFINI_COACH_DEVICE_DISPATCH: '1',
      INFINI_COACH_PUBLISHER_MODE: 'sole-publisher-no-automatic-failover', INFINI_COACH_BROKER_AUTHORITY: 'exclusive-rights-externally-verified',
      INFINI_COACH_PUBLISHER_ID: `e2e-${randomUUID()}`, INFINI_COACH_MQTT_CLIENT_ID: `e2e-${randomUUID()}`,
      INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK: '1', INFINI_COACH_PUBLISHER_POLL_MS: '20' };
    const start = async name => {
      const relative = name === 'gateway' ? 'services/compat-gateway/main.js' : name === 'publisher' ? 'services/coach-control/publisher-main.js' : 'services/service-runtime/main.js';
      const handle = processHandle(process.execPath, ['--import', guard, path.join(dist, relative)], { cwd: temp, env: processEnvs[name] });
      running.set(name, handle); history.push(handle);
      const event = name === 'gateway' ? 'gateway-listening' : name === 'publisher' ? 'coach-publisher-ready' : 'owner-listening';
      const observed = await waitFor(async () => {
        if (handle.done) {
          let diagnostic = handle.output.slice(-2500);
          if (owners.includes(name) && diagnostic.includes('Owner startup failed')) {
            // Diagnostic only after the actual CLI failed. Never substitutes a passing case or fixture host.
            const probe = processHandle(process.execPath, ['--import', guard, '--input-type=module', '-e',
              `import {startOwnerProcess} from ${JSON.stringify(pathToFileURL(path.join(dist, relative)).href)};try{const p=await startOwnerProcess();await p.close();}catch(e){console.error(e.stack);process.exitCode=1;}`],
            { cwd: temp, env: processEnvs[name] });
            try { await deadline(probe.exit, 15000, 'DIAGNOSTIC_TIMEOUT'); } finally { await stop(probe); }
            diagnostic += '\n' + probe.output.slice(-2500);
          }
          for (const [key, value] of Object.entries(processEnvs[name])) {
            if (/PASSWORD|TOKEN|KEY_HEX|AUTH|SECRET/.test(key) && value) diagnostic = diagnostic.replaceAll(value, '[redacted]');
          }
          throw Object.assign(new Error(`PROCESS_START_FAILED_${keyName(name)}`), { diagnostic });
        }
        for (const line of handle.output.split('\n')) {
          try { const value = JSON.parse(line); if (value.event === event) return value; } catch { /* Not a startup event. */ }
        }
        return false;
      }, signal);
      if (name === 'publisher') assert.equal(observed.automaticFailover, false);
      else {
        assert.equal(observed.address.address, '127.0.0.1'); assert.equal(observed.address.port, ports[name]);
        if (owners.includes(name)) assert.equal(observed.name, name);
      }
      (report.processEvidence ??= []).push({ name, pid: handle.child.pid, entrypoint: relative, startupEvent: event });
      return handle;
    };
    for (const name of owners) await assertCase(`independent-${name}-process-ready`, () => start(name));
    await assertCase('independent-gateway-process-ready', () => start('gateway'));
    const mqtt = broker.environment('tv');
    observer = await connectOwnedMqtt(broker.url, { username: mqtt.MQTT_USERNAME, password: mqtt.MQTT_PASSWORD });
    const messages = [];
    observer.on('message', (topic, bytes, packet) => { messages.push({ topic, payload: JSON.parse(bytes.toString()), qos: packet.qos, retain: packet.retain }); });
    await observer.subscribeAsync(['infini/tv/control/#', 'infini/tv/session/#'], { qos: 1 });
    await assertCase('independent-sole-publisher-ready', () => start('publisher'));
    await assertCase('second-publisher-process-rejected', async () => {
      const second = processHandle(process.execPath, ['--import', guard, path.join(dist, 'services/coach-control/publisher-main.js')], {
        cwd: temp, env: { ...processEnvs.publisher, INFINI_COACH_MQTT_CLIENT_ID: `rejected-${randomUUID()}`, INFINI_COACH_PUBLISHER_ID: `rejected-${randomUUID()}` }
      });
      try {
        assert.equal((await deadline(second.exit, 10000, 'SECOND_PUBLISHER_TIMEOUT')).code, 1);
        assert.equal(second.output.includes('coach-publisher-ready'), false);
        assert.equal(running.get('publisher').done, false);
      } finally { await stop(second); }
    });
    const call = async (route, { method = 'GET', body, session, headers = {}, raw } = {}) => {
      const response = await fetch(origins.gateway + route, { method, redirect: 'error',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
        headers: { origin: origins.gateway, ...(session ? { cookie: session.cookie, 'x-infini-client': session.client, 'x-infini-session': session.id } : {}),
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
        body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
      const bytes = Buffer.from(await response.arrayBuffer()); let data;
      if (response.headers.get('content-type')?.includes('application/json')) data = JSON.parse(bytes.toString());
      routeEvidence.record(method, route, response.status);
      return { status: response.status, headers: response.headers, data, bytes, auditedRoute: routeEvidence.canonical(method, route) };
    };
    const status = (result, expected, route) => {
      if (result.status !== expected) throw Object.assign(new Error('HTTP_STATUS_MISMATCH'), { httpStatus: result.status,
        route: result.auditedRoute || 'AUDITED_ROUTE_STATUS_MISMATCH' });
      return result;
    };
    const login = async client => {
      const route = `/api/browser-auth/${client}/login`;
      const result = status(await call(route, { method: 'POST', body: { username: seed.username, password: seed.password }, headers: { 'x-infini-client': client } }), 200, route);
      const cookie = result.headers.get('set-cookie')?.split(';')[0]; assert.ok(cookie);
      return { client, cookie, id: result.data.data.access_token };
    };
    let adminSession, coachSession, opsSession, createdCourse, schedule, apk, media, playback;
    await assertCase('sql-login-cookie-and-isolation', async () => {
      adminSession = await login('admin-web'); coachSession = await login('coach-web'); opsSession = await login('ops-web');
      const route = '/api/admin/course-packages';
      status(await call(route, { session: adminSession }), 200, route);
      status(await call(route, { session: { ...adminSession, client: 'coach-web' } }), 401, route);
      const wrong = await call('/api/browser-auth/admin-web/login', { method: 'POST', body: { username: seed.username, password: randomUUID() }, headers: { 'x-infini-client': 'admin-web' } });
      assert.equal(wrong.status, 403);
    });
    await assertCase('gateway-options-health-and-configured-mqtt-auth-boundaries', async () => {
      const health = status(await call('/api/health'), 200, '/api/health');
      assert.deepEqual(health.data, { ok: true, service: 'infini-compat-gateway', scope: 'transport-only' });
      const preflight = status(await call('/api/courses', { method: 'OPTIONS', headers: {
        origin: 'https://untrusted.invalid', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' } }), 204, '/api/courses');
      assert.equal(preflight.bytes.length, 0); assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
      assert.equal(preflight.headers.has('access-control-allow-credentials'), false);
      assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET,HEAD,POST,PUT,DELETE,OPTIONS');
      const input = { username: 'rehearsal-http-auth', clientid: 'rehearsal-http-client' };
      const allowed = status(await call('/api/mqtt/auth', { method: 'POST', body: { ...input, password: mqttAuthPassword } }), 200, '/api/mqtt/auth');
      assert.deepEqual(allowed.data, { result: 'allow', is_superuser: false, client_attrs: input });
      for (const password of ['', randomUUID()]) {
        assert.deepEqual(status(await call('/api/mqtt/auth', { method: 'POST', body: { ...input, password } }), 200, '/api/mqtt/auth').data,
          { result: 'deny', is_superuser: false });
      }
    });
    await assertCase('course-package-crud', async () => {
      const route = '/api/admin/course-packages';
      const created = status(await call(route, { method: 'POST', body: { name: 'Temporary package' }, session: adminSession }), 201, route).data.data;
      status(await call(`${route}/${created.id}`, { method: 'PATCH', body: { name: 'Renamed package' }, session: adminSession }), 200, route);
      assert.ok(status(await call(route, { session: adminSession }), 200, route).data.data.some(row => row.id === created.id && row.name === 'Renamed package'));
      status(await call(`${route}/${created.id}`, { method: 'DELETE', session: adminSession }), 200, route);
    });
    await assertCase('course-http-create-update-read', async () => {
      const route = '/api/courses?coursePackageId=7';
      createdCourse = status(await call(route, { method: 'POST', session: adminSession,
        body: { name: 'Created through gateway', version: '2', script: seed.script, typeIds: [1], coursePackageId: 7 } }), 201, route).data.data;
      const detail = `/api/courses/${createdCourse.id}?coursePackageId=7`;
      status(await call(detail, { method: 'PUT', session: adminSession, body: { name: 'Updated through gateway' } }), 200, detail);
      assert.equal(status(await call(detail, { session: adminSession }), 200, detail).data.data.name, 'Updated through gateway');
    });
    const date = new Date().toISOString().slice(0, 10);
    await assertCase('schedule-create-and-tv-bundle', async () => {
      schedule = status(await call('/api/schedules', { method: 'POST', session: adminSession,
        body: { courseId: createdCourse.id, coursePackageId: 7, date, beginTime: `${date}T12:00:00.000Z`, duration: 30 } }), 201, '/api/schedules').data.data;
      const route = `/api/tv/daily-bundle?date=${date}&timeZone=UTC&deviceId=${seed.deviceId}&accountNamespace=${seed.namespace}`;
      const result = status(await call(route, { headers: { 'x-infini-client': 'tv-android' } }), 200, route);
      assert.ok(JSON.stringify(result.data).includes(String(schedule.id)));
      const bundle = status(await call(`/api/tv/schedule-bundle?scheduleId=${schedule.id}&deviceId=${seed.deviceId}`), 200, '/api/tv/schedule-bundle');
      assert.ok(JSON.stringify(bundle.data).includes('Updated through gateway'));
    });
    await assertCase('asset-http-upload-and-range', async () => {
      media = status(await call('/api/upload/video?filename=runtime.mp4', { method: 'POST', session: adminSession,
        raw: '0123456789', headers: { 'content-type': 'video/mp4' } }), 201, '/api/upload/video').data.data;
      const part = status(await call(media.url, { headers: { range: 'bytes=2-5' } }), 206, media.url); assert.equal(part.bytes.toString(), '2345');
      apk = status(await call('/api/app-packages/upload?platform=tv&version=2&filename=runtime.apk', { method: 'POST', session: adminSession, raw: 'synthetic-apk' }), 201, '/api/app-packages/upload').data.data;
      assert.equal(status(await call(apk.downloadPath), 200, apk.downloadPath).bytes.toString(), 'synthetic-apk');
      const scanned = status(await call('/api/app-packages/scan', { method: 'POST', session: adminSession, body: {} }), 200, '/api/app-packages/scan');
      assert.ok(JSON.stringify(scanned.data).includes(apk.checksum));
      assert.equal(status(await call(apk.downloadPath), 200, apk.downloadPath).bytes.toString(), 'synthetic-apk');
    });
    await assertCase('coach-package-switch-unbind-and-plan-real-publisher', async () => {
      const packageRoute = `/api/admin/venues/${seed.venueId}/course-packages`;
      const extra = status(await call('/api/admin/course-packages', { method: 'POST', session: adminSession,
        body: { name: 'Temporary venue binding' } }), 201, '/api/admin/course-packages').data.data;
      const bound = status(await call(packageRoute, { method: 'POST', session: adminSession, body: { coursePackageId: extra.id } }), 200, packageRoute).data.data;
      assert.ok(bound.items.some(item => item.id === extra.id));
      const activeCommand = randomUUID();
      const active = status(await call('/api/coach/active-course-package', { method: 'POST', session: coachSession,
        body: { coursePackageId: 7, commandId: activeCommand } }), 200, '/api/coach/active-course-package').data.data;
      assert.equal(active.activeCoursePackageId, 7);
      await waitFor(() => messages.some(item => item.payload.commandId === activeCommand && item.payload.type === 'refresh_checksum'), signal);
      const unbound = status(await call(`${packageRoute}/${extra.id}`, { method: 'DELETE', session: adminSession }), 200, packageRoute).data.data;
      assert.equal(unbound.items.some(item => item.id === extra.id), false); assert.equal(unbound.activeCoursePackageId, 7);
      const read = status(await call(packageRoute, { session: adminSession }), 200, packageRoute).data.data;
      assert.equal(read.items.some(item => item.id === extra.id), false); assert.equal(read.items[0].id, 7);
      await waitFor(async () => (await ddl.get('course').query('SELECT state FROM course_package_references WHERE owner_id=$1 AND package_id=$2',
        [seed.venueId, extra.id])).rows.every(item => item.state === 'released'), signal);
      status(await call(`/api/admin/course-packages/${extra.id}`, { method: 'DELETE', session: adminSession }), 200, '/api/admin/course-packages');
      const planCommand = randomUUID();
      const queued = status(await call('/api/tv/course-plan/show', { method: 'POST', session: coachSession,
        body: { courseId: createdCourse.id, scheduleId: String(schedule.id), commandId: planCommand } }), 200, '/api/tv/course-plan/show').data.data;
      assert.equal(queued.queued, true);
      await waitFor(() => messages.some(item => item.payload.commandId === planCommand && item.payload.type === 'show_course_plan'), signal);
      const frame = messages.find(item => item.payload.commandId === planCommand);
      assert.equal(frame.payload.courseId, createdCourse.id); assert.deepEqual(frame.payload.coursePlan, queued.payload.coursePlan);
      assert.ok(frame.payload.coursePlan); assert.equal(frame.qos, 0); assert.equal(frame.retain, false);
    });
    await assertCase('start-from-schedule-read-and-terminate-real-publisher', async () => {
      const startCommand = randomUUID(), terminateCommand = randomUUID();
      const started = status(await call('/api/tv/playback-sessions/start-from-schedule', { method: 'POST', session: coachSession,
        body: { scheduleId: String(schedule.id), commandId: startCommand, playbackStartAtMs: Date.now() } }), 200, '/api/tv/playback-sessions/start-from-schedule').data.session;
      assert.equal(started.state, 'RUNNING');
      await waitFor(() => messages.some(item => item.payload.commandId === startCommand && item.payload.type === 'start_course'), signal);
      const detail = status(await call(`/api/tv/playback-sessions/${started.id}`, { session: coachSession }), 200, '/api/tv/playback-sessions/id').data.session;
      assert.equal(detail.id, started.id); assert.equal(detail.courseId, createdCourse.id);
      const terminated = status(await call(`/api/tv/playback-sessions/${started.id}/terminate`, { method: 'POST', session: coachSession,
        body: { commandId: terminateCommand } }), 200, '/api/tv/playback-sessions/id/terminate').data.session;
      assert.equal(terminated.state, 'TERMINATED');
      await waitFor(() => messages.some(item => item.payload.commandId === terminateCommand && item.payload.type === 'terminate_course'), signal);
    });
    const commandIds = { start: randomUUID(), stop: randomUUID(), refresh: randomUUID() };
    await assertCase('playback-session-and-real-publisher-session-control', async () => {
      playback = status(await call('/api/tv/playback-sessions/preview', { method: 'POST', session: coachSession,
        body: { scheduleId: String(schedule.id), commandId: randomUUID() } }), 200, '/api/tv/playback-sessions/preview').data.session;
      assert.ok(playback.id);
      status(await call(`/api/tv/playback-sessions/${playback.id}/start`, { method: 'POST', session: coachSession, body: { commandId: commandIds.start } }), 200, '/api/tv/playback-sessions/start');
      await waitFor(() => messages.some(item => item.payload.type === 'start_course' && item.payload.commandId === commandIds.start), signal);
      assert.ok(messages.some(item => item.payload.type === 'session_updated' && item.qos === 1 && !item.retain));
      for (const [action, state, type] of [['pause', 'PAUSED', 'pause_course'], ['resume', 'RUNNING', 'resume_course']]) {
        const commandId = randomUUID();
        const changed = status(await call(`/api/tv/playback-sessions/${playback.id}/${action}`, { method: 'POST', session: coachSession,
          body: { commandId } }), 200, '/api/tv/playback-sessions/id/action').data.session;
        assert.equal(changed.state, state);
        await waitFor(() => messages.some(item => item.payload.commandId === commandId && item.payload.type === type), signal);
        const read = status(await call(`/api/tv/playback-sessions/${playback.id}`, { session: coachSession }), 200, '/api/tv/playback-sessions/id').data.session;
        assert.equal(read.state, state);
      }
      status(await call(`/api/tv/playback-sessions/${playback.id}/end`, { method: 'POST', session: coachSession, body: { commandId: commandIds.stop } }), 200, '/api/tv/playback-sessions/end');
      await waitFor(() => messages.some(item => item.payload.type === 'terminate_course' && item.payload.commandId === commandIds.stop), signal);
      assert.ok(messages.every(item => !item.retain));
    });
    await assertCase('device-heartbeat-clear-install-real-dispatch-receipts', async () => {
      const heartbeat = { deviceId: seed.deviceId, accountNamespace: seed.namespace, screenNumber: 1, pairToken: seed.pairToken,
        appVersion: '1', platform: 'tv-android', playbackState: 'IDLE', playbackSessionId: '' };
      status(await call('/api/tv/screens/heartbeat', { method: 'POST', body: heartbeat, headers: { 'x-infini-client': 'tv-android' } }), 200, '/api/tv/screens/heartbeat');
      for (const [action, type] of [['clear-cache', 'clear_cache'], ['install-package', 'install_app_update']]) {
        const route = `/api/tv/screens/${action}`;
        const result = status(await call(route, { method: 'POST', session: coachSession,
          body: { deviceId: seed.deviceId, ...(action === 'install-package' ? { packageId: apk.id } : {}) } }), 200, route);
        assert.equal(result.data.ok, true);
        await waitFor(() => messages.some(item => item.payload.type === type && item.payload.deviceId === seed.deviceId), signal);
        const frames = messages.filter(item => item.payload.type === type && item.payload.deviceId === seed.deviceId);
        assert.equal(frames.length, 1); assert.equal(frames[0].qos, 0); assert.equal(frames[0].retain, false);
        assert.equal(result.data.data.topic, frames[0].topic);
        assert.deepEqual(result.data.data.payload, frames[0].payload);
        const jobs = (await ddl.get('device').query('SELECT payload FROM device_jobs WHERE command_type=$1', [type])).rows;
        assert.equal(jobs.length, 1); assert.deepEqual(JSON.parse(jobs[0].payload), frames[0].payload);
        const repeated = status(await call(route, { method: 'POST', session: coachSession,
          body: { deviceId: seed.deviceId, ...(action === 'install-package' ? { packageId: apk.id } : {}) } }), 200, route);
        assert.deepEqual(repeated.data.data, result.data.data);
        assert.equal((await ddl.get('device').query('SELECT count(*)::int AS count FROM device_jobs WHERE command_type=$1', [type])).rows[0].count, 1);
      }
      await delay(100);
      assert.equal(messages.filter(item => ['clear_cache', 'install_app_update'].includes(item.payload.type)).length, 2);
      const receipts = (await ddl.get('device').query("SELECT state,receipt FROM device_job_dispatch ORDER BY job_id")).rows;
      assert.equal(receipts.length, 2); assert.ok(receipts.every(row => row.state === 'published' && row.receipt));
    });
    await assertCase('ops-real-subscription-and-five-domain-overview', async () => {
      const route = `/api/ops/overview?namespace=${seed.namespace}`;
      const overview = status(await call(route, { session: opsSession }), 200, route).data.data;
      assert.equal(overview.server.dbSafety.backend, 'postgresql'); assert.equal(overview.server.dbSafety.backupCount, 0);
      assert.equal(Object.keys(overview.server.dbSafety.databaseBytesByOwner).length, 5);
      assert.ok(overview.appPackages.tv.some(item => item.id === apk.id));
      await waitFor(async () => {
        const events = status(await call(`/api/ops/mqtt/events?namespace=${seed.namespace}`, { session: opsSession }), 200, '/api/ops/mqtt/events');
        return events.data.data.items.some(item => item.payload?.type === 'install_app_update');
      }, signal);
    });
    await assertCase('device-self-bind-pair-reassign-admin-and-coach-unbind-real-delivery', async () => {
      const deviceId = `CONTROL-${randomBytes(8).toString('hex')}`, pairToken = randomBytes(24).toString('hex');
      const frameAfter = async (offset, type, screenNumber) => {
        await waitFor(() => messages.slice(offset).some(item => item.payload.deviceId === deviceId && item.payload.type === type
          && (screenNumber === undefined || item.payload.screenNumber === screenNumber)), signal);
        const frame = messages.slice(offset).find(item => item.payload.deviceId === deviceId && item.payload.type === type
          && (screenNumber === undefined || item.payload.screenNumber === screenNumber));
        assert.equal(frame.qos, 0); assert.equal(frame.retain, false);
      };
      const bound = status(await call('/api/tv/screens/bind', { method: 'POST', headers: { 'x-infini-client': 'tv-android' },
        body: { deviceId, accountNamespace: seed.namespace, screenNumber: 3, pairToken, playbackState: 'IDLE' } }), 200, '/api/tv/screens/bind').data.data;
      assert.equal(bound.deviceId, deviceId); assert.equal(bound.screenNumber, 3); assert.equal(bound.accountNamespace, seed.namespace);
      let offset = messages.length;
      const detached = status(await call('/api/admin/tv-devices/unbind', { method: 'POST', session: adminSession,
        body: { deviceId } }), 200, '/api/admin/tv-devices/unbind').data.data;
      assert.equal(detached.accountNamespace, ''); assert.equal(detached.screenNumber, 0);
      await frameAfter(offset, 'unbind_screen');
      const freshToken = randomBytes(24).toString('hex');
      status(await call('/api/tv/screens/heartbeat', { method: 'POST', body: { deviceId, screenNumber: 0, pairToken: freshToken,
        playbackState: 'IDLE' } }), 200, '/api/tv/screens/heartbeat');
      status(await call('/api/tv/screens/pair-bind', { method: 'POST', session: coachSession,
        body: { deviceId, screenNumber: 3, pairToken } }), 403, '/api/tv/screens/pair-bind');
      offset = messages.length;
      const paired = status(await call('/api/tv/screens/pair-bind', { method: 'POST', session: coachSession,
        body: { deviceId, screenNumber: 3, pairToken: freshToken } }), 200, '/api/tv/screens/pair-bind').data.data;
      assert.equal(paired.id, bound.id); assert.equal(paired.screenNumber, 3); await frameAfter(offset, 'assign_screen', 3);
      offset = messages.length;
      const moved = status(await call('/api/tv/screens/reassign', { method: 'POST', session: coachSession,
        body: { deviceId, screenNumber: 4 } }), 200, '/api/tv/screens/reassign').data.data;
      assert.equal(moved.id, bound.id); assert.equal(moved.screenNumber, 4); await frameAfter(offset, 'assign_screen', 4);
      const screens = status(await call(`/api/admin/venues/${seed.venueId}/screens`, { session: adminSession }), 200, '/api/admin/venues/id/screens').data.data;
      assert.ok(screens.screens.some(item => item.deviceId === deviceId && item.screenNumber === 4));
      offset = messages.length;
      const removed = status(await call('/api/tv/screens/unbind', { method: 'POST', session: coachSession,
        body: { deviceId } }), 200, '/api/tv/screens/unbind').data.data;
      assert.equal(removed.accountNamespace, ''); assert.equal(removed.screenNumber, 0); await frameAfter(offset, 'unbind_screen');
      const persisted = (await ddl.get('device').query(`SELECT s.account_namespace,s.screen_number,c.revoked FROM device_screens s
        JOIN device_pair_credentials c ON c.screen_id=s.id WHERE s.device_id=$1`, [deviceId])).rows[0];
      assert.deepEqual(persisted, { account_namespace: '', screen_number: 0, revoked: true });
    });
    await assertCase('ops-sse-bounded-real-control-frames-abort-and-reconnect', async () => {
      const route = `/api/ops/mqtt/stream?browserClient=ops-web&namespace=${seed.namespace}&type=refresh_checksum`;
      const open = async controller => {
        // Native EventSource sends cookies and a same-origin referrer, not custom identity headers.
        const response = await fetch(origins.gateway + route, { headers: { referer: origins.gateway + '/infini/ops/',
          cookie: opsSession.cookie, accept: 'text/event-stream' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000), ...(signal ? [signal] : [])]) });
        assert.equal(response.status, 200); assert.match(response.headers.get('content-type'), /^text\/event-stream/);
        assert.equal(response.headers.get('x-accel-buffering'), 'no');
        const stream = boundedSseReader(response.body, { signal: controller.signal });
        const ready = await stream.next(); assert.equal(ready.event, 'ready'); assert.equal(ready.data.ok, true);
        assert.ok(ready.data.now > 1_000_000_000_000);
        routeEvidence.record('GET', route, response.status);
        return stream;
      };
      const controller = new AbortController(); let stream;
      try {
        stream = await open(controller);
        for (const [controlRoute, session] of [['/api/tv/control', coachSession], ['/api/admin/tv-control', adminSession]]) {
          const commandId = randomUUID(), payload = { type: 'refresh_checksum', commandId };
          const result = status(await call(controlRoute, { method: 'POST', session,
            body: controlRoute.includes('/admin/') ? { accountNamespace: seed.namespace, payload } : payload }), 200, controlRoute).data;
          assert.equal(result.ok, true); assert.equal(result.data.queued, true);
          let event;
          for (let attempt = 0; attempt < 32; attempt++) { const next = await stream.next(); if (next.data.payload?.commandId === commandId) { event = next; break; } }
          assert.ok(event); assert.equal(event.data.payload.type, 'refresh_checksum'); assert.equal(event.data.namespace, seed.namespace);
          await waitFor(() => messages.some(item => item.payload.commandId === commandId), signal);
          assert.deepEqual(event.data.payload, messages.find(item => item.payload.commandId === commandId).payload);
        }
        controller.abort();
        assert.deepEqual(await deadline(stream.closed, 2000, 'SSE_ABORT_TIMEOUT'), { state: 'aborted', name: 'AbortError' });
      } finally { controller.abort(); if (stream) await stream.close(); }
      const reconnect = new AbortController(); let second;
      try { second = await open(reconnect); reconnect.abort();
        assert.deepEqual(await deadline(second.closed, 2000, 'SSE_ABORT_TIMEOUT'), { state: 'aborted', name: 'AbortError' });
      } finally { reconnect.abort(); if (second) await second.close(); }
      assert.equal(status(await call('/api/ops/overview', { session: opsSession }), 200, '/api/ops/overview').data.data.server.dbSafety.backend, 'postgresql');
    });
    const lifecycle = { oldNamespace: `lifecycle-${randomBytes(6).toString('hex')}`, newNamespace: `renamed-${randomBytes(6).toString('hex')}`,
      deviceId: 'LIFECYCLE-TV', obsoleteStart: randomUUID(), events: [] };
    const lifecycleEvent = async revision => {
      const rows = (await ddl.get('platform').query('SELECT event_key,revision::text,payload,delivered_at FROM platform_domain_events WHERE aggregate_id=$1 AND revision=$2',
        [lifecycle.venueId, revision])).rows;
      assert.equal(rows.length, 1); return rows[0];
    };
    const awaitLifecycle = async event => {
      const route = `/api/admin/venues?operationId=${event.event_key}`;
      await waitFor(async () => {
        const result = status(await call(route, { session: adminSession }), 200, '/api/admin/venues?operationId');
        if (result.data.data.status !== 'delivered') return false;
        assert.equal(result.data.data.eventId, event.event_key); assert.equal(result.data.data.revision, event.revision);
        assert.deepEqual(result.data.data.recipients.map(item => [item.owner, item.status]), [['coach', 'delivered'], ['device', 'delivered']]);
        return true;
      }, signal, 30000);
      const source = (await ddl.get('platform').query('SELECT delivered_at FROM platform_domain_events WHERE event_key=$1', [event.event_key])).rows[0];
      assert.ok(source.delivered_at);
      for (const [owner, table] of [['coach', 'coach_platform_receipts'], ['device', 'device_venue_lifecycle_receipts']]) {
        assert.equal((await ddl.get(owner).query(`SELECT count(*)::int AS count FROM ${table} WHERE event_id=$1`, [event.event_key])).rows[0].count, 1);
      }
      lifecycle.events.push(event);
    };
    const lifecycleDevice = async () => (await ddl.get('device').query(`SELECT s.id,s.account_namespace,s.screen_number,s.binding_revision,c.revoked
      FROM device_screens s JOIN device_pair_credentials c ON c.screen_id=s.id WHERE s.device_id=$1`, [lifecycle.deviceId])).rows[0];
    const bindLifecycleDevice = async () => {
      status(await call('/api/admin/tv-devices/bind', { method: 'POST', session: adminSession,
        body: { deviceId: lifecycle.deviceId, venueId: lifecycle.venueId, screenNumber: 2 } }), 200, '/api/admin/tv-devices/bind');
    };
    await assertCase('venue-create-http-real-outbox-two-owner-acks', async () => {
      const result = status(await call('/api/admin/venues', { method: 'POST', session: adminSession,
        body: { name: 'Lifecycle original', namespace: lifecycle.oldNamespace } }), 201, '/api/admin/venues');
      lifecycle.venueId = result.data.data.id; assert.ok(lifecycle.venueId);
      const event = await lifecycleEvent('1'); assert.equal(event.payload.kind, 'venue.created'); await awaitLifecycle(event);
      const coach = (await ddl.get('coach').query('SELECT account_namespace,platform_revision::text,deleted FROM coach_venues WHERE venue_id=$1', [lifecycle.venueId])).rows[0];
      assert.deepEqual(coach, { account_namespace: lifecycle.oldNamespace, platform_revision: '1', deleted: false });
      const device = (await ddl.get('device').query('SELECT account_namespace,revision::text,deleted FROM device_venue_lifecycle_state WHERE venue_id=$1', [lifecycle.venueId])).rows[0];
      assert.deepEqual(device, { account_namespace: lifecycle.oldNamespace, revision: '1', deleted: false });
      await waitFor(() => messages.some(item => item.topic === `infini/tv/control/${lifecycle.oldNamespace}` && item.payload.commandId === event.event_key
        && item.payload.type === 'refresh_checksum'), signal);
      status(await call('/api/tv/screens/heartbeat', { method: 'POST', body: { deviceId: lifecycle.deviceId, platform: 'tv-android',
        screenNumber: 0, appVersion: '1', playbackState: 'IDLE' }, headers: { 'x-infini-client': 'tv-android' } }), 200, '/api/tv/screens/heartbeat');
      await bindLifecycleDevice();
      lifecycle.bound = await lifecycleDevice(); assert.equal(lifecycle.bound.account_namespace, lifecycle.oldNamespace);
      assert.equal(lifecycle.bound.revoked, false);
      status(await call(`/api/admin/venues/${lifecycle.venueId}/course-packages`, { method: 'POST', session: adminSession,
        body: { coursePackageId: 7 } }), 200, '/api/admin/venues/id/course-packages');
      status(await call(`/api/admin/venues/${lifecycle.venueId}/active-course-package`, { method: 'POST', session: adminSession,
        body: { coursePackageId: 7, commandId: randomUUID() } }), 200, '/api/admin/venues/id/active-course-package');
    });
    await assertCase('pool-two-three-venues-repeated-concurrent-admin-reads', async () => {
      for (const name of sqlOwners) assert.equal(processEnvs[name].INFINI_DB_POOL_SIZE, '2');
      const route = '/api/admin/venues';
      const extra = status(await call(route, { method: 'POST', session: adminSession,
        body: { name: 'Concurrent read fixture', namespace: `pool-${randomBytes(6).toString('hex')}` } }), 201, route).data.data;
      const baseline = status(await call(route, { session: adminSession }), 200, route).data.data;
      assert.deepEqual(baseline.map(row => row.id).sort(), [seed.venueId, lifecycle.venueId, extra.id].sort());
      for (const [id, packages, active] of [[seed.venueId, [7], 7], [lifecycle.venueId, [7], 7], [extra.id, [], 0]]) {
        const venue = baseline.find(row => row.id === id);
        assert.deepEqual(venue.coursePackageIds, packages); assert.equal(venue.activeCoursePackageId, active);
      }
      let successfulReads = 0;
      for (let round = 0; round < 5; round += 1) {
        // Each gateway request fans out to three real coach transactions with only two pool slots.
        const results = await Promise.all(Array.from({ length: 3 }, () => call(route, { session: adminSession })));
        for (const result of results) {
          assert.deepEqual(status(result, 200, route).data.data, baseline);
          successfulReads += 1;
        }
      }
      status(await call(`${route}/${extra.id}`, { method: 'DELETE', session: adminSession }), 204, route);
      report.poolConcurrencyEvidence = { connectionLimit: Number(processEnvs.coach.INFINI_DB_POOL_SIZE),
        venueCount: baseline.length, rounds: 5, parallelReads: 3, successfulReads };
    });
    await assertCase('venue-name-only-update-preserves-bindings', async () => {
      status(await call(`/api/admin/venues/${lifecycle.venueId}`, { method: 'PATCH', session: adminSession,
        body: { name: 'Lifecycle renamed title' } }), 200, '/api/admin/venues/id');
      await awaitLifecycle(await lifecycleEvent('2'));
      assert.deepEqual(await lifecycleDevice(), lifecycle.bound);
      const coach = (await ddl.get('coach').query('SELECT venue_name,account_namespace,active_package_id FROM coach_venues WHERE venue_id=$1', [lifecycle.venueId])).rows[0];
      assert.equal(coach.venue_name, 'Lifecycle renamed title'); assert.equal(coach.account_namespace, lifecycle.oldNamespace);
      assert.equal(Number(coach.active_package_id), 7);
    });
    await assertCase('venue-namespace-rename-commits-pending-during-device-disconnect', async () => {
      await waitFor(async () => !(await ddl.get('coach').query("SELECT 1 FROM outbox_events WHERE aggregate_id=$1 AND status='pending'", [lifecycle.venueId])).rows.length, signal);
      await stop(running.get('publisher'));
      const session = status(await call('/api/tv/playback-sessions/preview', { method: 'POST', session: adminSession,
        body: { venueId: lifecycle.venueId, scheduleId: String(schedule.id), commandId: randomUUID() } }), 200, '/api/tv/playback-sessions/preview').data.session;
      lifecycle.sessionId = session.id;
      status(await call(`/api/tv/playback-sessions/${session.id}/start`, { method: 'POST', session: adminSession,
        body: { venueId: lifecycle.venueId, commandId: lifecycle.obsoleteStart } }), 200, '/api/tv/playback-sessions/id/start');
      assert.ok((await ddl.get('coach').query("SELECT 1 FROM outbox_events WHERE aggregate_id=$1 AND status='pending'", [lifecycle.venueId])).rows.length);
      await stop(running.get('device'));
      const result = status(await call(`/api/admin/venues/${lifecycle.venueId}`, { method: 'PATCH', session: adminSession,
        body: { accountNamespace: lifecycle.newNamespace } }), 503, '/api/admin/venues/id');
      assert.equal(result.data.code, 'LIFECYCLE_PENDING'); assert.equal(result.data.localCommitted, true);
      const event = await lifecycleEvent('3'); lifecycle.renameEvent = event;
      assert.equal(result.data.operation.eventId, event.event_key); assert.equal(event.delivered_at, null);
      assert.equal(result.data.operation.recipients.find(item => item.owner === 'coach').status, 'delivered');
      assert.equal(result.data.operation.recipients.find(item => item.owner === 'device').status, 'pending');
      assert.equal((await ddl.get('platform').query('SELECT account_namespace FROM venues WHERE id=$1', [lifecycle.venueId])).rows[0].account_namespace, lifecycle.newNamespace);
      assert.equal((await ddl.get('coach').query('SELECT state FROM coach_sessions WHERE id=$1', [session.id])).rows[0].state, 'TERMINATED');
      assert.equal((await lifecycleDevice()).account_namespace, lifecycle.oldNamespace);
    });
    await assertCase('venue-rename-retries-after-sender-and-device-new-process-restart', async () => {
      const oldSender = running.get('platform').child.pid, oldDevice = running.get('device').child.pid;
      await stop(running.get('platform')); assert.notEqual((await start('platform')).child.pid, oldSender);
      const pending = status(await call(`/api/admin/venues?operationId=${lifecycle.renameEvent.event_key}`, { session: adminSession }), 200, '/api/admin/venues?operationId');
      assert.equal(pending.data.data.status, 'pending');
      assert.notEqual((await start('device')).child.pid, oldDevice);
      await awaitLifecycle(lifecycle.renameEvent);
      const detached = await lifecycleDevice();
      assert.equal(detached.id, lifecycle.bound.id); assert.equal(detached.account_namespace, ''); assert.equal(detached.screen_number, 0);
      assert.equal(detached.revoked, true); assert.ok(BigInt(detached.binding_revision) > BigInt(lifecycle.bound.binding_revision));
      assert.equal((await ddl.get('device').query("SELECT count(*)::int AS count FROM device_binding_history WHERE screen_id=$1 AND action='venue-namespace-changed'", [detached.id])).rows[0].count, 1);
      const obsolete = (await ddl.get('coach').query('SELECT status,payload FROM outbox_events WHERE aggregate_id=$1', [lifecycle.venueId])).rows
        .filter(row => JSON.parse(row.payload).commandId === lifecycle.obsoleteStart);
      assert.ok(obsolete.length > 0); assert.ok(obsolete.every(row => row.status === 'superseded'));
      await start('publisher');
      await waitFor(() => messages.some(item => item.topic === `infini/tv/control/${lifecycle.newNamespace}`
        && item.payload.commandId === lifecycle.renameEvent.event_key && item.payload.type === 'refresh_checksum'), signal);
      assert.equal(messages.some(item => item.payload.commandId === lifecycle.obsoleteStart), false);
      status(await call('/api/admin/tv-devices/bind', { method: 'POST', session: adminSession,
        body: { deviceId: lifecycle.deviceId, venueId: lifecycle.venueId, screenNumber: 2 } }), 403, '/api/admin/tv-devices/bind');
      status(await call('/api/tv/screens/heartbeat', { method: 'POST', body: { deviceId: lifecycle.deviceId,
        screenNumber: 0, accountNamespace: '', pairToken: randomBytes(24).toString('hex'), playbackState: 'IDLE' } }), 200, '/api/tv/screens/heartbeat');
      assert.equal((await lifecycleDevice()).revoked, false);
      await bindLifecycleDevice();
      assert.equal((await lifecycleDevice()).account_namespace, lifecycle.newNamespace);
    });
    await assertCase('venue-delete-commits-pending-during-coach-disconnect', async () => {
      await stop(running.get('publisher')); await stop(running.get('coach'));
      const result = status(await call(`/api/admin/venues/${lifecycle.venueId}`, { method: 'DELETE', session: adminSession }), 503, '/api/admin/venues/id');
      assert.equal(result.data.code, 'LIFECYCLE_PENDING'); assert.equal(result.data.localCommitted, true);
      const event = await lifecycleEvent('4'); lifecycle.deleteEvent = event;
      assert.equal(result.data.operation.eventId, event.event_key); assert.equal(event.delivered_at, null);
      assert.equal(result.data.operation.recipients.find(item => item.owner === 'device').status, 'delivered');
      assert.equal(result.data.operation.recipients.find(item => item.owner === 'coach').status, 'pending');
      assert.equal((await ddl.get('platform').query('SELECT count(*)::int AS count FROM venues WHERE id=$1', [lifecycle.venueId])).rows[0].count, 0);
      assert.equal((await lifecycleDevice()).revoked, true);
    });
    const assertLifecycleTombstones = async () => {
      assert.deepEqual((await ddl.get('coach').query('SELECT deleted,platform_revision::text,current_session_id,active_package_id FROM coach_venues WHERE venue_id=$1', [lifecycle.venueId])).rows[0],
        { deleted: true, platform_revision: '4', current_session_id: null, active_package_id: null });
      assert.deepEqual((await ddl.get('device').query('SELECT deleted,revision::text FROM device_venue_lifecycle_state WHERE venue_id=$1', [lifecycle.venueId])).rows[0], { deleted: true, revision: '4' });
      assert.equal((await ddl.get('coach').query('SELECT count(*)::int AS count FROM coach_platform_receipts WHERE venue_id=$1', [lifecycle.venueId])).rows[0].count, 4);
      assert.equal((await ddl.get('device').query('SELECT count(*)::int AS count FROM device_venue_lifecycle_receipts WHERE venue_id=$1', [lifecycle.venueId])).rows[0].count, 4);
    };
    await assertCase('venue-delete-resumes-two-acks-releases-references-and-replay-is-idempotent', async () => {
      await stop(running.get('platform')); await start('platform'); await start('coach'); await start('publisher');
      await awaitLifecycle(lifecycle.deleteEvent); await assertLifecycleTombstones();
      await waitFor(async () => {
        const releases = (await ddl.get('coach').query('SELECT completed_at FROM coach_reference_releases WHERE venue_id=$1', [lifecycle.venueId])).rows;
        return releases.length === 1 && releases.every(row => row.completed_at);
      }, signal);
      const refs = (await ddl.get('course').query('SELECT state FROM course_package_references WHERE owner_id=$1', [lifecycle.venueId])).rows;
      assert.equal(refs.length, 1); assert.equal(refs[0].state, 'released');
      for (const name of ['coach', 'device']) {
        const reply = await fetch(`${origins[name]}/internal/${name}/platform-lifecycle`, { method: 'POST',
          headers: { 'content-type': 'application/json', 'x-infini-service-token': internalToken },
          body: JSON.stringify(lifecycle.events[0].payload), signal: AbortSignal.timeout(5000) });
        assert.equal(reply.status, 200); assert.equal((await reply.json()).data.status, 'applied');
      }
      await assertLifecycleTombstones();
      const listed = status(await call('/api/admin/venues', { session: adminSession }), 200, '/api/admin/venues').data.data;
      assert.equal(listed.some(item => item.id === lifecycle.venueId), false);
      for (const namespace of [lifecycle.oldNamespace, lifecycle.newNamespace]) {
        status(await call('/api/admin/venues', { method: 'POST', session: adminSession, body: { name: 'Must not resurrect', namespace } }), 400, '/api/admin/venues');
      }
      assert.equal((await ddl.get('platform').query('SELECT count(*)::int AS count FROM platform_domain_events WHERE aggregate_id=$1', [lifecycle.venueId])).rows[0].count, 4);
      report.lifecycleEvidence = { create: true, nameOnlyPreservesBindings: true, namespaceRename: true, delete: true,
        deviceDisconnectRecovery: true, coachDisconnectRecovery: true, senderProcessRestart: true, naturalOutboxRetry: true,
        twoRecipientAcks: true, obsoleteStartSuppressed: true, courseReferenceReleased: true, replayIdempotent: true };
    });
    await assertCase('failed-dependency-is-503-not-session-expiry', async () => {
      await stop(running.get('platform'));
      const result = await call('/api/courses', { session: adminSession }); assert.equal(result.status, 503);
      assert.equal(result.headers.has('set-cookie'), false);
      await start('platform'); status(await call('/api/courses', { session: adminSession }), 200, '/api/courses');
    });
    await assertCase('database-outage-is-503-and-cookie-survives', async () => {
      const role = configs.asset.user;
      await admin.query(`ALTER ROLE "${role}" NOLOGIN`);
      await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename=$1', [role]);
      try { const result = await call(media.url); assert.equal(result.status, 503); }
      finally { await admin.query(`ALTER ROLE "${role}" LOGIN`); }
      status(await call(media.url), 200, media.url);
    });
    await assertCase('restart-all-new-processes-retains-sessions-and-data', async () => {
      await stop(running.get('publisher'));
      const oldPids = new Map([...running].map(([name, handle]) => [name, handle.child.pid]));
      for (const name of ['gateway', ...owners.toReversed()]) await stop(running.get(name));
      for (const name of [...owners, 'gateway', 'publisher']) { const handle = await start(name); assert.notEqual(handle.child.pid, oldPids.get(name)); }
      assert.equal(status(await call(`/api/courses/${createdCourse.id}?coursePackageId=7`, { session: adminSession }), 200, '/api/courses/id').data.data.name, 'Updated through gateway');
      assert.equal(status(await call(media.url), 200, media.url).bytes.toString(), '0123456789');
      const current = status(await call(`/api/tv/playback-sessions/current?accountNamespace=${seed.namespace}`), 200, '/api/tv/playback-sessions/current');
      assert.equal(current.data.session.id, playback.id); assert.equal(current.data.session.state, 'ENDED');
      await assertLifecycleTombstones();
    });
    let fixtureMediaBytes;
    await assertCase('generated-real-mp4-contract-fixture', async () => {
      const filename = path.join(temp, 'client-contract.mp4');
      const generator = processHandle(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
        '-i', 'testsrc2=size=192x108:rate=10', '-t', '0.4', '-c:v', 'mpeg4', '-threads', '1', '-y', filename],
      { cwd: temp, env: clean });
      try { assert.equal((await deadline(generator.exit, 15000, 'FIXTURE_FFMPEG_TIMEOUT')).code, 0); }
      finally { await stop(generator); }
      fixtureMediaBytes = await fs.readFile(filename);
      assert.ok(fixtureMediaBytes.length > 1024 && fixtureMediaBytes.length < 1024 * 1024);
      assert.equal(fixtureMediaBytes.subarray(4, 8).toString(), 'ftyp');
    });
    try {
      report.clientContracts = await runPostgresClientContracts({ request: call, assertCase,
        context: { login, seed, entities: { createdCourse, schedule, apk, media, playback },
          sessions: { admin: adminSession, coach: coachSession, ops: opsSession }, signal, fixtureMediaBytes } });
    } catch (error) {
      if (error.report?.scope === 'client-request-contracts') report.clientContracts = error.report;
      throw error;
    }
    await assertCase('schedule-and-course-delete-persist', async () => {
      status(await call(`/api/schedules/${schedule.id}`, { method: 'DELETE', session: adminSession }), 200, '/api/schedules/id');
      status(await call(`/api/courses/${createdCourse.id}`, { method: 'DELETE', session: adminSession }), 200, '/api/courses/id');
      await stop(running.get('course')); await start('course');
      status(await call(`/api/courses/${createdCourse.id}`, { session: adminSession }), 404, '/api/courses/id');
    });
    await assertCase('logout-isolated-from-other-browser-session', async () => {
      status(await call('/api/browser-auth/admin-web/logout', { method: 'POST', session: adminSession, body: {} }), 200, '/api/browser-auth/admin-web/logout');
      status(await call('/api/admin/course-packages', { session: adminSession }), 401, '/api/admin/course-packages');
      status(await call('/api/ops/overview', { session: opsSession }), 200, '/api/ops/overview');
    });
    await assertCase('json-store-never-loaded-and-shared-pg-alive', async () => {
      assert.ok(history.every(handle => !handle.output.includes('JSON_STORE_FORBIDDEN')));
      assert.equal((await admin.query('SELECT 1 AS alive')).rows[0].alive, 1);
    });
    report.publisherEvidence = { session: true, control: true, deviceClearCache: true, deviceInstallPackage: true,
      source: 'compiled-publisher-main-to-authenticated-broker-to-subscriber', physicalDeviceExecution: false };
    report.execution = 'completed';
  } catch (error) {
    report.execution = 'failed';
    report.errors.push({ stage, code: /^[A-Z][A-Z0-9_-]+$/.test(error.code || error.message || '') ? error.code || error.message : 'E2E_FAILED',
      ...(error.diagnostic ? { diagnostic: error.diagnostic } : {}),
      ...(error.httpStatus ? { httpStatus: error.httpStatus, route: error.route } : {}) });
  } finally {
    signal?.removeEventListener('abort', abort);
    const failures = [];
    const cleanup = async (name, work) => { try { await work(); } catch { failures.push(name); } };
    await cleanup('publisher', () => stop(running.get('publisher')));
    for (const [name, handle] of [...running].reverse()) await cleanup(`process-${name}`, () => stop(handle));
    await cleanup('build', () => stop(build));
    if (observer) await cleanup('mqtt-client', () => deadline(observer.endAsync(true), 2000, 'MQTT_CLEANUP_TIMEOUT'));
    if (broker) await cleanup('broker', () => broker.close());
    for (const [name, client] of ddl) await cleanup(`admin-${name}`, () => client.end());
    for (const database of databases) await cleanup('database', () => admin.query(`DROP DATABASE "${database}" WITH (FORCE)`));
    for (const role of roles) await cleanup('role', () => admin.query(`DROP ROLE "${role}"`));
    if (admin) await cleanup('admin', () => admin.end());
    if (temp) await cleanup('temporary-files', () => fs.rm(temp, { recursive: true, force: true }));
    report.cleanup = { ok: failures.length === 0, failures };
    try { report.routeCoverage = routeEvidence.report(report.clientContracts?.validatedSuccessfulRoutes || []); }
    catch { report.errors.push({ stage: 'route-evidence', code: 'ROUTE_EVIDENCE_FAILED' }); }
    if (report.execution === 'completed' && report.routeCoverage?.remainingRoutes.length) {
      report.errors.push({ stage: 'route-evidence', code: 'REQUIRED_ROUTES_NOT_COVERED' });
    }
    report.ok = report.execution === 'completed' && report.cleanup.ok && report.errors.length === 0;
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const controller = new AbortController();
  const cancel = () => controller.abort(); process.once('SIGTERM', cancel); process.once('SIGINT', cancel);
  const timeout = setTimeout(cancel, 480000);
  try {
    const report = await runServicesE2E({ signal: controller.signal, onProgress: event => process.stderr.write(JSON.stringify(event) + '\n') });
    process.stdout.write(JSON.stringify(report, null, 2) + '\n'); process.exitCode = report.ok ? 0 : 1;
  } finally { clearTimeout(timeout); process.off('SIGTERM', cancel); process.off('SIGINT', cancel); }
}
