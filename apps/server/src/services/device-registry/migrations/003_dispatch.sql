-- Explicit device-owner migration. Historical pending jobs are NOT enrolled.
CREATE TABLE device_job_dispatch (
  job_id uuid PRIMARY KEY REFERENCES device_jobs(id),
  ordinal bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  screen_id bigint NOT NULL REFERENCES device_screens(id),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','claimed','in_flight','published','cancelled','failed','unknown')),
  expires_at_ms bigint NOT NULL,
  claim_token uuid, publisher_id text, claim_until_ms bigint,
  attempts integer NOT NULL DEFAULT 0,
  retry_at_ms bigint NOT NULL DEFAULT 0,
  receipt text, last_error text
);
CREATE INDEX device_dispatch_ready ON device_job_dispatch(ordinal) WHERE state IN ('pending','claimed');
CREATE UNIQUE INDEX device_dispatch_gate ON device_job_dispatch(screen_id) WHERE state IN ('in_flight','unknown');
