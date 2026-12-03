import { createHash } from 'node:crypto';
import { assessRehearsal, key } from '../../apps/server/scripts/migration/audit-snapshot.mjs';

export const TERMINAL_HISTORY_POLICY = 'terminal-snapshot-v1';
export const TERMINAL_HISTORY_POLICY_V2 = 'terminal-snapshot-v2';
export const TERMINAL_HISTORY_POLICY_V3 = 'terminal-snapshot-v3';
const policies = new Set([TERMINAL_HISTORY_POLICY, TERMINAL_HISTORY_POLICY_V2, TERMINAL_HISTORY_POLICY_V3]);
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const mismatch = 'mismatch.playbackSessions.courseId';
const ns = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
export function strictHistoryTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  const local = new Date(value.slice(0,19) + 'Z');
  return Number.isFinite(local.getTime()) && local.toISOString().slice(0,19) === value.slice(0,19) ? Date.parse(value) : NaN;
}
export function terminalHistoryTime(row) {
  const value = row[row.state === 'ENDED' ? 'endedAtMs' : 'terminatedAtMs'];
  return value === undefined || value === null || value === 0 ? strictHistoryTime(row.endTime) : value;
}
function automaticEndFollowupEvidence(row, end, isoEnd, isoUpdate, cutoff) {
  const logs = row.commandLog;
  if (row.state !== 'ENDED' || row.endedAtMs !== end || row.version !== 3 ||
    row.pausedAtMs !== 0 || row.pausedAccumulatedMs !== 0 || !Array.isArray(logs) || logs.length !== 3) return null;
  const actions = ['preview', 'start'], states = ['PREVIEW', 'RUNNING', 'ENDED'];
  if (logs.some((entry, index) => !entry || typeof entry.commandId !== 'string' || !entry.commandId.trim() ||
    entry.commandId !== entry.commandId.trim() || entry.state !== states[index] ||
    entry.version !== index + 1 || entry.resultVersion !== index + 1 ||
    (index < 2 ? entry.action !== actions[index] : !['end', 'terminate'].includes(entry.action))) ||
    new Set(logs.map(entry => entry.commandId)).size !== 3 || row.lastCommandId !== logs[2].commandId) return null;
  const times = logs.map(entry => strictHistoryTime(entry.createdAt));
  const start = row.serverStartAtMs, delay = row.startDelayMs, issuedAt = start - delay;
  const expected = row.expectedDurationMs;
  if (expected !== undefined && expected !== null && (!Number.isSafeInteger(expected) || expected < 0)) return null;
  const duration = expected > 0 ? expected : typeof row.duration === 'number' ? row.duration * 60000 : NaN;
  if (!Number.isSafeInteger(duration) || duration <= 0 || !Number.isSafeInteger(delay) || delay < 4000 || delay > 30000 ||
    ![row.createdAtMs, start, end, isoEnd, row.updatedAtMs, isoUpdate, ...times].every(value => Number.isSafeInteger(value) && value > 0) ||
    !(row.createdAtMs <= times[0] && times[0] <= issuedAt && issuedAt <= times[1] && times[1] <= start &&
      start <= end && end < isoEnd && isoEnd <= row.updatedAtMs && row.updatedAtMs <= times[2] && times[2] <= isoUpdate && isoUpdate < cutoff) ||
    end - start < duration) return null;
  // Automatic materialization increments version without a log. A later terminal
  // command logs that unchanged version before sampling updateTime, preserving end.
  return { automaticEndFollowup: true, elapsedAtEndMs: end - start, expectedDurationMs: duration,
    postTerminalUpdateDeltaMs: row.updatedAtMs - end, terminalSampleUpperBoundMs: row.updatedAtMs,
    logEvidenceSha256: sha(logs) };
}
export function classifyPlaybackHistory(snapshot, cutoff, policy = TERMINAL_HISTORY_POLICY) {
  if (!policies.has(policy)) throw new Error('UNKNOWN_HISTORY_POLICY');
  const writerClocks = policy === TERMINAL_HISTORY_POLICY_V2 || policy === TERMINAL_HISTORY_POLICY_V3;
  const courses = new Set(snapshot.courses.map(r => key(r?.id))), schedules = new Map(snapshot.schedules.map(r => [key(r?.id),r]));
  const namespaces = new Set(snapshot.venues.map(r => ns(r?.accountNamespace)));
  return snapshot.playbackSessions.flatMap((row, ordinal) => {
    if (!row || typeof row !== 'object') return [];
    const anomalies = [], schedule = schedules.get(key(row.scheduleId));
    if (ns(row.accountNamespace) && !namespaces.has(ns(row.accountNamespace))) anomalies.push('orphan.playbackSessions.accountNamespace');
    if (key(row.scheduleId) && !schedule) anomalies.push('orphan.playbackSessions.scheduleId');
    if (key(row.courseId) && !courses.has(key(row.courseId))) anomalies.push('orphan.playbackSessions.courseId');
    if (schedule && key(schedule.courseId) !== key(row.courseId)) anomalies.push(mismatch);
    if (!anomalies.length) return [];
    const reasons = [], end = terminalHistoryTime(row), temporalEvidence = {};
    if (!['ENDED','TERMINATED'].includes(row.state)) reasons.push('NOT_TERMINAL');
    if (!Number.isSafeInteger(cutoff) || cutoff <= 0 || cutoff > Date.now() || !Number.isSafeInteger(end) || end <= 0 || end >= cutoff) reasons.push('INVALID_OR_NONPAST_END');
    if (!key(row.id)) reasons.push('INVALID_SOURCE_ID');
    if (snapshot.venues.some(v => key(v?.currentSessionId) && key(v.currentSessionId) === key(row.id))) reasons.push('CURRENT_SESSION_REFERENCED');
    const other = row[row.state === 'ENDED' ? 'terminatedAtMs' : 'endedAtMs'];
    if (other !== undefined && other !== null && other !== 0) reasons.push('CONTRADICTORY_TERMINAL_TIME');
    if (row.endTime !== undefined && row.endTime !== null && row.endTime !== '') {
      const isoEnd = strictHistoryTime(row.endTime), isoUpdate = strictHistoryTime(row.updateTime);
      // Legacy command/materialization: Date.now() -> endTime=nowIso() -> updateTime=nowIso().
      // Bound by that record's next persisted sample, not an invented global grace period.
      const separateSamples = writerClocks && Number.isSafeInteger(end) && Number.isSafeInteger(isoEnd) &&
        isoEnd > end && row.updatedAtMs === end && Number.isSafeInteger(isoUpdate) && isoEnd <= isoUpdate && isoUpdate < cutoff;
      const followup = policy === TERMINAL_HISTORY_POLICY_V3 && isoEnd !== end && !separateSamples
        ? automaticEndFollowupEvidence(row, end, isoEnd, isoUpdate, cutoff) : null;
      if (isoEnd !== end && !separateSamples && !followup) reasons.push('END_TIME_CONFLICT');
      if (writerClocks && Number.isSafeInteger(isoEnd) && Number.isSafeInteger(end)) temporalEvidence.terminalSampleDeltaMs = isoEnd - end;
      if (separateSamples) Object.assign(temporalEvidence, { separateClockSamples: true, terminalSampleUpperBoundMs: isoUpdate });
      if (followup) Object.assign(temporalEvidence, followup);
    }
    for (const field of ['createdAtMs']) if (row[field] !== undefined && row[field] !== null && row[field] !== 0 &&
      (!Number.isSafeInteger(row[field]) || row[field] < 0 || row[field] > end)) reasons.push('INVALID_' + field.toUpperCase());
    const start = row.serverStartAtMs;
    if (start !== undefined && start !== null && start !== 0) {
      const delay = row.startDelayMs, issuedAt = start - delay;
      // start writes a future deadline with clamp(4000,30000,requested+1000).
      const cancelledCountdown = writerClocks && row.state === 'TERMINATED' && Number.isSafeInteger(start) && start > end &&
        Number.isSafeInteger(delay) && delay >= 4000 && delay <= 30000 && start - end <= delay &&
        Number.isSafeInteger(row.createdAtMs) && row.createdAtMs > 0 && issuedAt >= row.createdAtMs && issuedAt <= end;
      if (!Number.isSafeInteger(start) || start < 0 || start > end && !cancelledCountdown) reasons.push('INVALID_SERVERSTARTATMS');
      if (cancelledCountdown) Object.assign(temporalEvidence, { cancelledCountdown: true, startAfterTerminalMs: start - end,
        recordedStartDelayMs: delay, inferredStartCommandAtMs: issuedAt });
    }
    if (row.createTime && !(strictHistoryTime(row.createTime) <= end)) reasons.push('INVALID_CREATE_TIME');
    if (row.updatedAtMs !== undefined && row.updatedAtMs !== null && row.updatedAtMs !== 0 &&
      (!Number.isSafeInteger(row.updatedAtMs) || row.updatedAtMs < end || row.updatedAtMs >= cutoff)) reasons.push('INVALID_UPDATE_TIME');
    const identity = anomalies.includes(mismatch) ? { kind: mismatch, sourceId: row.id, sourceRecordSha256: sha(row),
      sessionCourseId: row.courseId, scheduleId: row.scheduleId, scheduleCourseId: schedule.courseId } : null;
    return [{ ordinal, sourceId: row.id, sourceRecordSha256: sha(row), anomalies, terminalAtMs: Number.isSafeInteger(end) ? end : null,
      eligible: reasons.length === 0, rejectionReasons: reasons, mismatchIdentity: identity, ...(writerClocks ? { temporalEvidence } : {}) }];
  });
}
function approvedIdentity(approval, identity) {
  return approval && typeof approval === 'object' && Object.keys(approval).length === Object.keys(identity).length + 2 &&
    typeof approval.approvedBy === 'string' && !!approval.approvedBy.trim() && typeof approval.reason === 'string' && !!approval.reason.trim() &&
    Object.entries(identity).every(([k,v]) => Object.hasOwn(approval,k) && JSON.stringify(approval[k]) === JSON.stringify(v));
}

