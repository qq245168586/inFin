import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDartEvents, parseLcov, validateCoverage, validateRawCoverage } from './dart-evidence.mjs';
import { validCoreEvidence } from './verification-plan.mjs';

const name = process.argv[2];
if (!['tv_runtime', 'tv_playback', 'tv_infrastructure'].includes(name)) throw new Error('Unknown package');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cwd = path.join(root, 'packages', name);
const output = path.join(cwd, 'coverage');
const localDart = path.join(homedir(), 'flutter/bin/dart');
const dart = process.env.DART || (existsSync(localDart) ? localDart : 'dart');
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const percent = value => value.total ? (100 * value.hit / value.total).toFixed(2) : 'N/A';
const style = '<style>body{font:15px system-ui;margin:32px}table{border-collapse:collapse;width:100%}td,th{padding:8px;border:1px solid #ccc;text-align:left}meter{width:180px}pre{margin:0;white-space:pre-wrap}.miss{background:#ffe5e5}.hit{background:#e5f5e8}</style>';
function sourceInventory(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Linked business source is not allowed: ${file}`);
    if (entry.isDirectory()) return sourceInventory(file);
    return entry.isFile() && entry.name.endsWith('.dart')
      ? [path.relative(cwd, file).replaceAll('\\', '/')] : [];
  }).sort();
}
function run(args, log) {
  const result = spawnSync(dart, args, { cwd, encoding: 'utf8', timeout: 300000, maxBuffer: 32 * 1024 * 1024 });
  writeFileSync(path.join(output, log), `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ?? ''}`);
  if (result.status !== 0 || result.error) throw new Error(`Failed ${name}: ${log}`);
  return result.stdout;
}
try {
  const tests = parseDartEvents(run(['run', 'test', '--reporter=json'], 'test-events.jsonl'));
  writeFileSync(path.join(output, 'tests.json'), JSON.stringify(tests, null, 2));
  if (!validCoreEvidence(tests)) throw new Error('Missing, skipped, incomplete or failed tests');
  run(['run', 'coverage:test_with_coverage', '--branch-coverage', '--port=0', '--', '--reporter=expanded'], 'coverage-run.log');
  const coverage = parseLcov(readFileSync(path.join(output, 'lcov.info'), 'utf8'));
  for (const file of coverage.files) {
    if (path.isAbsolute(file.path)) file.path = path.relative(cwd, file.path).replaceAll('\\', '/');
    if (!file.path.startsWith('lib/') || file.path.includes('..')) throw new Error(`Unexpected source ${file.path}`);
  }
  if (new Set(coverage.files.map(file => file.path)).size !== coverage.files.length) throw new Error('Duplicate normalized coverage source');
  if (!validateRawCoverage(JSON.parse(readFileSync(path.join(output, 'coverage.json'), 'utf8')), coverage, name)) throw new Error('Raw VM coverage differs from LCOV');
  const requiredFiles = sourceInventory(path.join(cwd, 'lib/src'));
  const floors = { line: 85, branch: 75 };
  const criticalFloors = { line: 90, branch: 85 };
  const criticalFiles = name === 'tv_runtime' || name === 'tv_playback' ? requiredFiles : [];
  const coveragePassed = validateCoverage(coverage, requiredFiles, floors) &&
    (criticalFiles.length === 0 || validateCoverage(coverage, criticalFiles, criticalFloors));
  const failures = requiredFiles.flatMap(source => {
    const file = coverage.files.find(item => item.path === source);
    const required = criticalFiles.includes(source) ? criticalFloors : floors;
    if (validateCoverage(coverage, [source], required)) return [];
    const reasons = [];
    if (!file) reasons.push('missing coverage');
    else {
      if (!file.lines.total) reasons.push('no executable line evidence');
      else if (file.lines.hit * 100 / file.lines.total < required.line) reasons.push(`line ${percent(file.lines)}% < ${required.line}%`);
      if (file.branches.total && file.branches.hit * 100 / file.branches.total < required.branch) reasons.push(`branch ${percent(file.branches)}% < ${required.branch}%`);
    }
    return [{ path: source, reasons, floors: required, lines: file?.lines ?? null, branches: file?.branches ?? null }];
  });
  if (requiredFiles.length === 0) failures.push({ path: 'lib/src', reasons: ['empty business source inventory'] });
  writeFileSync(path.join(output, 'summary.json'), JSON.stringify({
    name, ...coverage, requiredFiles, floors, criticalFiles, criticalFloors, coveragePassed, failures,
  }, null, 2));
  const rows = coverage.files.map((file, index) => {
    const lines = readFileSync(path.join(cwd, file.path), 'utf8').split('\n').map((line, n) => `<tr class="${file.lineHits[n + 1] === undefined ? '' : file.lineHits[n + 1] > 0 ? 'hit' : 'miss'}"><td>${n + 1}</td><td>${file.lineHits[n + 1] ?? ''}</td><td><pre>${escape(line)}</pre></td></tr>`).join('');
    writeFileSync(path.join(output, `source-${index}.html`), `<!doctype html><meta charset="utf-8">${style}<h1>${escape(file.path)}</h1><a href="index.html">Coverage</a><table>${lines}</table>`);
    return `<tr><td><a href="source-${index}.html">${escape(file.path)}</a></td><td><meter min="0" max="100" value="${percent(file.lines)}"></meter> ${percent(file.lines)}% (${file.lines.hit}/${file.lines.total})</td><td>${percent(file.branches)}% (${file.branches.hit}/${file.branches.total})</td></tr>`;
  }).join('');
  const failureRows = failures.map(item => `<li>${escape(item.path)}: ${escape(item.reasons.join('; '))}</li>`).join('');
  writeFileSync(path.join(output, 'index.html'), `<!doctype html><meta charset="utf-8">${style}<h1>${escape(name)}</h1><p>Tests ${tests.passed}/${tests.total}. Lines ${percent(coverage.lines)}%; branches ${percent(coverage.branches)}%. Gate: ${coveragePassed ? 'PASSED' : 'FAILED'}.</p><p>Every lib/src Dart file is required (${requiredFiles.length} files). Per-file minimum: ${floors.line}% lines, ${floors.branch}% branches; runtime/playback business files: ${criticalFloors.line}% lines, ${criticalFloors.branch}% branches. Constant-only resources outside lib/src require the separate no-executable-code guard. This is not device or full feature certification.</p>${failures.length ? `<h2>Coverage Failures</h2><ul>${failureRows}</ul>` : ''}<table><tr><th>Source</th><th>Lines</th><th>Branches</th></tr>${rows}</table><h2>Cases</h2><table>${tests.cases.map(item => `<tr><td>${escape(item.name)}</td><td>${escape(item.result)}</td></tr>`).join('')}</table><a href="summary.json">JSON</a>`);
  console.log(`${name}: ${tests.passed}/${tests.total}, line ${percent(coverage.lines)}%, branch ${percent(coverage.branches)}%. ${output}/index.html`);
  if (!coveragePassed) throw new Error(`Business coverage floors or complete source inventory not met:\n${failures.map(item => `${item.path}: ${item.reasons.join('; ')}`).join('\n')}`);
} catch (error) {
  console.error(error);
  writeFileSync(path.join(output, 'failure.txt'), String(error));
  process.exitCode = 1;
}
