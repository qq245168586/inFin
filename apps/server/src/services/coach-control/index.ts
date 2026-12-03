import { randomBytes, randomUUID } from "node:crypto";
import { publicResourceReplacer } from "../../utils/public-resource-url.js";
import type { PgExecutor } from "../../data/postgres/index.js";
import { enqueue } from "../outbox/index.js";
import { PostgresOutboxTransaction } from "../outbox/postgres.js";
import { active, materialize, numeric, recordCommand, serialize, text, touch, transition, TERMINAL_CURRENT_TTL_MS } from "./model.js";
import { findAndLockVenue, lockVenue, readSession, saveSession, writeVenue } from "./storage.js";
import { controlMessage, sessionMessage } from "./messages.js";
import { definitelyNotCommitted, queueReferenceRelease } from "./references.js";
import type { CoachOptions, CoachReadPorts, CoachUnitOfWork, CommandInput, PlaybackAction, PreviewInput, ScheduleSnapshot, SessionRecord, VenueRuntime } from "./types.js";
export type * from "./types.js";

export class CoachControlService {
  private readonly now: () => number;
  private readonly makeSessionId: (now: number) => string;
  private readonly makeEventId: () => string;
  private readonly ttl: number;
  private readonly controlTopic: string;
  private readonly sessionTopic: string;
  constructor(private readonly uow: CoachUnitOfWork, private readonly ports: CoachReadPorts, options: CoachOptions = {}) {
    this.now = options.now ?? Date.now;
    this.makeSessionId = options.sessionId ?? (now => `ps_${now.toString(36)}_${randomBytes(12).toString("hex").slice(0, 10)}`);
    this.makeEventId = options.eventId ?? randomUUID;
    this.ttl = options.eventTtlMs ?? 30_000;
    if (!Number.isSafeInteger(this.ttl) || this.ttl < 1) throw new Error("Invalid event TTL");
    this.controlTopic = options.controlTopic ?? "infini/tv/control";
    this.sessionTopic = options.sessionTopic ?? "infini/tv/session";
  }

