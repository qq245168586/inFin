import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeVerification, validCoreEvidence, verificationPlan } from './verification-plan.mjs';
import { caseProgress } from './case-progress.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
if (args.some((arg) => !arg.startsWith('--layer='))) throw new Error('Usage: node scripts/verify.mjs [--layer=contracts|core|all]');
const layer = args.find((arg) => arg.startsWith('--layer='))?.slice('--layer='.length) ?? 'all';
const localFlutter = path.join(homedir(), 'flutter/bin/flutter');
const flutter = process.env.FLUTTER_BIN || (existsSync(localFlutter) ? localFlutter : 'flutter');
const dart = process.env.DART || path.join(path.dirname(flutter), 'dart');
const plan = verificationPlan({ layer, flutter, dart });
const stamp = new Date().toISOString().replaceAll(':', '-');
const output = path.join(root, 'outputs/test-results', stamp);
mkdirSync(output, { recursive: true });
const results = [];
const discoverTests = (directory) => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const location = path.join(directory, entry.name);
  return entry.isDirectory() ? discoverTests(location) : entry.name.endsWith('.test.mjs') ? [location] : [];
});

for (const step of plan) {
  console.log(`Checking ${step.id}`);
  const started = Date.now();
  try {
    const tests = step.testDirectory ? discoverTests(path.join(root, step.testDirectory)) : null;
    if (tests && !tests.length) throw new Error(`No tests found for required step ${step.id}`);
    if (step.evidence) rmSync(path.join(root, step.evidence), { force: true });
    if (step.id === 'flutter-tests') rmSync(path.join(root, 'coverage'), { recursive: true, force: true });
    const run = spawnSync(tests ? process.execPath : step.command, tests ? ['--test', ...tests] : step.args, {
      cwd: step.cwd ? path.join(root, step.cwd) : root,
      env: process.env,
      encoding: 'utf8',
      timeout: 10 * 60 * 1000,
      maxBuffer: 16 * 1024 * 1024,
    });
    const log = `${run.stdout ?? ''}${run.stderr ?? ''}${run.error ? String(run.error) : ''}`;
    writeFileSync(path.join(output, `${step.id}.log`), log);
    process.stdout.write(log);
    const evidence = step.evidence && existsSync(path.join(root, step.evidence))
      ? JSON.parse(readFileSync(path.join(root, step.evidence), 'utf8')) : null;
    const mapping = step.evidence ? JSON.parse(readFileSync(path.join(root, 'docs/dart-migration/legacy-test-map.json'), 'utf8')) : null;
    const evidencePassed = !step.evidence || (mapping.cases?.length > 0 && validCoreEvidence(evidence, mapping.cases.map((item) => item.candidateTest)));
    if (step.id === 'core-tests' && existsSync(path.join(root, 'packages/tv_core/coverage/index.html'))) {
      cpSync(path.join(root, 'packages/tv_core/coverage'), path.join(output, 'dart-coverage'), { recursive: true });
    }
    for (const name of ['tv_runtime', 'tv_playback', 'tv_infrastructure']) {
      if (step.id === `${name}-tests` && existsSync(path.join(root, `packages/${name}/coverage/index.html`))) {
        cpSync(path.join(root, `packages/${name}/coverage`), path.join(output, `${name}-coverage`), { recursive: true });
      }
    }
    if (step.id === 'flutter-coverage-report' && existsSync(path.join(root, 'coverage/application.html'))) {
      cpSync(path.join(root, 'coverage'), path.join(output, 'application-coverage'), { recursive: true });
    }
    results.push({ id: step.id, status: run.status === 0 && !run.error && evidencePassed ? 'passed' : 'failed', exitCode: run.status, durationMs: Date.now() - started, ...(step.evidence ? { evidence, evidencePassed } : {}) });
  } catch (error) {
    writeFileSync(path.join(output, `${step.id}.log`), String(error));
    results.push({ id: step.id, status: 'failed', durationMs: Date.now() - started, error: String(error) });
  }
}

