import type { QueryResult, QueryResultRow } from "pg";
import { enqueue } from "./index.js";
import type { OutboxDraft, OutboxEvent, OutboxTransaction, OutboxRepository, OutboxLease, OutboxClaim, OutboxSettlement } from "./index.js";

/** Structural ports compatible with data/postgres; no pool or autocommit escape. */
export interface OutboxPostgresExecutor {
  query<T extends QueryResultRow = QueryResultRow>(sql: string, values?: readonly unknown[]): Promise<QueryResult<T>>;
}
export interface OutboxPostgresUnitOfWork {
  transaction<T>(work: (tx: OutboxPostgresExecutor) => Promise<T>): Promise<T>;
}

const CLOCK = "floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint";
function safeNumber(value: unknown): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Invalid outbox numeric value");
  return n;
}
function identifier(value: string): void {
  if (typeof value !== "string" || !value.trim() || value.length > 191) throw new Error("Invalid outbox identifier");
}
function decode(row: QueryResultRow): OutboxEvent {
  return { eventId: row.event_id, aggregateId: row.aggregate_id, sequence: safeNumber(row.sequence),
    channel: row.channel, topic: row.topic, payload: row.payload, occurredAt: safeNumber(row.occurred_at_ms),
    expiresAt: safeNumber(row.expires_at_ms), schemaVersion: safeNumber(row.schema_version) };
}

export class PostgresOutboxTransaction implements OutboxTransaction {
  constructor(private readonly tx: OutboxPostgresExecutor) {}

  append(draft: OutboxDraft): Promise<OutboxEvent> {
    // Reuse core validation even when an application calls append directly.
    return enqueue({ append: value => this.insert(value) }, draft);
  }

