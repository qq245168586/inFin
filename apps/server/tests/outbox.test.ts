import assert from "node:assert/strict";
import { test } from "vitest";
import { enqueue, OutboxRelay } from "../src/services/outbox/index.js";
import type {
  OutboxDraft, OutboxEvent, OutboxLease, OutboxRepository, OutboxSettlement,
  OutboxTransaction, FencedPublisher, CurrentStateGuard
} from "../src/services/outbox/index.js";

// Contract double only: these tests do not establish database isolation or Broker ACLs.
class Repository implements OutboxRepository {
  rows: Array<{ event: OutboxEvent; attempt: number; retryAt: number; terminal: boolean }> = [];
  leases = new Map<string, OutboxLease>();
  fence = 0;
  settlements: OutboxSettlement[] = [];
  failSettlement = false;
  transaction() {
    const staged: OutboxEvent[] = [];
    const tx: OutboxTransaction = {
      append: async (draft) => {
        const sequence = 1 + [...this.rows.map(r => r.event), ...staged]
          .filter(e => e.aggregateId === draft.aggregateId).reduce((n, e) => Math.max(n, e.sequence), 0);
        const event = { ...draft, sequence };
        staged.push(event);
        return event;
      }
    };
    return { tx, commit: () => {
      this.rows.push(...staged.splice(0).map(event => ({ event, attempt: 0, retryAt: 0, terminal: false })));
    }, rollback: () => { staged.length = 0; } };
  }
  async claimHead(aggregateId: string, owner: string, now: number, leaseMs: number) {
    const active = this.leases.get(aggregateId);
    if (active && active.until > now) return null;
    const row = this.rows.filter(r => !r.terminal && r.event.aggregateId === aggregateId)
      .sort((a, b) => a.event.sequence - b.event.sequence)[0];
    if (!row) return null;
    const lease = { aggregateId, eventId: row.event.eventId, owner, token: String(++this.fence), until: now + leaseMs };
    this.leases.set(aggregateId, lease);
    // A backoff inspection is not another delivery attempt.
    if (row.retryAt <= now) row.attempt++;
    return { event: row.event, lease, attempt: row.attempt, retryAt: row.retryAt };
  }
  async isCurrent(lease: OutboxLease, now: number) {
    return this.leases.get(lease.aggregateId)?.token === lease.token && lease.until > now;
  }
  async settle(lease: OutboxLease, outcome: OutboxSettlement, now: number) {
    if (this.failSettlement) throw new Error("database unavailable");
    if (!await this.isCurrent(lease, now)) return false;
    const row = this.rows.find(r => r.event.eventId === lease.eventId)!;
    this.settlements.push(outcome);
    row.terminal = outcome.status !== "pending";
    if (outcome.status === "pending") row.retryAt = outcome.retryAt;
    this.leases.delete(lease.aggregateId);
    return true;
  }
}

const draft = (eventId = "e1", aggregateId = "venue-a", channel: "control" | "session" = "control"): OutboxDraft => ({
  eventId, aggregateId, channel, topic: `infini/tv/${channel}/${aggregateId}`,
  payload: '{"type":"preview_course"}', occurredAt: 100, expiresAt: 1000, schemaVersion: 1
});

function fixture() {
  const repository = new Repository();
  let now = 100;
  let superseded = false;
  let failure = false;
  let beforeSend: (() => void) | undefined;
  const sent: unknown[] = [];
  const guard: CurrentStateGuard = {
    withCurrentState: async (_event, send) => superseded ? "superseded" : send()
  };
  const publisher: FencedPublisher = {
    publish: async (message, permit) => {
      beforeSend?.();
      if (!await repository.isCurrent(permit.lease, now)) return "fenced";
      if (now >= permit.expiresAt) return "expired";
      if (failure) throw new Error("broker failure with secret payload");
      sent.push(message);
      return "accepted";
    }
  };
  const relay = (owner = "worker-a") => new OutboxRelay(repository, publisher, guard,
    { owner, leaseMs: 50, retryMs: 10, maxAttempts: 2, now: () => now });
  const add = async (value = draft()) => {
    const transaction = repository.transaction();
    await enqueue(transaction.tx, value);
    transaction.commit();
  };
  return { repository, publisher, guard, sent, relay, add,
    time: (value: number) => { now = value; },
    supersede: () => { superseded = true; },
    fail: (value = true) => { failure = value; },
    beforeSend: (value: () => void) => { beforeSend = value; } };
}

