import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDartEvents, parseLcov, validateCoverage, validateRawCoverage } from './dart-evidence.mjs';
import { validCoreEvidence } from './verification-plan.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cwd = path.join(root, 'packages/tv_core');
const output = path.join(cwd, 'coverage');
const localDart = path.join(homedir(), 'flutter/bin/dart');
const dart = process.env.DART || (existsSync(localDart) ? localDart : 'dart');
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
const walk = (directory) => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const file = path.join(directory, entry.name);
  return entry.isDirectory() ? walk(file) : entry.name.endsWith('.dart') ? [file] : [];
});
const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const percent = (counter) => counter.total ? (counter.hit * 100 / counter.total).toFixed(2) : 'N/A';
const style = '<style>body{font:15px system-ui;margin:32px;max-width:1200px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:8px;text-align:left}meter{width:160px}pre{margin:0;white-space:pre-wrap}.hit{background:#e5f5e8}.miss{background:#ffe5e5}.neutral{background:#f5f5f5}</style>';
const run = (args, log) => {
  const result = spawnSync(dart, args, { cwd, env: process.env, encoding: 'utf8', timeout: 5 * 60 * 1000, maxBuffer: 32 * 1024 * 1024 });
  writeFileSync(path.join(output, log), `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ?? ''}`);
  if (result.status !== 0 || result.error) throw new Error(`Dart command failed: ${args.join(' ')}; see ${log}`);
  return result.stdout;
};

try {
  const events = run(['run', 'test', '--reporter=json'], 'test-events.jsonl');
  const tests = parseDartEvents(events);
  const map = JSON.parse(readFileSync(path.join(root, 'docs/dart-migration/legacy-test-map.json'), 'utf8'));
  const boundaries = JSON.parse(readFileSync(path.join(root, 'docs/dart-migration/boundary-test-map.json'), 'utf8'));
  writeFileSync(path.join(output, 'tests.json'), JSON.stringify(tests, null, 2));
  if (!map.cases?.length || !boundaries.cases?.length || !validCoreEvidence(tests, [...map.cases, ...boundaries.cases].map((item) => item.candidateTest))) {
    throw new Error('Incomplete, failed, skipped, duplicate or missing mapped Dart tests');
  }
  run(['run', 'coverage:test_with_coverage', '--branch-coverage', '--port=0', '--', '--reporter=expanded'], 'coverage-run.log');
  const report = parseLcov(readFileSync(path.join(output, 'lcov.info'), 'utf8'));
  // Coverage tooling may emit absolute paths; normalize only sources inside this package.
  for (const file of report.files) {
    if (path.isAbsolute(file.path)) file.path = path.relative(cwd, file.path).replaceAll('\\', '/');
    if (!file.path.startsWith('lib/src/') || file.path.includes('..')) throw new Error(`Unexpected coverage source: ${file.path}`);
  }
  const rawCoverage = JSON.parse(readFileSync(path.join(output, 'coverage.json'), 'utf8'));
  if (!validateRawCoverage(rawCoverage, report)) throw new Error('LCOV does not match complete raw VM line/branch collection');
  const requiredFiles = walk(path.join(cwd, 'lib/src')).map((file) => path.relative(cwd, file).replaceAll('\\', '/'));
  const floors = { line: 85, branch: 75 };
  const criticalFloors = { line: 90, branch: 85 };
  const criticalFiles = requiredFiles.filter((file) => file.startsWith('lib/src/timeline/') || file.startsWith('lib/src/sync/policy/'));
  const coveragePassed = validateCoverage(report, requiredFiles, floors) && validateCoverage(report, criticalFiles, criticalFloors);
  const nonExecutableResources = ['lib/resources/legacy_timeline_text.dart'];
  writeFileSync(path.join(output, 'summary.json'), JSON.stringify({ ...report, floors, criticalFloors, requiredFiles, nonExecutableResources, coveragePassed }, null, 2));
  const rows = report.files.map((file, index) => {
    const source = readFileSync(path.join(cwd, file.path), 'utf8').split('\n');
    const lines = source.map((line, number) => `<tr class="${file.lineHits[number + 1] === undefined ? 'neutral' : file.lineHits[number + 1] > 0 ? 'hit' : 'miss'}"><td>${number + 1}</td><td>${file.lineHits[number + 1] ?? ''}</td><td><pre>${escape(line)}</pre></td></tr>`).join('');
    writeFileSync(path.join(output, `source-${index}.html`), `<!doctype html><meta charset="utf-8"><title>${escape(file.path)}</title>${style}<h1>${escape(file.path)}</h1><p><a href="index.html">Coverage</a></p><table>${lines}</table>`);
    return `<tr><td><a href="source-${index}.html">${escape(file.path)}</a></td><td><meter min="0" max="100" value="${file.lines.total ? percent(file.lines) : 0}"></meter> ${percent(file.lines)}% (${file.lines.hit}/${file.lines.total})</td><td>${percent(file.branches)} (${file.branches.hit}/${file.branches.total})</td></tr>`;
  }).join('');
  const testRows = tests.cases.map((item) => `<tr><td>${escape(item.name)}</td><td>${escape(item.result)}</td></tr>`).join('');
  writeFileSync(path.join(output, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><title>Dart business coverage</title>${style}<h1>Dart Business Coverage</h1><p>Tests: ${tests.passed}/${tests.total}; lines: ${percent(report.lines)}%; branches: ${percent(report.branches)}%. Gate: ${coveragePassed ? 'PASSED' : 'FAILED'}.</p><p>Pure Dart business only. No UI, native playback, runtime integration or hardware certification. Generated contracts and compile-time display strings (lib/resources) are separately checked and have no business coverage denominator. All lib/src business files are included. Dart VM coverage points are not directly comparable to JaCoCo instruction/branch counts.</p><table><tr><th>Source</th><th>Lines</th><th>Branches</th></tr>${rows}</table><h2>Executed Cases</h2><table>${testRows}</table><p><a href="tests.json">Tests JSON</a> | <a href="summary.json">Coverage JSON</a> | <a href="lcov.info">LCOV</a></p></html>`);
  console.log(`Dart tests: ${tests.passed}/${tests.total}; line ${percent(report.lines)}%, branch ${percent(report.branches)}%`);
  console.log(`Coverage: ${path.join(output, 'index.html')}`);
  if (!coveragePassed) throw new Error('Business coverage floors or complete source inventory not met');
} catch (error) {
  console.error(error);
  writeFileSync(path.join(output, 'failure.txt'), String(error));
  process.exitCode = 1;
}
