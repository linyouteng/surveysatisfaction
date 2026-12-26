-- Data Rev3: run once before deploying Rev3. Safe to rerun; no deletes.
BEGIN;
ALTER TABLE survey_app.survey_notifications
  ADD COLUMN IF NOT EXISTS attempt_count integer CHECK (attempt_count >= 0),
  ADD COLUMN IF NOT EXISTS last_error_code text,
  ADD COLUMN IF NOT EXISTS retry_key uuid,
  ADD COLUMN IF NOT EXISTS claim_token uuid,
  ADD COLUMN IF NOT EXISTS claim_until timestamptz;
-- Existing and legacy-version writes remain NULL; only Rev3 explicitly writes zero.
ALTER TABLE survey_app.survey_notifications ALTER COLUMN attempt_count DROP DEFAULT;
COMMIT;
