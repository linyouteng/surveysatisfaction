import { readSurvey, saveSurvey, SurveyError } from "../lib/survey-data.js";
import { buildFollowUpInfo, getRecommendationInfo } from "../lib/notification-content.js";
import { getInitialStates, deliverNotification } from "../lib/notification-delivery.js";

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store"
  }});
}
function savedResponse(saved, notifications = saved.notifications) {
  return json({ok: true, responseId: saved.responseId, needsFollowUp: saved.needsFollowUp, notifications});
}
export default async (req) => {
  let savedSurvey;
  try {
    if (req.method !== "POST") return json({error: "Method Not Allowed"}, 405);
    const record = await readSurvey(req);
    const q4 = getRecommendationInfo(record.data);
    if (!q4.valid) throw new SurveyError("invalid_form", 400, "Q4 評分無效。");
    const follow = buildFollowUpInfo(record.data, q4);
    const initial = await getInitialStates();
    savedSurvey = await saveSurvey(record, q4, follow, initial);
    if (!savedSurvey.created) return savedResponse(savedSurvey);
    const outcomes = await Promise.allSettled(["brevo","line"].map(async channel =>
      initial[channel] === "pending" ? deliverNotification(savedSurvey.responseId, channel, false) : initial[channel]));
    const results = {...initial};
    for (const [i, channel] of ["brevo","line"].entries()) {
      if (outcomes[i].status === "fulfilled") results[channel] = outcomes[i].value;
      else console.error("Survey saved; notification requires review");
    }
    return savedResponse(savedSurvey, results);
  } catch (err) {
    if (savedSurvey) return savedResponse(savedSurvey);
    if (err instanceof SurveyError) return json({ok:false, code:err.code, message:err.message}, err.status);
    console.error("Survey persistence could not be confirmed");
    return json({ok:false,code:"storage_unavailable",message:"目前無法確認問卷儲存，請稍後再試。"},503);
  }
};
export const config = { path: "/api/submit", rateLimit: { windowLimit: 12, windowSize: 60, aggregateBy: ["ip", "domain"] } };
