import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { candidateEnvironment, launch, stopProcess, runCandidateE2E } from './candidate-e2e.mjs';
import { candidateFixture } from '../../apps/server/tests/fixtures/candidate-db.mjs';

test('fixture credentials are fresh and stored as a digest, without seeded production accounts', () => {
  const a = candidateFixture();
  const b = candidateFixture();
  assert.notEqual(a.credentials.password, b.credentials.password);
  assert.notEqual(a.credentials.username, b.credentials.username);
  assert.equal(a.state.users.length, 1);
  assert.equal(a.state.users[0].role, 'superadmin');
  assert.equal(a.state.users[0].passwordPlain, '');
  assert.equal(JSON.stringify(a.state).includes(a.credentials.password), false);
  assert.deepEqual(a.state.authSessions, []);
});

test('environment is an allowlist independent of ambient production values', () => {
  const poison = { NODE_OPTIONS: '--require=/production/secrets.cjs', HTTPS_PROXY: 'https://production.invalid',
    INFINI_MYSQL_PASSWORD: 'production-secret', INFINI_SEED_ZHIYOU_PASSWORD: 'production-seed',
    INFINI_DATA_ROOT: '/production', MQTT_URL: 'mqtt://production.invalid', OSS_BUCKET: 'production',
    PGHOST: '/production', PGDATABASE: 'production', PGPASSWORD: 'production',
    DATABASE_URL: 'postgres://production.invalid/production', PGOPTIONS: '-c search_path=public' };
  const previous = Object.fromEntries(Object.keys(poison).map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, poison);
    const env = candidateEnvironment('/tmp/candidate-only', 10001, 10002, 10003,
      { basic: 'test-basic', mqtt: 'test-mqtt', gateway: 'test-gateway' });
    assert.equal(env.HOST, '127.0.0.1');
    assert.equal(env.INFINI_DATA_ROOT, '/tmp/candidate-only/data');
    assert.equal(env.MQTT_URL, 'mqtt://127.0.0.1:10003');
    assert.equal(env.MQTT_CLIENT_HTTP_URL, 'http://127.0.0.1:10002');
    assert.equal(env.MQTT_CLIENT_FALLBACK_DIRECT, '0');
    assert.equal(env.OSS_BUCKET, '');
    for (const key of ['NODE_OPTIONS', 'HTTPS_PROXY', 'INFINI_MYSQL_PASSWORD', 'INFINI_SEED_ZHIYOU_PASSWORD',
      'PGHOST', 'PGDATABASE', 'PGPASSWORD', 'DATABASE_URL', 'PGOPTIONS']) {
      assert.equal(Object.hasOwn(env, key), false);
    }
    assert.equal(JSON.stringify(env).includes('production'), false);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('cleanup escalates a SIGTERM-resistant child and waits for its exit', { timeout: 7000 }, async () => {
  const child = launch(process.execPath,
    [fileURLToPath(new URL('../../apps/server/tests/fixtures/candidate-process.mjs', import.meta.url))],
    { env: {} });
  try {
    const deadline = Date.now() + 2000;
    while (!child.output.includes('ready') && !child.done && Date.now() < deadline) await delay(20);
    assert.match(child.output, /ready/);
    await stopProcess(child);
    assert.equal(child.done, true);
    assert.equal((await child.exit).signal, 'SIGKILL');
    await stopProcess(child);
  } finally { await stopProcess(child); }
});

test('pre-cancelled run fails explicitly and cleans up', async () => {
  const controller = new AbortController();
  controller.abort();
  const report = await runCandidateE2E({ signal: controller.signal });
  assert.equal(report.ok, false);
  assert.deepEqual(report.errors, [{ stage: 'setup', code: 'CANCELLED' }]);
  assert.equal(report.cleanup.ok, true);
});

test('compile timeout is a failed gate, never a pass, and reaps the compiler', { timeout: 10000 }, async () => {
  const report = await runCandidateE2E({ buildTimeoutMs: 0 });
  assert.equal(report.ok, false);
  assert.deepEqual(report.errors, [{ stage: 'compile', code: 'BUILD_TIMEOUT' }]);
  assert.equal(report.cleanup.ok, true);
});

test('real compiled JSON runtime passes bounded HTTP scenarios and cleanup', { timeout: 120000 }, async () => {
  const report = await runCandidateE2E();
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.equal(report.dataBackend, 'JSON');
  assert.equal(report.finalAcceptance, false);
  assert.equal(report.scope, 'compiled-runtime-http-smoke');
  assert.equal(report.build.exitCode, 0);
  assert.match(report.build.entrypointSha256, /^[a-f0-9]{64}$/);
  assert.ok(report.assertions.length >= 20);
  assert.ok(report.assertions.every(item => item.ok));
  assert.equal(report.assertions.find(item => item.name === 'dependency-failure-not-auth-failure').observedStatus, 502);
  assert.equal(report.cleanup.ok, true);
  assert.ok(report.notCovered.includes('MySQL'));
  assert.ok(report.notCovered.includes('PostgreSQL'));
  assert.ok(report.notCovered.includes('full-business-workflows'));
});

test('startup timeout fails explicitly and reaps the server', { timeout: 90000 }, async () => {
  const report = await runCandidateE2E({ startupTimeoutMs: 0 });
  assert.equal(report.ok, false);
  assert.deepEqual(report.errors, [{ stage: 'startup', code: 'RUNTIME_STARTUP_TIMEOUT' }]);
  assert.equal(report.cleanup.ok, true);
});
