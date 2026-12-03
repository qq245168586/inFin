CREATE TABLE coach_venues (
  venue_id text COLLATE "C" PRIMARY KEY,
  venue_name text NOT NULL,
  account_namespace text COLLATE "C" NOT NULL,
  platform_revision bigint NOT NULL DEFAULT 0 CHECK (platform_revision >= 0),
  deleted boolean NOT NULL DEFAULT false,
  active_package_id bigint,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 9007199254740991),
  current_session_id text COLLATE "C"
);
CREATE UNIQUE INDEX coach_live_namespace ON coach_venues(account_namespace) WHERE NOT deleted;
CREATE TABLE coach_platform_receipts (
  event_id uuid PRIMARY KEY,
  venue_id text NOT NULL REFERENCES coach_venues(venue_id),
  source_revision bigint NOT NULL CHECK (source_revision > 0),
  payload_sha256 char(64) NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(venue_id,source_revision)
);
CREATE TABLE coach_bindings (
  venue_id text COLLATE "C" NOT NULL REFERENCES coach_venues(venue_id),
  package_id bigint NOT NULL CHECK (package_id > 0),
  sort_order integer NOT NULL,
  reservation_operation_id text UNIQUE,
  PRIMARY KEY (venue_id, package_id)
);
ALTER TABLE coach_venues ADD CONSTRAINT coach_active_bound
  FOREIGN KEY (venue_id, active_package_id) REFERENCES coach_bindings(venue_id, package_id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE coach_sessions (
  id text COLLATE "C" PRIMARY KEY,
  venue_id text COLLATE "C" NOT NULL REFERENCES coach_venues(venue_id),
  course_package_id bigint NOT NULL,
  account_namespace text COLLATE "C" NOT NULL,
  state text NOT NULL CHECK (state IN ('PREVIEW','SCHEDULED','RUNNING','PAUSED','ENDED','TERMINATED')),
  version bigint NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
  schedule_id text NOT NULL,
  course_id bigint NOT NULL,
  duration double precision NOT NULL,
  expected_duration_ms double precision NOT NULL,
  course_name text NOT NULL,
  bundle_checksum text NOT NULL,
  scheduled_start_at_ms double precision NOT NULL,
  server_start_at_ms double precision NOT NULL,
  paused_accumulated_ms double precision NOT NULL,
  paused_at_ms double precision NOT NULL,
  ended_at_ms double precision NOT NULL,
  terminated_at_ms double precision NOT NULL,
  created_by text NOT NULL,
  created_at_ms double precision NOT NULL,
  updated_at_ms double precision NOT NULL,
  start_delay_ms double precision NOT NULL,
  metadata jsonb NOT NULL,
  create_time text NOT NULL,
  update_time text NOT NULL,
  end_time text NOT NULL,
  last_command_id text NOT NULL,
  UNIQUE (venue_id, id)
);
CREATE UNIQUE INDEX coach_single_active ON coach_sessions(venue_id) WHERE state IN ('PREVIEW','SCHEDULED','RUNNING','PAUSED');
ALTER TABLE coach_venues ADD CONSTRAINT coach_current_owned
  FOREIGN KEY (venue_id, current_session_id) REFERENCES coach_sessions(venue_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE coach_commands (
  session_id text COLLATE "C" NOT NULL REFERENCES coach_sessions(id),
  command_id text COLLATE "C" NOT NULL,
  ordinal integer NOT NULL,
  action text NOT NULL,
  state text NOT NULL,
  version bigint NOT NULL,
  result_version bigint NOT NULL,
  created_at text NOT NULL,
  PRIMARY KEY (session_id, command_id),
  UNIQUE(session_id, ordinal)
);
CREATE TABLE coach_outbox_intents (
  event_id varchar(191) COLLATE "C" PRIMARY KEY REFERENCES outbox_events(event_id),
  venue_id text COLLATE "C" NOT NULL REFERENCES coach_venues(venue_id),
  session_id text COLLATE "C" REFERENCES coach_sessions(id),
  session_version bigint,
  venue_revision bigint,
  terminal boolean NOT NULL DEFAULT false
);
CREATE INDEX coach_outbox_by_session ON coach_outbox_intents(session_id);
CREATE TABLE coach_reference_releases (
  operation_id text PRIMARY KEY,
  venue_id text NOT NULL,
  package_id bigint NOT NULL CHECK (package_id > 0),
  reason text NOT NULL CHECK (reason IN ('bind_rolled_back','unbind_committed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz
);
