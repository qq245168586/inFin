import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, test } from "vitest";
import pg from "pg";
import { createPgUnitOfWork, type PgUnitOfWork } from "../src/data/postgres/index.js";
import { enqueue, OutboxRelay, type OutboxDraft, type OutboxTransaction } from "../src/services/outbox/index.js";
import { PostgresOutboxRepository, PostgresOutboxTransaction } from "../src/services/outbox/postgres.js";

// Explicit opt-in only. Configured connection/setup failures are failures, never skips.
const configured = ["HOST", "PORT", "USER", "PASSWORD", "DATABASE", "TEST_ALLOW_CREATE"]
  .some(name => process.env[`INFINI_POSTGRES_${name}`] !== undefined);
describe.skipIf(!configured && process.env.CI !== "true")("outbox real PostgreSQL 17", () => {
  const suffix = randomBytes(8).toString("hex");
  const database = `infini_rehearsal_outbox_${suffix}`;
  const user = `outbox_${suffix}`;
  const password = randomBytes(24).toString("hex");
  const host = process.env.INFINI_POSTGRES_HOST!;
  const port = Number(process.env.INFINI_POSTGRES_PORT);
  const adminConfig = { host, port, user: process.env.INFINI_POSTGRES_USER,
    password: process.env.INFINI_POSTGRES_PASSWORD, database: process.env.INFINI_POSTGRES_DATABASE || "postgres" };
  const config = { host, port, user, password, database, allowInsecureLoopback: true };
  let admin: pg.Client;
  let observer: pg.Client;
  let uow: PgUnitOfWork;
  let repository: PostgresOutboxRepository;
  const units: PgUnitOfWork[] = [];
  let createdDatabase = false;
  let createdRole = false;
  const event = (id: string, venue = id, expiresAt = Date.now() + 60_000): OutboxDraft => ({
    eventId: id, aggregateId: venue, channel: "control", topic: `infini/tv/control/${venue}`,
    payload: '{ "type": "preview_course", "courseId": 7 }', occurredAt: Date.now() - 1000,
    expiresAt, schemaVersion: 1
  });
  const add = (draft: OutboxDraft) => uow.transaction(tx => enqueue(new PostgresOutboxTransaction(tx), draft));
  const rows = async (sql: string, values: unknown[] = []) => (await observer.query(sql, values)).rows;
  const relay = (repo = repository, publish = async () => "accepted" as const) => new OutboxRelay(repo,
    { publish }, { withCurrentState: async (_event, send) => send() },
    { owner: "relay", leaseMs: 500, retryMs: 200, maxAttempts: 3, now: Date.now });

  beforeAll(async () => {
    assert.equal(process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE, "1", "Explicit test database creation opt-in required");
    assert.ok(host && adminConfig.password !== undefined, "Explicit PG host and admin password required");
    assert.ok(Number.isInteger(port) && port > 0 && adminConfig.user, "Explicit PG port and admin user required");
    admin = new pg.Client(adminConfig); await admin.connect();
    assert.equal(Math.floor(Number((await admin.query("SHOW server_version_num")).rows[0].server_version_num) / 10_000), 17);
    // Identifiers and password below are exclusively generated hexadecimal, never user SQL.
    await admin.query(`CREATE DATABASE "${database}"`); createdDatabase = true;
    await admin.query(`CREATE ROLE "${user}" LOGIN PASSWORD '${password}'`); createdRole = true;
    observer = new pg.Client({ ...adminConfig, database }); await observer.connect();
    const ddl = await readFile(new URL("../src/services/outbox/001-outbox.sql", import.meta.url), "utf8");
    await observer.query(ddl);
    await observer.query("CREATE TABLE business_fixture (id VARCHAR(191) PRIMARY KEY, value INT NOT NULL)");
    await observer.query(`GRANT USAGE ON SCHEMA public TO "${user}"`);
    await observer.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${user}"`);
    uow = createPgUnitOfWork(config); units.push(uow);
    repository = new PostgresOutboxRepository(uow);
  }, 20_000);

  afterAll(async () => {
    try { await Promise.all(units.map(unit => unit.close())); }
    finally {
      await observer?.end();
      if (admin) {
        try { if (createdDatabase) await admin.query(`DROP DATABASE "${database}"`); }
        finally {
          try { if (createdRole) await admin.query(`DROP ROLE "${user}"`); }
          finally { await admin.end(); }
        }
      }
    }
  });

  test("business row + enqueue roll back together; transaction adapter rejects use after close", async () => {
    let saved: OutboxTransaction;
    await assert.rejects(uow.transaction(async tx => {
      await tx.query("INSERT INTO business_fixture VALUES ($1, $2)", ["rollback", 1]);
      saved = new PostgresOutboxTransaction(tx);
      await enqueue(saved, event("rollback"));
      throw new Error("abort business");
    }), /abort business/);
    assert.equal((await rows("SELECT * FROM business_fixture WHERE id = 'rollback'")).length, 0);
    assert.equal((await rows("SELECT * FROM outbox_events WHERE event_id = 'rollback'")).length, 0);
    assert.equal((await rows("SELECT * FROM outbox_streams WHERE aggregate_id = 'rollback'")).length, 0);
    await assert.rejects(enqueue(saved!, event("closed")), /TRANSACTION_CLOSED/);
  });

  test("uncommitted events are invisible from an independent connection; commit persists both", async () => {
    await uow.transaction(async tx => {
      await tx.query("INSERT INTO business_fixture VALUES ($1, $2)", ["commit", 2]);
      await enqueue(new PostgresOutboxTransaction(tx), event("commit"));
      assert.equal((await rows("SELECT * FROM outbox_events WHERE event_id = 'commit'")).length, 0);
      assert.equal((await rows("SELECT * FROM business_fixture WHERE id = 'commit'")).length, 0);
    });
    assert.equal((await rows("SELECT * FROM business_fixture WHERE id = 'commit'"))[0].value, 2);
    const claim = await repository.claimHead("commit", "worker", 0, 500);
    assert.equal(claim!.event.payload, event("commit").payload);
    assert.equal(claim!.event.sequence, 1);
  });

  test("concurrent enqueue serializes sequences and duplicate event rolls back business write", async () => {
    await Promise.all(Array.from({ length: 4 }, (_, i) => add(event(`ordered-${i}`, "ordered"))));
    assert.deepEqual((await rows("SELECT sequence FROM outbox_events WHERE aggregate_id = 'ordered' ORDER BY sequence")).map(r => Number(r.sequence)), [1, 2, 3, 4]);
    await assert.rejects(uow.transaction(async tx => {
      await tx.query("INSERT INTO business_fixture VALUES ('duplicate', 3)");
      await enqueue(new PostgresOutboxTransaction(tx), event("ordered-0", "ordered"));
    }));
    assert.equal((await rows("SELECT * FROM business_fixture WHERE id = 'duplicate'")).length, 0);
    assert.equal((await add(event("ordered-next", "ordered"))).sequence, 5);
  });

  test("concurrent claims have one owner, even when owner labels match", async () => {
    await add(event("race"));
    const claims = await Promise.all(Array.from({ length: 4 }, () => repository.claimHead("race", "same", 0, 5000)));
    assert.equal(claims.filter(Boolean).length, 1);
    assert.equal((await rows("SELECT * FROM outbox_claims WHERE aggregate_id = 'race'")).length, 1);
  });

  test("runtime role has DML only; SQL-shaped IDs remain parameterized data", async () => {
    const client = new pg.Client({ host, port, user, password, database });
    await client.connect();
    try {
      await assert.rejects(client.query("CREATE TABLE forbidden (id int)"), /permission denied/);
      await assert.rejects(client.query("DROP TABLE outbox_events"), /must be owner/);
    } finally { await client.end(); }
    const id = "venue'); DROP TABLE outbox_events; --";
    await add(event(id, id));
    assert.equal((await repository.claimHead(id, "worker", 0, 1000))!.event.eventId, id);
  });

  test("database clock fences expired and replaced leases, including stale owner/event/token", async () => {
    await add(event("fence"));
    const old = (await repository.claimHead("fence", "old", Number.MAX_SAFE_INTEGER, 80))!;
    assert.equal(await repository.isCurrent(old.lease, Number.MAX_SAFE_INTEGER), true);
    assert.equal(await repository.isCurrent({ ...old.lease, owner: "forged" }, 0), false);
    assert.equal(await repository.isCurrent({ ...old.lease, eventId: "other" }, 0), false);
    await delay(100);
    assert.equal(await repository.isCurrent(old.lease, 0), false);
    assert.equal(await repository.settle(old.lease, { status: "published" }, 0), false);
    const next = (await repository.claimHead("fence", "new", 0, 1000))!;
    assert.ok(BigInt(next.lease.token) > BigInt(old.lease.token));
    assert.equal(next.attempt, 2);
    assert.equal(await repository.settle(old.lease, { status: "published" }, 0), false);
    assert.equal(await repository.settle(next.lease, { status: "published" }, 0), true);
    assert.equal(await repository.settle(next.lease, { status: "published" }, 0), false);
  });

  test("claim uses clock after row-lock wait, not PostgreSQL transaction-start time", async () => {
    await add(event("lock-clock"));
    const old = (await repository.claimHead("lock-clock", "old", 0, 200))!;
    let locked!: () => void;
    let release!: () => void;
    const ready = new Promise<void>(resolve => { locked = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    const locker = uow.transaction(async tx => {
      await tx.query("SELECT aggregate_id FROM outbox_streams WHERE aggregate_id = 'lock-clock' FOR UPDATE");
      locked(); await hold;
    });
    await ready;
    const waiting = repository.claimHead("lock-clock", "new", 0, 1000);
    await delay(250); release();
    const [replacement] = await Promise.all([waiting, locker]);
    assert.ok(replacement); assert.notEqual(replacement.lease.token, old.lease.token);
    assert.equal(await repository.settle(old.lease, { status: "published" }, 0), false);
  });

  test("settlement rechecks expiry after lock wait and cannot release stale ownership", async () => {
    await add(event("settle-clock"));
    const claim = (await repository.claimHead("settle-clock", "old", 0, 200))!;
    let locked!: () => void;
    let release!: () => void;
    const ready = new Promise<void>(resolve => { locked = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    const locker = uow.transaction(async tx => {
      await tx.query("SELECT aggregate_id FROM outbox_streams WHERE aggregate_id = 'settle-clock' FOR UPDATE");
      locked(); await hold;
    });
    await ready;
    const waiting = repository.settle(claim.lease, { status: "published" }, 0);
    await delay(250); release();
    assert.equal((await Promise.all([waiting, locker]))[0], false);
    assert.equal((await rows("SELECT status FROM outbox_events WHERE event_id = 'settle-clock'"))[0].status, "pending");
  });

  test("fence remains lossless above JS safe integer range", async () => {
    await add(event("big-fence"));
    await observer.query("UPDATE outbox_streams SET fence = 9007199254740992 WHERE aggregate_id = 'big-fence'");
    const claim = (await repository.claimHead("big-fence", "worker", 0, 1000))!;
    assert.equal(claim.lease.token, "9007199254740993");
    assert.equal(await repository.isCurrent({ ...claim.lease, token: "9007199254740992" }, 0), false);
    assert.equal(await repository.settle(claim.lease, { status: "published" }, 0), true);
  });

  test("settlement failure rolls back release, event status and audit atomically", async () => {
    await add(event("atomic-settle"));
    const claim = (await repository.claimHead("atomic-settle", "worker", 0, 2000))!;
    const broken = new PostgresOutboxRepository({ transaction: work => uow.transaction(async tx => {
      const value = await work(tx);
      throw new Error(`injected before commit: ${value}`);
    }) });
    await assert.rejects(broken.settle(claim.lease, { status: "published" }, 0), /injected/);
    assert.equal(await repository.isCurrent(claim.lease, 0), true);
    assert.equal((await rows("SELECT status FROM outbox_events WHERE event_id = 'atomic-settle'"))[0].status, "pending");
    assert.equal((await rows("SELECT outcome FROM outbox_claims WHERE event_id = 'atomic-settle'"))[0].outcome, "claimed");
    assert.equal(await repository.settle(claim.lease, { status: "published" }, 0), true);
  });

  test("failed head backoff blocks successor, not another venue; superseded head retires", async () => {
    await add(event("backoff-1", "backoff")); await add(event("backoff-2", "backoff")); await add(event("independent"));
    const first = (await repository.claimHead("backoff", "worker", 0, 1000))!;
    await repository.settle(first.lease, { status: "pending", retryAt: Date.now() + 10_000, reason: "delivery-failed" }, 0);
    const inspect = (await repository.claimHead("backoff", "worker", Number.MAX_SAFE_INTEGER, 1000))!;
    assert.equal(inspect.event.eventId, "backoff-1"); assert.equal(inspect.attempt, 1);
    await repository.settle(inspect.lease, { status: "pending", retryAt: inspect.retryAt, reason: "backoff" }, 0);
    assert.equal(await relay().tick("backoff"), "blocked");
    assert.equal(await relay().tick("independent"), "published");
    const retire = (await repository.claimHead("backoff", "worker", 0, 1000))!;
    await repository.settle(retire.lease, { status: "superseded" }, 0);
    assert.equal((await repository.claimHead("backoff", "worker", 0, 1000))!.event.eventId, "backoff-2");
  });

  test("expired head retires without publishing and next valid event can run", async () => {
    await add(event("expired", "expiry", Date.now() - 100)); await add(event("valid", "expiry"));
    let sends = 0;
    const worker = relay(repository, async () => { sends++; return "accepted"; });
    assert.equal(await worker.tick("expiry"), "expired"); assert.equal(sends, 0);
    assert.equal(await worker.tick("expiry"), "published"); assert.equal(sends, 1);
  });

  test("failed send retries only after durable backoff and exhausted attempts unblock next head", async () => {
    await add(event("retry-1", "retry")); await add(event("retry-2", "retry"));
    let attempts = 0;
    const worker = relay(repository, async () => { attempts++; throw new Error("transport unavailable"); });
    assert.equal(await worker.tick("retry"), "pending");
    assert.equal(await worker.tick("retry"), "blocked"); assert.equal(attempts, 1);
    await delay(220); assert.equal(await worker.tick("retry"), "pending");
    await delay(220); assert.equal(await worker.tick("retry"), "dead");
    assert.equal(attempts, 3);
    assert.equal(await relay().tick("retry"), "published");
    assert.deepEqual((await rows("SELECT event_id, status, attempts FROM outbox_events WHERE aggregate_id = 'retry' ORDER BY sequence"))
      .map(row => [row.event_id, row.status, Number(row.attempts)]), [["retry-1", "dead", 3], ["retry-2", "published", 1]]);
  });

  test("lost ACK can duplicate a still-valid send and leaves durable unknown claim history", async () => {
    await add(event("ack-loss")); let sends = 0;
    const uncertain = new PostgresOutboxRepository({ transaction: async () => { throw new Error("ack connection lost"); } });
    uncertain.claimHead = repository.claimHead.bind(repository);
    uncertain.isCurrent = repository.isCurrent.bind(repository);
    const publish = async () => { sends++; return "accepted" as const; };
    await assert.rejects(relay(uncertain, publish).tick("ack-loss"), /ack connection lost/);
    assert.equal(sends, 1);
    await delay(550);
    assert.equal(await relay(repository, publish).tick("ack-loss"), "published"); assert.equal(sends, 2);
    assert.deepEqual((await rows("SELECT outcome FROM outbox_claims WHERE aggregate_id = 'ack-loss' ORDER BY token")).map(r => r.outcome), ["unknown", "published"]);
    assert.equal(Number((await rows("SELECT attempts FROM outbox_events WHERE event_id = 'ack-loss'"))[0].attempts), 2);
  });

  test("new pool/repository reads committed payload, sequence, terminal state and audit", async () => {
    await add(event("restart"));
    await uow.close();
    const moduleUrl = new URL("../src/data/postgres/index.ts", import.meta.url).href;
    const script = `
      import { createPgUnitOfWork } from ${JSON.stringify(moduleUrl)};
      const uow = createPgUnitOfWork(JSON.parse(process.env.OUTBOX_TEST_CONFIG));
      try {
        const result = await uow.transaction(tx => tx.query(
          "SELECT event_id, payload, status FROM outbox_events WHERE event_id IN ($1,$2) ORDER BY event_id",
          ["ack-loss", "restart"]));
        process.stdout.write(JSON.stringify(result.rows));
      } finally { await uow.close(); }
    `;
    const child = await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
      env: { ...process.env, OUTBOX_TEST_CONFIG: JSON.stringify(config) }, timeout: 10_000
    });
    const restoredRows = JSON.parse(child.stdout);
    assert.deepEqual(restoredRows.map((row: any) => [row.event_id, row.status]), [["ack-loss", "published"], ["restart", "pending"]]);
    assert.equal(restoredRows[1].payload, event("restart").payload);
    uow = createPgUnitOfWork(config); units.push(uow); repository = new PostgresOutboxRepository(uow);
    assert.equal(await repository.claimHead("ack-loss", "restart", 0, 500), null);
    const restored = (await repository.claimHead("restart", "restart", 0, 500))!;
    assert.equal(restored.event.payload, event("restart").payload); assert.equal(restored.event.sequence, 1);
    assert.equal((await rows("SELECT * FROM outbox_claims WHERE aggregate_id = 'ack-loss'")).length, 2);
  });
});
