import assert from 'node:assert/strict';
import test from 'node:test';
import { verificationPlan, summarizeVerification, validCoreEvidence } from '../../scripts/verification-plan.mjs';

test('contracts gate always checks definitions, acceptance manifests and generated drift', () => {
  const plan = verificationPlan({ layer: 'contracts', flutter: '/sdk/flutter' });
  assert.deepEqual(plan.map((step) => step.id), [
    'define-tests', 'acceptance-tests', 'generated-drift', 'mapping-drift', 'hardcode-lint', 'tooling-tests',
  ]);
  assert.ok(plan.every((step) => step.required));
});

test('full verification cannot silently skip Dart core, Android build or Flutter checks', () => {
  const ids = verificationPlan({ layer: 'all', flutter: '/sdk/flutter' }).map((step) => step.id);
  for (const id of ['core-analyze', 'core-tests', 'android-build-and-lint', 'flutter-analyze', 'flutter-tests']) {
    assert.ok(ids.includes(id), id);
  }
});

test('required missing, skipped and failed steps cannot be reported as passing', () => {
  const plan = [{ id: 'a', required: true }, { id: 'b', required: true }];
  for (const status of ['not-run', 'skipped', 'failed']) {
    assert.equal(summarizeVerification(plan, [{ id: 'a', status: 'passed' }, { id: 'b', status }]).passed, false);
  }
  assert.equal(summarizeVerification(plan, [{ id: 'a', status: 'passed' }]).passed, false);
  assert.equal(summarizeVerification(plan, [{ id: 'a', status: 'passed' }, { id: 'b', status: 'passed' }]).passed, true);
});

test('unknown layer is rejected instead of reducing verification scope', () => {
  assert.throws(() => verificationPlan({ layer: 'typo', flutter: '/sdk/flutter' }), /Unknown layer/);
});

test('application gate includes every new business package and native unit tests', () => {
  const plan = verificationPlan({ layer: 'all' });
  for (const name of ['tv_runtime', 'tv_playback', 'tv_infrastructure']) {
    assert.ok(plan.some(step => step.id === `${name}-analyze`));
    assert.ok(plan.some(step => step.id === `${name}-tests`));
  }
  assert.ok(plan.find(step => step.id === 'android-build-and-lint').args.includes(':app:testDebugUnitTest'));
  assert.ok(plan.some(step => step.id === 'pigeon-drift'));
  assert.ok(plan.some(step => step.id === 'flutter-coverage-report'));
});

test('Dart empty, skipped, failed, incomplete or malformed reports cannot pass', () => {
  for (const report of [null, {}, { total: 0, passed: 0, failed: 0, skipped: 0 },
    { total: 2, passed: 1, failed: 1, skipped: 0 },
    { total: 2, passed: 1, failed: 0, skipped: 1 },
    { total: 2, passed: 1, failed: 0, skipped: 0 },
    { total: '2', passed: 2, failed: 0, skipped: 0 }]) {
    assert.equal(validCoreEvidence(report), false, JSON.stringify(report));
  }
  const cases = [{ name: 'LEG-A-001 works', result: 'SUCCESS' }];
  const report = { complete: true, total: 1, passed: 1, failed: 0, skipped: 0, cases };
  assert.equal(validCoreEvidence(report, ['LEG-A-001 works']), true);
  assert.equal(validCoreEvidence({ ...report, complete: false }), false);
  assert.equal(validCoreEvidence({ ...report, cases: [] }), false);
  assert.equal(validCoreEvidence({ ...report, cases: undefined }), false);
  assert.equal(validCoreEvidence(report, ['LEG-A-002 missing']), false);
  assert.equal(validCoreEvidence({ ...report, total: 2, passed: 2, cases: [...cases, ...cases] }), false);
  const step = verificationPlan({ layer: 'core' }).find((item) => item.id === 'core-tests');
  assert.ok(step.args.includes('scripts/verify-core.mjs'));
  assert.equal(step.evidence, 'packages/tv_core/coverage/tests.json');
  assert.ok(!verificationPlan({ layer: 'core' }).some((item) => item.id === 'android-build-and-lint'));
  assert.throws(() => verificationPlan({ layer: 'native' }), /Unknown layer/);
});
