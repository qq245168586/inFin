-- Explicit PostgreSQL 17 migration. Apply outside business transactions using
-- a migration identity. Runtime identities need DML only, never schema ownership.
CREATE TABLE outbox_streams (
  aggregate_id varchar(191) COLLATE "C" PRIMARY KEY,
  last_sequence bigint NOT NULL DEFAULT 0 CHECK (last_sequence BETWEEN 0 AND 9007199254740991),
  fence bigint NOT NULL DEFAULT 0 CHECK (fence >= 0),
  lease_event_id varchar(191) COLLATE "C",
  lease_owner varchar(191) COLLATE "C",
  lease_until_ms bigint,
  CHECK ((lease_event_id IS NULL AND lease_owner IS NULL AND lease_until_ms IS NULL)
    OR (lease_event_id IS NOT NULL AND lease_owner IS NOT NULL AND lease_until_ms IS NOT NULL))
);

CREATE TABLE outbox_events (
  event_id varchar(191) COLLATE "C" PRIMARY KEY,
  aggregate_id varchar(191) COLLATE "C" NOT NULL REFERENCES outbox_streams(aggregate_id),
  sequence bigint NOT NULL CHECK (sequence BETWEEN 1 AND 9007199254740991),
  channel text NOT NULL CHECK (channel IN ('control', 'session')),
  topic varchar(1024) NOT NULL,
  payload text NOT NULL CHECK (payload IS JSON),
  occurred_at_ms bigint NOT NULL CHECK (occurred_at_ms >= 0),
  expires_at_ms bigint NOT NULL CHECK (expires_at_ms > occurred_at_ms),
  schema_version integer NOT NULL CHECK (schema_version > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'expired', 'superseded', 'dead')),
  attempts bigint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 9007199254740991),
  retry_at_ms bigint NOT NULL DEFAULT 0,
  last_reason text CHECK (last_reason IN ('attempts-exhausted', 'delivery-failed', 'backoff')),
  settled_at_ms bigint,
  UNIQUE (aggregate_id, sequence)
);
CREATE INDEX outbox_pending_head ON outbox_events (aggregate_id, sequence) WHERE status = 'pending';

-- Claim history records uncertainty, not device delivery. A lease reclaimed
-- without acknowledgement becomes unknown even if the transport actually sent.
CREATE TABLE outbox_claims (
  aggregate_id varchar(191) COLLATE "C" NOT NULL REFERENCES outbox_streams(aggregate_id),
  token bigint NOT NULL,
  event_id varchar(191) COLLATE "C" NOT NULL REFERENCES outbox_events(event_id),
  owner varchar(191) COLLATE "C" NOT NULL,
  attempt bigint NOT NULL,
  due boolean NOT NULL,
  claimed_at_ms bigint NOT NULL,
  lease_until_ms bigint NOT NULL,
  outcome text NOT NULL DEFAULT 'claimed' CHECK (outcome IN ('claimed', 'unknown', 'pending', 'published', 'expired', 'superseded', 'dead')),
  finished_at_ms bigint,
  PRIMARY KEY (aggregate_id, token)
);
