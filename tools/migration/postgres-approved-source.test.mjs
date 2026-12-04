import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { collections } from '../../apps/server/scripts/migration/audit-snapshot.mjs';
import { prepareApprovedSource } from './postgres-approved-source.mjs';
test('batch preparation requires real explicit authority and does not mutate source', () => {
  const s = Object.fromEntries(collections.map(k => [k, []]));
  const options = { expectedSourceSha256: createHash('sha256').update(JSON.stringify(s)).digest('hex'),
    cutoff: Date.parse('2026-01-01T00:00:00Z'), approvedBy: 'test reviewer', reason: 'fixture approval',
    omitAnomalousHistory: true, preserveSameNameActions: true };
  const before = structuredClone(s), r = prepareApprovedSource(s, options);
  assert.equal(r.manifest.audit.eligible, true);
  assert.equal(r.receipt.databaseAccessed, false);
  assert.deepEqual(s, before);
  for (const name of ['approvedBy', 'reason', 'omitAnomalousHistory', 'preserveSameNameActions']) {
    assert.throws(() => prepareApprovedSource(s, { ...options, [name]: undefined }), /AUTHORIZATION/);
  }
});