test("enqueue is invisible until commit; rollback never publishes", async () => {
  const f = fixture();
  const tx = f.repository.transaction();
  await enqueue(tx.tx, draft());
  assert.equal(await f.relay().tick("venue-a"), "idle");
  tx.rollback(); tx.commit();
  assert.equal(await f.relay().tick("venue-a"), "idle");
  await f.add();
  assert.equal(await f.relay().tick("venue-a"), "published");
});

test("committed enqueue preserves payload and allocates venue-local sequence", async () => {
  const f = fixture();
  await f.add(); await f.add(draft("e2")); await f.add(draft("e3", "venue-b"));
  assert.deepEqual(f.repository.rows.map(r => r.event.sequence), [1, 2, 1]);
  assert.equal(f.repository.rows[0].event.payload, draft().payload);
});

test.each(["control", "session"] as const)("%s keeps legacy wire payload, QoS and retain=false", async channel => {
  const f = fixture(); await f.add(draft("e1", "venue-a", channel));
  await f.relay().tick("venue-a");
  assert.deepEqual(f.sent, [{ topic: draft("e1", "venue-a", channel).topic,
    payload: draft().payload, qos: channel === "control" ? 0 : 1, retain: false }]);
  assert.equal(await f.relay().tick("venue-a"), "idle");
});

test("failed head blocks successors but not other venues; retry exhaustion is terminal", async () => {
  const f = fixture(); await f.add(); await f.add(draft("e2")); await f.add(draft("e3", "venue-b"));
  f.fail(); assert.equal(await f.relay().tick("venue-a"), "pending");
  assert.equal(await f.relay().tick("venue-a"), "blocked");
  f.fail(false); assert.equal(await f.relay().tick("venue-b"), "published");
  f.time(110); f.fail(); assert.equal(await f.relay().tick("venue-a"), "dead");
  f.fail(false); assert.equal(await f.relay().tick("venue-a"), "published");
  assert.equal(f.repository.rows[0].attempt, 2);
  assert.ok(!JSON.stringify(f.repository.settlements).includes("secret"));
});

test("expiration is inclusive and never replays an expired start", async () => {
  const f = fixture(); await f.add(); f.time(1000);
  assert.equal(await f.relay().tick("venue-a"), "expired"); assert.equal(f.sent.length, 0);
});

test("current terminal intent retires failed head during backoff", async () => {
  const f = fixture(); await f.add(); await f.add(draft("e2")); f.fail();
  await f.relay().tick("venue-a"); f.supersede();
  assert.equal(await f.relay().tick("venue-a"), "superseded");
  assert.equal(f.repository.rows[0].terminal, true); assert.equal(f.sent.length, 0);
});

test("guard failure closes publication and is bounded by retry budget", async () => {
  const f = fixture(); await f.add(); f.guard.withCurrentState = async () => { throw new Error("state unavailable"); };
  assert.equal(await f.relay().tick("venue-a"), "pending");
  f.time(110); assert.equal(await f.relay().tick("venue-a"), "dead"); assert.equal(f.sent.length, 0);
});

test("lease excludes competing workers including same owner", async () => {
  const f = fixture(); await f.add();
  const claim = await f.repository.claimHead("venue-a", "worker-a", 100, 50);
  assert.ok(claim); assert.equal(await f.relay().tick("venue-a"), "idle");
  assert.equal(await f.relay("worker-b").tick("venue-a"), "idle");
  f.time(150); assert.equal(await f.relay("worker-b").tick("venue-a"), "published");
  assert.equal(await f.repository.settle(claim.lease, { status: "published" }, 150), false);
});

test("lease lost while guard waits prevents send and stale acknowledgement", async () => {
  const f = fixture(); await f.add();
  f.guard.withCurrentState = async (_event, send) => {
    f.time(150); await f.repository.claimHead("venue-a", "worker-b", 150, 50); return send();
  };
  assert.equal(await f.relay().tick("venue-a"), "lease-lost");
  assert.equal(f.sent.length, 0); assert.equal(f.repository.settlements.length, 0);
});

test("publisher fences lease loss after relay's final check", async () => {
  const f = fixture(); await f.add(); f.beforeSend(() => { f.time(150); });
  assert.equal(await f.relay().tick("venue-a"), "lease-lost"); assert.equal(f.sent.length, 0);
});

test("deadline is rechecked after guard wait", async () => {
  const f = fixture(); await f.add({ ...draft(), expiresAt: 120 });
  f.guard.withCurrentState = async (_event, send) => { f.time(120); return send(); };
  assert.equal(await f.relay().tick("venue-a"), "expired"); assert.equal(f.sent.length, 0);
});

