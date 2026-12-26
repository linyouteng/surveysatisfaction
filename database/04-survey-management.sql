-- Data Rev4: add management metadata only. Run after 03, before deploying Rev4.
-- Safe to rerun. Original survey responses and notifications are not changed/deleted.
BEGIN;
CREATE TABLE IF NOT EXISTS survey_app.survey_followups (
  response_id uuid PRIMARY KEY REFERENCES survey_app.survey_responses(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('not_required','pending','in_progress','completed')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 3000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS survey_followups_status_idx
  ON survey_app.survey_followups(status, updated_at DESC);
REVOKE ALL ON survey_app.survey_followups FROM PUBLIC;
COMMIT;
