// Package-scoped evidence runner. Never reads the companion native checkout.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {parseDartEvents, parseLcov} from '../../scripts/dart-evidence.mjs';

const output = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(output, '../..');
const cwd = path.join(root, 'packages/tv_playback');
const dart = process.env.DART || path.join(os.homedir(), 'flutter/bin/dart');
const pending = {status: 'running', generatedAt: new Date().toISOString(),
  scope: 'Current playback verification; older coverage is not current evidence.'};
fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(pending, null, 2));
process.on('uncaughtException', error => {
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({
    ...pending, status: 'failed', reason: error.message,
  }, null, 2));
  fs.writeFileSync(path.join(output, 'coverage.html'),
    '<!doctype html><meta charset="utf-8"><title>Playback verification failed</title><h1>Verification failed</h1><p>Prior coverage is not a current passing result.</p><p><a href="results.json">Failure status</a> | <a href="tests.jsonl">Test events</a> | <a href="analyze.log">Analysis</a></p>');
  console.error(error.message);
  process.exitCode = 1;
});
const run = (args, log) => {
  const result = spawnSync(dart, args, {cwd, encoding: 'utf8', timeout: 300000, maxBuffer: 32 * 1024 * 1024});
  fs.writeFileSync(path.join(output, log), `${result.stdout || ''}${result.stderr || ''}`);
  if (result.status !== 0 || result.error) throw new Error(`Failed ${args.join(' ')}: ${result.error || result.status}`);
  return result.stdout;
};
const sdk = run(['--version'], 'sdk.log').trim();
run(['analyze', '--fatal-infos'], 'analyze.log');
const tests = parseDartEvents(run(['test', '--reporter=json'], 'tests.jsonl'));
if (!tests.complete || tests.failed || tests.skipped || !tests.total) throw new Error('Incomplete tests');
run(['run', 'coverage:test_with_coverage', '--branch-coverage', '--port=0', '--', '--reporter=expanded'], 'coverage-run.log');
const lcov = fs.readFileSync(path.join(cwd, 'coverage/lcov.info'), 'utf8');
const raw = JSON.parse(fs.readFileSync(path.join(cwd, 'coverage/coverage.json'), 'utf8'));
const report = parseLcov(lcov);
const walk = dir => fs.readdirSync(dir, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const required = walk(path.join(cwd, 'lib/src')).filter(p => p.endsWith('.dart')).map(p => path.relative(cwd, p));
const merged = new Map();
for (const record of raw.coverage) {
  if (!record.source.startsWith('package:tv_playback/src/')) continue;
  const file = record.source.replace('package:tv_playback/', 'lib/');
  const data = merged.get(file) || {lineHits: {}, branchHits: {}};
  for (const [input, field] of [['hits', 'lineHits'], ['branchHits', 'branchHits']]) {
    if (!Array.isArray(record[input]) || record[input].length % 2) throw new Error('Invalid raw coverage');
    for (let i = 0; i < record[input].length; i += 2) {
      const line = record[input][i], count = record[input][i + 1];
      const key = input === 'hits' ? `${line}` : `${line},0,0`;
      data[field][key] = (data[field][key] || 0) + count;
    }
  }
  merged.set(file, data);
}
const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);
for (const f of report.files) {
  f.path = path.isAbsolute(f.path) ? path.relative(cwd, f.path) : f.path;
  const vm = merged.get(f.path);
  if (!vm || !same(f.lineHits, vm.lineHits) || !same(f.branchHits, vm.branchHits)) throw new Error(`VM/LCOV mismatch: ${f.path}`);
}
const critical = ['lib/src/compiler.dart', 'lib/src/course_rules.dart', 'lib/src/evaluator.dart'];
const passes = (c, floor) => c.total === 0 || c.hit * 100 >= floor * c.total;
const coveragePassed = required.length === report.files.length && required.every(p => {
  const f = report.files.find(f => f.path === p);
  return f && f.lines.total > 0 && passes(f.lines, critical.includes(p) ? 90 : 85) && passes(f.branches, critical.includes(p) ? 85 : 75);
});
const summary = {status: coveragePassed ? 'passed' : 'failed', sdk, tests, ...report, requiredFiles: required, criticalFiles: critical,
  coveragePassed, generatedAt: new Date().toISOString(),
  scope: 'Pure Dart compiler/evaluator only; native baseline execution, hardware, bridge and performance NOT RUN.'};
fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(summary, null, 2));
fs.writeFileSync(path.join(output, 'lcov.info'), lcov);
fs.writeFileSync(path.join(output, 'coverage.json'), JSON.stringify(raw));
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const pct = c => c.total ? `${(c.hit * 100 / c.total).toFixed(2)}% (${c.hit}/${c.total})` : 'No VM points';
const style = '<style>body{font:15px system-ui;margin:28px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:6px;text-align:left}pre{margin:0;white-space:pre-wrap}.hit{background:#e5f5e8}.miss{background:#ffe5e5}</style>';
const rows = report.files.map((f, i) => {
  const source = fs.readFileSync(path.join(cwd, f.path), 'utf8').split('\n');
  const lines = source.map((text, n) => `<tr class="${f.lineHits[n + 1] === undefined ? '' : f.lineHits[n + 1] > 0 ? 'hit' : 'miss'}"><td>${n + 1}</td><td>${f.lineHits[n + 1] ?? ''}</td><td><pre>${esc(text)}</pre></td></tr>`).join('');
  fs.writeFileSync(path.join(output, `source-${i}.html`), `<!doctype html><meta charset="utf-8"><title>${esc(f.path)}</title>${style}<h1>${esc(f.path)}</h1><p><a href="coverage.html">Coverage</a></p><table>${lines}</table>`);
  return `<tr><td><a href="source-${i}.html">${esc(f.path)}</a></td><td>${pct(f.lines)}</td><td>${pct(f.branches)}</td></tr>`;
}).join('');
fs.writeFileSync(path.join(output, 'coverage.html'), `<!doctype html><meta charset="utf-8"><title>Playback verification</title>${style}<h1>Playback Compiler Verification</h1><p>${esc(summary.scope)}</p><p>${esc(sdk)}</p><p>${tests.passed}/${tests.total} tests. Line ${pct(report.lines)}. Branch ${pct(report.branches)}. Gate: ${coveragePassed ? 'PASS' : 'FAIL'}.</p><p>All lib/src business files inventoried; VM branch points are not Java branch counters. Constant-only resources have no executable VM points.</p><table><tr><th>File</th><th>Lines</th><th>Branches</th></tr>${rows}</table><h2>Executed tests</h2><table>${tests.cases.map(t => `<tr><td>${esc(t.name)}</td><td>${t.result}</td></tr>`).join('')}</table><p><a href="results.json">Machine results</a> | <a href="coverage.json">Raw VM</a> | <a href="lcov.info">LCOV</a></p>`);
console.log(`${tests.passed}/${tests.total}; line ${pct(report.lines)}; branch ${pct(report.branches)}; ${coveragePassed ? 'PASS' : 'FAIL'}`);
if (!coveragePassed) process.exitCode = 1;
