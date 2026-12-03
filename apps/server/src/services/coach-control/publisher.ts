import type { OutboxMessage, OutboxClaim, OutboxSettlement, RelayResult } from "../outbox/index.js";
import { PostgresOutboxRepository } from "../outbox/postgres.js";
import type { CoachControlService } from "./index.js";
import type { CoachUnitOfWork } from "./types.js";
import { lockVenue, readSession } from "./storage.js";
import { materialize } from "./model.js";

export interface SolePublisherTransport {
  /**
   * Synchronously admit a frame to an ALREADY connected, exclusively owned
   * transport before returning its broker-result promise. Never asynchronously
   * queue a future/offline send, reconnect-and-replay, or use direct fallback.
   * An ordinary HTTP POST to a buffering mqtt-client does NOT satisfy this port.
   */
  publishNow(message: Readonly<OutboxMessage>): Promise<void>;
  /** Synchronously revoke this instance's admission rights and discard queued frames. Idempotent. */
  stop(): void;
}
export interface CoachPublisherOptions {
  owner: string;
  /** Operational precondition, not a software proof of Broker ACL configuration. */
  deploymentMode: "sole-publisher-no-automatic-failover";
  leaseMs?: number; sendTimeoutMs?: number; retryMs?: number; maxAttempts?: number; maxConcurrentVenues?: number;
}
const transports = new WeakSet<SolePublisherTransport>();
const DB_NOW = "floor(extract(epoch FROM clock_timestamp())*1000)::bigint";

/**
 * One publishing authority. DB locks serialize business state through transport
 * admission; process gates prevent overlapping sends for one venue. Loss or
 * uncertainty stops the entire authority. There is deliberately no auto-failover.
 */
