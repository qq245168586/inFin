import assert from 'node:assert/strict';
import test from 'node:test';
import { caseProgress } from '../../scripts/case-progress.mjs';

const manifest = { cases: [{ id: 'LEG-A-001', group: 'legacy' }, { id: 'SESSION-01', group: 'main' }] };
const mappings = { cases: [{ legacyId: 'LEG-A-001', baselineTest: 'old.A#works', candidateTest: 'LEG-A-001 works' }] };
const baseline = { cases: [{ legacyId: 'LEG-A-001', baselineTest: 'old.A#works', result: 'passed' }] };
const candidate = { cases: [{ name: 'LEG-A-001 works', result: 'SUCCESS' }] };

test('case progress counts actual paired units, not inventory or smoke', () => {
  const result = caseProgress(manifest, mappings, baseline, candidate);
  assert.equal(result.total, 2);
  assert.equal(result.pairedUnitPassed, 1);
  assert.equal(result.rows[0].baseline, 'passed');
  assert.equal(result.rows[0].candidate, 'passed');
  assert.equal(result.rows[0].smoke, 'not-run');
  assert.equal(result.rows[1].candidate, 'not-run');
});

test('missing, mismatched, failed or skipped native execution cannot count as migrated', () => {
  assert.equal(caseProgress(manifest, mappings, baseline, null).pairedUnitPassed, 0);
  assert.equal(caseProgress(manifest, mappings, null, candidate).pairedUnitPassed, 0);
  for (const result of ['FAILURE', 'SKIPPED', 'unexpected']) {
    assert.equal(caseProgress(manifest, mappings, baseline,
      { cases: [{ ...candidate.cases[0], result }] }).pairedUnitPassed, 0);
  }
  assert.equal(caseProgress(manifest, mappings, baseline,
    { cases: [{ ...candidate.cases[0], name: 'different' }] }).pairedUnitPassed, 0);
});

test('ambiguous mappings and missing catalog IDs fail closed', () => {
  assert.throws(() => caseProgress(manifest, { cases: [...mappings.cases, ...mappings.cases] }, baseline, candidate), /Duplicate/);
  assert.throws(() => caseProgress(manifest, { cases: [{ ...mappings.cases[0], legacyId: 'LEG-MISSING' }] }, baseline, candidate), /Unknown/);
  assert.throws(() => caseProgress(manifest, mappings, baseline, { cases: [...candidate.cases, ...candidate.cases] }), /Duplicate/);
  assert.throws(() => caseProgress(manifest, { cases: [...mappings.cases,
    { ...mappings.cases[0], legacyId: 'SESSION-01', baselineTest: 'old.B#works' }] }, baseline, candidate), /Duplicate/);
});
