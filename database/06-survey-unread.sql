-- Data Rev6 / 888 Survey Integration Rev2. Apply after 05, before deploying.
-- Existing historical records start read; new submissions default to NULL.
-- Transaction is repeat-safe: ADD IF NOT EXISTS never changes existing values.
BEGIN;
ALTER TABLE survey_app.survey_responses
  ADD COLUMN IF NOT EXISTS admin_read_at timestamptz DEFAULT now();
ALTER TABLE survey_app.survey_responses
  ALTER COLUMN admin_read_at DROP DEFAULT;
CREATE INDEX IF NOT EXISTS survey_responses_unread_idx
  ON survey_app.survey_responses(id) WHERE deleted_at IS NULL AND admin_read_at IS NULL;
COMMIT;
