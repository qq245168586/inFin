import test from 'node:test';
import assert from 'node:assert/strict';
import { auditActionVideos } from './postgres-action-audit.mjs';
const a = 'a'.repeat(64), b = 'b'.repeat(64);
const action = (id, checksum, extra = {}) => ({ id, name: 'Row', coursePackageIds: [1], media: { id, checksum }, ...extra });
test('different videos with same name remain distinct and source is unchanged', () => {
  const source = { actions: [action(1, a), action(2, b)], media: [] }, before = structuredClone(source);
  const r = auditActionVideos(source);
  assert.equal(r.summary.differentVideos, 1);
  assert.equal(r.recordsMerged, 0);
  assert.deepEqual(source, before);
});
test('same bytes at different media IDs are candidates only, never automatic merges', () => {
  const r = auditActionVideos({ actions: [action(1, a), action(2, a)], media: [] });
  assert.equal(r.summary.sameVideoCandidates, 1);
  assert.deepEqual(r.groups[0].actions.map(a => a.id), [1, 2]);
});
test('different packages and repeated package membership never create false duplicates', () => {
  const r = auditActionVideos({ actions: [action(1, a, { coursePackageIds: [1, 1] }), action(2, a, { coursePackageIds: [2] })], media: [] });
  assert.equal(r.summary.duplicateGroups, 0);
});
test('missing fingerprints and conflicting metadata stay unresolved', () => {
  for (const media of [[], [{ id: 1, checksum: b }]]) {
    const r = auditActionVideos({ actions: [action(1, a), action(2, null)], media });
    assert.equal(r.summary.unresolvedVideos, 1);
  }
});
test('registry fingerprints resolve embedded references without coercing numeric IDs', () => {
  const r = auditActionVideos({ actions: [action(1, null), action(2, a)], media: [{ id: 1, checksum: a }, { id: '1', checksum: b }] });
  assert.equal(r.summary.sameVideoCandidates, 1);
  assert.throws(() => auditActionVideos({ actions: [], media: [{ id: 1 }, { id: 1 }] }), /AMBIGUOUS/);
});
