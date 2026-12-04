import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { collections } from '../../apps/server/scripts/migration/audit-snapshot.mjs';
import { auditSelectedSource } from './postgres-selected-audit.mjs';
test('combined audit uses the selected in-memory source and never claims database execution', () => {
  const source = Object.fromEntries(collections.map(k => [k, []]));
  const options = { cutoff: Date.parse('2026-01-01T00:00:00Z'),
    expectedSourceSha256: createHash('sha256').update(JSON.stringify(source)).digest('hex') };
  const report = auditSelectedSource(source, options);
  assert.equal(report.selection.removed.length, 0);
  assert.equal(report.remaining.sourceSha256, report.selection.selectedSourceSha256);
  assert.equal(report.remaining.databaseAccessed, false);
  assert.equal(report.actions.recordsMerged, 0);
  assert.throws(() => auditSelectedSource(source, { ...options, expectedSourceSha256: 'bad' }), /SOURCE_HASH/);
});
