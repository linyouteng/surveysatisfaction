-- Read-only queries for the Neon SQL Editor (not a migration).
SELECT id, submitted_at AT TIME ZONE 'Asia/Taipei' AS submitted_at_taiwan,
       customer_name, service_type, q1, q2, q3_score, q4_score, q4_scale,
       q4_label, q5, q6, needs_follow_up, follow_up_reasons
FROM survey_app.survey_responses
ORDER BY submitted_at DESC LIMIT 50;

-- Notification delivery status (sent = provider accepted, not a receipt/read confirmation)
SELECT r.id, r.submitted_at AT TIME ZONE 'Asia/Taipei' AS submitted_at_taiwan,
       n.channel, n.status, n.attempted_at AT TIME ZONE 'Asia/Taipei' AS attempted_at_taiwan
FROM survey_app.survey_responses r
JOIN survey_app.survey_notifications n ON n.response_id = r.id
ORDER BY r.submitted_at DESC, n.channel LIMIT 100;

-- Keep the two recommendation scales separate for unambiguous reporting.
SELECT q4_scale, count(q4_score) AS answered, round(avg(q4_score), 2) AS average
FROM survey_app.survey_responses
GROUP BY q4_scale ORDER BY q4_scale;

-- Pending or uncertain delivery can be inspected without losing the response.
SELECT response_id, channel, status, updated_at
FROM survey_app.survey_notifications
WHERE status IN ('pending','failed','unknown')
ORDER BY updated_at DESC LIMIT 100;