/** Routes explicit human approvals to validators; never creates or signs approvals. */
export function assessPostgresHistory(snapshot, proof, cutoff, exceptionManifest, policy) {
  if (policy !== undefined && policy !== null && !policies.has(policy)) throw new Error('UNKNOWN_HISTORY_POLICY');
  if (!policy) return { audit: assessRehearsal(snapshot, proof, cutoff, exceptionManifest), preservation: null };
  const decisions = classifyPlaybackHistory(snapshot, cutoff, policy);
  const approvals = Array.isArray(exceptionManifest?.approvals) ? exceptionManifest.approvals : [];
  const special = approvals.filter(a => a?.kind === mismatch);
  const legacy = special.length ? { ...exceptionManifest, approvals: approvals.filter(a => a?.kind !== mismatch) } : exceptionManifest;
  const audit = assessRehearsal(snapshot, proof, cutoff, legacy);
  const used = new Set(); let invalid = false;
  for (const approval of special) {
    const decision = decisions.find(d => d.eligible && d.mismatchIdentity && approvedIdentity(approval, d.mismatchIdentity));
    if (!decision || used.has(decision.ordinal)) invalid = true;
    else used.add(decision.ordinal);
  }
  if (invalid) audit.issues['invalid.exceptionManifest'] = 1;
  const validManifest = !audit.issues['invalid.exceptionManifest'];
  const preservedIssueCounts = {};
  for (const decision of decisions) {
    decision.approved = validManifest && decision.eligible && decision.anomalies.every(kind => kind === mismatch ? used.has(decision.ordinal)
      : approvals.some(a => approvedIdentity(a, { kind, sourceId: decision.sourceId })));
    if (decision.approved) for (const kind of decision.anomalies) preservedIssueCounts[kind] = (preservedIssueCounts[kind] || 0) + 1;
  }
  const remainingIssues = {};
  for (const [kind, count] of Object.entries(audit.issues)) {
    const preserved = kind.startsWith('orphan.playbackSessions.') || kind === mismatch ? preservedIssueCounts[kind] || 0 : audit.preserved[kind] || 0;
    if (count > preserved) remainingIssues[kind] = count - preserved;
  }
  audit.eligible = Object.keys(remainingIssues).length === 0;
  audit.remainingIssues = remainingIssues;
  audit.approvalManifestSha256 = validManifest && exceptionManifest !== undefined ? sha(exceptionManifest) : null;
  const preservation = { policy, sourceSha256: sha(snapshot), cutoff,
    decisions, archivedRecords: decisions.filter(d => d.approved).length, preservedIssueCounts,
    approvalsGenerated: false, requiresExplicitHumanApproval: true };
  return { audit, preservation };
}

/** Readback validates stored classification against the exact original snapshot. */
export function verifyHistoryClassification(snapshot, preservation) {
  if (!preservation) return;
  if (!policies.has(preservation.policy) || preservation.sourceSha256 !== sha(snapshot)) throw new Error('HISTORY_POLICY_READBACK_MISMATCH');
  const current = classifyPlaybackHistory(snapshot, preservation.cutoff, preservation.policy);
  const stored = preservation.decisions?.map(({ approved, ...value }) => value);
  const counts = {};
  for (const decision of preservation.decisions) if (decision.approved) for (const kind of decision.anomalies) counts[kind] = (counts[kind] || 0) + 1;
  if (JSON.stringify(canonical(current)) !== JSON.stringify(canonical(stored)) || preservation.decisions.some(d => d.approved && !d.eligible) ||
    preservation.archivedRecords !== preservation.decisions.filter(d => d.approved).length ||
    JSON.stringify(canonical(counts)) !== JSON.stringify(canonical(preservation.preservedIssueCounts)) || preservation.approvalsGenerated !== false || preservation.requiresExplicitHumanApproval !== true) throw new Error('HISTORY_POLICY_READBACK_MISMATCH');
}
