-- Explicit upgrade only. Never reconstruct missing event snapshots from current state.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM platform_domain_events) THEN
    RAISE EXCEPTION 'LEGACY_LIFECYCLE_REQUIRES_EXPLICIT_RECONCILIATION';
  END IF;
END $$;
ALTER TABLE platform_domain_events ADD COLUMN event_key UUID NOT NULL UNIQUE;
ALTER TABLE platform_domain_events ADD COLUMN revision BIGINT NOT NULL CHECK(revision > 0);
ALTER TABLE platform_domain_events ADD UNIQUE(aggregate_id,revision);
CREATE TABLE platform_venue_versions (venue_id TEXT PRIMARY KEY, revision BIGINT NOT NULL CHECK(revision > 0));
CREATE TABLE platform_namespace_owners (account_namespace TEXT PRIMARY KEY, venue_id TEXT NOT NULL);
INSERT INTO platform_namespace_owners SELECT account_namespace,id FROM venues;
CREATE TABLE platform_event_deliveries (
  event_id BIGINT NOT NULL REFERENCES platform_domain_events(id),
  recipient TEXT NOT NULL CHECK(recipient IN ('coach','device')),
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','in_flight','delivered')),
  attempts INTEGER NOT NULL DEFAULT 0, lease_token UUID, lease_until TIMESTAMPTZ,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_error_code TEXT,
  delivered_at TIMESTAMPTZ, PRIMARY KEY(event_id,recipient)
);
CREATE INDEX platform_delivery_pending ON platform_event_deliveries(next_attempt_at,event_id) WHERE state <> 'delivered';
