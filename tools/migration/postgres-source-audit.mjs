import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { buildManifest } from './postgres-import.mjs';
import { historyEvidence, loadBackupEvidence, versionFingerprint, key } from '../../apps/server/scripts/migration/audit-snapshot.mjs';
import { classifyPlaybackHistory } from './postgres-history-policy.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
/** Review candidates only. Never constructs an approval or accesses a database. */
export function sourceAudit(snapshot, { cutoff = Date.now(), evidence = new Set(), historyPolicy = 'terminal-snapshot-v1' } = {}) {
  const manifest = buildManifest(snapshot, { cutoff });
  const reviewItems = [];
  for (const collection of ['actions','actionTypes','lessonTypes']) {
    const groups = new Map();
    for (const row of snapshot[collection]) {
      let nameKey = String(row?.name ?? '').trim().toLowerCase();
      if (collection !== 'actions') nameKey = nameKey.replace(/(?:\s*\.(?:mp4|mov|m4v|webm|avi|mkv|mpeg|mpg|wmv))+$/i, '').trim();
      for (const packageId of Array.isArray(row?.coursePackageIds) ? row.coursePackageIds : []) {
        const group = JSON.stringify([key(packageId), nameKey]);
        if (!groups.has(group)) groups.set(group, { kind: `duplicate.${collection}.packageName`, packageId, nameKey, sourceIds: [] });
        groups.get(group).sourceIds.push(row.id);
      }
    }
    for (const identity of groups.values()) if (identity.sourceIds.length > 1) reviewItems.push({ identity, occurrences: identity.sourceIds.length - 1,
      status: 'review-required', requiredReview: 'Confirm preservation of all original IDs and legacy same-package name behavior; do not deduplicate.' });
  }
  const courseIds = new Set(snapshot.courses.map(row => key(row?.id)));
  for (const row of snapshot.schedules) if (!courseIds.has(key(row?.courseId))) {
    const fingerprint = versionFingerprint(row?.courseId, row?.courseName, row?.version);
    reviewItems.push({ identity: { kind: 'orphan.schedules.courseId', sourceId: row?.id }, referencedCourseId: row?.courseId,
      fingerprint, historicalEvidenceMatched: !!fingerprint && evidence.has(fingerprint),
      pastAtCutoff: Date.parse(row?.beginTime) < cutoff, status: 'review-required',
      requiredReview: 'Review exact archived course ID/name/version and past schedule; preserve reference without inventing a live course.' });
  }
  const namespaces = new Set(snapshot.venues.map(row => String(row?.accountNamespace ?? '').trim().toLowerCase()));
  const schedules = new Set(snapshot.schedules.map(row => key(row?.id)));
  for (const row of snapshot.playbackSessions) for (const field of ['accountNamespace','scheduleId','courseId']) {
    const value = field === 'accountNamespace' ? String(row?.[field] ?? '').trim().toLowerCase() : key(row?.[field]);
    const target = field === 'accountNamespace' ? namespaces : field === 'scheduleId' ? schedules : courseIds;
    if (value && !target.has(value)) reviewItems.push({ identity: { kind: `orphan.playbackSessions.${field}`, sourceId: row?.id },
      status: 'review-required', terminalState: ['ENDED','TERMINATED'].includes(row?.state),
      requiredReview: 'Verify past terminal timestamp and lossless historical preservation; active/malformed orphans remain blocked.' });
  }
  const decisions = classifyPlaybackHistory(snapshot, cutoff, historyPolicy);
  for (const decision of decisions) {
    if (decision.mismatchIdentity) reviewItems.push({ identity: decision.mismatchIdentity, status: 'review-required',
      terminalPreservationEligible: decision.eligible, rejectionReasons: decision.rejectionReasons,
      ...(decision.temporalEvidence ? { temporalEvidence: decision.temporalEvidence } : {}),
      requiredReview: 'Approve exact original snapshot and both course IDs for isolated history only; never rewrite either reference.' });
    for (const item of reviewItems) if (item.identity.kind.startsWith('orphan.playbackSessions.') && item.identity.sourceId === decision.sourceId) {
      item.terminalPreservationEligible = decision.eligible; item.rejectionReasons = decision.rejectionReasons;
      item.sourceRecordSha256 = decision.sourceRecordSha256;
      if (decision.temporalEvidence) item.temporalEvidence = decision.temporalEvidence;
    }
  }
  const rejectionReasons = {};
  for (const decision of decisions) for (const reason of decision.rejectionReasons) rejectionReasons[reason] = (rejectionReasons[reason] || 0) + 1;
  const range = values => values.length ? values.reduce((r,v) => ({ min: Math.min(r.min,v), max: Math.max(r.max,v) }), { min: Infinity, max: -Infinity }) : null;
  const historySummary = { policy: historyPolicy, candidates: decisions.length, eligible: decisions.filter(d => d.eligible).length,
    rejected: decisions.filter(d => !d.eligible).length, rejectionReasons,
    countdownCancellations: decisions.filter(d => d.temporalEvidence?.cancelledCountdown).length,
    separateClockSamples: decisions.filter(d => d.temporalEvidence?.separateClockSamples).length,
    automaticEndFollowups: decisions.filter(d => d.temporalEvidence?.automaticEndFollowup).length,
    terminalSampleDeltaMs: range(decisions.map(d => d.temporalEvidence?.terminalSampleDeltaMs).filter(Number.isSafeInteger)),
    startAfterTerminalMs: range(decisions.map(d => d.temporalEvidence?.startAfterTerminalMs).filter(Number.isSafeInteger)) };
  return { schemaVersion: 1, backend: 'postgresql', mode: 'read-only-source-audit', sourceSha256: manifest.sourceSha256,
    sourceHashEncoding: manifest.sourceHashEncoding, cutoff, reviewPolicy: historyPolicy, counts: Object.fromEntries(Object.entries(snapshot).map(([k,v]) => [k,v.length])),
    issues: manifest.audit.issues, reviewItems, historySummary, evidenceFingerprints: evidence.size,
    importEligibleWithoutExceptions: manifest.audit.eligible, productionEligible: false,
    approvalsGenerated: false, databaseAccessed: false, warning: 'Candidates are not approvals. The original importer independently validates exact human exceptionManifest and evidence; all other issues still block.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw new Error('USAGE_INPUT_REPORT');
    const input = JSON.parse(await readFile(process.argv[2], 'utf8'));
    const bytes = await readFile(input.snapshotPath), snapshot = JSON.parse(bytes.toString('utf8'));
    let evidence = new Set();
    if (input.historicalCoursesPath) historyEvidence(JSON.parse(await readFile(input.historicalCoursesPath, 'utf8')), evidence);
    if (input.backupDirectory) for (const item of await loadBackupEvidence(input.backupDirectory)) evidence.add(item);
    const report = { ...sourceAudit(snapshot, { cutoff: input.cutoff, evidence, historyPolicy: input.historyPolicy }), rawSnapshotSha256: sha(bytes) };
    await writeFile(process.argv[3], JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ mode: report.mode, issues: report.issues, reviewItems: report.reviewItems.length,
      historySummary: report.historySummary, approvalsGenerated: false, databaseAccessed: false }));
    process.exitCode = report.importEligibleWithoutExceptions ? 0 : 1;
  } catch { console.error('Source audit failed. No database access or approval generation; check explicit input and new report path.'); process.exitCode = 2; }
}
