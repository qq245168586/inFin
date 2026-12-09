import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundedSseReader, createMainRouteEvidence, isolatedEnvironment, runServicesE2E } from './postgres-services-e2e.mjs';

test('bounded SSE parser handles split frames and rejects oversized/endless input', async () => {
  const bytes = value => new TextEncoder().encode(value);
  const body = new ReadableStream({ start(controller) {
    for (const part of ['event: rea', 'dy\ndata: {"ok":true}\n', '\n: ping\n\ndata: {"value":', '7}\n\n']) controller.enqueue(bytes(part));
    controller.close();
  } });
  const reader = boundedSseReader(body);
  assert.deepEqual(await reader.next(), { event: 'ready', data: { ok: true } });
  assert.deepEqual(await reader.next(), { event: 'message', data: { value: 7 } });
  await assert.rejects(reader.next(), /SSE_EARLY_EOF/); await reader.close();
  const oversized = boundedSseReader(new ReadableStream({ start(controller) { controller.enqueue(bytes('x'.repeat(33))); } }), { maxBytes: 32 });
  await assert.rejects(oversized.next(), /SSE_BYTE_LIMIT/); await oversized.close();
  const idle = boundedSseReader(new ReadableStream(), { timeoutMs: 10 });
  await assert.rejects(idle.next(), /SSE_READ_TIMEOUT/); await idle.close();
});

test('main route union excludes unfinished/failed assertions, negatives, client cleanup and secrets', () => {
  const probe = createMainRouteEvidence(['GET /api/courses/options', 'GET /api/courses/:value', 'OPTIONS *', 'POST /api/mqtt/auth']);
  probe.begin('verified-course');
  probe.record('GET', '/api/courses/private-id?token=SECRET', 200);
  probe.record('GET', '/api/courses/missing', 404);
  probe.record('OPTIONS', '/private-id?token=SECRET', 204);
  probe.finish(true);
  probe.begin('failed-options'); probe.record('GET', '/api/courses/options', 200); probe.finish(false);
  probe.begin('client-contract-owned'); probe.record('POST', '/api/mqtt/auth', 200); probe.finish(true);
  probe.record('GET', '/api/courses/options', 200);
  probe.begin('unfinished'); probe.record('GET', '/api/courses/options', 200);
  const report = probe.report(['POST /api/mqtt/auth']);
  assert.deepEqual(report.validatedSuccessfulRoutes, ['GET /api/courses/:value', 'OPTIONS *', 'POST /api/mqtt/auth']);
  assert.deepEqual(report.remainingRoutes, ['GET /api/courses/options']);
  assert.equal(report.finalAcceptance, false); assert.equal(report.exhaustiveBranchCoverage, false);
  assert.equal(/SECRET|private-id|missing/.test(JSON.stringify(report)), false);
  assert.equal(probe.canonical('GET', '/api/courses/options'), 'GET /api/courses/options');
  assert.throws(() => probe.canonical('GET', '/unknown/SECRET'), /UNRECOGNIZED_AUDITED_ROUTE/);
});

test('runtime child environment is an allowlist without ambient credentials or NODE_OPTIONS', () => {
  const environment = isolatedEnvironment('/tmp/infini-e2e-environment');
  assert.deepEqual(Object.keys(environment).sort(), ['HOME', 'INFINI_DATA_ROOT', 'INFINI_DIAGNOSTIC_ROOT',
    'INFINI_POSTGRES_BACKUP_ROOT', 'NODE_ENV', 'TMPDIR', 'TZ'].sort());
  assert.equal(environment.NODE_OPTIONS, undefined);
  assert.equal(environment.MQTT_URL, undefined);
  assert.equal(environment.OSS_ACCESS_KEY_SECRET, undefined);
});

