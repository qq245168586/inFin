import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { methods, maskJava } from '../../test_support/source-reader.mjs';

const root = new URL('../../', import.meta.url);
const read = path => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const digest = value => createHash('sha256').update(value).digest('hex');
const manifest = () => read('docs/testing/manifest.json');

test('stable catalog: 27 features, 41 main + 18 protocol + 72 legacy', () => {
  const m = manifest();
  const lock = read('test_support/catalog-lock.json');
  assert.equal(m.features.length, 27);
  assert.ok(m.features.some(f => f.id === 'FEAT-TV-I18N'));
  assert.equal(m.cases.length, 131);
  assert.deepEqual(m.features.map(f => f.id).sort(), lock.featureIds.slice().sort());
  for (const [group, count] of [['main', 41], ['protocol', 18], ['legacy', 72]]) {
    const ids = m.cases.filter(c => c.group === group).map(c => c.id).sort();
    assert.equal(ids.length, count);
    assert.deepEqual(ids, lock.groups[group].slice().sort());
  }
  assert.equal(new Set(m.cases.map(c => c.id)).size, 131);
});

test('every case has existing primary feature and paired baseline/candidate/smoke', () => {
  const m = manifest();
  const features = new Set(m.features.map(f => f.id));
  for (const c of m.cases) {
    assert.ok(features.has(c.featureId), c.id);
    assert.ok(c.relatedFeatureIds.every(id => features.has(id) && id !== c.featureId), c.id);
    assert.equal(c.smoke.id, `SMOKE-${c.id}`);
    assert.ok(c.smoke.boundary);
    for (const target of ['baseline', 'candidate']) {
      assert.equal(c.runs[target].caseId, c.id);
      assert.equal(c.runs[target].implementation, target);
      assert.equal(c.runs[target].status, 'not-run');
      assert.equal(c.runs[target].evidence, null);
      assert.equal(c.smoke.runs[target].status, 'not-run');
    }
    assert.ok(['inventory', 'specified-not-run'].includes(c.status));
    assert.ok(c.pendingEvidence.length);
    assert.ok(c.spec.input && c.spec.expected);
    if (c.fixture) {
      const raw = readFileSync(new URL(c.fixture, root), 'utf8');
      assert.equal(c.fixtureSha256, digest(raw), c.id);
      assert.equal(JSON.parse(raw).caseId, c.id);
    }
  }
  for (const f of m.features) {
    assert.ok(f.caseIds.length, f.id);
    assert.deepEqual(f.caseIds, m.cases.filter(c => c.featureId === f.id || c.relatedFeatureIds.includes(f.id)).map(c => c.id));
    assert.equal(f.status, 'inventory');
  }
});

