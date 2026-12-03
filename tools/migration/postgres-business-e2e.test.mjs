import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createIsolationPlan, fixtureEnvironment, createReport, recordBackendEvidence,
  recordCase, finishReport, requiredCases, readTestConfig, withOwnedSchema, runPostgresBusinessE2E } from './postgres-business-e2e.mjs';

const input = { host: '/tmp/fixture-pg-socket', port: 54321, allowCreate: true,
  adminUser: 'fixture-admin', maintenanceDatabase: 'fixture-db' };
const evidence = plan => ({ version: 'PostgreSQL 17.7 test fixture metadata', serverVersionNum: 170007,
  schema: plan.schema, currentUser: plan.runtimeRole, database: plan.maintenanceDatabase });

test('isolation plan requires explicit local configuration and fresh scoped identifiers', () => {
  const a = createIsolationPlan(input), b = createIsolationPlan(input);
  assert.notEqual(a.schema, b.schema);
  assert.notEqual(a.runtimePassword, b.runtimePassword);
  assert.match(a.schema, /^infini_rehearsal_[a-f0-9]{24}$/);
  assert.match(a.runtimeRole, /^infini_rehearsal_role_[a-f0-9]{24}$/);
  assert.equal(a.bindHost, '127.0.0.1');
  for (const host of ['remote.example', 'postgres://remote/db', '', undefined]) {
    assert.throws(() => createIsolationPlan({ ...input, host }), /SOCKET_OR_LOOPBACK/);
  }
  for (const port of [undefined, 0, -1, 65536, '5432']) {
    assert.throws(() => createIsolationPlan({ ...input, port }), /PORT/);
  }
  assert.throws(() => createIsolationPlan({ ...input, adminUser: '' }), /ADMIN_CONFIG/);
});