  private async insert(draft: OutboxDraft): Promise<OutboxEvent> {
    identifier(draft.eventId); identifier(draft.aggregateId);
    await this.tx.query("INSERT INTO outbox_streams (aggregate_id) VALUES ($1) ON CONFLICT (aggregate_id) DO NOTHING", [draft.aggregateId]);
    // UPDATE takes the same stream row lock as claim/settle. Increment and event
    // insertion are part of the caller's business transaction, never autonomous.
    const sequence = await this.tx.query<{ last_sequence: string }>(
      "UPDATE outbox_streams SET last_sequence = last_sequence + 1 WHERE aggregate_id = $1 RETURNING last_sequence", [draft.aggregateId]);
    const result = { ...draft, sequence: safeNumber(sequence.rows[0].last_sequence) };
    await this.tx.query(`INSERT INTO outbox_events
      (event_id, aggregate_id, sequence, channel, topic, payload, occurred_at_ms, expires_at_ms, schema_version)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [result.eventId, result.aggregateId, result.sequence, result.channel, result.topic,
      result.payload, result.occurredAt, result.expiresAt, result.schemaVersion]);
    return result;
  }
}

export class PostgresOutboxRepository implements OutboxRepository {
  constructor(private readonly uow: OutboxPostgresUnitOfWork) {}

  async claimHead(aggregateId: string, owner: string, _now: number, leaseMs: number): Promise<OutboxClaim | null> {
    identifier(aggregateId); identifier(owner);
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 1 || leaseMs > 300_000) throw new Error("Invalid outbox lease duration");
    return this.uow.transaction(async tx => {
      const stream = (await tx.query("SELECT * FROM outbox_streams WHERE aggregate_id = $1 FOR UPDATE", [aggregateId])).rows[0];
      if (!stream) return null;
      // Transaction-start timestamps go stale during lock waits. Read DB wall
      // time only after acquiring the ordering lock.
      const now = safeNumber((await tx.query(`SELECT ${CLOCK} AS now`)).rows[0].now);
      if (stream.lease_until_ms !== null && safeNumber(stream.lease_until_ms) > now) return null;
      const row = (await tx.query(`SELECT * FROM outbox_events WHERE aggregate_id = $1 AND status = 'pending'
        ORDER BY sequence LIMIT 1 FOR UPDATE`, [aggregateId])).rows[0];
      if (!row) return null;
      const retryAt = safeNumber(row.retry_at_ms);
      const due = retryAt <= now;
      const attempt = safeNumber(row.attempts) + (due ? 1 : 0);
      if (!Number.isSafeInteger(attempt)) throw new Error("Outbox attempts exhausted numeric range");
      const until = now + leaseMs;
      const token = String((await tx.query(`UPDATE outbox_streams SET fence = fence + 1,
        lease_event_id = $2, lease_owner = $3, lease_until_ms = $4
        WHERE aggregate_id = $1 RETURNING fence`, [aggregateId, row.event_id, owner, until])).rows[0].fence);
      await tx.query(`UPDATE outbox_claims SET outcome = 'unknown', finished_at_ms = $2
        WHERE aggregate_id = $1 AND outcome = 'claimed'`, [aggregateId, now]);
      await tx.query("UPDATE outbox_events SET attempts = $2 WHERE event_id = $1", [row.event_id, attempt]);
      await tx.query(`INSERT INTO outbox_claims
        (aggregate_id,token,event_id,owner,attempt,due,claimed_at_ms,lease_until_ms)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [aggregateId, token, row.event_id, owner, attempt, due, now, until]);
      return { event: decode(row), lease: { aggregateId, eventId: row.event_id, owner, token, until }, attempt, retryAt };
    });
  }

  async isCurrent(lease: OutboxLease, _now: number): Promise<boolean> {
    return this.uow.transaction(async tx => (await tx.query(`SELECT 1 FROM outbox_streams
      WHERE aggregate_id = $1 AND lease_event_id = $2 AND lease_owner = $3 AND fence = $4
      AND lease_until_ms = $5 AND lease_until_ms > ${CLOCK}`, this.leaseValues(lease))).rowCount === 1);
  }

  async settle(lease: OutboxLease, outcome: OutboxSettlement, _now: number): Promise<boolean> {
    if (outcome.status === "pending" && (!Number.isSafeInteger(outcome.retryAt) || outcome.retryAt < 0)) {
      throw new Error("Invalid outbox retry deadline");
    }
    return this.uow.transaction(async tx => {
      // Explicit lock first: a WHERE clock test evaluated before a blocked
      // UPDATE is not sufficient proof that the lease is still valid afterward.
      await tx.query("SELECT aggregate_id FROM outbox_streams WHERE aggregate_id = $1 FOR UPDATE", [lease.aggregateId]);
      const released = await tx.query(`UPDATE outbox_streams SET lease_event_id = NULL, lease_owner = NULL, lease_until_ms = NULL
        WHERE aggregate_id = $1 AND lease_event_id = $2 AND lease_owner = $3 AND fence = $4
        AND lease_until_ms = $5 AND lease_until_ms > ${CLOCK}`, this.leaseValues(lease));
      if (released.rowCount !== 1) return false;
      const now = safeNumber((await tx.query(`SELECT ${CLOCK} AS now`)).rows[0].now);
      const reason = "reason" in outcome ? outcome.reason : null;
      const updated = await tx.query(`UPDATE outbox_events SET status = $2, last_reason = $3,
        retry_at_ms = CASE WHEN $2 = 'pending' THEN LEAST($4::bigint, expires_at_ms) ELSE retry_at_ms END,
        settled_at_ms = CASE WHEN $2 = 'pending' THEN NULL ELSE $5::bigint END
        WHERE event_id = $1 AND aggregate_id = $6 AND status = 'pending'`,
      [lease.eventId, outcome.status, reason, outcome.status === "pending" ? outcome.retryAt : 0, now, lease.aggregateId]);
      if (updated.rowCount !== 1) throw new Error("Outbox settlement invariant violated");
      const audited = await tx.query(`UPDATE outbox_claims SET outcome = $3, finished_at_ms = $4
        WHERE aggregate_id = $1 AND token = $2 AND outcome = 'claimed'`, [lease.aggregateId, lease.token, outcome.status, now]);
      if (audited.rowCount !== 1) throw new Error("Outbox claim audit invariant violated");
      return true;
    });
  }

  private leaseValues(lease: OutboxLease): unknown[] {
    return [lease.aggregateId, lease.eventId, lease.owner, lease.token, lease.until];
  }
}
