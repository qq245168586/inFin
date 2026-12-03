ALTER TABLE coach_venues ADD COLUMN IF NOT EXISTS platform_revision bigint NOT NULL DEFAULT 0 CHECK (platform_revision >= 0);
ALTER TABLE coach_venues ADD COLUMN IF NOT EXISTS deleted boolean NOT NULL DEFAULT false;
ALTER TABLE coach_venues DROP CONSTRAINT IF EXISTS coach_venues_account_namespace_key;
CREATE UNIQUE INDEX IF NOT EXISTS coach_live_namespace ON coach_venues(account_namespace) WHERE NOT deleted;
CREATE TABLE IF NOT EXISTS coach_platform_receipts (
  event_id uuid PRIMARY KEY,
  venue_id text NOT NULL REFERENCES coach_venues(venue_id),
  source_revision bigint NOT NULL CHECK (source_revision > 0),
  payload_sha256 char(64) NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(venue_id,source_revision)
);