test('72 legacy methods retain source inputs and all assertion expressions', () => {
  const files = new Set();
  for (const c of manifest().cases.filter(c => c.group === 'legacy')) {
    const e = read(c.fixture);
    files.add(e.source.path);
    assert.ok(e.methodSource.includes(e.method + '('), c.id);
    assert.equal(digest(e.methodSource), e.methodSha256);
    assert.ok(e.inputSource.trim(), c.id);
    assert.ok(e.assertions.length + e.implicitAssertions.length > 0, c.id);
    if (!e.assertions.length) assert.equal(e.implicitAssertions[0].kind, 'returns-without-throwing');
    for (const a of e.assertions) {
      assert.match(a.source, /^(?:assert\w*|fail)\s*\(/, c.id);
      assert.ok(e.methodSource.includes(a.source), c.id);
      assert.ok(a.line >= e.source.startLine && a.line <= e.source.endLine);
    }
    const snapshot = read(e.source.snapshot);
    assert.equal(digest(snapshot.content), e.source.fileSha256);
    assert.ok(snapshot.content.includes(e.methodSource));
    const parsed = methods(snapshot.content).find(m => m.method === e.method);
    assert.deepEqual(e.assertions, parsed.assertions);
    assert.equal(e.assertions.length, [...maskJava(e.methodSource).matchAll(/\b(?:assert\w*|fail)\s*\(/g)].length);
    assert.ok(e.dependencies.length, c.id);
    assert.equal(e.executionStatus, 'not-run');
  }
  assert.equal(files.size, 17);
});

test('source inventory includes all annotations and no production configuration snapshot', () => {
  const paths = readdirSync(new URL('test_support/source-snapshots/', root));
  assert.ok(!paths.includes('ServerConfig.java.json'));
  const snapshots = paths.map(p => read('test_support/source-snapshots/' + p));
  const javaTests = snapshots.filter(s => s.path.endsWith('Test.java'));
  assert.equal(javaTests.length, 17);
  assert.equal(javaTests.reduce((n, s) => n + [...maskJava(s.content).matchAll(/@Test\b/g)].length, 0), 72);
  const audit = read('docs/testing/credential-audit.json');
  assert.equal(audit.productionServerConfigCaptured, false);
  for (const s of snapshots) {
    assert.ok(!s.path.endsWith('/ServerConfig.java'));
    assert.equal(digest(s.content), s.sha256);
    assert.equal(audit.files.find(f => f.path === s.path).sourceSha256, s.sha256);
    assert.ok(s.credentialNotice.includes('fictitious'));
    assert.doesNotMatch(s.content, /(?:AKIA|ASIA)[A-Z0-9]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|sk-[A-Za-z0-9]{32,}/);
  }
});

test('critical raw HTTP representations and source excerpts remain internally consistent', () => {
  for (const c of manifest().cases.filter(c => c.status === 'specified-not-run')) {
    const f = read(c.fixture);
    for (const s of f.sources) {
      assert.ok(!s.path.endsWith('/ServerConfig.java'));
      assert.equal(s.fileSha256.length, 64);
      assert.ok(s.excerpts.length);
      for (const e of s.excerpts) assert.equal(digest(e.text), e.sha256);
    }
    for (const v of f.variants) {
      assert.equal(v.expected.counts.http, (v.http ?? []).length);
      for (const h of v.http ?? []) {
        assert.ok(h.request.raw.startsWith(`${h.request.method} ${h.request.target} HTTP/1.1\r\n`));
        assert.equal(h.request.raw.split('\r\n\r\n').slice(1).join('\r\n\r\n'), h.request.bodyText);
        assert.equal(h.response.raw.split('\r\n\r\n').slice(1).join('\r\n\r\n'), h.response.bodyText);
        for (const [k, value] of Object.entries(h.request.headers)) assert.ok(h.request.raw.includes(`${k}: ${value}\r\n`));
        assert.equal(h.request.headers.Host, 'fixture.invalid');
      }
    }
  }
});

test('literal clocks, media retry order and all 13 MQTT methods are specified, not executed', () => {
  const mqtt = read('test_support/fixtures/cases/MQTT-04/fixture.json');
  assert.equal(mqtt.variants.length, 26);
  assert.equal(new Set(mqtt.variants.map(v => JSON.parse(v.mqtt[0].payload).type)).size, 13);
  for (const v of mqtt.variants) {
    assert.equal(v.expected.counts.listenerCallbacks, 1);
    assert.equal(v.expected.counts.playerStart, 0);
  }
  const time = read('test_support/fixtures/cases/TIME-01/fixture.json');
  assert.deepEqual(time.variants.map(v => v.input.identity.screenNumber), [1, 3, 5]);
  for (const v of time.variants) assert.deepEqual(v.expected.samples.map(s => s.playbackElapsedMs), [28100, 28900]);
  const cache = read('test_support/fixtures/cases/CACHE-05/fixture.json');
  assert.deepEqual(cache.variants[0].http.map(h => h.response.status), [429, 503, 200]);
  assert.deepEqual(cache.variants[0].expected.sleepMs, [5000, 2000]);
  const bytes = Buffer.from(read('test_support/fixtures/cases/CACHE-01/fixture.json').variants[0].files[0].contentBase64, 'base64');
  assert.equal(digest(bytes), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('critical wire fixtures have literal oracles, raw HTTP and ordered effects', () => {
  const m = manifest();
  for (const id of ['MQTT-01', 'MQTT-04', 'SESSION-01', 'SESSION-03', 'TIME-01', 'TIME-02', 'CACHE-01', 'CACHE-05', 'HTTP-02']) {
    const c = m.cases.find(c => c.id === id);
    assert.equal(c.status, 'specified-not-run', id);
    const f = read(c.fixture);
    assert.ok(f.sources.length && f.variants.length, id);
    assert.equal(f.oracle, 'authored-literal-specification');
    for (const v of f.variants) {
      assert.ok(v.input && v.expected && Array.isArray(v.expected.orderedEffects), id);
      assert.ok(v.expected.forbiddenEffects.length, id);
      assert.ok(v.expected.counts, id);
      for (const h of v.http ?? []) {
        assert.ok(h.request.raw.startsWith(h.request.method + ' '), id);
        assert.ok(h.response.raw.startsWith('HTTP/1.1 '), id);
        assert.equal(typeof h.response.bodyText, 'string');
      }
    }
  }
});

test('current HTTP oracle preserves legacy fields, wrapper and alias', () => {
  const f = read('test_support/fixtures/cases/HTTP-02/fixture.json');
  assert.ok(f.variants.length >= 2);
  for (const v of f.variants) {
    const session = (JSON.parse(v.http[0].response.bodyText).data ?? JSON.parse(v.http[0].response.bodyText)).session;
    assert.equal(session.serverStartAtMs, 70000);
    assert.equal(session.pausedAccumulatedMs, 2000);
    assert.equal(v.expected.dto.session.serverStartAtMs, 70000);
    assert.equal(v.expected.counts.playerStart, 0);
  }
});
