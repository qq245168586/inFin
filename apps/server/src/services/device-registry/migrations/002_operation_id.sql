-- Explicit upgrade for an existing device schema; never executed by the handler.
-- Legacy single jobs get their own stable operation identifier, not a replay.
BEGIN;
ALTER TABLE device_jobs ADD COLUMN IF NOT EXISTS operation_id uuid;
UPDATE device_jobs SET operation_id = id WHERE operation_id IS NULL;
ALTER TABLE device_jobs ALTER COLUMN operation_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS device_jobs_operation ON device_jobs(operation_id);
COMMIT;
