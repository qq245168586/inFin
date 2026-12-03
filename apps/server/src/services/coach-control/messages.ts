import type { SessionDto } from "./types.js";

export function sessionMessage(s: SessionDto) {
  return { type: "session_updated", accountNamespace: s.accountNamespace, sessionId: s.id, version: s.version, state: s.state,
    commandId: s.lastCommandId, lastCommandId: s.lastCommandId, scheduleId: s.scheduleId, courseId: s.courseId,
    bundleChecksum: s.bundleChecksum, serverStartAtMs: s.serverStartAtMs, playbackStartAtMs: s.serverStartAtMs,
    startDelayMs: s.startDelayMs, pausedAccumulatedMs: s.pausedAccumulatedMs, pausedAtMs: s.pausedAtMs,
    endedAtMs: s.endedAtMs, terminatedAtMs: s.terminatedAtMs, expectedDurationMs: s.expectedDurationMs,
    serverNowMs: s.serverNowMs, updatedAtMs: s.updatedAtMs };
}
export function controlMessage(type: string, s: SessionDto, commandId: string) {
  return { type, source: "coach-web", commandId, accountNamespace: s.accountNamespace, venueId: s.accountNamespace,
    sessionId: s.id, playbackSessionId: s.id, sessionVersion: s.version, state: s.state, scheduleId: s.scheduleId,
    courseId: s.courseId, courseName: s.courseName, scheduledStartAtMs: s.scheduledStartAtMs,
    bundleChecksum: s.bundleChecksum, timingMode: "server_session", serverStartAtMs: s.serverStartAtMs,
    playbackStartAtMs: s.serverStartAtMs, expectedDurationMs: s.expectedDurationMs, expectedEndAtMs: s.expectedEndAtMs,
    pausedAccumulatedMs: s.pausedAccumulatedMs, pausedAtMs: s.pausedAtMs, endedAtMs: s.endedAtMs,
    terminatedAtMs: s.terminatedAtMs, elapsedMs: s.elapsedMs, serverNowMs: s.serverNowMs, requestedAt: s.serverNowMs,
    ...(type === "start_course" ? { startDelayMs: s.startDelayMs } : {}),
    ...(type === "resume_course" ? { resumedAtMs: s.serverNowMs } : {}) };
}
