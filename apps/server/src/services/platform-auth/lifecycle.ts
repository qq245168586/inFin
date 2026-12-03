import { randomUUID } from 'node:crypto';
import type { PlatformUnitOfWork } from './ports.js';
import type { PlatformActor } from './account-ports.js';
import { requireActor } from './account-security.js';
import { rows } from './shared.js';

export const PLATFORM_LIFECYCLE_RPC = {
  coach: '/internal/coach/platform-lifecycle', device: '/internal/device/platform-lifecycle'
} as const;
type Recipient = keyof typeof PLATFORM_LIFECYCLE_RPC;
export interface LifecycleRpc { call<T>(path: string, body: unknown): Promise<T> }
export interface LifecycleStatus {
  eventId: string; revision: string; venueId: string; status: 'pending' | 'delivered';
  recipients: Array<{ owner: string; status: string; attempts: number }>;
}
export class PlatformLifecyclePending extends Error {
  readonly code = 'LIFECYCLE_PENDING';
  constructor(readonly operation: LifecycleStatus) { super('Venue change committed; cross-service delivery is still pending.'); }
}

/** At-least-once delivery; lease CAS fences stale acknowledgements. No RPC holds SQL locks. */
export class PostgresPlatformLifecycleDispatcher {
  private worker?: Promise<void>;
  private timer?: ReturnType<typeof setInterval>;
  private stopped = false;
  constructor(private readonly uow: PlatformUnitOfWork,
    private readonly recipients: Record<Recipient, LifecycleRpc>, private readonly now: () => number = Date.now) {}

  async read(eventId: string): Promise<LifecycleStatus | null> {
    if (!/^[a-f0-9-]{36}$/i.test(eventId)) return null;
    return this.uow.transaction(async tx => {
      const [event] = await rows(tx, 'SELECT id,event_key,revision::text,aggregate_id,delivered_at FROM platform_domain_events WHERE event_key=$1', [eventId]);
      if (!event) return null;
      const deliveries = await rows(tx, 'SELECT recipient,state,attempts FROM platform_event_deliveries WHERE event_id=$1 ORDER BY recipient', [event.id]);
      return { eventId: event.event_key, revision: event.revision, venueId: event.aggregate_id,
        status: event.delivered_at && deliveries.length === 2 && deliveries.every(d => d.state === 'delivered') ? 'delivered' : 'pending',
        recipients: deliveries.map(d => ({ owner: d.recipient, status: d.state, attempts: d.attempts })) };
    });
  }
  async operationStatus(actor: PlatformActor, eventId: string) {
    await this.uow.transaction(tx => requireActor(tx, actor, this.now()));
    return this.read(eventId);
  }
  async dispatch(limit = 16, eventId?: string): Promise<number> {
    if (this.stopped) return 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > 32) throw new Error('Invalid lifecycle batch');
    const claims = await this.uow.transaction(async tx => {
      const selected = await rows(tx, `SELECT d.event_id,d.recipient,e.payload FROM platform_event_deliveries d
        JOIN platform_domain_events e ON e.id=d.event_id
        WHERE d.state <> 'delivered' AND d.next_attempt_at <= clock_timestamp()
          AND (d.lease_until IS NULL OR d.lease_until <= clock_timestamp())
          AND ($1::uuid IS NULL OR e.event_key=$1)
          AND NOT EXISTS(SELECT 1 FROM platform_event_deliveries prior
            JOIN platform_domain_events previous ON previous.id=prior.event_id
            WHERE previous.aggregate_id=e.aggregate_id AND previous.revision < e.revision
              AND prior.recipient=d.recipient AND prior.state <> 'delivered')
        ORDER BY e.id,d.recipient LIMIT $2 FOR UPDATE OF d SKIP LOCKED`, [eventId ?? null, limit]);
      const claims = [];
      for (const row of selected) {
        const token = randomUUID();
        await tx.query(`UPDATE platform_event_deliveries SET state='in_flight',attempts=attempts+1,
          lease_token=$3,lease_until=clock_timestamp()+interval '90 seconds' WHERE event_id=$1 AND recipient=$2`, [row.event_id, row.recipient, token]);
        claims.push({ ...row, token });
      }
      return claims;
    });
    await Promise.all(claims.map(async claim => {
      let acknowledged = false;
      try {
        const response: any = await this.recipients[claim.recipient as Recipient].call(PLATFORM_LIFECYCLE_RPC[claim.recipient as Recipient], claim.payload);
        acknowledged = response?.status === 'applied' && response.eventId === claim.payload.eventId && response.revision === claim.payload.revision;
      } catch { /* Unknown remote outcome is retried with the same durable identity. */ }
      await this.uow.transaction(async tx => {
        // Serialize the final two ACKs so neither misses the other's commit.
        await tx.query('SELECT id FROM platform_domain_events WHERE id=$1 FOR UPDATE', [claim.event_id]);
        const updated = await tx.query(`UPDATE platform_event_deliveries SET state=$4,
          delivered_at=CASE WHEN $4='delivered' THEN clock_timestamp() ELSE NULL END,
          next_attempt_at=clock_timestamp()+LEAST(attempts,60)*interval '1 second',
          last_error_code=CASE WHEN $4='delivered' THEN NULL ELSE 'DELIVERY_UNCONFIRMED' END,
          lease_token=NULL,lease_until=NULL
          WHERE event_id=$1 AND recipient=$2 AND lease_token=$3 AND state='in_flight' AND lease_until>clock_timestamp()`,
          [claim.event_id, claim.recipient, claim.token, acknowledged ? 'delivered' : 'pending']);
        if (updated.rowCount && acknowledged) await tx.query(`UPDATE platform_domain_events e SET delivered_at=clock_timestamp()
          WHERE e.id=$1 AND (SELECT count(*) FROM platform_event_deliveries WHERE event_id=e.id)=2
            AND NOT EXISTS(SELECT 1 FROM platform_event_deliveries WHERE event_id=e.id AND state <> 'delivered')`, [claim.event_id]);
      });
    }));
    return claims.length;
  }
  async complete(eventId: string): Promise<LifecycleStatus> {
    try { await this.dispatch(2, eventId); } catch { /* Persisted work remains visible as pending. */ }
    const operation = await this.read(eventId);
    if (!operation) throw new Error('Lifecycle operation unavailable');
    if (operation.status !== 'delivered') throw new PlatformLifecyclePending(operation);
    return operation;
  }
  start() {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => {
      if (!this.worker) this.worker = this.dispatch().then(() => {}, () => {}).finally(() => { this.worker = undefined; });
    }, 1000);
    this.timer.unref();
  }
  async close() {
    this.stopped = true; if (this.timer) clearInterval(this.timer);
    await this.worker;
  }
}
