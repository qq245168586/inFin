import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDartEvents, parseLcov, validateCoverage } from '../../scripts/dart-evidence.mjs';

const docs = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(docs, '../..');
const cwd = path.join(root, 'packages/tv_infrastructure');
const output = path.join(cwd, 'coverage');
const dart = process.env.DART || path.join(homedir(), 'flutter/bin/dart');
const commands = [];
const run = (args, name) => {
  const start = new Date().toISOString();
  const result = spawnSync(dart, args, { cwd, encoding: 'utf8', timeout: 300000, maxBuffer: 32 * 1024 * 1024 });
  writeFileSync(path.join(docs, name), result.stdout ?? '');
  writeFileSync(path.join(docs, `${name}.stderr.log`), result.stderr ?? '');
  commands.push({ args, start, end: new Date().toISOString(), exitCode: result.status });
  if (result.status !== 0 || result.error) throw new Error(`Command failed: ${args.join(' ')}`);
  return result.stdout;
};
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
  const full = path.join(dir, item.name);
  return item.isDirectory() ? walk(full) : item.name.endsWith('.dart') ? [full] : [];
});
const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const percent = (counter) => counter.total ? (100 * counter.hit / counter.total).toFixed(2) : 'N/A';
const style = '<style>body{font:15px system-ui;margin:32px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px;text-align:left}pre{margin:0;white-space:pre-wrap}.hit{background:#e8f5e9}.miss{background:#ffebee}</style>';
try {
  mkdirSync(output, { recursive: true });
  run(['analyze'], 'analyze.log');
  const events = run(['test', '--reporter=json'], 'green.jsonl');
  const tests = parseDartEvents(events);
  if (!tests.complete || tests.failed || tests.skipped || !tests.total) throw new Error('Incomplete test execution');
  run(['run', 'coverage:test_with_coverage', '--branch-coverage', '--port=0', '--', '--reporter=expanded'], 'coverage-run.log');
  const report = parseLcov(readFileSync(path.join(output, 'lcov.info'), 'utf8'));
  for (const file of report.files) file.path = path.relative(cwd, path.resolve(cwd, file.path)).replaceAll('\\', '/');
  const required = walk(path.join(cwd, 'lib/src')).map((file) => path.relative(cwd, file).replaceAll('\\', '/'));
  if (report.files.some((file) => !required.includes(file.path))) throw new Error('Unexpected coverage source');
  const raw = JSON.parse(readFileSync(path.join(output, 'coverage.json'), 'utf8'));
  const merged = new Map();
  for (const record of raw.coverage) {
    if (!record.source?.startsWith('package:tv_infrastructure/src/')) continue;
    const key = record.source.replace('package:tv_infrastructure/', 'lib/');
    const target = merged.get(key) ?? { lineHits: {}, branchHits: {} };
    for (const [input, output] of [['hits', 'lineHits'], ['branchHits', 'branchHits']]) {
      const data = record[input];
      if (!Array.isArray(data) || data.length % 2) throw new Error('Missing raw coverage counters');
      for (let index = 0; index < data.length; index += 2) {
        const id = input === 'hits' ? String(data[index]) : `${data[index]},0,0`;
        target[output][id] = (target[output][id] ?? 0) + data[index + 1];
      }
    }
    merged.set(key, target);
  }
  const equal = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value);
  if (merged.size !== report.files.length || report.files.some((file) => !merged.has(file.path) ||
    !equal(file.lineHits, merged.get(file.path).lineHits) || !equal(file.branchHits, merged.get(file.path).branchHits))) throw new Error('LCOV/raw VM mismatch');
  const coveragePassed = validateCoverage(report, required, { line: 85, branch: 75 });
  const sourceHashes = Object.fromEntries([...walk(path.join(cwd, 'lib')), ...walk(path.join(cwd, 'test'))].map((file) => [path.relative(root, file), createHash('sha256').update(readFileSync(file)).digest('hex')]));
  const summary = { ...report, requiredFiles: required, exclusions: [], floors: { line: 85, branch: 75 }, coveragePassed,
    scope: 'Dart IO with fake HTTP/MQTT, explicit loopback HTTP and temporary local filesystem. No real broker, device, TLS handshake, installer, Windows or root build certification.', sourceHashes };
  writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2));
  writeFileSync(path.join(output, 'tests.json'), JSON.stringify(tests, null, 2));
  const rows = report.files.map((file, index) => {
    const lines = readFileSync(path.join(cwd, file.path), 'utf8').split('\n').map((line, i) => `<tr class="${file.lineHits[i + 1] === undefined ? '' : file.lineHits[i + 1] ? 'hit' : 'miss'}"><td>${i + 1}</td><td>${file.lineHits[i + 1] ?? ''}</td><td><pre>${escape(line)}</pre></td></tr>`).join('');
    writeFileSync(path.join(output, `source-${index}.html`), `<!doctype html><meta charset="utf-8"><title>${escape(file.path)}</title>${style}<h1>${escape(file.path)}</h1><a href="index.html">Coverage</a><table>${lines}</table>`);
    return `<tr><td><a href="source-${index}.html">${escape(file.path)}</a></td><td>${percent(file.lines)}% (${file.lines.hit}/${file.lines.total})</td><td>${percent(file.branches)}% (${file.branches.hit}/${file.branches.total})</td></tr>`;
  }).join('');
  writeFileSync(path.join(output, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Infrastructure coverage</title>${style}<h1>Infrastructure coverage</h1><p>${tests.passed}/${tests.total} tests. Lines ${percent(report.lines)}%; branches ${percent(report.branches)}%. Gate ${coveragePassed ? 'PASSED' : 'FAILED'}.</p><p>${escape(summary.scope)}</p><p>All six lib/src files included. No production business exclusions. Raw VM and LCOV counters cross-checked. VM branch points are not Java branch metrics.</p><table><tr><th>File</th><th>Lines</th><th>Branches</th></tr>${rows}</table><h2>Executed tests</h2><table>${tests.cases.map((test) => `<tr><td>${escape(test.name)}</td><td>${test.result}</td></tr>`).join('')}</table><a href="summary.json">Coverage JSON</a> | <a href="tests.json">Test JSON</a> | <a href="lcov.info">LCOV</a>`);
  writeFileSync(path.join(docs, 'run.json'), JSON.stringify({ commands, tests, coveragePassed, lines: report.lines, branches: report.branches, sourceHashes, noDeviceScope: summary.scope }, null, 2));
  console.log(`${tests.passed}/${tests.total}; lines ${percent(report.lines)}%; branches ${percent(report.branches)}%; ${path.join(output, 'index.html')}`);
  if (!coveragePassed) throw new Error('Per-file coverage floors not met');
} catch (error) {
  writeFileSync(path.join(docs, 'failed-run.json'), JSON.stringify({ commands, error: String(error) }, null, 2));
  throw error;
}
