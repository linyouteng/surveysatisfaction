-- Data Rev5: additive recycle-bin lifecycle. Execute after 03 and 04, before Rev5 deploy.
-- Safe to repeat. No data is deleted or moved by this migration.
BEGIN;
ALTER TABLE survey_app.survey_responses
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS lifecycle_version integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS survey_responses_active_submitted_idx
  ON survey_app.survey_responses(submitted_at DESC,id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS survey_responses_trash_deleted_idx
  ON survey_app.survey_responses(deleted_at DESC,id DESC) WHERE deleted_at IS NOT NULL;
COMMIT;
