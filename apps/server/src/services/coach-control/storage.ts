import type { PgExecutor } from "../../data/postgres/index.js";
import type { PlaybackCommand, SessionRecord, VenueRuntime } from "./types.js";

export const SESSION_COLUMNS = {
  id: "id", venueId: "venue_id", coursePackageId: "course_package_id", accountNamespace: "account_namespace",
  state: "state", version: "version", scheduleId: "schedule_id", courseId: "course_id", duration: "duration",
  expectedDurationMs: "expected_duration_ms", courseName: "course_name", bundleChecksum: "bundle_checksum",
  scheduledStartAtMs: "scheduled_start_at_ms", serverStartAtMs: "server_start_at_ms", pausedAccumulatedMs: "paused_accumulated_ms",
  pausedAtMs: "paused_at_ms", endedAtMs: "ended_at_ms", terminatedAtMs: "terminated_at_ms", createdBy: "created_by",
  createdAtMs: "created_at_ms", updatedAtMs: "updated_at_ms", startDelayMs: "start_delay_ms", metadata: "metadata",
  createTime: "create_time", updateTime: "update_time", endTime: "end_time", lastCommandId: "last_command_id"
} as const;
const fields = SESSION_COLUMNS;
const numericFields = new Set<keyof typeof fields>(["coursePackageId", "version", "courseId", "duration", "expectedDurationMs",
  "scheduledStartAtMs", "serverStartAtMs", "pausedAccumulatedMs", "pausedAtMs", "endedAtMs", "terminatedAtMs",
  "createdAtMs", "updatedAtMs", "startDelayMs"]);

export async function lockVenue(tx: PgExecutor, venueId: string): Promise<VenueRuntime> {
  const venue=await findAndLockVenue(tx,venueId);
  if(!venue)throw new Error("场馆不存在。");
  return venue;
}
export async function findAndLockVenue(tx: PgExecutor, venueId: string): Promise<VenueRuntime | null> {
  const row = (await tx.query("SELECT * FROM coach_venues WHERE venue_id = $1 FOR UPDATE", [venueId])).rows[0];
  if (!row || row.deleted) return null;
  return { venueId: row.venue_id, venueName: row.venue_name, accountNamespace: row.account_namespace,
    activeCoursePackageId: Number(row.active_package_id) || 0, revision: Number(row.revision), currentSessionId: row.current_session_id };
}
export async function writeVenue(tx: PgExecutor, venue: VenueRuntime): Promise<void> {
  const result = await tx.query(`UPDATE coach_venues SET active_package_id=$2, current_session_id=$3, revision=revision+1
    WHERE venue_id=$1 RETURNING revision`, [venue.venueId, venue.activeCoursePackageId || null, venue.currentSessionId]);
  venue.revision = Number(result.rows[0].revision);
}
export async function readSession(tx: PgExecutor, venueId: string, id: string | null): Promise<SessionRecord | null> {
  if (!id) return null;
  const row = (await tx.query("SELECT * FROM coach_sessions WHERE venue_id=$1 AND id=$2", [venueId, id])).rows[0];
  if (!row) return null;
  const entries = Object.entries(fields).map(([key, col]) => [key, numericFields.has(key as keyof typeof fields) ? Number(row[col]) : row[col]]);
  const commands = (await tx.query("SELECT * FROM coach_commands WHERE session_id=$1 ORDER BY ordinal", [id])).rows;
  const commandLog: PlaybackCommand[] = commands.map(c => ({ commandId: c.command_id, action: c.action, state: c.state,
    version: Number(c.version), resultVersion: Number(c.result_version), createdAt: c.created_at }));
  return { ...Object.fromEntries(entries), commandLog } as SessionRecord;
}
export async function saveSession(tx: PgExecutor, session: SessionRecord, insert = false): Promise<void> {
  const keys = Object.keys(fields) as Array<keyof typeof fields>;
  const values = keys.map(key => key === "metadata" ? JSON.stringify(session.metadata) : session[key]);
  const result = insert
    ? await tx.query(`INSERT INTO coach_sessions (${keys.map(k => fields[k]).join(",")}) VALUES (${keys.map((_, i) => `$${i+1}`).join(",")})`, values)
    : await tx.query(`UPDATE coach_sessions SET ${keys.slice(2).map((key, i) => `${fields[key]}=$${i+3}`).join(",")}
        WHERE id=$1 AND venue_id=$2`, values);
  if (result.rowCount !== 1) throw new Error("Session write invariant violated");
  // The old command idempotency window is the last 30 commands, not a permanent global key.
  await tx.query("DELETE FROM coach_commands WHERE session_id=$1", [session.id]);
  if (session.commandLog.length) {
    const parameters: unknown[] = [];
    const tuples = session.commandLog.map((c, i) => {
      const start = parameters.length;
      parameters.push(session.id, c.commandId, i, c.action, c.state, c.version, c.resultVersion, c.createdAt);
      return `(${Array.from({ length: 8 }, (_, offset) => `$${start+offset+1}`).join(",")})`;
    });
    await tx.query(`INSERT INTO coach_commands (session_id,command_id,ordinal,action,state,version,result_version,created_at) VALUES ${tuples.join(",")}`, parameters);
  }
}
