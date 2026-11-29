import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const json = (path) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));

test('Dart migration map preserves the entire characterized baseline and catalog identity', () => {
  const mapping = json('docs/dart-migration/legacy-test-map.json');
  const baseline = json('docs/native-implementation/evidence/baseline/run.json');
  const manifest = json('docs/testing/manifest.json');
  assert.equal(mapping.count, mapping.cases.length);
  assert.equal(mapping.count, baseline.testCount);
  assert.equal(new Set(mapping.cases.map((item) => item.legacyId)).size, mapping.count);
  assert.deepEqual(mapping.cases.map((item) => item.legacyId).sort(), baseline.cases.map((item) => item.legacyId).sort());
  for (const item of mapping.cases) {
    const old = baseline.cases.find((record) => record.legacyId === item.legacyId);
    const registered = manifest.cases.find((record) => record.id === item.legacyId);
    assert.ok(registered && registered.group === 'legacy', item.legacyId);
    assert.equal(item.baselineTest, old.baselineTest);
    assert.equal(item.sourceSha256, old.sourceSha256);
    assert.ok(item.candidateTest.startsWith(item.legacyId), item.legacyId);
    assert.ok(item.candidateSource.startsWith('packages/tv_core/test/') && item.candidateSource.endsWith('_test.dart'));
    const source = readFileSync(new URL(item.candidateSource, root), 'utf8');
    assert.ok(source.includes(item.candidateTest), item.candidateTest);
    assert.equal(createHash('sha256').update(source).digest('hex'), item.candidateSourceSha256);
  }
});

test('new boundary tests reference registered features without claiming legacy migration or smoke', () => {
  const map = json('docs/dart-migration/boundary-test-map.json');
  const previous = json('docs/native-implementation/boundary-test-map.json');
  const manifest = json('docs/testing/manifest.json');
  const features = new Set(manifest.features.map((item) => item.id));
  const cases = new Set(manifest.cases.map((item) => item.id));
  assert.equal(map.count, map.cases.length);
  assert.equal(new Set(map.cases.map((item) => item.id)).size, map.count);
  for (const item of previous.cases) assert.ok(map.cases.some((next) => next.id === item.id), item.id);
  for (const item of map.cases) {
    assert.ok(features.has(item.featureId), item.id);
    for (const id of [...item.relatedLegacyIds, ...item.relatedMainCaseIds]) assert.ok(cases.has(id), id);
    assert.equal(item.migratedLegacyCase, false);
    assert.equal(item.featureComplete, false);
    assert.equal(item.baseline.result, 'not-run');
    const source = readFileSync(new URL(item.candidateSource, root), 'utf8');
    assert.ok(source.includes(item.candidateTest));
    assert.equal(createHash('sha256').update(source).digest('hex'), item.candidateSourceSha256);
  }
});