test('child environment cannot inherit PG, JSON, MQTT, OSS, proxy or preload credentials', () => {
  const poison = { PGPASSWORD: 'secret', PGHOST: 'remote', PGDATABASE: 'production', PGUSER: 'postgres',
    PGOPTIONS: '-c search_path=public', DATABASE_URL: 'postgres://remote/production',
    NODE_OPTIONS: '--require=production', MQTT_URL: 'mqtt://remote', OSS_BUCKET: 'production',
    INFINI_DATA_ROOT: '/production', HTTPS_PROXY: 'http://remote' };
  const previous = Object.fromEntries(Object.keys(poison).map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, poison);
    const env = fixtureEnvironment('/tmp/isolated');
    assert.deepEqual(Object.keys(env).sort(), ['HOME', 'HOST', 'INFINI_DATA_ROOT', 'NODE_ENV', 'TMPDIR', 'TZ']);
    assert.equal(env.INFINI_DATA_ROOT, '/tmp/isolated/forbidden-json-store');
    assert.equal(JSON.stringify(env).includes('production'), false);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('unexecuted preparation report never claims an observed PostgreSQL backend or E2E pass', () => {
  const report = finishReport(createReport());
  assert.equal(report.ok, false);
  assert.equal(report.dataBackend, null);
  assert.equal(report.execution, 'not-run');
  assert.equal(report.composition, 'fixture-server');
  assert.equal(report.finalAcceptance, false);
  assert.ok(report.assertions.every(item => item.status === 'pending'));
});

test('backend evidence rejects wrong version, namespace, database and runtime role', () => {
  const plan = createIsolationPlan(input);
  for (const override of [{ version: 'MySQL 8' }, { serverVersionNum: 160009 }, { schema: 'public' },
    { currentUser: plan.adminUser }, { database: 'production' }]) {
    assert.throws(() => recordBackendEvidence(createReport(), { ...evidence(plan), ...override }, plan), /EVIDENCE_INVALID/);
  }
  const report = createReport();
  recordBackendEvidence(report, evidence(plan), plan);
  assert.equal(report.dataBackend, 'PostgreSQL');
  for (const value of [plan.runtimePassword, plan.runtimeRole, plan.host, plan.maintenanceDatabase]) {
    assert.equal(JSON.stringify(report).includes(value), false);
  }
  assert.equal(finishReport(report).ok, false);
});

test('unified configuration supports socket directories and CI loopback TCP with explicit opt-in', () => {
  const env = { INFINI_POSTGRES_HOST: '127.0.0.1', INFINI_POSTGRES_PORT: '5432',
    INFINI_POSTGRES_USER: 'ci-admin', INFINI_POSTGRES_PASSWORD: 'ci-secret', INFINI_POSTGRES_TEST_ALLOW_CREATE: '1' };
  for (const host of ['127.0.0.1', '::1', '/var/run/postgresql', '/tmp/pg-ci']) {
    const plan = createIsolationPlan(readTestConfig({ ...env, INFINI_POSTGRES_HOST: host }));
    assert.equal(plan.host, host);
    assert.equal(plan.maintenanceDatabase, 'postgres');
    assert.equal(plan.adminPassword, 'ci-secret');
  }
  assert.throws(() => readTestConfig({ ...env, INFINI_POSTGRES_HOST: undefined, PGHOST: '127.0.0.1' }), /HOST_REQUIRED/);
  assert.throws(() => readTestConfig({ ...env, INFINI_POSTGRES_TEST_ALLOW_CREATE: undefined }), /ALLOW_CREATE_REQUIRED/);
  assert.throws(() => createIsolationPlan({ ...input, allowCreate: false }), /PERMISSION/);
  assert.throws(() => createIsolationPlan(readTestConfig({ ...env, INFINI_POSTGRES_PORT: '' })), /PORT/);
  assert.throws(() => createIsolationPlan(readTestConfig({ ...env, INFINI_POSTGRES_USER: undefined })), /ADMIN_CONFIG/);
});

test('owned schema lifecycle cleans success and failure without dropping an uncreated namespace', async () => {
  const plan = createIsolationPlan(input);
  for (const fail of [false, true]) {
    const calls = [];
    const work = withOwnedSchema({ query: async sql => calls.push(sql) }, plan, async () => {
      if (fail) throw new Error('fixture-work-failed');
      return 42;
    });
    if (fail) await assert.rejects(work, /fixture-work-failed/); else assert.equal(await work, 42);
    assert.deepEqual(calls, [`CREATE SCHEMA "${plan.schema}"`, `DROP SCHEMA "${plan.schema}" CASCADE`]);
  }
  const calls = [];
  await assert.rejects(withOwnedSchema({ query: async sql => { calls.push(sql); throw new Error('already-exists'); } },
    plan, async () => assert.fail('must not run')), /already-exists/);
  assert.equal(calls.length, 1);
  await assert.rejects(withOwnedSchema({ query: async () => assert.fail('must not query') },
    { ...plan, schema: 'public' }, async () => {}), /INVALID_OWNED_SCHEMA/);
  await assert.rejects(withOwnedSchema({ query: async sql => {
    if (sql.startsWith('DROP')) throw new Error('cleanup-failed');
  } }, plan, async () => { throw new Error('work-failed'); }), AggregateError);
});

test('CLI gate fails instead of silently skipping absent true-PostgreSQL configuration', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./postgres-business-e2e.mjs', import.meta.url))],
    { env: {}, encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  assert.deepEqual(report.errors, [{ stage: 'configuration', code: 'INFINI_POSTGRES_HOST_REQUIRED' }]);
  assert.equal(report.dataBackend, null);
});

test('mandatory real PostgreSQL compiled child gateway HTTP composition', { timeout: 120000 }, async () => {
  // No skip: missing opt-in/configuration is a failing gate, not a successful unit-only run.
  const report = await runPostgresBusinessE2E(process.env);
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.equal(report.execution, 'completed');
  assert.equal(report.dataBackend, 'PostgreSQL');
  assert.equal(report.composition, 'fixture-server');
  assert.equal(report.finalAcceptance, false);
  assert.equal(report.assertions.length, requiredCases.length);
  assert.ok(report.assertions.every(item => item.status === 'passed'));
  assert.equal(report.cleanup.status, 'passed');
});

test('gate requires every runtime scenario, observed backend and completed cleanup', () => {
  const plan = createIsolationPlan(input);
  const complete = () => {
    const report = createReport();
    recordBackendEvidence(report, evidence(plan), plan);
    for (const name of requiredCases) recordCase(report, name, true);
    report.execution = 'completed'; report.cleanup.status = 'passed';
    return report;
  };
  assert.equal(finishReport(complete()).ok, true);
  assert.equal(finishReport(complete()).finalAcceptance, false);
  for (const name of requiredCases) {
    const report = complete();
    report.assertions.find(item => item.name === name).status = 'pending';
    assert.equal(finishReport(report).ok, false, name);
  }
  for (const status of ['failed', 'not-started']) {
    const report = complete(); report.cleanup.status = status;
    assert.equal(finishReport(report).ok, false);
  }
  const failed = createReport(); recordCase(failed, requiredCases[0], false);
  assert.throws(() => recordCase(failed, requiredCases[0], true), /INVALID_CASE/);
  assert.throws(() => recordCase(failed, 'unknown', true), /INVALID_CASE/);
});
