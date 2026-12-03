import type { CoachUnitOfWork, SessionRecord, VenueRuntime } from "./types.js";
import { active } from "./model.js";
import { saveSession, SESSION_COLUMNS } from "./storage.js";

export interface CoachVenueImport {
  venue: VenueRuntime;
  /** Original order, not sorted numeric IDs. No binding/package inference. */
  bindings: number[];
  sessions: SessionRecord[];
}

/** Offline, explicit empty-target import. No normalization, expiry, seed or notification. */
export async function importCoachVenue(uow: CoachUnitOfWork, input: CoachVenueImport, mode: "empty-only"): Promise<void> {
  if (mode !== "empty-only") throw new Error("Explicit empty-only import required");
  const data = structuredClone(input), v = data.venue;
  if (!v.venueId || v.venueId.length > 191 || !v.accountNamespace || v.accountNamespace !== v.accountNamespace.trim().toLowerCase()
    || /[+#/\u0000]/.test(v.accountNamespace) || !Number.isSafeInteger(v.revision) || v.revision < 0
    || new Set(data.bindings).size !== data.bindings.length || data.bindings.some(id => !Number.isSafeInteger(id) || id <= 0)
    || (v.activeCoursePackageId !== 0 && !data.bindings.includes(v.activeCoursePackageId))) throw new Error("Invalid imported venue/bindings");
  const ids = new Set<string>();
  for (const s of data.sessions) {
    if (!s.id || ids.has(s.id) || s.venueId !== v.venueId || s.accountNamespace !== v.accountNamespace
      || !Number.isSafeInteger(s.version) || s.version < 1 || s.commandLog.length > 30
      || new Set(s.commandLog.map(c => c.commandId)).size !== s.commandLog.length
      || !["PREVIEW", "SCHEDULED", "RUNNING", "PAUSED", "ENDED", "TERMINATED"].includes(s.state)
      || s.commandLog.some(c => !c.commandId || !Number.isFinite(c.version) || !Number.isFinite(c.resultVersion))
      || Object.keys(s).some(key=>!Object.hasOwn(SESSION_COLUMNS,key) && key!=="commandLog")
      || Object.values(s).some(value => typeof value === "number" && !Number.isFinite(value))) throw new Error("Invalid imported session");
    ids.add(s.id);
  }
  const activeSessions = data.sessions.filter(active);
  if ((v.currentSessionId !== null && !ids.has(v.currentSessionId)) || activeSessions.length > 1
    || (activeSessions.length === 1 && (activeSessions[0].id !== v.currentSessionId || activeSessions[0].coursePackageId !== v.activeCoursePackageId))) {
    throw new Error("Invalid imported current session");
  }
  await uow.transaction(async tx => {
    // Plain INSERT rejects an existing venue, including a concurrent live writer.
    await tx.query(`INSERT INTO coach_venues(venue_id,venue_name,account_namespace,revision) VALUES ($1,$2,$3,$4)`,
      [v.venueId, v.venueName, v.accountNamespace, v.revision]);
    for (const [i, id] of data.bindings.entries()) await tx.query("INSERT INTO coach_bindings(venue_id,package_id,sort_order) VALUES ($1,$2,$3)", [v.venueId,id,i]);
    for (const s of data.sessions) await saveSession(tx, s, true);
    await tx.query("UPDATE coach_venues SET active_package_id=$2,current_session_id=$3 WHERE venue_id=$1",
      [v.venueId,v.activeCoursePackageId || null,v.currentSessionId]);
  });
}
