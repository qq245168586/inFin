ALTER TABLE coach_bindings ADD COLUMN IF NOT EXISTS reservation_operation_id text UNIQUE;
CREATE TABLE IF NOT EXISTS coach_reference_releases (
  operation_id text PRIMARY KEY,
  venue_id text NOT NULL,
  package_id bigint NOT NULL CHECK (package_id > 0),
  reason text NOT NULL CHECK (reason IN ('bind_rolled_back','unbind_committed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz
);
