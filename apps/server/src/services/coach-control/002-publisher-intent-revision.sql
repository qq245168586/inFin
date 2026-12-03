-- For databases already created with the initial coach schema. NULL legacy
-- unscoped intents are rejected by the publisher, never guessed current.
ALTER TABLE coach_outbox_intents ADD COLUMN IF NOT EXISTS venue_revision bigint;
