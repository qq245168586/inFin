import type { CommandInput, PlaybackAction, SessionDto, SessionRecord } from "./types.js";
export const PREVIEW_TTL_MS = 7_200_000;
export const TERMINAL_CURRENT_TTL_MS = 900_000;
export const active = (s: SessionRecord) => ["PREVIEW", "SCHEDULED", "RUNNING", "PAUSED"].includes(s.state);
export const numeric = (v: unknown, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
export const text = (v: unknown) => String(v ?? "").trim();
export const duration = (s: SessionRecord) => s.expectedDurationMs > 0 ? s.expectedDurationMs : s.duration * 60_000;
export function elapsed(s: SessionRecord, now: number): number {
  if (!s.serverStartAtMs) return 0;
  const end = s.state === "PAUSED" ? s.pausedAtMs : s.state === "ENDED" ? s.endedAtMs
    : s.state === "TERMINATED" ? s.terminatedAtMs : now;
  return Math.max(0, end - s.serverStartAtMs - s.pausedAccumulatedMs);
}
export function touch(s: SessionRecord, now: number, increment = true): void {
  if (increment) s.version++;
  s.updatedAtMs = now; s.updateTime = new Date(now).toISOString();
}
export function materialize(s: SessionRecord, now: number): boolean {
  const before = s.version;
  if (s.state === "PREVIEW" && s.updatedAtMs > 0 && now - s.updatedAtMs > PREVIEW_TTL_MS) {
    s.state = "TERMINATED"; s.terminatedAtMs = now; s.endTime = new Date(now).toISOString();
    s.metadata = { ...s.metadata, expiredReason: "preview_timeout", previewTtlMs: PREVIEW_TTL_MS }; touch(s, now);
  }
  if (s.state === "SCHEDULED" && s.serverStartAtMs > 0 && now >= s.serverStartAtMs) {
    s.state = "RUNNING"; touch(s, now);
  }
  if (s.state === "RUNNING" && duration(s) > 0 && elapsed(s, now) >= duration(s)) {
    s.state = "ENDED"; s.endedAtMs = now; s.endTime = new Date(now).toISOString(); touch(s, now);
  }
  return s.version !== before;
}
export function recordCommand(s: SessionRecord, action: string, commandId: string, now: number): boolean {
  commandId = text(commandId);
  if (!commandId) throw new Error("commandId 不能为空。");
  if (s.commandLog.some(c => c.commandId === commandId)) return false;
  s.commandLog.push({ commandId, action, state: s.state, version: s.version, resultVersion: s.version, createdAt: new Date(now).toISOString() });
  s.commandLog = s.commandLog.slice(-30); s.lastCommandId = commandId;
  return true;
}
export function transition(s: SessionRecord, action: PlaybackAction, input: CommandInput, now: number): void {
  const id = text(input.commandId);
  if (!id) throw new Error("commandId 不能为空。");
  if (s.commandLog.some(c => c.commandId === id)) return;
  if ((action === "start" && ["SCHEDULED", "RUNNING"].includes(s.state) && s.serverStartAtMs > 0)
    || (action === "start" && s.state === "RUNNING") || (action === "pause" && s.state === "PAUSED")
    || (action === "resume" && s.state === "RUNNING") || (["end", "terminate"].includes(action) && !active(s))) {
    touch(s, now, false); recordCommand(s, action, id, now); return;
  }
  if (action === "start") {
    if (!["PREVIEW", "SCHEDULED"].includes(s.state)) throw new Error("当前 session 状态不允许开始课程。");
    s.startDelayMs = Math.max(4000, Math.min(30000, numeric(input.startDelayMs, 5000) + 1000));
    s.state = "RUNNING"; s.serverStartAtMs = now + s.startDelayMs; s.pausedAccumulatedMs = 0; s.pausedAtMs = 0;
  } else if (action === "pause") {
    if (!["SCHEDULED", "RUNNING"].includes(s.state)) throw new Error("当前 session 状态不允许暂停。");
    s.state = "PAUSED"; s.pausedAtMs = s.serverStartAtMs > now ? s.serverStartAtMs : now;
  } else if (action === "resume") {
    if (s.state !== "PAUSED") throw new Error("当前 session 状态不允许继续。");
    if (s.pausedAtMs > 0) s.pausedAccumulatedMs += Math.max(0, now - s.pausedAtMs);
    s.state = "RUNNING"; s.pausedAtMs = 0;
  } else if (action === "end" || action === "terminate") {
    s.state = action === "end" ? "ENDED" : "TERMINATED"; s.endTime = new Date(now).toISOString();
    if (action === "end") s.endedAtMs = now; else s.terminatedAtMs = now;
  } else throw new Error("未知 playback session 操作。");
  touch(s, now); recordCommand(s, action, id, now);
}
export function serialize(s: SessionRecord, now: number): SessionDto {
  const { venueId: _venue, coursePackageId: _package, commandLog, ...fields } = s;
  return { ...structuredClone(fields), expectedDurationMs: duration(s),
    expectedEndAtMs: s.serverStartAtMs ? s.serverStartAtMs + duration(s) + s.pausedAccumulatedMs : 0,
    elapsedMs: elapsed(s, now), serverNowMs: now, lastCommand: structuredClone(commandLog.at(-1) ?? null) };
}