test('required real PG + seven compiled owners + gateway + ACL broker + sole publisher', { timeout: 480000 }, async () => {
  const report = await runServicesE2E({ signal: AbortSignal.timeout(450000) });
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.equal(report.dataBackend, 'PostgreSQL');
  assert.equal(report.fixtureHandlers, false);
  assert.equal(report.finalAcceptance, false);
  assert.equal(report.publisherEvidence.deviceInstallPackage, true);
  assert.equal(report.publisherEvidence.deviceClearCache, true);
  assert.deepEqual(report.poolConcurrencyEvidence, {
    connectionLimit: 2, venueCount: 3, rounds: 5, parallelReads: 3, successfulReads: 15
  });
  for (const name of [
    'gateway-options-health-and-configured-mqtt-auth-boundaries',
    'coach-package-switch-unbind-and-plan-real-publisher',
    'start-from-schedule-read-and-terminate-real-publisher',
    'device-self-bind-pair-reassign-admin-and-coach-unbind-real-delivery',
    'ops-sse-bounded-real-control-frames-abort-and-reconnect',
    'venue-create-http-real-outbox-two-owner-acks',
    'pool-two-three-venues-repeated-concurrent-admin-reads',
    'venue-name-only-update-preserves-bindings',
    'venue-namespace-rename-commits-pending-during-device-disconnect',
    'venue-rename-retries-after-sender-and-device-new-process-restart',
    'venue-delete-commits-pending-during-coach-disconnect',
    'venue-delete-resumes-two-acks-releases-references-and-replay-is-idempotent'
  ]) assert.equal(report.assertions.find(item => item.name === name)?.status, 'passed', name);
  assert.deepEqual(report.lifecycleEvidence, {
    create: true, nameOnlyPreservesBindings: true, namespaceRename: true, delete: true,
    deviceDisconnectRecovery: true, coachDisconnectRecovery: true, senderProcessRestart: true, naturalOutboxRetry: true,
    twoRecipientAcks: true, obsoleteStartSuppressed: true, courseReferenceReleased: true, replayIdempotent: true
  });
  assert.equal(report.clientContracts.scope, 'client-request-contracts');
  assert.equal(report.clientContracts.finalAcceptance, false);
  assert.equal(report.clientContracts.cleanup.ok, true);
  assert.deepEqual(report.clientContracts.clients.map(item => item.client).sort(), [
    'course-web', 'coach-web', 'coach-ios', 'admin-web', 'android-tv', 'flutter-tv', 'ops-web', 'websimulator', 'download-web'
  ].sort());
  assert.ok(report.clientContracts.clients.every(item => item.passedCases > 0));
  assert.ok(report.clientContracts.cases.every(item => item.status === 'passed'));
  for (const id of ['client-contract-course-web-binary-upload-readback-real-thumbnail',
    'client-contract-legacy-basic-bearer-root-aliases', 'client-contract-legacy-basic-bearer-api-aliases']) {
    assert.equal(report.clientContracts.cases.find(item => item.id === id)?.status, 'passed', id);
  }
  assert.equal(report.clientContracts.validatedSuccessfulRoutes.length + report.clientContracts.remainingRoutes.length,
    report.clientContracts.inventoryCount);
  assert.equal(report.routeCoverage.finalAcceptance, false);
  assert.equal(report.routeCoverage.exhaustiveBranchCoverage, false);
  assert.deepEqual(report.routeCoverage.remainingRoutes, []);
  assert.equal(report.routeCoverage.inventoryCount, report.clientContracts.inventoryCount);
  assert.equal(report.routeCoverage.validatedSuccessfulRoutes.length, report.routeCoverage.inventoryCount);
  assert.deepEqual(report.routeCoverage.validatedSuccessfulRoutes, [...new Set([
    ...report.routeCoverage.mainValidatedRoutes, ...report.clientContracts.validatedSuccessfulRoutes
  ])].sort());
  assert.equal(report.cleanup.ok, true);
  assert.ok(report.assertions.every(item => item.status === 'passed'));
});