const readOptional = (relative) => existsSync(path.join(root, relative))
  ? JSON.parse(readFileSync(path.join(root, relative), 'utf8')) : null;
let progress;
try {
  progress = caseProgress(
    JSON.parse(readFileSync(path.join(root, 'docs/testing/manifest.json'), 'utf8')),
    readOptional('docs/dart-migration/legacy-test-map.json'),
    readOptional('docs/native-implementation/evidence/baseline/run.json'),
    results.find((result) => result.id === 'core-tests')?.evidence,
  );
} catch (error) {
  const id = 'report-integrity';
  plan.push({ id, required: true });
  results.push({ id, status: 'failed', error: String(error) });
  writeFileSync(path.join(output, `${id}.log`), String(error));
  progress = { total: 'unavailable', pairedUnitPassed: 0, rows: [], error: String(error) };
}
const summary = summarizeVerification(plan, results);
writeFileSync(path.join(output, 'case-progress.json'), JSON.stringify(progress, null, 2));
const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout?.trim() ?? '';
const manifest = { generatedAt: new Date().toISOString(), layer, commit: git('rev-parse', '--verify', 'HEAD') || null, dirty: Boolean(git('status', '--porcelain')), node: process.version, hardwareAcceptance: 'not-run', caseProgress: { total: progress.total, pairedUnitPassed: progress.pairedUnitPassed, pairedSmoke: 'not-run' }, ...summary };
writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const rows = summary.rows.map((row) => `<tr><td>${escape(row.id)}</td><td>${escape(row.status)}</td><td>${row.durationMs ?? 0} ms</td><td><a href="${escape(row.id)}.log">Log</a></td></tr>`).join('');
const caseRows = progress.rows.map((row) => `<tr><td>${escape(row.id)}</td><td>${escape(row.baseline)}</td><td>${escape(row.candidate)}</td><td>${escape(row.smoke)}</td></tr>`).join('');
const style = '<style>body{font:16px system-ui;margin:32px;max-width:1000px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:10px;text-align:left}strong{color:#a33}</style>';
writeFileSync(path.join(output, 'cases.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><title>Case progress</title>${style}<h1>Case progress</h1><p>Paired unit cases passed: ${progress.pairedUnitPassed}/${progress.total} planned cases. This is not full feature or smoke completion.</p><table><tr><th>Stable ID</th><th>Baseline unit</th><th>Candidate unit, this run</th><th>Paired smoke</th></tr>${caseRows}</table><p><a href="case-progress.json">JSON</a></p></html>`);
const applicationLink = existsSync(path.join(output, 'application-coverage/application.html')) ? '<p><a href="application-coverage/application.html">Application integration line coverage (no widgets)</a></p>' : '';
const nativeLinks = ['dart', 'tv_runtime', 'tv_playback', 'tv_infrastructure'].filter(name => existsSync(path.join(output, `${name}-coverage/index.html`))).map(name => `<p><a href="${name}-coverage/index.html">${name} coverage for this run</a></p>`).join('') + applicationLink;
writeFileSync(path.join(output, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Infini TV verification</title>${style}<h1>Infini TV verification</h1><p>Layer: ${escape(layer)}. Required checks: ${summary.passedChecks}/${summary.requiredChecks}.</p><p><strong>Device smoke, native visual parity and hardware performance are not certified by this report.</strong></p><p>Commit: ${escape(manifest.commit ?? 'uncommitted')}; dirty: ${manifest.dirty}.</p><table><tr><th>Check</th><th>Result</th><th>Duration</th><th>Evidence</th></tr>${rows}</table><p><a href="cases.html">Case completion: ${progress.pairedUnitPassed}/${progress.total} paired units passed</a></p>${nativeLinks}<p><a href="manifest.json">Machine-readable manifest</a></p></html>`);
console.log(`Report: ${path.join(output, 'index.html')}`);
process.exitCode = summary.passed ? 0 : 1;
