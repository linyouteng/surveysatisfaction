// On-demand notification delivery only. Never run a timer or poll Neon.
import { randomUUID } from "node:crypto";
import { sqlForAttempt, withRetry, SurveyError } from "./survey-data.js";
import { loadNotificationSettings, isLineQuietNow } from "./notification-config.js";
import { getRecommendationInfo, renderNotification, trimLineText } from "./notification-content.js";

function channelState(channel, settings) {
  if (channel === "brevo") {
    if (!process.env.BREVO_API_KEY || !process.env.TO_EMAIL || !process.env.FROM_EMAIL) return "skipped_missing_env";
    return settings.brevoEmailEnabled && settings.newSurveyEmailEnabled ? "pending" : "skipped_disabled";
  }
  if (!process.env.LINE_CHANNEL_ACCESS_TOKEN || !process.env.LINE_ADMIN_USER_ID) return "skipped_missing_env";
  if (!settings.linePushEnabled || !settings.newSurveyLineEnabled) return "skipped_disabled";
  return isLineQuietNow(settings) ? "skipped_quiet_hours" : "pending";
}
export async function getInitialStates() {
  try {
    const settings = await loadNotificationSettings();
    return {brevo: channelState("brevo", settings), line: channelState("line", settings)};
  } catch {
    // A brand-new pending row with zero attempts can be safely retried after settings recover.
    return {brevo:"pending", line:"pending"};
  }
}

