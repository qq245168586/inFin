import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseLcov } from './dart-evidence.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const report = parseLcov(readFileSync(path.join(root, 'coverage/lcov.info'), 'utf8'));
const required = readdirSync(path.join(root, 'lib/application')).filter(name => name.endsWith('.dart')).map(name => `lib/application/${name}`);
const files = report.files.map(file => ({ ...file, path: path.isAbsolute(file.path) ? path.relative(root, file.path) : file.path }))
  .filter(file => required.includes(file.path));
if (!required.length || required.some(source => !files.some(file => file.path === source))) throw new Error('Application coverage source inventory incomplete');
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const ratio = file => (100 * file.lines.hit / file.lines.total).toFixed(2);
const style = '<style>body{font:16px system-ui;margin:32px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:8px;text-align:left}pre{margin:0;white-space:pre-wrap}.hit{background:#e4f4e7}.miss{background:#ffe2e2}meter{width:180px}</style>';
const rows = files.map((file, index) => {
  const source = readFileSync(path.join(root, file.path), 'utf8').split('\n').map((line, offset) =>
    `<tr class="${file.lineHits[offset + 1] === undefined ? '' : file.lineHits[offset + 1] > 0 ? 'hit' : 'miss'}"><td>${offset + 1}</td><td>${file.lineHits[offset + 1] ?? ''}</td><td><pre>${escape(line)}</pre></td></tr>`).join('');
  writeFileSync(path.join(root, `coverage/application-${index}.html`), `<!doctype html><meta charset="utf-8">${style}<h1>${escape(file.path)}</h1><a href="application.html">Report</a><table>${source}</table>`);
  return `<tr><td><a href="application-${index}.html">${escape(file.path)}</a></td><td><meter min="0" max="100" value="${ratio(file)}"></meter> ${ratio(file)}% (${file.lines.hit}/${file.lines.total})</td></tr>`;
}).join('');
const lines = files.reduce((sum, file) => ({ hit: sum.hit + file.lines.hit, total: sum.total + file.lines.total }), { hit: 0, total: 0 });
writeFileSync(path.join(root, 'coverage/application-summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(), scope: 'lib/application only; widgets and generated code excluded', lines, branches: 'not collected by Flutter coverage', files }, null, 2));
writeFileSync(path.join(root, 'coverage/application.html'), `<!doctype html><meta charset="utf-8">${style}<h1>Application Integration Coverage</h1><p>Lines ${ratio({ lines })}% (${lines.hit}/${lines.total}). UI widgets and generated bindings excluded.</p><p>Line report only: Flutter branch coverage is not collected. Pure Dart package thresholds are reported separately. See the enclosing gate's Flutter test log for pass/fail; this chart is not device acceptance.</p><table><tr><th>Source</th><th>Line coverage</th></tr>${rows}</table>`);
console.log(`Application lines ${ratio({ lines })}%; ${path.join(root, 'coverage/application.html')}`);
