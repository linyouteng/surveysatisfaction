// Data Rev1 | server-only Neon HTTP queries, no background polling or browser credentials.
import { neon } from "@neondatabase/serverless";
import { createHash, randomUUID } from "node:crypto";

export class SurveyError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = "SurveyError";
    this.code = code;
    this.status = status;
  }
}
const invalid = (message) => new SurveyError("invalid_form", 400, message);
const textFields = {
  customer_name: 200, service_type_other: 500, source_other: 500,
  q2_extra: 3000, q6: 3000
};
const choices = {
  source: ["LINE 官方帳號", "Facebook", "朋友/家人推薦", "Google 搜尋", "其他"],
  q1: ["非常滿意", "滿意", "普通", "不太滿意", "非常不滿意"],
  q2: ["非常專業", "專業", "普通", "不太專業", "非常不專業"],
  q5: ["一定會", "有需要會考慮", "可能不會", "不會"]
};
const services = ["冷氣", "直立式洗衣機", "水塔", "自來水管", "其他"];

function entriesToObject(entries) {
  const data = Object.create(null);
  for (const [key, value] of entries) {
    if (Object.hasOwn(data, key)) {
      data[key] = Array.isArray(data[key]) ? [...data[key], value] : [data[key], value];
    } else data[key] = value;
  }
  return data;
}
async function parseRequest(req) {
  // Bound the actual body before parsing, not only the Content-Length header.
  const maxBytes = 65536;
  if (Number(req.headers.get("content-length")) > maxBytes) throw invalid("問卷內容過長。");
  const reader = req.body?.getReader();
  const parts = [];
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) { await reader.cancel(); throw invalid("問卷內容過長。"); }
        parts.push(value);
      }
    } finally { reader.releaseLock(); }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  const contentType = req.headers.get("content-type") || "";
  const type = contentType.toLowerCase();
  try {
    if (type.includes("multipart/form-data")) {
      return entriesToObject((await new Response(bytes, {headers: {"content-type": contentType}}).formData()).entries());
    }
    const text = new TextDecoder().decode(bytes);
    if (type.includes("application/json")) return JSON.parse(text);
    if (type.includes("application/x-www-form-urlencoded")) return entriesToObject(new URLSearchParams(text));
    if (!type) return JSON.parse(text);
  } catch { throw invalid("無法讀取問卷內容，請重新送出。"); }
  throw invalid("不支援的問卷格式。");
}
function optionalText(raw, max, name) {
  if (raw == null || raw === "") return undefined;
  if (typeof raw !== "string" || raw.includes("\u0000") || raw.length > max) throw invalid(name + " 格式錯誤或內容過長。");
  return raw.trim() || undefined;
}
function rating(raw, max, name) {
  if (raw == null || raw === "") return undefined;
  if ((typeof raw !== "string" && typeof raw !== "number") ||
      !/^(?:[1-9]|10)$/.test(String(raw)) || Number(raw) > max) {
    throw invalid(name + " 評分超出範圍。");
  }
  return String(raw);
}
export async function readSurvey(req) {
  const raw = await parseRequest(req);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid("問卷格式錯誤。");
  if (raw["bot-field"] !== undefined && raw["bot-field"] !== "") throw invalid("無法接受此問卷。");
  const allowedFields = new Set([...Object.keys(textFields), ...Object.keys(choices),
    "service_type", "q3", "q4", "q4_scale", "submission_id", "bot-field",
    "submittedAt", "form-name", "g-recaptcha-response"]);
  for (const [key, value] of Object.entries(raw)) {
    if (!allowedFields.has(key)) throw invalid("問卷包含不支援的欄位。");
    if (key !== "service_type" && value !== null && !["string", "number"].includes(typeof value))
      throw invalid("問卷欄位格式錯誤。");
  }
  const suppliedId = raw.submission_id;
  if (suppliedId !== undefined && (typeof suppliedId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(suppliedId))) {
    throw invalid("送出識別碼無效，請重新整理問卷。");
  }
  // Old cached forms can still submit, but only the new UI reuses a key on user retries.
  const id = suppliedId === undefined ? randomUUID() : suppliedId.toLowerCase();
  const data = {};
  for (const [key, max] of Object.entries(textFields)) {
    const value = optionalText(raw[key], max, key === "q6" ? "其他建議" : "文字欄位");
    if (value !== undefined) data[key] = value;
  }
  for (const [key, allowed] of Object.entries(choices)) {
    if (raw[key] == null || raw[key] === "") continue;
    if (!allowed.includes(raw[key])) throw invalid("問卷選項無效。");
    data[key] = raw[key];
  }
  if (raw.service_type != null && raw.service_type !== "") {
    const selected = Array.isArray(raw.service_type) ? raw.service_type : [raw.service_type];
    if (!selected.every(value => services.includes(value)) || selected.length > services.length) throw invalid("清洗項目無效。");
    data.service_type = services.filter(value => selected.includes(value));
  }
  const scale = raw.q4_scale === undefined ? 10 : (raw.q4_scale === 5 || raw.q4_scale === "5") ? 5
    : (raw.q4_scale === 10 || raw.q4_scale === "10") ? 10 : null;
  if (!scale) throw invalid("推薦意願量表無效。");
  const q3 = rating(raw.q3, 5, "Q3");
  const q4 = rating(raw.q4, scale, "Q4");
  if (q3 !== undefined) data.q3 = q3;
  if (q4 !== undefined) data.q4 = q4;
  if (!Object.values(data).some(value => Array.isArray(value) ? value.length : !!value)) {
    throw invalid("請至少填寫一個問卷欄位再送出。");
  }
  data.q4_scale = String(scale);
  // Deterministic normalized payload; excludes client timestamp, ID and unrelated fields.
  const hash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
  return { id, data, hash };
}

