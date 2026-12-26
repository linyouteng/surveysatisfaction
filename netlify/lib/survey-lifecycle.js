// Data Rev5: authenticated, bounded and atomic lifecycle changes. No timer/auto-purge.
import { sqlForAttempt, SurveyError } from "./survey-data.js";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const bad = message => new SurveyError("invalid_lifecycle",400,message);
export function validateLifecycle(operation, items, confirmation) {
  if(!["trash","restore","purge"].includes(operation)) throw bad("不支援的問卷操作。");
  if(confirmation!==(operation==="purge"?"永久刪除":operation==="trash"?"移入回收桶":"還原")) throw bad("請完成操作確認。");
  if(!Array.isArray(items)||items.length<1||items.length>20) throw bad("每次請選擇 1～20 筆問卷。");
  const normalized=items.map(item=>{
    if(!item||typeof item!=="object"||Array.isArray(item)||Object.keys(item).length!==2||
       typeof item.id!=="string"||!UUID.test(item.id)||!Number.isInteger(item.version)||item.version<0||item.version>2147483645)
      throw bad("問卷編號或版本無效，請重新查詢。");
    return {id:item.id.toLowerCase(),version:item.version};
  });
  if(new Set(normalized.map(v=>v.id)).size!==normalized.length) throw bad("問卷清單不可包含重複編號。");
  return normalized;
}
export async function changeLifecycle(operation, items, confirmation) {
  const requested=validateLifecycle(operation,items,confirmation);
  // All-or-nothing, compare lifecycle versions, lock responses in UUID order, then notification rows.
  // Notification claims use the same response -> notification lock order. An active claim prevents removal.
  // A 15 sec grace past expiration covers the bounded outbound HTTP request timeout.
  const rows=await sqlForAttempt()`
    WITH requested AS MATERIALIZED (
      SELECT id,version FROM jsonb_to_recordset(${JSON.stringify(requested)}::jsonb) AS x(id uuid,version integer)
    ), locked AS MATERIALIZED (
      SELECT r.id,r.deleted_at,r.lifecycle_version,w.version
      FROM survey_app.survey_responses r JOIN requested w ON w.id=r.id
      ORDER BY r.id FOR UPDATE OF r
    ), notice_locks AS MATERIALIZED (
      SELECT n.response_id,n.claim_token,n.claim_until
      FROM survey_app.survey_notifications n JOIN locked l ON l.id=n.response_id
      ORDER BY n.response_id,n.channel FOR UPDATE OF n
    ), ready AS MATERIALIZED (
      SELECT
        (SELECT count(*) FROM locked)=${requested.length}::integer
        AND NOT EXISTS (SELECT 1 FROM locked
          WHERE lifecycle_version<>version
             OR (${operation}::text='trash' AND deleted_at IS NOT NULL)
             OR (${operation}::text IN ('restore','purge') AND deleted_at IS NULL))
        AND NOT EXISTS (SELECT 1 FROM notice_locks
          WHERE claim_token IS NOT NULL AND (claim_until IS NULL OR claim_until+interval '15 seconds'>clock_timestamp()))
        AS ok
    ), moved AS (
      UPDATE survey_app.survey_responses r
      SET deleted_at=CASE WHEN ${operation}::text='trash' THEN clock_timestamp() ELSE NULL END,
          lifecycle_version=r.lifecycle_version+1
      FROM locked l CROSS JOIN ready g
      WHERE r.id=l.id AND g.ok AND ${operation}::text IN ('trash','restore')
      RETURNING r.id,r.deleted_at,r.lifecycle_version
    ), purged AS (
      DELETE FROM survey_app.survey_responses r USING locked l,ready g
      WHERE r.id=l.id AND g.ok AND ${operation}::text='purge' AND r.deleted_at IS NOT NULL
      RETURNING r.id,r.deleted_at,r.lifecycle_version
    )
    SELECT * FROM moved UNION ALL SELECT * FROM purged
  `;
  if(rows.length!==requested.length) throw new SurveyError("lifecycle_conflict",409,"未變更任何問卷：資料狀態已改變、問卷不存在，或通知正在處理。請重新查詢；若通知處理中，稍候再試。");
  return {operation,count:rows.length};
}
