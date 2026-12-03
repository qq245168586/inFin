export interface OutboxDraft {
  readonly eventId: string;
  /** Venue ID; all participating writers must share this ordering authority. */
  readonly aggregateId: string;
  readonly channel: "control" | "session";
  readonly topic: string;
  /** Already adapted legacy JSON, not an envelope containing outbox metadata. */
  readonly payload: string;
  readonly occurredAt: number;
  readonly expiresAt: number;
  readonly schemaVersion: number;
}

export interface OutboxEvent extends OutboxDraft {
  readonly sequence: number;
}

export interface OutboxTransaction {
  /**
   * Append on the caller's active business transaction, never autocommit.
   * Allocate sequence under the venue lock; enforce unique eventId and
   * (aggregateId, sequence). Rollback removes both business change and event.
   */
  append(draft: OutboxDraft): Promise<OutboxEvent>;
}

export async function enqueue(transaction: OutboxTransaction, draft: OutboxDraft): Promise<OutboxEvent> {
  if (!draft.eventId?.trim() || !draft.aggregateId?.trim() || !draft.topic?.trim()
    || /[+#\u0000]/.test(draft.topic)
    || !["control", "session"].includes(draft.channel)
    || !Number.isSafeInteger(draft.schemaVersion) || draft.schemaVersion < 1
    || !Number.isSafeInteger(draft.occurredAt) || draft.occurredAt < 0
    || !Number.isSafeInteger(draft.expiresAt) || draft.expiresAt <= draft.occurredAt
    || typeof draft.payload !== "string") {
    throw new Error("Invalid outbox event");
  }
  JSON.parse(draft.payload);
  return transaction.append({ ...draft });
}

export interface OutboxLease {
  readonly aggregateId: string;
  readonly eventId: string;
  readonly owner: string;
  /** Opaque, never reused; SQL BIGINT should be represented losslessly. */
  readonly token: string;
  readonly until: number;
}

export interface OutboxClaim {
  readonly event: OutboxEvent;
  readonly lease: OutboxLease;
  readonly attempt: number;
  readonly retryAt: number;
}

export type OutboxSettlement =
  | { status: "published" | "expired" | "superseded" }
  | { status: "dead"; reason: "attempts-exhausted" }
  | { status: "pending"; retryAt: number; reason: "delivery-failed" | "backoff" };

export interface OutboxRepository {
  /**
   * Atomically claim ONLY the lowest nonterminal committed sequence, under a
   * venue-wide lease (even for the same owner). Never SKIP LOCKED to a later
   * event in this venue. Inspect backoff heads too, to retire stale intent.
   * Increment durable attempt before returning a due head; not during backoff.
   * Reclaims after crashes consume attempts. Use authoritative database time.
   */
  claimHead(aggregateId: string, owner: string, now: number, leaseMs: number): Promise<OutboxClaim | null>;
  isCurrent(lease: OutboxLease, now: number): Promise<boolean>;
  /** CAS on venue + event + owner + token AND unexpired lease; releases lease. */
  settle(lease: OutboxLease, outcome: OutboxSettlement, now: number): Promise<boolean>;
}

export interface OutboxMessage {
  readonly topic: string;
  readonly payload: string;
  readonly qos: 0 | 1;
  readonly retain: false;
}

export interface FencedPublisher {
  /**
   * At actual transport admission, reject revoked/expired leases and events.
   * Enforce fencing at the sole publishing authority, NOT just a preflight DB
   * read. Bound completion by the permit deadline and never queue an offline
   * send beyond it. No direct fallback bypassing this authority is permitted.
   * "accepted" is a transport result, not a TV acknowledgement (especially QoS 0).
   */
  publish(message: OutboxMessage, permit: { lease: OutboxLease; expiresAt: number }):
    Promise<"accepted" | "fenced" | "expired">;
}

export type DispatchResult = "published" | "expired" | "superseded" | "lease-lost" | "blocked";

export interface CurrentStateGuard {
  /**
   * Reconcile authoritative current intent with this event. Return superseded
   * for an obsolete intent; otherwise invoke send exactly once. Serialize
   * current-state changes through transport admission, not merely a GET before
   * send. Bound waits by lease/deadline; unavailable state must throw, not allow.
   * Already admitted/in-flight MQTT messages cannot be recalled.
   */
  withCurrentState(event: OutboxEvent, send: () => Promise<DispatchResult>, lease: OutboxLease): Promise<DispatchResult>;
}

export interface RelayOptions {
  owner: string;
  leaseMs: number;
  retryMs: number;
  maxAttempts: number;
  now: () => number;
}

export type RelayResult = DispatchResult | "idle" | "pending" | "dead";

export class OutboxRelay {
  private readonly options: Readonly<RelayOptions>;

  constructor(
    private readonly repository: OutboxRepository,
    private readonly publisher: FencedPublisher,
    private readonly guard: CurrentStateGuard,
    options: RelayOptions
  ) {
    if (!options.owner.trim() || [options.leaseMs, options.retryMs, options.maxAttempts]
      .some(value => !Number.isSafeInteger(value) || value <= 0)) {
      throw new Error("Invalid outbox relay options");
    }
    this.options = { ...options };
  }

  /** One bounded head per call; scheduler controls fairness across venues. */
  async tick(aggregateId: string): Promise<RelayResult> {
    const { owner, leaseMs, retryMs, maxAttempts, now } = this.options;
    const claim = await this.repository.claimHead(aggregateId, owner, now(), leaseMs);
    if (!claim) return "idle";
    const { event, lease } = claim;
    let outcome: OutboxSettlement;
    let result: RelayResult;

    try {
      if (now() >= event.expiresAt) {
        result = "expired";
      } else if (claim.attempt > maxAttempts) {
        result = "dead";
      } else {
        result = await this.guard.withCurrentState(event, async () => {
          if (!await this.repository.isCurrent(lease, now()) || now() >= lease.until) return "lease-lost";
          if (now() >= event.expiresAt) return "expired";
          if (now() < claim.retryAt) return "blocked";
          const published = await this.publisher.publish({
            topic: event.topic, payload: event.payload,
            qos: event.channel === "control" ? 0 : 1, retain: false
          }, { lease, expiresAt: event.expiresAt });
          return published === "accepted" ? "published" : published === "fenced" ? "lease-lost" : "expired";
        }, lease);
      }
      if (result === "lease-lost") return result;
      outcome = result === "dead" ? { status: "dead", reason: "attempts-exhausted" }
        : result === "blocked" ? { status: "pending", retryAt: claim.retryAt, reason: "backoff" }
        : { status: result };
    } catch {
      // Do not persist arbitrary adapter errors: they may contain credentials/payloads.
      if (now() >= event.expiresAt) {
        result = "expired"; outcome = { status: "expired" };
      } else if (claim.attempt >= maxAttempts) {
        result = "dead"; outcome = { status: "dead", reason: "attempts-exhausted" };
      } else {
        result = "pending";
        outcome = { status: "pending", retryAt: Math.min(event.expiresAt, now() + retryMs), reason: "delivery-failed" };
      }
    }

    // A failed acknowledgement must not be treated as a failed publish. Leave
    // the claim recoverable; a later attempt can duplicate the transport send.
    return await this.repository.settle(lease, outcome, now()) ? result : "lease-lost";
  }
}
