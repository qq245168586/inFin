import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDartEvents, parseLcov, validateCoverage } from '../../scripts/dart-evidence.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const cwd = path.join(root, 'packages/tv_runtime');
const evidence = path.join(here, 'evidence');
const html = path.join(evidence, 'html');
mkdirSync(html, { recursive: true });
const dart = process.env.DART || path.join(homedir(), 'flutter/bin/dart');
const run = (args, name) => {
  const result = spawnSync(dart, args, { cwd, encoding: 'utf8', timeout: 300000,
    maxBuffer: 32 * 1024 * 1024, env: process.env });
  writeFileSync(path.join(evidence, name), result.stdout || '');
  writeFileSync(path.join(evidence, `${name}.stderr.log`), `${result.stderr || ''}${result.error || ''}`);
  if (result.status !== 0 || result.error) throw new Error(`Failed: dart ${args.join(' ')}`);
  return result.stdout;
};
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(file) : entry.name.endsWith('.dart') ? [file] : [];
});
const escape = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;');
const percent = count => count.total ? (count.hit * 100 / count.total).toFixed(2) : 'N/A';
const sdk = run(['--version'], 'sdk.log').trim();
run(['analyze'], 'analyze.log');
const tests = parseDartEvents(run(['test', '--reporter=json'], 'refactor.jsonl'));
if (!tests.complete || tests.failed || tests.skipped || !tests.total) throw new Error('Incomplete runtime tests');
run(['run', 'coverage:test_with_coverage', '--branch-coverage', '--port=0', '--', '--reporter=expanded'], 'coverage-run.log');
const report = parseLcov(readFileSync(path.join(cwd, 'coverage/lcov.info'), 'utf8'));
for (const file of report.files) file.path = path.isAbsolute(file.path) ? path.relative(cwd, file.path) : file.path;
const required = walk(path.join(cwd,'lib/src')).map(file => path.relative(cwd,file));
if (report.files.length !== required.length || report.files.some(file => !required.includes(file.path))) {
  throw new Error('Missing or unexpected runtime coverage sources');
}
// Shared raw validator is tv_core-specific. Check the same VM counter invariants
// for this package without mutating its raw report or the coordinator's scripts.
const raw = JSON.parse(readFileSync(path.join(cwd, 'coverage/coverage.json'), 'utf8'));
const merged = new Map();
for (const record of raw.coverage) {
  if (!record.source?.startsWith('package:tv_runtime/src/')) continue;
  const name = record.source.replace('package:tv_runtime/', 'lib/');
  const target = merged.get(name) || { lineHits: {}, branchHits: {} };
  for (const [input, output] of [['hits','lineHits'],['branchHits','branchHits']]) {
    const values = record[input];
    if (!Array.isArray(values) || values.length % 2) throw new Error('Missing raw counters');
    for (let i=0; i<values.length; i+=2) {
      if (!Number.isSafeInteger(values[i]) || values[i] <= 0 ||
          !Number.isSafeInteger(values[i+1]) || values[i+1] < 0) throw new Error('Invalid raw counter');
      const key = input === 'hits' ? String(values[i]) : `${values[i]},0,0`;
      target[output][key] = (target[output][key] || 0) + values[i+1];
    }
  }
  merged.set(name, target);
}
const equal = (a,b) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k,v]) => b[k] === v);
if (merged.size !== report.files.length || !report.files.every(f => {
  const source = merged.get(f.path);
  return source && equal(source.lineHits,f.lineHits) && equal(source.branchHits,f.branchHits);
})) throw new Error('Raw VM coverage does not match LCOV');
const floors = {line:85, branch:75};
const criticalFloors = {line:90, branch:85};
const critical = ['lib/src/runtime.dart','lib/src/clock.dart'];
const passed = validateCoverage(report, required, floors) && validateCoverage(report, critical, criticalFloors);
const hashes = Object.fromEntries([...walk(path.join(cwd,'lib')), ...walk(path.join(cwd,'test'))]
  .map(file => [path.relative(root,file), createHash('sha256').update(readFileSync(file)).digest('hex')]));
