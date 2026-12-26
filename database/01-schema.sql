-- Data Rev1 | Run once in Neon SQL Editor on the intended production database.
-- Safe to rerun against the same schema. No existing survey records are removed.
BEGIN;

CREATE SCHEMA IF NOT EXISTS survey_app;
REVOKE ALL ON SCHEMA survey_app FROM PUBLIC;

CREATE TABLE IF NOT EXISTS survey_app.survey_responses (
  id uuid PRIMARY KEY,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  customer_name text,
  service_type jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(service_type) = 'array'),
  service_type_other text,
  source text,
  source_other text,
  q1 text,
  q2 text,
  q2_extra text,
  q3_score smallint CHECK (q3_score BETWEEN 1 AND 5),
  q4_score smallint,
  q4_scale smallint NOT NULL CHECK (q4_scale IN (5,10)),
  q4_label text NOT NULL,
  q5 text,
  q6 text,
  needs_follow_up boolean NOT NULL DEFAULT false,
  follow_up_reasons jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(follow_up_reasons) = 'array'),
  CHECK (q4_score IS NULL OR q4_score BETWEEN 1 AND q4_scale)
);

CREATE TABLE IF NOT EXISTS survey_app.survey_notifications (
  response_id uuid NOT NULL REFERENCES survey_app.survey_responses(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('brevo','line')),
  status text NOT NULL CHECK (status IN (
    'pending','sent','failed','unknown','skipped_disabled','skipped_missing_env','skipped_quiet_hours'
  )),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  attempted_at timestamptz,
  PRIMARY KEY (response_id, channel)
);

CREATE INDEX IF NOT EXISTS survey_responses_submitted_idx
  ON survey_app.survey_responses (submitted_at DESC);
CREATE INDEX IF NOT EXISTS survey_responses_followup_idx
  ON survey_app.survey_responses (submitted_at DESC) WHERE needs_follow_up;
CREATE INDEX IF NOT EXISTS survey_notifications_status_idx
  ON survey_app.survey_notifications (status, updated_at);

REVOKE ALL ON ALL TABLES IN SCHEMA survey_app FROM PUBLIC;
COMMIT;
