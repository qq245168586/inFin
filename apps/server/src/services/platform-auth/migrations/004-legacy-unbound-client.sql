-- Explicit upgrade of pre-004 auth schema only; never run after fresh schema.sql.
-- Do not infer NULL from existing editor-web rows: they may be genuinely bound.
BEGIN;
ALTER TABLE auth_sessions ALTER COLUMN client DROP NOT NULL;
ALTER TABLE auth_sessions ALTER COLUMN client DROP DEFAULT;
ALTER TABLE auth_sessions ADD CONSTRAINT auth_sessions_bearer_client_scope
  CHECK (kind <> 'bearer' OR (browser_client IS NULL AND (client IS NULL OR client IN ('coach-web','editor-web'))));
COMMIT;
