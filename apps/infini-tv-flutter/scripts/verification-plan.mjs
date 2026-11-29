export function verificationPlan({ layer = 'all', flutter = 'flutter', dart = 'dart' } = {}) {
  if (!['contracts', 'core', 'all'].includes(layer)) throw new Error(`Unknown layer: ${layer}`);
  const steps = [
    { id: 'define-tests', testDirectory: 'tests/define' },
    { id: 'acceptance-tests', testDirectory: 'tests/acceptance' },
    { id: 'generated-drift', command: process.execPath, args: ['tools/define/generate.mjs', '--check'] },
    { id: 'mapping-drift', command: process.execPath, args: ['scripts/build-dart-mapping.mjs', '--check'] },
    { id: 'hardcode-lint', command: process.execPath, args: ['tools/define/lint.mjs'] },
    { id: 'tooling-tests', testDirectory: 'tests/tooling' },
  ];
  if (layer !== 'contracts') {
    steps.push({ id: 'core-analyze', command: dart, args: ['analyze', '--fatal-infos'], cwd: 'packages/tv_core' });
    steps.push({ id: 'core-tests', command: process.execPath, args: ['scripts/verify-core.mjs'], evidence: 'packages/tv_core/coverage/tests.json' });
    steps.push({ id: 'core-aot-linkage', command: process.execPath, args: ['scripts/verify-portability.mjs'] });
  }
  if (layer === 'all') {
    steps.push({ id: 'pigeon-drift', command: process.execPath, args: ['scripts/verify-pigeon.mjs'] });
    for (const name of ['tv_runtime', 'tv_playback', 'tv_infrastructure']) {
      steps.push(
        { id: `${name}-analyze`, command: dart, args: ['analyze', '--fatal-infos'], cwd: `packages/${name}` },
        { id: `${name}-tests`, command: process.execPath, args: ['scripts/verify-package.mjs', name] },
      );
    }
    steps.push(
      { id: 'android-build-and-lint', command: './gradlew', args: [':app:testDebugUnitTest', ':app:assembleDebug', ':app:lintDebug'], cwd: 'android' },
      { id: 'flutter-analyze', command: flutter, args: ['analyze', '--no-pub'] },
      { id: 'flutter-tests', command: flutter, args: ['test', '--no-pub', '--coverage'] },
      { id: 'flutter-coverage-report', command: process.execPath, args: ['scripts/render-application-coverage.mjs'] },
    );
  }
  return steps.map((step) => ({ ...step, required: true }));
}

export function validCoreEvidence(report, requiredMethods = []) {
  const validCounts = Boolean(report && ['total', 'passed', 'failed', 'skipped'].every((key) =>
    Number.isSafeInteger(report[key]) && report[key] >= 0) &&
    report.complete === true && report.total > 0 && report.passed === report.total && report.failed === 0 && report.skipped === 0);
  if (!validCounts || !Array.isArray(report.cases) || report.cases.length !== report.total) return false;
  const identities = new Set();
  for (const test of report.cases) {
    if (typeof test.name !== 'string' || !test.name || test.result !== 'SUCCESS') return false;
    identities.add(test.name);
  }
  return identities.size === report.total && requiredMethods.every((method) => identities.has(method));
}

export function summarizeVerification(plan, results) {
  const rows = plan.map((step) => ({
    id: step.id,
    required: step.required,
    ...results.find((result) => result.id === step.id),
    status: results.find((result) => result.id === step.id)?.status ?? 'not-run',
  }));
  return {
    passed: rows.every((step) => !step.required || step.status === 'passed'),
    passedChecks: rows.filter((step) => step.status === 'passed').length,
    requiredChecks: rows.filter((step) => step.required).length,
    rows,
  };
}
