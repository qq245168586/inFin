import type { PgExecutor } from "../../data/postgres/index.js";

export interface CoachUnitOfWork { transaction<T>(work: (tx: PgExecutor) => Promise<T>): Promise<T> }
export interface VenueSnapshot { id: string; name: string; accountNamespace: string }
export interface PackageSnapshot { id: number; name: string; [key: string]: unknown }
export interface ScheduleSnapshot {
  scheduleId: string; courseId: number; courseName: string; coursePackageId: number;
  duration: number; estimatedDurationMs: number; scheduledStartAtMs: number;
  contentChecksum: string; bundleChecksum: string;
}
export interface CoachReadPorts {
  references?: CoachPackageReferencePort;
  venues: { get(id: string): Promise<VenueSnapshot | null> };
  packages: { get(id: number): Promise<PackageSnapshot | null> };
  /** Return an authorized, complete schedule snapshot; checksum/script timing stay course-owned. */
  courses: { schedule(id: string, packageId: number): Promise<ScheduleSnapshot | null> };
}
export interface CoachPackageReference { packageId: number; ownerId: string; operationId: string }
export type CoachReleaseReason = "bind_rolled_back" | "unbind_committed";
export interface CoachPackageReferencePort {
  reserve(input: CoachPackageReference): Promise<void>;
  release(input: CoachPackageReference, reason: CoachReleaseReason): Promise<void>;
}
export type PlaybackState = "PREVIEW" | "SCHEDULED" | "RUNNING" | "PAUSED" | "ENDED" | "TERMINATED";
export type PlaybackAction = "start" | "pause" | "resume" | "end" | "terminate";
export interface CommandInput { commandId: string; startDelayMs?: number }
export interface PreviewInput extends CommandInput {
  scheduleId: string; bundleChecksum?: string; expectedDurationMs?: number; scheduledStartAtMs?: number;
  createdBy?: string; metadata?: Record<string, unknown>;
}
export interface PlaybackCommand {
  commandId: string; action: string; state: PlaybackState; version: number; resultVersion: number; createdAt: string;
}
export interface SessionRecord {
  id: string; venueId: string; coursePackageId: number; accountNamespace: string; state: PlaybackState;
  version: number; scheduleId: string; courseId: number; duration: number; expectedDurationMs: number;
  courseName: string; bundleChecksum: string; scheduledStartAtMs: number; serverStartAtMs: number;
  pausedAccumulatedMs: number; pausedAtMs: number; endedAtMs: number; terminatedAtMs: number;
  createdBy: string; createdAtMs: number; updatedAtMs: number; startDelayMs: number;
  metadata: Record<string, unknown>; createTime: string; updateTime: string; endTime: string;
  lastCommandId: string; commandLog: PlaybackCommand[];
}
export type SessionDto = Omit<SessionRecord, "venueId" | "coursePackageId" | "commandLog"> & {
  expectedEndAtMs: number; elapsedMs: number; serverNowMs: number; lastCommand: PlaybackCommand | null;
};
export interface VenueRuntime {
  venueId: string; venueName: string; accountNamespace: string; activeCoursePackageId: number;
  revision: number; currentSessionId: string | null;
}
export interface CoachOptions {
  now?: () => number; sessionId?: (now: number) => string; eventId?: () => string;
  controlTopic?: string; sessionTopic?: string; eventTtlMs?: number;
}