  async bind(venueId: string, packageId: number) {
    const references=this.ports.references;
    if(!references)throw new Error("Course reservation port required for binding");
    const venue = await this.ports.venues.get(venueId);
    if (!venue || venue.id !== venueId) throw new Error("场馆不存在。");
    const pkg = await this.ports.packages.get(packageId);
    if (!pkg || pkg.id !== packageId) throw new Error("课程包不存在。");
    const ns = text(venue.accountNamespace).toLowerCase();
    if (!ns || /[+#\u0000/]/.test(ns) || !venueId || venueId.length > 191) throw new Error("Invalid venue identity");
    const reference={packageId,ownerId:venueId,operationId:randomUUID()};
    // A lost reserve acknowledgement is retained remotely, never blindly released.
    await references.reserve(reference);
    let callbackCompleted=false;
    try { await this.uow.transaction(async tx => {
      await tx.query(`INSERT INTO coach_venues (venue_id,venue_name,account_namespace) VALUES ($1,$2,$3)
        ON CONFLICT (venue_id) DO NOTHING`, [venueId, venue.name, ns]);
      const runtime = await lockVenue(tx, venueId);
      if (runtime.accountNamespace !== ns) throw new Error("Venue namespace changed; explicit reconciliation required");
      await this.assertIdle(tx, runtime);
      const inserted=await tx.query(`INSERT INTO coach_bindings(venue_id,package_id,sort_order,reservation_operation_id)
        SELECT $1,$2,COALESCE(MAX(sort_order),0)+1,$3 FROM coach_bindings WHERE venue_id=$1
        ON CONFLICT(venue_id,package_id) DO NOTHING`, [venueId, packageId,reference.operationId]);
      if(!inserted.rowCount){
        const attached=await tx.query(`UPDATE coach_bindings SET reservation_operation_id=$3
          WHERE venue_id=$1 AND package_id=$2 AND reservation_operation_id IS NULL`,[venueId,packageId,reference.operationId]);
        if(!attached.rowCount)await queueReferenceRelease(tx,reference,"bind_rolled_back");
      }
      if (!runtime.activeCoursePackageId) runtime.activeCoursePackageId = packageId;
      await writeVenue(tx, runtime); await this.refresh(tx, runtime);
      callbackCompleted=true;
    }); } catch(error) {
      if(definitelyNotCommitted(error,callbackCompleted)) {
        // Persist compensation separately after the failed local transaction. If
        // this also fails, retain the reservation for explicit reconciliation.
        try { await this.uow.transaction(tx=>queueReferenceRelease(tx,reference,"bind_rolled_back")); }
        catch { /* External reservation remains, so deletion stays blocked. */ }
      }
      throw error;
    }
    return (await this.packages(venueId))!;
  }

  async unbind(venueId: string, packageId: number) {
    await this.uow.transaction(async tx => {
      const venue = await lockVenue(tx, venueId); await this.assertIdle(tx, venue);
      const bindings = (await tx.query("SELECT package_id FROM coach_bindings WHERE venue_id=$1 ORDER BY sort_order", [venueId])).rows
        .map(row => Number(row.package_id)).filter(id => id !== packageId);
      if (!bindings.length) throw new Error("场馆至少需要绑定一个课程包。");
      const removed=await tx.query("DELETE FROM coach_bindings WHERE venue_id=$1 AND package_id=$2 RETURNING reservation_operation_id", [venueId, packageId]);
      const operationId=removed.rows[0]?.reservation_operation_id;
      if(operationId)await queueReferenceRelease(tx,{ownerId:venueId,packageId,operationId},"unbind_committed");
      if (!bindings.includes(venue.activeCoursePackageId)) venue.activeCoursePackageId = bindings[0];
      await writeVenue(tx, venue); await this.refresh(tx, venue);
    });
    return (await this.packages(venueId))!;
  }

  async setActivePackage(venueId: string, packageId: number, commandId = "") {
    await this.uow.transaction(async tx => {
      const venue = await lockVenue(tx, venueId); await this.assertIdle(tx, venue);
      if (!(await tx.query("SELECT 1 FROM coach_bindings WHERE venue_id=$1 AND package_id=$2", [venueId, packageId])).rowCount) {
        throw new Error("该课程包未绑定到当前场馆。");
      }
      venue.activeCoursePackageId = packageId; await writeVenue(tx, venue); await this.refresh(tx, venue, commandId);
    });
    return (await this.packages(venueId))!;
  }

  async packages(venueId: string) {
    const captured = await this.uow.transaction(async tx => {
      const venue = await lockVenue(tx, venueId);
      const current = await this.loadCurrent(tx, venue);
      const ids = (await tx.query("SELECT package_id FROM coach_bindings WHERE venue_id=$1 ORDER BY sort_order", [venueId])).rows.map(r => Number(r.package_id));
      return { venue, ids, running: Boolean(current && active(current)) };
    });
    const packages = (await Promise.all(captured.ids.map(id => this.ports.packages.get(id)))).filter(p => p !== null);
    const { venue, running } = captured;
    return { venueId, venueName: venue.venueName, accountNamespace: venue.accountNamespace,
      venue: { id: venueId, name: venue.venueName, accountNamespace: venue.accountNamespace, activeCoursePackageId: venue.activeCoursePackageId },
      activeCoursePackageId: venue.activeCoursePackageId, running, items: packages, packages };
  }

  async preview(venueId: string, input: PreviewInput) { return this.fromSchedule(venueId, input, false); }
  async startFromSchedule(venueId: string, input: PreviewInput) { return this.fromSchedule(venueId, input, true); }

  private async fromSchedule(venueId: string, input: PreviewInput, start: boolean) {
    if (!text(input.commandId)) throw new Error("commandId 不能为空。");
    const captured = await this.uow.transaction(async tx => {
      const venue = await lockVenue(tx, venueId); const current = await this.loadCurrent(tx, venue);
      return { venue, current };
    });
    if (start && captured.current && active(captured.current)) {
      if (text(input.scheduleId) && captured.current.scheduleId !== text(input.scheduleId)) this.conflict();
      // Existing preview/session carries the course snapshot; ending/reading and
      // starting an already prepared session do not depend on a live course read.
      const session = await this.command(venueId, captured.current.id, "start", input);
      if (!session) throw new Error("playback session 不存在。");
      return session;
    }
    if (!captured.venue.activeCoursePackageId) throw new Error("场馆未绑定课程包。");
    const scheduleId = Number(input.scheduleId);
    if (!Number.isFinite(scheduleId) || scheduleId <= 0) throw new Error("未找到对应的课程排课。");
    const snapshot = await this.ports.courses.schedule(String(scheduleId), captured.venue.activeCoursePackageId);
    if (!snapshot || snapshot.scheduleId !== String(scheduleId) || snapshot.coursePackageId !== captured.venue.activeCoursePackageId) {
      throw new Error("未找到对应的课程排课。");
    }
    return this.uow.transaction(async tx => {
      const venue = await lockVenue(tx, venueId);
      if (venue.revision !== captured.venue.revision) throw new Error("CONTROL_CHANGED");
      const current = await this.loadCurrent(tx, venue);
      const now = this.now();
      const checksum = text(input.bundleChecksum) || snapshot.contentChecksum || snapshot.bundleChecksum;
      let session: SessionRecord;
      let creating = false;
      if (current && active(current)) {
        if (current.state !== "PREVIEW" || current.scheduleId !== snapshot.scheduleId || current.courseId !== snapshot.courseId || current.bundleChecksum !== checksum) this.conflict();
        session = current;
        if (!session.commandLog.some(c => c.commandId === text(input.commandId))) {
          touch(session, now); recordCommand(session, "preview", text(input.commandId), now);
        }
      } else {
        creating = true;
        session = this.createSession(venue, snapshot, input, checksum, now);
        recordCommand(session, "preview", start ? `${text(input.commandId)}:ensure-preview` : text(input.commandId), now);
      }
      if (start) transition(session, "start", input, now);
      await saveSession(tx, session, creating);
      venue.currentSessionId = session.id; await writeVenue(tx, venue);
      await this.notify(tx, venue, session, start ? "start_course" : "preview_course", input.commandId);
      return serialize(session, now);
    });
  }

  async command(venueId: string, sessionId: string, action: PlaybackAction, input: CommandInput) {
    const result = await this.uow.transaction(async tx => {
      const venue = await lockVenue(tx, venueId);
      const session = await readSession(tx, venueId, sessionId);
      if (!session) return { ok: true as const, session: null };
      const now = this.now();
      const expired = materialize(session, now);
      try { transition(session, action, input, now); }
      catch (error) {
        if (!expired) throw error;
        // Legacy lookup materializes expiry before validating the new command.
        // Commit that clock transition even when the requested action is invalid.
        await saveSession(tx, session); await writeVenue(tx, venue);
        if (venue.currentSessionId === session.id) await this.notify(tx, venue, session);
        return { ok: false as const, error };
      }
      await saveSession(tx, session); await writeVenue(tx, venue);
      if (venue.currentSessionId === session.id) {
        const type = !active(session) ? "terminate_course" : ({ start: "start_course", pause: "pause_course", resume: "resume_course", end: "terminate_course", terminate: "terminate_course" }[action]);
        await this.notify(tx, venue, session, type, input.commandId);
      }
      return { ok: true as const, session: serialize(session, now) };
    });
    if (result.ok === false) throw result.error;
    return result.session;
  }

  async current(venueId: string) {
    return this.uow.transaction(async tx => {
      const venue = await findAndLockVenue(tx, venueId);if(!venue)return null;
      const session = await this.loadCurrent(tx, venue);
      if (!session || (!active(session) && this.now() - session.updatedAtMs > TERMINAL_CURRENT_TTL_MS)) return null;
      return serialize(session, this.now());
    });
  }
  async session(venueId: string, sessionId: string) {
    return this.uow.transaction(async tx => {
      const venue = await findAndLockVenue(tx, venueId);if(!venue)return null;
      const session = await readSession(tx, venueId, sessionId);
      if (!session) return null;
      if (materialize(session, this.now())) {
        await saveSession(tx, session); await writeVenue(tx, venue);
        if (venue.currentSessionId === session.id) await this.notify(tx, venue, session);
      }
      return serialize(session, this.now());
    });
  }
  /** Explicit per-venue sweep; scheduling/discovery is a runtime integration concern. */
  async expire(venueId: string) { return this.current(venueId); }

  async venueForNamespace(namespace: string): Promise<string | null> {
    return this.uow.transaction(async tx => (await tx.query("SELECT venue_id FROM coach_venues WHERE account_namespace=$1 AND NOT deleted",
      [text(namespace).toLowerCase()])).rows[0]?.venue_id ?? null);
  }

  /** Internal publisher initialization for device-only venues; no package or session is inferred. */
  async ensureVenue(venueId:string,expectedNamespace:string):Promise<void> {
    const source=await this.ports.venues.get(venueId);
    if(!source||source.id!==venueId||text(source.accountNamespace).toLowerCase()!==expectedNamespace
      ||!expectedNamespace||/[+#\u0000/]/.test(expectedNamespace))throw new Error("Invalid device venue scope");
    await this.uow.transaction(async tx=>{
      await tx.query("INSERT INTO coach_venues(venue_id,venue_name,account_namespace) VALUES($1,$2,$3) ON CONFLICT(venue_id) DO NOTHING",[venueId,source.name,expectedNamespace]);
      if((await lockVenue(tx,venueId)).accountNamespace!==expectedNamespace)throw new Error("Device venue namespace changed");
    });
  }

  async captureVenue(venueId: string): Promise<VenueRuntime> {
    return this.uow.transaction(async tx => { const venue = await lockVenue(tx, venueId); await this.loadCurrent(tx, venue); return venue; });
  }

  /** Legacy direct/plan notifications use the same ordered stream, never a second publisher. */
  async queueControl(venueId: string, payload: Record<string, unknown>, expectedRevision?: number) {
    return this.uow.transaction(async tx => {
      const venue = await lockVenue(tx, venueId); const current = await this.loadCurrent(tx, venue);
      if (expectedRevision !== undefined && venue.revision !== expectedRevision) throw new Error("CONTROL_CHANGED");
      const type = text(payload.type);
      let linked: SessionRecord | undefined;
      if (["preview_course", "start_course", "pause_course", "resume_course", "terminate_course"].includes(type)) {
        const expected = { preview_course: ["PREVIEW"], start_course: ["RUNNING", "SCHEDULED"], pause_course: ["PAUSED"],
          resume_course: ["RUNNING"], terminate_course: ["ENDED", "TERMINATED"] }[type]!;
        if (!current || text(payload.playbackSessionId || payload.sessionId) !== current.id || !expected.includes(current.state)
          || (payload.scheduleId !== undefined && text(payload.scheduleId) !== current.scheduleId)
          || (payload.courseId !== undefined && Number(payload.courseId) !== current.courseId)
          || (payload.bundleChecksum && payload.bundleChecksum !== current.bundleChecksum)) throw new Error("CONTROL_CHANGED");
        linked = current;
      }
      const normalized = { ...payload, type, accountNamespace: venue.accountNamespace, venueId: venue.accountNamespace,
        requestedAt: Number(payload.requestedAt) || this.now() };
      if (linked && !active(linked)) await this.retireNonterminal(tx, venue, linked.id);
      await this.emit(tx, venue, "control", normalized, linked);
      return { topic: `${this.controlTopic}/${venue.accountNamespace}`, payload: normalized, transport: "outbox", queued: true };
    });
  }

  private async loadCurrent(tx: PgExecutor, venue: VenueRuntime) {
    const session = await readSession(tx, venue.venueId, venue.currentSessionId);
    if (session && materialize(session, this.now())) {
      await saveSession(tx, session); await writeVenue(tx, venue); await this.notify(tx, venue, session);
    }
    return session;
  }
  private async assertIdle(tx: PgExecutor, venue: VenueRuntime) {
    const session = await this.loadCurrent(tx, venue);
    if (session && active(session)) throw new Error("场馆正在上课，不能调整或切换课程包。");
  }
  private conflict(): never {
    throw Object.assign(new Error("当前已有未结束课程，请先终止当前课程。"), { code: "ACTIVE_PLAYBACK_SESSION" });
  }
  private createSession(venue: VenueRuntime, s: ScheduleSnapshot, input: PreviewInput, checksum: string, now: number): SessionRecord {
    return { id: this.makeSessionId(now), venueId: venue.venueId, coursePackageId: venue.activeCoursePackageId,
      accountNamespace: venue.accountNamespace, state: "PREVIEW", version: 1, scheduleId: s.scheduleId,
      courseId: s.courseId, courseName: text(s.courseName), duration: s.duration,
      expectedDurationMs: numeric(input.expectedDurationMs) || s.estimatedDurationMs || s.duration * 60000,
      bundleChecksum: checksum, scheduledStartAtMs: numeric(input.scheduledStartAtMs, s.scheduledStartAtMs),
      serverStartAtMs: 0, pausedAccumulatedMs: 0, pausedAtMs: 0, endedAtMs: 0, terminatedAtMs: 0,
      startDelayMs: 0, createdBy: text(input.createdBy), createdAtMs: now, updatedAtMs: now,
      metadata: structuredClone(input.metadata ?? {}), createTime: new Date(now).toISOString(), updateTime: new Date(now).toISOString(),
      endTime: "", lastCommandId: "", commandLog: [] };
  }
  private async refresh(tx: PgExecutor, venue: VenueRuntime, commandId = "") {
    await this.emit(tx, venue, "control", { type: "refresh_checksum", source: "coach-web", accountNamespace: venue.accountNamespace,
      commandId: text(commandId), reason: "course_package_changed", coursePackageId: venue.activeCoursePackageId,
      venueId: venue.accountNamespace, requestedAt: this.now() });
  }
  private async notify(tx: PgExecutor, venue: VenueRuntime, session: SessionRecord, type?: string, commandId = session.lastCommandId) {
    if (!active(session)) await this.retireNonterminal(tx, venue, session.id);
    const dto = serialize(session, this.now());
    await this.emit(tx, venue, "session", sessionMessage(dto), session);
    if (type) await this.emit(tx, venue, "control", controlMessage(type, dto, text(commandId)), session);
  }
  private async emit(tx: PgExecutor, venue: VenueRuntime, channel: "control" | "session", payload: unknown, session?: SessionRecord) {
    const now = this.now(), eventId = this.makeEventId();
    await enqueue(new PostgresOutboxTransaction(tx), { eventId, aggregateId: venue.venueId, channel,
      topic: `${channel === "control" ? this.controlTopic : this.sessionTopic}/${venue.accountNamespace}`,
      payload: JSON.stringify(payload, publicResourceReplacer), occurredAt: now, expiresAt: now + this.ttl, schemaVersion: 1 });
    await tx.query(`INSERT INTO coach_outbox_intents(event_id,venue_id,session_id,session_version,terminal,venue_revision) VALUES ($1,$2,$3,$4,$5,$6)`,
      [eventId, venue.venueId, session?.id ?? null, session?.version ?? null, session ? !active(session) : false,venue.revision]);
  }
  private async retireNonterminal(tx: PgExecutor, venue: VenueRuntime, sessionId: string) {
    // Lock order is always venue then outbox stream. This cancels SQL ownership
    // only; Broker-admitted traffic cannot be recalled or fenced by these rows.
    await tx.query("SELECT aggregate_id FROM outbox_streams WHERE aggregate_id=$1 FOR UPDATE", [venue.venueId]);
    const obsolete = `SELECT e.event_id FROM outbox_events e JOIN coach_outbox_intents i ON i.event_id=e.event_id
      WHERE i.venue_id=$1 AND i.session_id=$2 AND NOT i.terminal AND e.status='pending'`;
    // Cancelling business intent does not establish whether a claimed transport
    // admission happened. The publisher records its result separately; retain
    // claimed/unknown audit evidence for lifecycle quarantine meanwhile.
    await tx.query(`UPDATE outbox_streams SET fence=fence+1,lease_event_id=NULL,lease_owner=NULL,lease_until_ms=NULL
      WHERE aggregate_id=$1 AND lease_event_id IN (${obsolete})`, [venue.venueId, sessionId]);
    await tx.query(`UPDATE outbox_events SET status='superseded',settled_at_ms=$3 WHERE event_id IN (${obsolete})`, [venue.venueId, sessionId, this.now()]);
  }
}