test("publisher enforces deadline at transport admission too", async () => {
  const f = fixture(); await f.add({ ...draft(), expiresAt: 120 }); f.beforeSend(() => f.time(120));
  assert.equal(await f.relay().tick("venue-a"), "expired"); assert.equal(f.sent.length, 0);
});

test("publish then acknowledgement loss may duplicate; never claim exactly-once", async () => {
  const f = fixture(); await f.add(); f.repository.failSettlement = true;
  await assert.rejects(f.relay().tick("venue-a"), /database unavailable/);
  assert.equal(f.sent.length, 1);
  f.repository.failSettlement = false; f.time(150);
  assert.equal(await f.relay().tick("venue-a"), "published"); assert.equal(f.sent.length, 2);
});

test("crashed claims consume budget and eventually unblock the venue", async () => {
  const f = fixture(); await f.add();
  await f.repository.claimHead("venue-a", "crashed", 100, 10);
  await f.repository.claimHead("venue-a", "crashed", 110, 10);
  f.time(120); assert.equal(await f.relay().tick("venue-a"), "dead"); assert.equal(f.sent.length, 0);
});

test("retry succeeds in order without adding any wire metadata", async () => {
  const f = fixture(); await f.add(); await f.add({ ...draft("e2"), payload: '{"type":"terminate"}' });
  f.fail(); await f.relay().tick("venue-a"); f.time(110); f.fail(false);
  assert.equal(await f.relay().tick("venue-a"), "published");
  assert.equal(await f.relay().tick("venue-a"), "published");
  assert.deepEqual(f.sent.map((m: any) => m.payload), [draft().payload, '{"type":"terminate"}']);
});

test("terminal guard can retire only obsolete start then admit current terminate", async () => {
  const f = fixture(); await f.add(); await f.add(draft("terminate"));
  f.guard.withCurrentState = async (event, send) => event.eventId === "e1" ? "superseded" : send();
  assert.equal(await f.relay().tick("venue-a"), "superseded");
  assert.equal(await f.relay().tick("venue-a"), "published"); assert.equal(f.sent.length, 1);
});

test("failure reaching event deadline retires instead of scheduling replay", async () => {
  const f = fixture(); await f.add({ ...draft(), expiresAt: 120 });
  f.publisher.publish = async () => { f.time(120); throw new Error("timeout"); };
  assert.equal(await f.relay().tick("venue-a"), "expired");
  assert.equal(f.repository.settlements[0].status, "expired");
});

test("retry backoff never extends beyond the event deadline", async () => {
  const f = fixture(); await f.add({ ...draft(), expiresAt: 105 }); f.fail();
  assert.equal(await f.relay().tick("venue-a"), "pending");
  assert.deepEqual(f.repository.settlements[0], { status: "pending", retryAt: 105, reason: "delivery-failed" });
  f.time(105); assert.equal(await f.relay().tick("venue-a"), "expired");
});

test("late transport completion cannot acknowledge an expired lease", async () => {
  const f = fixture(); await f.add();
  f.publisher.publish = async () => { f.time(150); return "accepted"; };
  assert.equal(await f.relay().tick("venue-a"), "lease-lost");
  assert.equal(f.repository.settlements.length, 0);
});

test("concurrent relay calls publish a venue head only once with exclusive claim", async () => {
  const f = fixture(); await f.add();
  assert.deepEqual((await Promise.all([f.relay().tick("venue-a"), f.relay().tick("venue-a")])).sort(), ["idle", "published"]);
  assert.equal(f.sent.length, 1);
});

test("enqueue propagates transaction failure without publish or commit", async () => {
  await assert.rejects(enqueue({ append: async () => { throw new Error("rolled back"); } }, draft()), /rolled back/);
});

test.each([{ leaseMs: 0 }, { retryMs: -1 }, { maxAttempts: 1.5 }, { owner: " " }])(
  "relay rejects unbounded/invalid configuration %j", invalid => {
    const f = fixture();
    assert.throws(() => new OutboxRelay(f.repository, f.publisher, f.guard,
      { owner: "test", leaseMs: 50, retryMs: 10, maxAttempts: 2, now: () => 100, ...invalid }));
  });

test.each([
  { expiresAt: 100 }, { expiresAt: Infinity }, { occurredAt: -1 }, { eventId: "" },
  { aggregateId: " " }, { schemaVersion: 0 }, { payload: "not-json" }, { channel: "other" },
  { topic: "infini/+/control" }
])("rejects malformed enqueue %j before touching transaction", async invalid => {
  let writes = 0;
  await assert.rejects(enqueue({ append: async () => { writes++; throw new Error("unexpected"); } },
    { ...draft(), ...invalid } as OutboxDraft));
  assert.equal(writes, 0);
});