function makeRequest(channel, content) {
  const siteName = process.env.SITE_NAME || "顧客滿意度調查";
  if (channel === "brevo") return {
    url: "https://api.brevo.com/v3/smtp/email",
    headers: {"api-key":process.env.BREVO_API_KEY, accept:"application/json","content-type":"application/json"},
    body: JSON.stringify({sender:{email:process.env.FROM_EMAIL,name:siteName},to:[{email:process.env.TO_EMAIL}],subject:content.subject,htmlContent:content.htmlContent})
  };
  return {
    url: "https://api.line.me/v2/bot/message/push",
    headers: {Authorization:"Bearer "+process.env.LINE_CHANNEL_ACCESS_TOKEN,"content-type":"application/json"},
    body: JSON.stringify({to:process.env.LINE_ADMIN_USER_ID,messages:[{type:"text",text:trimLineText(content.lineText)}]})
  };
}
async function sendOnce(channel, request, key) {
  try {
    const headers = {...request.headers};
    if(channel === "line") headers["X-Line-Retry-Key"] = key;
    const response = await fetch(request.url,{method:"POST",headers,body:request.body,signal:AbortSignal.timeout(6000),redirect:"error"});
    const status = response.status;
    const accepted = channel === "line" && status === 409 && !!response.headers.get("x-line-accepted-request-id");
    const retryAfter = response.headers.get("retry-after");
    try { await response.body?.cancel(); } catch {}
    if (response.ok || accepted) return {status:"sent", code:null};
    if (status === 429) {
      const seconds = retryAfter !== null && /^\d+$/.test(retryAfter) ? Number(retryAfter) : null;
      return {status:"failed",code:"http_429",retry:seconds !== null && seconds <= 2,wait:seconds === null ? 0 : seconds*1000};
    }
    if (status >= 500 || status === 408 || status === 409) return {status:"unknown",code:"http_"+status,retry:channel === "line",wait:350};
    if (status >=400 && status <500) return {status:"failed",code:"http_"+status};
    return {status:"unknown",code:"unexpected_http"};
  } catch {
    return {status:"unknown",code:"network_or_timeout",retry:channel === "line",wait:350};
  }
}
const manualError = (message) => new SurveyError("notification_unavailable",409,message);
function fromRow(row) {
  const data = {};
  for (const key of ["customer_name","service_type_other","source","source_other","q1","q2","q2_extra","q5","q6"]) {
    if (row[key] != null && row[key] !== "") data[key] = row[key];
  }
  if (row.service_type?.length) data.service_type = row.service_type;
  if (row.q3_score != null) data.q3 = String(row.q3_score);
  if (row.q4_score != null) data.q4 = String(row.q4_score);
  data.q4_scale = String(row.q4_scale);
  return data;
}
export async function deliverNotification(id, channel, manual) {
  // Load latest settings before every new delivery; respect disabled/quiet hours.
  let settings;
  try { settings = await loadNotificationSettings(); }
  catch {
    if(manual) throw new SurveyError("settings_unavailable",503,"目前無法讀取通知設定，尚未發送。");
    return "pending";
  }
  const eligibility = channelState(channel, settings);
  if (eligibility !== "pending") {
    if (manual) throw manualError("此通知目前未啟用、缺少環境設定，或仍在 LINE 靜音時段。尚未補發。");
    await withRetry(sql => sql`UPDATE survey_app.survey_notifications
      SET status=${eligibility}, updated_at=now()
      WHERE response_id=${id}::uuid AND channel=${channel}
        AND status='pending' AND attempt_count=0 AND claim_token IS NULL
        AND EXISTS(SELECT 1 FROM survey_app.survey_responses r WHERE r.id=response_id AND r.deleted_at IS NULL)`);
    return eligibility;
  }
  const rows = await withRetry(sql => sql`SELECT * FROM survey_app.survey_responses WHERE id=${id}::uuid AND deleted_at IS NULL`);
  if (rows.length !== 1) { if(manual) throw manualError("此問卷已移除或不存在，禁止補發。"); return "pending"; }
  const row = rows[0];
  const data = fromRow(row);
  const q4 = getRecommendationInfo(data);
  const content = renderNotification(data,{responseId:id,submittedAt:row.submitted_at},process.env.SITE_NAME || "顧客滿意度調查",q4,
    {needsFollowUp:row.needs_follow_up,reasons:row.follow_up_reasons || []});
  const request = makeRequest(channel,content);
  const token = randomUUID(), retryKey = randomUUID();
  // One atomic claim; a concurrent request cannot send. No automatic re-claim after a possibly sent request.
  const claimed = await sqlForAttempt()`WITH active_response AS MATERIALIZED (
      SELECT id FROM survey_app.survey_responses WHERE id=${id}::uuid AND deleted_at IS NULL FOR UPDATE
    ) UPDATE survey_app.survey_notifications
    SET status='pending', claim_token=${token}::uuid, claim_until=now()+interval '2 minutes',
        retry_key=${retryKey}::uuid, last_error_code=NULL, updated_at=now()
    FROM active_response r
    WHERE response_id=r.id AND response_id=${id}::uuid AND channel=${channel}
      AND (claim_token IS NULL OR claim_until < now())
      AND (
        (status='pending' AND attempt_count=0 AND claim_token IS NULL)
        OR (${manual}::boolean AND (
          (status='failed' AND attempt_count IS NOT NULL)
          OR status IN ('skipped_disabled','skipped_missing_env','skipped_quiet_hours')
        ))
      )
    RETURNING response_id`;
  if (!claimed.length) {
    if(manual) throw manualError("此通知已送出、正在處理，或送達狀態不明，為避免重複發送不予補發。");
    return "pending";
  }
  async function markAttempt() {
    // Do not send if the database acknowledgement is lost; a claim may require review.
    const updated = await sqlForAttempt()`UPDATE survey_app.survey_notifications
      SET attempt_count=COALESCE(attempt_count,0)+1, attempted_at=now(), updated_at=now()
      WHERE response_id=${id}::uuid AND channel=${channel} AND claim_token=${token}::uuid AND claim_until>clock_timestamp()
      AND EXISTS(SELECT 1 FROM survey_app.survey_responses r WHERE r.id=response_id AND r.deleted_at IS NULL)
      RETURNING response_id`;
    if(!updated.length) throw new Error("notification claim unavailable");
  }
  let outcome;
  await markAttempt();
  outcome = await sendOnce(channel,request,retryKey);
  if (outcome.retry) {
    const originalUnknown = outcome.status === "unknown";
    await new Promise(resolve=>setTimeout(resolve,outcome.wait ?? 350));
    try {
      // Never retry a notification if the administrator disabled it or quiet hours began.
      const current = await loadNotificationSettings();
      if (channelState(channel,current) === "pending") {
        await markAttempt();
        const second = await sendOnce(channel,request,retryKey);
        outcome = originalUnknown && second.status !== "sent" ? {status:"unknown",code:second.code} : second;
      }
    } catch { /* first result remains authoritative; no unconfirmed extra request */ }
  }
  const finalized = await withRetry(sql=>sql`UPDATE survey_app.survey_notifications
    SET status=${outcome.status}, last_error_code=${outcome.code}, updated_at=now(), claim_token=NULL, claim_until=NULL
    WHERE response_id=${id}::uuid AND channel=${channel} AND claim_token=${token}::uuid
    RETURNING response_id`);
  if(!finalized.length) return "pending";
  return outcome.status;
}

export async function listNotifications(attention = false) {
  const rows = await withRetry(sql=>sql`SELECT n.response_id,n.channel,n.status,n.attempt_count,n.last_error_code,
      n.updated_at,n.attempted_at,r.submitted_at,r.customer_name,
      (n.claim_token IS NOT NULL AND n.claim_until>now()) AS in_progress,
      (n.claim_token IS NULL AND (
        (n.status='pending' AND n.attempt_count=0) OR
        (n.status='failed' AND n.attempt_count IS NOT NULL) OR
        n.status IN ('skipped_disabled','skipped_missing_env','skipped_quiet_hours')
      )) AS can_retry
    FROM survey_app.survey_notifications n JOIN survey_app.survey_responses r ON r.id=n.response_id
    WHERE r.deleted_at IS NULL AND (NOT ${attention}::boolean OR n.status IN ('pending','failed','unknown','skipped_quiet_hours'))
    ORDER BY n.updated_at DESC,n.response_id,n.channel LIMIT 60`);
  return rows;
}
