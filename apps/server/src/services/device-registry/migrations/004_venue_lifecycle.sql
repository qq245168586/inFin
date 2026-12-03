-- Explicit migration. No fabricated event history or venue-to-screen migration.
CREATE TABLE device_venue_lifecycle_state (
  venue_id text PRIMARY KEY, revision bigint NOT NULL CHECK (revision > 0),
  event_id uuid NOT NULL, account_namespace text NOT NULL, deleted boolean NOT NULL
);
CREATE TABLE device_venue_lifecycle_receipts (
  event_id uuid PRIMARY KEY, venue_id text NOT NULL,
  revision bigint NOT NULL CHECK (revision > 0), payload_hash text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(venue_id,revision)
);