export class CoachSolePublisher {
  private readonly repository: PostgresOutboxRepository;
  private readonly gates = new Map<string, Promise<RelayResult>>();
  private stopped = false;
  private readonly leaseMs: number;
  private readonly sendMs: number;
  private readonly retryMs: number;
  private readonly attempts: number;
  private readonly concurrency: number;
  constructor(private readonly uow: CoachUnitOfWork, private readonly control: CoachControlService,
    private readonly transport: SolePublisherTransport, private readonly options: CoachPublisherOptions) {
    this.leaseMs = options.leaseMs ?? 5000; this.sendMs = options.sendTimeoutMs ?? 1000;
    this.retryMs = options.retryMs ?? 1000; this.attempts = options.maxAttempts ?? 3;
    this.concurrency = options.maxConcurrentVenues ?? 8;
    if (options.deploymentMode !== "sole-publisher-no-automatic-failover" || !options.owner.trim()
      || [this.leaseMs,this.sendMs,this.retryMs,this.attempts,this.concurrency].some(v=>!Number.isSafeInteger(v)||v<1)
      || this.leaseMs>300000 || this.sendMs>=this.leaseMs || transports.has(transport)) throw new Error("Invalid sole publisher configuration");
    transports.add(transport); this.repository = new PostgresOutboxRepository(uow);
  }
  stop(): void { if (!this.stopped) { this.stopped=true; try { this.transport.stop(); } catch { /* Poisoned permanently; never admit again. */ } } }
  async close(): Promise<void> { this.stop(); await Promise.allSettled([...this.gates.values()]); }
  tick(venueId: string): Promise<RelayResult> {
    if (this.stopped) return Promise.reject(new Error("Publisher stopped; explicit rights reconciliation required"));
    const previous = this.gates.get(venueId); if(previous)return previous;
    if(this.gates.size>=this.concurrency)return Promise.reject(new Error("Publisher capacity exceeded"));
    const work = Promise.resolve().then(()=>this.dispatch(venueId));
    this.gates.set(venueId,work);
    void work.finally(()=>{ if(this.gates.get(venueId)===work)this.gates.delete(venueId); }).catch(()=>{});
    return work;
  }
  private async dispatch(venueId: string): Promise<RelayResult> {
    if (this.stopped) throw new Error("Publisher stopped");
    let claim: OutboxClaim | null = null;
    let admissionAttempted = false;
    try {
      await this.control.expire(venueId);
      claim = await this.repository.claimHead(venueId,this.options.owner,Date.now(),this.leaseMs);
      if (!claim) return "idle";
      const claimed = claim;
      const result = await this.uow.transaction(async tx => {
        const venue = await lockVenue(tx,venueId);
        const stream = (await tx.query("SELECT * FROM outbox_streams WHERE aggregate_id=$1 FOR UPDATE",[venueId])).rows[0];
        const intent = (await tx.query(`SELECT e.status,e.event_id,i.session_id,i.session_version,i.venue_revision
          FROM outbox_events e JOIN coach_outbox_intents i ON i.event_id=e.event_id
          WHERE e.event_id=$1 AND i.venue_id=$2`,[claimed.event.eventId,venueId])).rows[0];
        if (!intent) throw new Error("Unknown coach intent; cross-owner ordering requires coordination");
        const head = (await tx.query("SELECT event_id FROM outbox_events WHERE aggregate_id=$1 AND status='pending' ORDER BY sequence LIMIT 1",[venueId])).rows[0];
        const now = Number((await tx.query(`SELECT ${DB_NOW} AS now`)).rows[0].now);
        if (!stream || stream.lease_event_id!==claimed.event.eventId || stream.lease_owner!==claimed.lease.owner
          || String(stream.fence)!==claimed.lease.token || Number(stream.lease_until_ms)<=now
          || intent.status!=="pending" || head?.event_id!==claimed.event.eventId) return "lease-lost" as const;
        if(now>=claimed.event.expiresAt) return "expired" as const;
        if (intent.session_id) {
          const session = await readSession(tx,venueId,intent.session_id);
          if (!session || venue.currentSessionId!==session.id || session.version!==Number(intent.session_version)
            || materialize(session,now)) return "superseded" as const;
        } else if (intent.venue_revision===null || Number(intent.venue_revision)!==venue.revision) return "superseded" as const;
        if(claimed.retryAt>now)return "blocked" as const;
        if(claimed.attempt>this.attempts)return "dead" as const;
        // Locks remain held while the actual transport admission/result runs.
        // No nested UoW or remote GET-only guard is used here.
        const lastNow = Number((await tx.query(`SELECT ${DB_NOW} AS now`)).rows[0].now);
        const budget = Math.min(this.sendMs,claimed.lease.until-lastNow,claimed.event.expiresAt-lastNow);
        if (budget<=0) return lastNow>=claimed.event.expiresAt ? "expired" as const : "lease-lost" as const;
        if(this.stopped)throw new Error("Publisher stopped");
        admissionAttempted = true;
        await this.send(Object.freeze({topic:claimed.event.topic,payload:claimed.event.payload,
          qos:claimed.event.channel==="control"?0:1,retain:false}),budget);
        return "published" as const;
      });
      if(result==="lease-lost"){
        await this.auditRevokedClaim(claim,"superseded");return result;
      }
      const outcome: OutboxSettlement = result==="blocked" ? {status:"pending",retryAt:claim.retryAt,reason:"backoff"}
        : result==="dead" ? {status:"dead",reason:"attempts-exhausted"} : {status:result};
      if(await this.repository.settle(claim.lease,outcome,Date.now()))return result;
      // The venue writer may revoke the lease after admission has completed.
      // Record only the observed result; never mutate a newer owner's event/lease.
      await this.auditRevokedClaim(claim,result==="blocked"?"pending":result);
      return "lease-lost";
    } catch (error) {
      // UoW timeout/unknown COMMIT can release DB locks while a callback is still
      // pending. Revoke transport admission immediately, never queue another send.
      this.stop();
      if(claim&&admissionAttempted){
        try{await this.auditRevokedClaim(claim,"unknown");}catch{/* Keep claimed evidence when SQL is unavailable. */}
      }
      if(claim && !admissionAttempted) {
        try {
          await this.repository.settle(claim.lease,claim.attempt>=this.attempts ? {status:"dead",reason:"attempts-exhausted"}
            : {status:"pending",retryAt:Math.min(claim.event.expiresAt,Date.now()+this.retryMs),reason:"delivery-failed"},Date.now());
        } catch { /* Leave the durable claim uncertain for explicit recovery. */ }
      }
      throw error;
    }
  }
  private async auditRevokedClaim(claim:OutboxClaim,outcome:string):Promise<void> {
    await this.uow.transaction(tx=>tx.query(`UPDATE outbox_claims SET outcome=$5,finished_at_ms=$6
      WHERE aggregate_id=$1 AND token=$2 AND owner=$3 AND event_id=$4 AND outcome='claimed'`,
    [claim.lease.aggregateId,claim.lease.token,claim.lease.owner,claim.event.eventId,outcome,Date.now()]));
  }
  private send(message: Readonly<OutboxMessage>, budget: number): Promise<void> {
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.stop();reject(new Error("Publisher admission deadline exceeded"));},budget);
      try {
        // publishNow must synchronously admit or reject before returning.
        this.transport.publishNow(message).then(()=>{clearTimeout(timer);resolve();},error=>{clearTimeout(timer);reject(error);});
      } catch(error){clearTimeout(timer);reject(error);}
    });
  }
}
