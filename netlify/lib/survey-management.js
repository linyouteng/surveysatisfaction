// Data Rev4: only called by the existing authenticated and rate-limited /api/settings API.
import { withRetry, sqlForAttempt, SurveyError } from "./survey-data.js";
const bad = message => new SurveyError("invalid_admin_request", 400, message);
const states = ["not_required","pending","in_progress","completed"];
const services = ["冷氣","直立式洗衣機","水塔","自來水管","其他"];
const q1Choices = ["非常滿意","滿意","普通","不太滿意","非常不滿意"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FILTER_KEYS = ["search","service","q1","q3","q4","state","from","to"];
function idOf(value) {
  if(typeof value!=="string" || !UUID.test(value)) throw bad("問卷編號無效。");
  return value;
}
function dateOf(value) {
  if(!value) return null;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad("日期格式須為 YYYY-MM-DD。");
  const d=new Date(value+"T00:00:00Z");
  if(!Number.isFinite(+d) || d.toISOString().slice(0,10)!==value || value<"2000-01-01" || value>"2099-12-31")
    throw bad("日期無效（支援 2000～2099 年）。");
  return value;
}
export function validateFilters(raw={}) {
  if(!raw || typeof raw!=="object" || Array.isArray(raw) ||
     Object.keys(raw).some(k=>!FILTER_KEYS.includes(k)) ||
     Object.values(raw).some(v=>typeof v!=="string" || v.length>100 || v.includes("\0"))) throw bad("篩選條件無效。");
  const search=(raw.search||"").trim(), service=raw.service||"", q1=raw.q1||"", q3=raw.q3||"", q4=raw.q4||"", state=raw.state||"";
  if(service&&!services.includes(service) || q1&&!q1Choices.includes(q1) ||
     q3&&!/^[1-5]$/.test(q3) || q4&&!/^(5:[1-5]|10:([1-9]|10))$/.test(q4) ||
     state&&![...states,"attention"].includes(state)) throw bad("不支援的篩選項目。");
  const from=dateOf(raw.from||""), to=dateOf(raw.to||"");
  if(from&&to&&from>to) throw bad("起始日期不可晚於結束日期。");
  const [q4Scale,q4Score]=q4 ? q4.split(":").map(Number) : [null,null];
  return {search, service, q1, q3:q3?Number(q3):null, q4Scale,q4Score,state,from,to};
}
export async function overview() {
  const [row] = await withRetry(sql=>sql`
    SELECT count(*)::integer AS total,
      count(*) FILTER (WHERE r.submitted_at >= (date_trunc('month',now() AT TIME ZONE 'Asia/Taipei') AT TIME ZONE 'Asia/Taipei'))::integer AS month_total,
      round(avg(r.q3_score),2) AS avg_q3, count(r.q3_score)::integer AS count_q3,
      round(avg(r.q4_score) FILTER (WHERE r.q4_scale=5),2) AS avg_q4_5,
      count(r.q4_score) FILTER (WHERE r.q4_scale=5)::integer AS count_q4_5,
      round(avg(r.q4_score) FILTER (WHERE r.q4_scale=10),2) AS avg_q4_10,
      count(r.q4_score) FILTER (WHERE r.q4_scale=10)::integer AS count_q4_10,
      count(*) FILTER (WHERE COALESCE(f.status, CASE WHEN r.needs_follow_up THEN 'pending' ELSE 'not_required' END) IN ('pending','in_progress'))::integer AS open_followups,
      count(*) FILTER (WHERE r.q1 IN ('非常滿意','滿意'))::integer AS positive_q1,
      count(r.q1)::integer AS count_q1
    FROM survey_app.survey_responses r LEFT JOIN survey_app.survey_followups f ON f.response_id=r.id
    WHERE r.deleted_at IS NULL
  `);
  return row;
}
const PAGE_SIZE=20, EXPORT_LIMIT=200;
export async function surveyRows(raw, page=1, exportMode=false, trashed=false) {
  const f=validateFilters(raw);
  if(typeof trashed!=="boolean" || (exportMode&&trashed)) throw bad("問卷檢視模式無效。");
  if(!Number.isInteger(page)||page<1||page>100000) throw bad("頁碼無效。");
  const limit=exportMode?EXPORT_LIMIT:PAGE_SIZE, offset=exportMode?0:(page-1)*PAGE_SIZE;
  // Parameters are always bound, including search text, dates and enum values.
  // Filter/total are computed against a single snapshot; only page rows retrieve full text.
  const [result]=await withRetry(sql=>sql`
    WITH filtered AS MATERIALIZED (
      SELECT r.id,r.submitted_at,r.deleted_at,
        COALESCE(f.status,CASE WHEN r.needs_follow_up THEN 'pending' ELSE 'not_required' END) AS followup_status
      FROM survey_app.survey_responses r LEFT JOIN survey_app.survey_followups f ON f.response_id=r.id
      WHERE (r.deleted_at IS NOT NULL)=${trashed}::boolean
        AND (${f.search}::text='' OR strpos(lower(COALESCE(r.customer_name,'')),lower(${f.search}::text))>0
             OR strpos(r.id::text,lower(${f.search}::text))>0)
        AND (${f.service}::text='' OR r.service_type ? ${f.service}::text)
        AND (${f.q1}::text='' OR r.q1=${f.q1}::text)
        AND (${f.q3}::smallint IS NULL OR r.q3_score=${f.q3}::smallint)
        AND (${f.q4Scale}::smallint IS NULL OR (r.q4_scale=${f.q4Scale}::smallint AND r.q4_score=${f.q4Score}::smallint))
        AND (${f.from}::date IS NULL OR r.submitted_at >= (${f.from}::date::timestamp AT TIME ZONE 'Asia/Taipei'))
        AND (${f.to}::date IS NULL OR r.submitted_at < ((${f.to}::date+1)::timestamp AT TIME ZONE 'Asia/Taipei'))
        AND (${f.state}::text='' OR
          CASE WHEN ${f.state}::text='attention' THEN COALESCE(f.status,CASE WHEN r.needs_follow_up THEN 'pending' ELSE 'not_required' END) IN ('pending','in_progress')
          ELSE COALESCE(f.status,CASE WHEN r.needs_follow_up THEN 'pending' ELSE 'not_required' END)=${f.state}::text END)
    ), page_ids AS (
      SELECT * FROM filtered ORDER BY COALESCE(deleted_at,submitted_at) DESC,id DESC LIMIT ${limit} OFFSET ${offset}
    ), page_rows AS (
      SELECT r.id,r.submitted_at,r.deleted_at,r.lifecycle_version,r.admin_read_at,r.customer_name,r.service_type,r.service_type_other,r.q1,r.q3_score,r.q4_score,r.q4_scale,r.q4_label,
        r.needs_follow_up,p.followup_status,
        CASE WHEN ${exportMode}::boolean THEN r.source END AS source,
        CASE WHEN ${exportMode}::boolean THEN r.source_other END AS source_other,
        CASE WHEN ${exportMode}::boolean THEN r.q2 END AS q2,
        CASE WHEN ${exportMode}::boolean THEN r.q2_extra END AS q2_extra,
        CASE WHEN ${exportMode}::boolean THEN r.q5 END AS q5,
        CASE WHEN ${exportMode}::boolean THEN r.q6 END AS q6,
        CASE WHEN ${exportMode}::boolean THEN r.follow_up_reasons END AS follow_up_reasons,
        CASE WHEN ${exportMode}::boolean THEN f.note END AS followup_note,
        CASE WHEN ${exportMode}::boolean THEN f.updated_at END AS followup_updated_at,
        CASE WHEN ${exportMode}::boolean THEN b.status END AS brevo_status,
        CASE WHEN ${exportMode}::boolean THEN l.status END AS line_status
      FROM page_ids p JOIN survey_app.survey_responses r ON r.id=p.id
      LEFT JOIN survey_app.survey_followups f ON f.response_id=p.id
      LEFT JOIN survey_app.survey_notifications b ON b.response_id=p.id AND b.channel='brevo'
      LEFT JOIN survey_app.survey_notifications l ON l.response_id=p.id AND l.channel='line'
    )
    SELECT (SELECT count(*)::integer FROM filtered) AS total,
      COALESCE((SELECT jsonb_agg(to_jsonb(page_rows) ORDER BY COALESCE(deleted_at,submitted_at) DESC,id DESC) FROM page_rows),'[]'::jsonb) AS rows
  `);
  return {...result,page,pageSize:limit};
}
export async function surveyDetail(id) {
  id=idOf(id);
  const [row]=await withRetry(sql=>sql`
    SELECT r.id,r.submitted_at,r.deleted_at,r.lifecycle_version,r.admin_read_at,r.customer_name,r.service_type,r.service_type_other,r.source,r.source_other,r.q1,r.q2,r.q2_extra,
      r.q3_score,r.q4_score,r.q4_scale,r.q4_label,r.q5,r.q6,r.needs_follow_up,r.follow_up_reasons,
      COALESCE(f.status,CASE WHEN r.needs_follow_up THEN 'pending' ELSE 'not_required' END) AS followup_status,
      COALESCE(f.note,'') AS followup_note,COALESCE(f.version,0) AS followup_version,f.updated_at AS followup_updated_at,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('channel',n.channel,'status',n.status,'attempt_count',n.attempt_count,
         'last_error_code',n.last_error_code,'updated_at',n.updated_at,'attempted_at',n.attempted_at,
         'in_progress',(n.claim_token IS NOT NULL AND n.claim_until>now()),
         'can_retry',(r.deleted_at IS NULL AND n.claim_token IS NULL AND (
           (n.status='pending' AND n.attempt_count=0) OR (n.status='failed' AND n.attempt_count IS NOT NULL) OR
           n.status IN ('skipped_disabled','skipped_missing_env','skipped_quiet_hours')
         ))) ORDER BY n.channel) FROM survey_app.survey_notifications n WHERE n.response_id=r.id),'[]'::jsonb) AS notifications
    FROM survey_app.survey_responses r LEFT JOIN survey_app.survey_followups f ON f.response_id=r.id WHERE r.id=${id}::uuid
  `);
  if(!row) throw new SurveyError("not_found",404,"找不到此筆問卷。");
  return row;
}
export async function updateFollowup({id,status,note,version}) {
  id=idOf(id);
  if(!states.includes(status)||typeof note!=="string"||note.length>3000||note.includes("\0")||
     !Number.isInteger(version)||version<0||version>2147483645) throw bad("處理狀態、備註或版本無效。");
  note=note.trim();
  // Optimistic CAS protects another admin's changes. No blind retry of writes after timeout.
  const rows=await sqlForAttempt()`
    WITH eligible AS MATERIALIZED (
      SELECT id,needs_follow_up FROM survey_app.survey_responses WHERE id=${id}::uuid AND deleted_at IS NULL FOR UPDATE
    ), changed AS (
      UPDATE survey_app.survey_followups f SET status=${status},note=${note},version=f.version+1,updated_at=now()
      FROM eligible r
      WHERE f.response_id=${id}::uuid AND r.id=f.response_id AND f.version=${version}::integer
        AND ${version}::integer>0 AND (${status}::text<>'not_required' OR NOT r.needs_follow_up)
      RETURNING f.status,f.note,f.version,f.updated_at
    ), created AS (
      INSERT INTO survey_app.survey_followups(response_id,status,note)
      SELECT r.id,${status},${note} FROM eligible r
      WHERE r.id=${id}::uuid AND ${version}::integer=0 AND (${status}::text<>'not_required' OR NOT r.needs_follow_up)
      ON CONFLICT (response_id) DO NOTHING RETURNING status,note,version,updated_at
    )
    SELECT * FROM changed UNION ALL SELECT * FROM created
  `;
  if(!rows.length) throw new SurveyError("followup_conflict",409,"資料可能已被更新、移入回收桶，或此筆低評分須保留追蹤。請重新讀取問卷再確認。");
  return rows[0];
}
const labels={not_required:"無須追蹤",pending:"待處理",in_progress:"處理中",completed:"已完成"};
const noticeLabels={pending:"待處理",sent:"服務商已接受",failed:"發送失敗",unknown:"送達不明",skipped_disabled:"已關閉",skipped_missing_env:"缺少設定",skipped_quiet_hours:"靜音未送"};
function localTime(value) {
  if(!value)return "";
  return new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(new Date(value));
}
export function csvCell(value) {
  let v=String(value??"");
  // Excel/LibreOffice formula-injection defense, including leading whitespace/control characters.
  if (/^[\s\u0000-\u001f\ufeff]*[=+\-@＝＋－＠]/u.test(v)||/^[\t\r\n]/.test(v)) v="'"+v;
  return '"'+v.replace(/"/g,'""')+'"';
}
export async function exportSurveys(filters) {
  const {total,rows}=await surveyRows(filters,1,true);
  if(total>EXPORT_LIMIT) throw new SurveyError("export_limit",422,"本次篩選超過 200 筆。請縮小日期或篩選條件後再匯出；不會截斷資料。");
  const header=["問卷編號","送出時間（台灣）","姓名","清洗項目","其他清洗項目","得知管道","其他管道","Q1 滿意度","Q2 專業程度","Q2 補充","Q3 分數","Q3 滿分","Q4 分數","Q4 滿分","Q4 分類","Q5 再次委託","Q6 建議","需關注","關注原因","處理狀態","管理備註","管理更新時間（台灣）","Email","LINE"];
  const lines=[header.map(csvCell).join(",")];
  for(const r of rows) lines.push([r.id,localTime(r.submitted_at),r.customer_name,(r.service_type||[]).join("／"),r.service_type_other,r.source,r.source_other,r.q1,r.q2,r.q2_extra,r.q3_score,r.q3_score==null?"":5,r.q4_score,r.q4_scale,r.q4_label,r.q5,r.q6,r.needs_follow_up?"是":"否",(r.follow_up_reasons||[]).join("；"),labels[r.followup_status],r.followup_note,localTime(r.followup_updated_at),noticeLabels[r.brevo_status],noticeLabels[r.line_status]].map(csvCell).join(","));
  const csv="\uFEFF"+lines.join("\r\n")+"\r\n";
  if(Buffer.byteLength(csv,"utf8")>4000000) throw new SurveyError("export_limit",422,"資料文字量較大，請縮小篩選範圍再匯出。");
  return new Response(csv,{headers:{"content-type":"text/csv; charset=utf-8","content-disposition":'attachment; filename="naturaluncle-surveys.csv"',"cache-control":"no-store","x-content-type-options":"nosniff"}});
}