const summary = {sdk, tests, ...report, floors, criticalFloors, requiredFiles: required,
  excludedBusinessFiles: [], rawCountersMatch: true, coveragePassed: passed, hashes,
  scope: 'Pure Dart runtime with fake asynchronous ports; device/native/network smoke not-run'};
writeFileSync(path.join(evidence,'summary.json'), JSON.stringify(summary,null,2));
writeFileSync(path.join(evidence,'tests.json'), JSON.stringify(tests,null,2));
const catalog = new Set(JSON.parse(readFileSync(path.join(root,'docs/testing/manifest.json'),'utf8')).cases.map(c => c.id));
const cases = tests.cases.map(test => ({id: test.name.split(' ')[0], candidateTest: test.name,
  catalogIds: catalog.has(test.name.split(' ')[0]) ? [test.name.split(' ')[0]] : [],
  kind: 'runtime-boundary', result: test.result, pairedLegacy: false, deviceSmoke: 'not-run'}));
writeFileSync(path.join(here,'boundary-test-map.json'), JSON.stringify({schemaVersion:1,
  scope:'Candidate boundaries only; no paired legacy/device completion claim', cases},null,2));
const style = '<style>body{font:15px system-ui;margin:24px}table{border-collapse:collapse;width:100%}td,th{padding:6px;border:1px solid #bbb;text-align:left}pre{margin:0;white-space:pre-wrap}.hit{background:#e3f4e7}.miss{background:#ffe3e3}.neutral{background:#f5f5f5}</style>';
const rows = report.files.map((file,index) => {
  const lines = readFileSync(path.join(cwd,file.path),'utf8').split('\n').map((line,i) => {
    const hits = file.lineHits[i+1];
    const branches = Object.entries(file.branchHits).filter(([key]) => Number(key.split(',')[0]) === i+1)
      .map(([key,count]) => `${key}: ${count}`).join('; ');
    return `<tr class="${hits === undefined ? 'neutral' : hits ? 'hit':'miss'}"><td>${i+1}</td><td>${hits ?? ''}</td><td>${escape(branches)}</td><td><pre>${escape(line)}</pre></td></tr>`;
  }).join('');
  writeFileSync(path.join(html,`source-${index}.html`), `<!doctype html><meta charset="utf-8"><title>${escape(file.path)}</title>${style}<h1>${escape(file.path)}</h1><a href="index.html">Summary</a><table><tr><th>Line</th><th>Hits</th><th>VM branch hits</th><th>Source</th></tr>${lines}</table>`);
  return `<tr><td><a href="source-${index}.html">${escape(file.path)}</a></td><td>${file.lines.hit}/${file.lines.total} (${percent(file.lines)}%)</td><td>${file.branches.hit}/${file.branches.total} (${percent(file.branches)}%)</td></tr>`;
}).join('');
writeFileSync(path.join(html,'index.html'), `<!doctype html><meta charset="utf-8"><title>TV Runtime Evidence</title>${style}<h1>TV Runtime Evidence</h1><p>${escape(sdk)}</p><p>${tests.passed}/${tests.total} tests. Gate: ${passed ? 'PASS':'FAIL'}. Lines ${percent(report.lines)}%, branches ${percent(report.branches)}%.</p><p>All lib/src business files included. No business coverage exclusions. Raw VM counters cross-checked with LCOV. Fake ports only; no device, real network, Flutter or native certification.</p><table><tr><th>Source</th><th>Lines</th><th>Branches</th></tr>${rows}</table><h2>Tests</h2><table>${tests.cases.map(t=>`<tr><td>${escape(t.name)}</td><td>${t.result}</td></tr>`).join('')}</table><p><a href="../summary.json">JSON evidence and source hashes</a></p>`);
console.log(`${tests.passed}/${tests.total} tests; lines ${percent(report.lines)}%; branches ${percent(report.branches)}%; ${passed ? 'PASS':'FAIL'}`);
if (!passed) process.exitCode = 1;
