import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { methods, maskJava, closing } from './source-reader.mjs';
import { buildCriticalFixtures } from './critical-fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const legacy = process.argv[2];
if (!legacy) throw Error('Explicit read-only legacy checkout argument required (import only, not runtime dependency)');
const sha = value => createHash('sha256').update(value).digest('hex');
const read = path => readFileSync(resolve(legacy, path), 'utf8');
const write = (path, data) => {
  if (!/^(docs\/testing|test_support|tests\/acceptance)\//.test(path) || path.includes('..')) throw Error('Outside owned write set');
  const text = JSON.stringify(data, null, 2) + '\n';
  mkdirSync(dirname(resolve(root, path)), { recursive: true });
  writeFileSync(resolve(root, path), text);
  return sha(text);
};
const mainPath = 'docs/requirements/REQ-20261119-tv-flutter-native-rebuild.md';
const catalogPath = 'docs/requirements/REQ-20261119-tv-flutter-contract-feature-catalog.md';
const main = read(mainPath), catalog = read(catalogPath);
const commit = execFileSync('git', ['-C', legacy, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const sourceRoot = 'apps/tv-android/app/src/test/java/com/infini/tv/';
const walk = path => readdirSync(resolve(legacy, path), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path + e.name + '/') : [path + e.name]);
const sourceFiles = walk(sourceRoot).filter(p => p.endsWith('.java'));
const snapshotPath = path => `test_support/source-snapshots/${basename(path)}.json`;
const fictitiousCredentials = ['secret', 'hidden', 'bearerValue', 'private', 'pairSecret', 'user:pw', 'credential', 'CREDENTIAL', 'token', 'TOKEN', 'pair', 'PAIR'];
const credentialScan = [];
for (const path of [mainPath, catalogPath, ...sourceFiles]) {
  const content = read(path);
  if (/(?:AKIA|ASIA)[A-Z0-9]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|sk-[A-Za-z0-9]{32,}/.test(content)) throw Error(`Potential real credential in ${path}; stop import`);
  const matches = content.split('\n').flatMap((line, i) => /secret|password|token|credential|bearer/i.test(line) ? [{ line: i + 1, source: line }] : []);
  credentialScan.push({ path, sourceSha256: sha(content), matches, classification: path.endsWith('.java') ? 'reviewed-test-only-fictitious-values-and-field-names' : 'requirements-text-no-credential-values' });
  write(snapshotPath(path), { path, commit, sha256: sha(content), content, role: 'read-only evidence; never imported as production code', credentialNotice: 'Test credential strings are deliberately fictitious redaction/normalization inputs, not usable account secrets. No production ServerConfig.java is captured.' });
}
write('docs/testing/credential-audit.json', { scope: 'imported test/helper/requirements snapshots only; not a universal secret detector', productionServerConfigCaptured: false, fictitiousCredentials, dummysecret: { present: sourceFiles.some(p => read(p).includes('dummysecret')), classification: 'if introduced, requires explicit fictional-test-only review before import' }, files: credentialScan });
const rows = text => text.split('\n').filter(l => l.startsWith('| ')).map(l => l.split('|').slice(1, -1).map(c => c.trim()));
const features = rows(catalog).filter(r => /^FEAT-TV-[A-Z0-9]+$/.test(r[0])).map(r => ({ id: r[0], description: r[1], evidencePlan: r[2], status: 'inventory', caseIds: [] }));
if (features.length !== 27 || !features.some(f => f.id === 'FEAT-TV-I18N')) throw Error('Expected exactly 27 features including I18N');
const primary = { SESSION: 'SESSION', TIME: 'CLOCK', COURSE: 'TIMELINE', CACHE: 'CACHE', PLAYER: 'PLAYER', BRIDGE: 'BRIDGE', LIFE: 'NAV', LOG: 'DIAGNOSTICS', UPDATE: 'UPDATE', ID: 'ISOLATION', UI: 'I18N', PERF: 'PERFORMANCE', DEFINE: 'DEFINE', MQTT: 'MQTT', HTTP: 'HTTP' };
const overrides = { 'COURSE-01': 'SCREEN', 'COURSE-02': 'LAYOUT', 'COURSE-03': 'SWITCH', 'COURSE-07': 'PROGRESS', 'LIFE-03': 'SYSTEM' };
const related = {
  'MQTT-04': ['PAIRING', 'BINDING', 'PLAN', 'UPDATE', 'SESSION'], 'MQTT-05': ['BINDING', 'ISOLATION'], 'MQTT-06': ['PAIRING'],
  'MQTT-02': ['BINDING'], 'MQTT-07': ['HEARTBEAT', 'BRIDGE'], 'SESSION-05': ['HEARTBEAT'], 'SESSION-08': ['BINDING'],
  'HTTP-01': ['SCHEDULE'], 'HTTP-02': ['SESSION', 'HEARTBEAT', 'SCHEDULE'], 'PLAYER-01': ['WATERFALL'], 'PLAYER-02': ['WATERFALL', 'SYSTEM'],
  'BRIDGE-04': ['SETTINGS'], 'UI-01': ['PAIRING', 'SCHEDULE', 'PLAN', 'LAYOUT', 'NAV', 'SETTINGS'], 'ID-01': ['BINDING'],
  'UPDATE-01': ['ISOLATION'], 'TIME-04': ['PROGRESS']
};
const boundary = id => /^(UI|LIFE|PERF|ID|UPDATE)-/.test(id) ? 'paired-isolated-test-device' : id.startsWith('MQTT-') || id.startsWith('LEG-MQTT') ? 'isolated-broker-real-SDK-recording-playback-port' : /^(HTTP|CACHE|SESSION|TIME)-/.test(id) ? 'real-native-adapter-local-HTTP-fake-clock-files-player' : id.startsWith('BRIDGE-') ? 'real-Pigeon-bridge-on-test-device' : 'assembled-native-or-define-component';
const run = (id, target) => ({ caseId: id, implementation: target, status: 'not-run', evidence: null });
function makeCase(id, group, feature, input, expected, source) {
  return { id, group, featureId: `FEAT-TV-${feature}`, relatedFeatureIds: (related[id] ?? []).map(f => `FEAT-TV-${f}`), status: 'inventory', source,
    spec: { input, expected }, fixture: null, fixtureSha256: null,
    runs: { baseline: run(id, 'baseline'), candidate: run(id, 'candidate') },
    comparison: { sameFixtureRequired: true, normalizedFields: [], result: 'not-run', approvedDeviations: [] },
    smoke: { id: `SMOKE-${id}`, caseId: id, boundary: boundary(id), steps: ['Configure isolated boundary and reset external fakes', 'Deliver the exact case inputs to baseline, then candidate', 'Record outputs and ordered effects; compare every assertion'], runs: { baseline: run(id, 'baseline'), candidate: run(id, 'candidate') } },
    tdd: { kind: group === 'legacy' ? 'characterization-inventory' : 'planned-behavior', fixtureHash: null, baselineCommit: commit, candidateCommit: null, redReason: null, redEvidence: null, greenEvidence: null, refactorEvidence: null, reviewer: null },
    pendingEvidence: ['Baseline execution and APK/source adapter identity', 'Candidate implementation and behavior Red/Green', 'Paired smoke output and reviewer sign-off'] };
}
const cases = [];
for (const [text, group, source] of [[main, 'main', mainPath], [catalog, 'protocol', catalogPath]]) {
  for (const r of rows(text)) {
    const match = r[0].match(/^([A-Z]+-\d{2})(?: P[01])?$/);
    if (!match) continue;
    const id = match[1];
    cases.push(makeCase(id, group, overrides[id] ?? primary[id.split('-')[0]], r[1], r[2], { path: source, snapshot: snapshotPath(source) }));
  }
}
const catalogMethods = [];
for (const section of catalog.split(/^### H\.\d+ /m).slice(1)) {
  const className = section.split('\n')[0].trim();
  const feature = section.match(/主 Feature: `FEAT-TV-([A-Z]+)`/)[1];
  for (const r of rows(section).filter(r => r[0].startsWith('LEG-'))) catalogMethods.push({ id: r[0], method: r[1].replaceAll('`', ''), className, feature });
}
let scanned = 0;
for (const path of sourceFiles.filter(p => p.endsWith('Test.java'))) {
  const content = read(path);
  for (const m of methods(content)) {
    scanned++;
    const entry = catalogMethods.find(e => e.className + '.java' === basename(path) && e.method === m.method);
    if (!entry) throw Error(`Unmapped @Test: ${path}#${m.method}`);
    const source = { path, snapshot: snapshotPath(path), startLine: m.startLine, endLine: m.endLine, fileSha256: sha(content), commit };
    const c = makeCase(entry.id, 'legacy', entry.feature, 'Exact Java construction, calls and fake setup in inputSource; helper snapshots included', 'All original assertion expressions and implicit no-throw contract retained', source);
    const dependencies = [{ kind: 'same-class-fields-helpers-and-listeners', snapshot: snapshotPath(path) }];
    if (m.methodSource.includes('CourseScriptFixtures')) dependencies.push({ kind: 'course-input-builders', snapshot: snapshotPath(sourceRoot + 'testutil/CourseScriptFixtures.java') });
    const constantRefs = [...new Set(m.methodSource.match(/\b[A-Z][A-Za-z0-9_]*\.[A-Z][A-Z_]{2,}\b/g) ?? [])];
    const evidence = { caseId: entry.id, method: m.method, source, methodSource: m.methodSource, methodSha256: sha(m.methodSource),
      inputSource: m.methodSource, inputRepresentation: 'lossless-java-method-with-helper-snapshots; not a claim of portable executable JSON input',
      assertions: m.assertions, implicitAssertions: m.assertions.length ? [] : [{ kind: 'returns-without-throwing', source: m.methodSource }],
      dependencies, productionConstantReferences: constantRefs, independentOracleStatus: constantRefs.length ? 'needs-literal-oracle-review; original constants are evidence only' : 'literal-source-assertions-captured; adapter-pending', executionStatus: 'not-run' };
    c.fixture = `test_support/fixtures/cases/${c.id}/baseline.json`;
    c.fixtureSha256 = write(c.fixture, evidence);
    c.tdd.fixtureHash = c.fixtureSha256;
    c.pendingEvidence.push('Translate source inputs/assertions to native paired adapter; preserve helper assertions and loops');
    if (constantRefs.length) c.pendingEvidence.push('Replace production-constant-dependent expected with independently approved literals');
    cases.push(c);
  }
}
if (scanned !== 72 || catalogMethods.length !== 72) throw Error(`Legacy inventory drift: ${scanned}/${catalogMethods.length}`);
for (const f of buildCriticalFixtures()) {
  for (const s of f.sources) {
    if (s.path.endsWith('/ServerConfig.java')) throw Error('Production ServerConfig snapshot forbidden');
    const content = read(s.path);
    s.commit = commit;
    s.fileSha256 = sha(content);
    s.excerpts = s.symbols.map(symbol => {
      const name = symbol.split('.').at(-1);
      const pattern = new RegExp(`(?:public|protected|private|static|final|\\s)+[\\w<>?, \\[\\]]+\\s+${name}\\s*\\([^;{}]*\\)\\s*(?:throws[^{};]+)?\\{`, 'g');
      const match = [...maskJava(content).matchAll(pattern)][0];
      if (!match) throw Error(`Missing source symbol ${s.path}#${name}`);
      const start = match.index;
      const end = closing(content, start + match[0].lastIndexOf('{'), '{', '}') + 1;
      return { symbol, startLine: content.slice(0, start).split('\n').length, endLine: content.slice(0, end).split('\n').length, text: content.slice(start, end), sha256: sha(content.slice(start, end)) };
    });
  }
  const c = cases.find(c => c.id === f.caseId);
  c.fixture = `test_support/fixtures/cases/${c.id}/fixture.json`;
  c.fixtureSha256 = write(c.fixture, f);
  c.tdd.fixtureHash = c.fixtureSha256;
  c.status = 'specified-not-run';
  c.pendingEvidence.push(...(f.pendingEvidence ?? []));
}
for (const f of features) f.caseIds = cases.filter(c => c.featureId === f.id || c.relatedFeatureIds.includes(f.id)).map(c => c.id);
for (const c of cases) {
  for (const target of ['baseline', 'candidate']) {
    c.runs[target].inputRef = c.fixture ?? `docs/testing/manifest.json#cases/${c.id}/spec/input`;
    c.runs[target].expectedRef = c.fixture ?? `docs/testing/manifest.json#cases/${c.id}/spec/expected`;
    c.runs[target].fixtureSha256 = c.fixtureSha256;
    c.runs[target].adapterStatus = 'not-implemented-in-this-delivery';
    c.runs[target].entryPoint = target === 'baseline' && c.group === 'legacy' ? `${c.source.path}#${catalogMethods.find(e => e.id === c.id).method}` : `planned-paired-adapter:${c.id}`;
    c.smoke.runs[target].inputRef = c.runs[target].inputRef;
    c.smoke.runs[target].fixtureSha256 = c.fixtureSha256;
  }
}
write('test_support/catalog-lock.json', { sourceCommit: commit, featureIds: features.map(f => f.id), groups: Object.fromEntries(['main', 'protocol', 'legacy'].map(g => [g, cases.filter(c => c.group === g).map(c => c.id)])) });
write('docs/testing/manifest.json', { schemaVersion: 1, sourceCommit: commit, sourceFilesAreWorkingTreeSnapshots: true, runtimeDependencyOnLegacyCheckout: false, resultScope: 'documentation integrity only; no application behavior executed', features, cases });
console.log(JSON.stringify({ features: features.length, main: cases.filter(c => c.group === 'main').length, protocol: cases.filter(c => c.group === 'protocol').length, legacy: scanned, specified: cases.filter(c => c.status === 'specified-not-run').length }));
