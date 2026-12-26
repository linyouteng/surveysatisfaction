// Shared read receipts, independent of follow-up status and lifecycle revisions.
import { withRetry, SurveyError } from './survey-data.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function unreadCount(run=withRetry) {
  const [row]=await run(sql=>sql`
    SELECT count(*)::integer AS unread_count FROM survey_app.survey_responses
      WHERE deleted_at IS NULL AND admin_read_at IS NULL
  `);
  return row.unread_count;
}
export async function markSurveyRead(id,run=withRetry) {
  if(typeof id!=='string'||!UUID.test(id)) throw new SurveyError('invalid_admin_request',400,'問卷編號無效。');
  // Idempotent conditional update. A repeated request keeps the original receipt.
  await run(sql=>sql`
    UPDATE survey_app.survey_responses SET admin_read_at=now()
      WHERE id=${id}::uuid AND deleted_at IS NULL AND admin_read_at IS NULL
  `);
  const [row]=await run(sql=>sql`
    SELECT admin_read_at FROM survey_app.survey_responses WHERE id=${id}::uuid AND deleted_at IS NULL
  `);
  if(!row) throw new SurveyError('not_found',404,'找不到此筆有效問卷。');
  return {read_at:row.admin_read_at,unread_count:await unreadCount(run)};
}
