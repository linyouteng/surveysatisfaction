// Data Rev5: bounded, on-demand analytics over active survey rows, Taiwan calendar months.
import { withRetry, SurveyError } from "./survey-data.js";
export async function analytics(months=6) {
  if(![3,6,12].includes(months)) throw new SurveyError("invalid_period",400,"分析期間僅支援最近 3、6 或 12 個月。");
  const [row]=await withRetry(sql=>sql`
    WITH boundaries AS (
      SELECT date_trunc('month',now() AT TIME ZONE 'Asia/Taipei') AS current_month,
             date_trunc('month',now() AT TIME ZONE 'Asia/Taipei')-((${months}::integer-1)*interval '1 month') AS start_month
    ), months_list AS (
      SELECT generate_series(start_month,current_month,interval '1 month') AS month FROM boundaries
    ), base AS MATERIALIZED (
      SELECT r.id,date_trunc('month',r.submitted_at AT TIME ZONE 'Asia/Taipei') AS month,
             r.service_type,r.q1,r.q2,r.q3_score,r.q4_score,r.q4_scale,r.q5,r.needs_follow_up
      FROM survey_app.survey_responses r CROSS JOIN boundaries b
      WHERE r.deleted_at IS NULL
        AND r.submitted_at >= (b.start_month AT TIME ZONE 'Asia/Taipei')
        AND r.submitted_at < ((b.current_month+interval '1 month') AT TIME ZONE 'Asia/Taipei')
    ), summary AS (
      SELECT count(*)::integer AS total,
        count(q1)::integer AS count_q1,count(*) FILTER (WHERE q1 IN ('非常滿意','滿意'))::integer AS positive_q1,
        count(q2)::integer AS count_q2,count(*) FILTER (WHERE q2 IN ('非常專業','專業'))::integer AS positive_q2,
        count(q3_score)::integer AS count_q3,round(avg(q3_score),2) AS avg_q3,
        count(q4_score) FILTER (WHERE q4_scale=5)::integer AS count_q4_5,round(avg(q4_score) FILTER (WHERE q4_scale=5),2) AS avg_q4_5,
        count(q4_score) FILTER (WHERE q4_scale=10)::integer AS count_q4_10,round(avg(q4_score) FILTER (WHERE q4_scale=10),2) AS avg_q4_10,
        count(q5)::integer AS count_q5,count(*) FILTER (WHERE q5='一定會')::integer AS positive_q5,
        count(*) FILTER (WHERE needs_follow_up)::integer AS flagged
      FROM base
    ), monthly AS (
      SELECT to_char(m.month,'YYYY-MM') AS month,
        count(b.id)::integer AS total,count(b.q1)::integer AS count_q1,
        count(*) FILTER (WHERE b.q1 IN ('非常滿意','滿意'))::integer AS positive_q1,
        count(b.q3_score)::integer AS count_q3,round(avg(b.q3_score),2) AS avg_q3,
        count(b.q4_score) FILTER (WHERE b.q4_scale=5)::integer AS count_q4_5,round(avg(b.q4_score) FILTER (WHERE b.q4_scale=5),2) AS avg_q4_5,
        count(b.q4_score) FILTER (WHERE b.q4_scale=10)::integer AS count_q4_10,round(avg(b.q4_score) FILTER (WHERE b.q4_scale=10),2) AS avg_q4_10
      FROM months_list m LEFT JOIN base b ON b.month=m.month GROUP BY m.month
    ), service_names(service,sort) AS (
      VALUES ('冷氣',1),('直立式洗衣機',2),('水塔',3),('自來水管',4),('其他',5)
    ), service_stats AS (
      SELECT s.service,s.sort,count(b.id)::integer AS total,
        count(b.q1)::integer AS count_q1,count(*) FILTER (WHERE b.q1 IN ('非常滿意','滿意'))::integer AS positive_q1,
        count(b.q3_score)::integer AS count_q3,round(avg(b.q3_score),2) AS avg_q3,
        count(b.q4_score) FILTER (WHERE b.q4_scale=5)::integer AS count_q4_5,round(avg(b.q4_score) FILTER (WHERE b.q4_scale=5),2) AS avg_q4_5,
        count(b.q4_score) FILTER (WHERE b.q4_scale=10)::integer AS count_q4_10,round(avg(b.q4_score) FILTER (WHERE b.q4_scale=10),2) AS avg_q4_10,
        count(*) FILTER (WHERE b.needs_follow_up)::integer AS flagged
      FROM service_names s LEFT JOIN base b ON b.service_type ? s.service GROUP BY s.service,s.sort
    ), q1_options(label,sort) AS (
      VALUES ('非常滿意',1),('滿意',2),('普通',3),('不太滿意',4),('非常不滿意',5)
    ), q1_dist AS (
      SELECT q.label,q.sort,count(b.id)::integer AS total FROM q1_options q LEFT JOIN base b ON b.q1=q.label GROUP BY q.label,q.sort
    )
    SELECT (SELECT to_jsonb(summary) FROM summary) AS summary,
      (SELECT jsonb_agg(to_jsonb(monthly) ORDER BY month) FROM monthly) AS monthly,
      (SELECT jsonb_agg(to_jsonb(service_stats) ORDER BY sort) FROM service_stats) AS services,
      (SELECT jsonb_agg(to_jsonb(q1_dist) ORDER BY sort) FROM q1_dist) AS q1_distribution
  `);
  return {...row,months};
}
