import { selectPostgresSource, DELETED_COURSE_HISTORY_POLICY, EXCLUSION_POLICY } from './postgres-selection.mjs';
import { sourceAudit } from './postgres-source-audit.mjs';
import { auditActionVideos } from './postgres-action-audit.mjs';
import { buildManifest } from './postgres-import.mjs';

/** Explicit user-approved batch policy; never waives active sessions or unrelated integrity errors. */
export function prepareApprovedSource(snapshot, { expectedSourceSha256, cutoff, approvedBy, reason,
  omitAnomalousHistory = false, preserveSameNameActions = false }) {
  if (omitAnomalousHistory !== true || preserveSameNameActions !== true ||
    typeof approvedBy !== 'string' || !approvedBy.trim() || typeof reason !== 'string' || !reason.trim()) throw Error('EXPLICIT_BATCH_AUTHORIZATION_REQUIRED');
  const deleted = selectPostgresSource(snapshot, { policy: DELETED_COURSE_HISTORY_POLICY, expectedSourceSha256, cutoff });
  const audit = sourceAudit(deleted.selectedSource, { cutoff, historyPolicy: 'terminal-snapshot-v3' });
  if (audit.historySummary.rejected) throw Error('UNSAFE_HISTORY_CANNOT_BE_OMITTED');
  const exclusions = deleted.receipt.decisions.filter(d => !deleted.receipt.removed.some(r => r.collection === 'playbackSessions' && r.ordinal === d.ordinal));
  // Recompute ordinals after the first selection, never reuse offsets from the original array.
  const base = selectPostgresSource(deleted.selectedSource, { cutoff });
  if (base.receipt.decisions.length !== exclusions.length) throw Error('SELECTION_CLASSIFICATION_DRIFT');
  const second = base.receipt.decisions.length ? selectPostgresSource(deleted.selectedSource, {
    policy: EXCLUSION_POLICY, cutoff, expectedSourceSha256: deleted.receipt.selectedSourceSha256,
    exclusions: base.receipt.decisions.map(({ ordinal, sourceId, sourceRecordSha256 }) => ({ ordinal, sourceId, sourceRecordSha256 }))
  }) : base;
  const selectedSource = second.selectedSource;
  const remaining = sourceAudit(selectedSource, { cutoff, historyPolicy: 'terminal-snapshot-v3' });
  if (Object.keys(remaining.issues).some(k => k !== 'duplicate.actions.packageName')) throw Error('UNRELATED_INTEGRITY_ERRORS');
  const actions = auditActionVideos(selectedSource);
  if (actions.summary.unresolvedVideos) throw Error('UNRESOLVED_ACTION_VIDEO');
  const exceptionManifest = { schemaVersion: 1, purpose: 'offline-rehearsal',
    snapshotSha256: remaining.sourceSha256, cutoff: new Date(cutoff).toISOString(),
    approvals: remaining.reviewItems.map(({ identity }) => ({ ...identity, approvedBy, reason })) };
  const manifest = buildManifest(selectedSource, { cutoff, exceptionManifest, historyPolicy: 'terminal-snapshot-v3' });
  if (!manifest.audit.eligible) throw Error('SELECTED_SOURCE_AUDIT_FAILED');
  return { selectedSource, exceptionManifest, manifest, receipt: { approvedBy, reason,
    originalSourceSha256: expectedSourceSha256, selectedSourceSha256: manifest.sourceSha256,
    deletedDependencies: deleted.receipt, remainingHistory: second.receipt, actions,
    databaseAccessed: false, productionCutover: false } };
}