export function sqlForAttempt() {
  const url = process.env.NEON_DATABASE_URL;
  if (!url) throw new SurveyError("storage_unavailable", 503, "問卷儲存服務尚未設定。");
  return neon(url, { fetchOptions: { signal: AbortSignal.timeout(5000) } });
}
function retryable(error) {
  if (error instanceof SurveyError) return false;
  const code = String(error?.code || error?.sourceError?.code || "");
  // Authentication, missing schema, invalid SQL and constraint failures cannot be fixed by retry.
  if (/^(28|42|22|23)/.test(code)) return false;
  return !code || /^(08|40|53|57|58|ECONN|ETIMEDOUT|EAI_AGAIN|UND_ERR)/.test(code);
}
export async function withRetry(work) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await work(sqlForAttempt()); }
    catch (error) {
      if (attempt === 0 && retryable(error)) {
        await new Promise(resolve => setTimeout(resolve, 250));
        continue;
      }
      throw error;
    }
  }
}
export async function saveSurvey({ id, data, hash }, q4Info, followUpInfo, initial) {
  // One statement = atomic response + two notification rows.
  // The PK makes ambiguous connection failures safe to retry with the same ID.
  const inserted = await withRetry(sql => sql`
    WITH saved AS (
      INSERT INTO survey_app.survey_responses (
        id, payload_hash, customer_name, service_type, service_type_other, source, source_other,
        q1, q2, q2_extra, q3_score, q4_score, q4_scale, q4_label, q5, q6,
        needs_follow_up, follow_up_reasons
      ) VALUES (
        ${id}::uuid, ${hash}, ${data.customer_name ?? null}, ${JSON.stringify(data.service_type || [])}::jsonb,
        ${data.service_type_other ?? null}, ${data.source ?? null}, ${data.source_other ?? null},
        ${data.q1 ?? null}, ${data.q2 ?? null}, ${data.q2_extra ?? null}, ${data.q3 ?? null}::smallint,
        ${data.q4 ?? null}::smallint, ${q4Info.scale}::smallint, ${q4Info.label},
        ${data.q5 ?? null}, ${data.q6 ?? null}, ${followUpInfo.needsFollowUp},
        ${JSON.stringify(followUpInfo.reasons)}::jsonb
      ) ON CONFLICT (id) DO NOTHING
      RETURNING id, submitted_at, needs_follow_up
    ), notification_rows AS (
      INSERT INTO survey_app.survey_notifications (response_id, channel, status, attempt_count)
      SELECT saved.id, channels.channel, channels.status, 0 FROM saved
      CROSS JOIN (VALUES ('brevo', ${initial.brevo}::text), ('line', ${initial.line}::text))
        AS channels(channel, status)
      RETURNING response_id
    )
    SELECT id, submitted_at, needs_follow_up FROM saved
  `);
  if (inserted.length === 1) {
    return { responseId: id, submittedAt: inserted[0].submitted_at, needsFollowUp: inserted[0].needs_follow_up, created: true, notifications: initial };
  }
  // A concurrent request or a write with a lost acknowledgement may have won.
  // Do not repeat notifications; pending means the status needs later review.
  const existing = await withRetry(sql => sql`
    SELECT r.id, r.payload_hash, r.submitted_at, r.needs_follow_up,
      b.status AS brevo, l.status AS line
    FROM survey_app.survey_responses r
    JOIN survey_app.survey_notifications b ON b.response_id = r.id AND b.channel = 'brevo'
    JOIN survey_app.survey_notifications l ON l.response_id = r.id AND l.channel = 'line'
    WHERE r.id = ${id}::uuid
  `);
  if (existing.length !== 1) throw new Error("Saved response could not be confirmed");
  const row = existing[0];
  if (row.payload_hash !== hash) throw new SurveyError("submission_conflict", 409, "此送出識別碼已用於不同內容。");
  return { responseId: id, submittedAt: row.submitted_at, needsFollowUp: row.needs_follow_up, created: false,
    notifications: { brevo: row.brevo, line: row.line } };
}
export async function updateNotificationStates(id, statuses) {
  // Only pending notification rows can transition; skipped rows remain unchanged.
  await withRetry(sql => sql`
    UPDATE survey_app.survey_notifications
    SET status = CASE channel WHEN 'brevo' THEN ${statuses.brevo}::text ELSE ${statuses.line}::text END,
        updated_at = now(), attempted_at = now()
    WHERE response_id = ${id}::uuid AND status = 'pending'
      AND (CASE channel WHEN 'brevo' THEN ${statuses.brevo}::text ELSE ${statuses.line}::text END) IN ('sent','failed','unknown')
  `);
}
