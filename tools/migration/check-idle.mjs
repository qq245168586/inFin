import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

function nonnegative(value, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : fallback;
}

export function hasActiveSession(snapshot, now = Date.now()) {
  if (!Array.isArray(snapshot?.playbackSessions)) throw new Error("Cannot verify playback sessions");
  return snapshot.playbackSessions.some(session => {
    if (session?.state === "ENDED" || session?.state === "TERMINATED") return false;
    if (session?.state === "PREVIEW") {
      const touched = nonnegative(session.updatedAtMs, nonnegative(session.createdAtMs));
      return !touched || now - touched <= 2 * 60 * 60 * 1000;
    }
    if (session?.state === "RUNNING" || session?.state === "SCHEDULED") {
      const start = nonnegative(session.serverStartAtMs);
      const duration = Number(session.expectedDurationMs) > 0 ? Number(session.expectedDurationMs) : nonnegative(session.duration) * 60_000;
      const elapsed = now - start - nonnegative(session.pausedAccumulatedMs);
      return !(start > 0 && duration > 0 && elapsed >= duration);
    }
    // PAUSED, incomplete, and unfamiliar states require operator review.
    return true;
  });
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    if (hasActiveSession(JSON.parse(readFileSync(process.argv[2], "utf8")))) {
      throw new Error("active");
    }
  } catch {
    console.error("Release blocked: an active session or unreadable playback state needs review.");
    process.exitCode = 1;
  }
}
