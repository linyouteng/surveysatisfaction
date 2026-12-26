// netlify/functions/settings.js
// 通知設定 API：GET 讀取、POST 儲存
// 建議環境變數：NOTIFICATION_SETTINGS_TOKEN
// 儲存位置：Netlify Blobs（需要 package.json 安裝 @netlify/blobs）

import { createHash, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";

import { listNotifications, deliverNotification } from "../lib/notification-delivery.js";
import { SurveyError } from "../lib/survey-data.js";
import { overview, surveyRows, surveyDetail, updateFollowup, exportSurveys } from "../lib/survey-management.js";
import { changeLifecycle } from "../lib/survey-lifecycle.js";
import { unreadCount, markSurveyRead } from "../lib/survey-unread.js";
import { analytics } from "../lib/survey-analytics.js";

const SETTINGS_KEY = "notification-settings";

const DEFAULT_SETTINGS = {
  brevoEmailEnabled: true,
  linePushEnabled: true,
  newSurveyEmailEnabled: true,
  newSurveyLineEnabled: true,
  lineQuietHoursEnabled: true,
  lineQuietStart: "22:00",
  lineQuietEnd: "07:00",
};

export default async (req) => {
  try {
    if (req.method === "OPTIONS") {
      return json({ ok: true });
    }

    if (!["GET", "POST"].includes(req.method)) {
      return json({ error: "Method Not Allowed" }, 405);
    }

    const tokenError = checkToken(req);
    if (tokenError) return tokenError;

    if (req.method === "GET") {
      const url = new URL(req.url);
      if (url.searchParams.get("view") === "unread") return json({ok:true,unread_count:await unreadCount()});
      if (url.searchParams.get("view") === "overview") return json({ok:true,overview:await overview()});
      if (url.searchParams.get("view") === "analytics") return json({ok:true,analytics:await analytics(Number(url.searchParams.get("months") ?? 6))});
      if (url.searchParams.get("view") === "notifications") {
        return json({ok:true, notifications:await listNotifications(url.searchParams.get("filter")==="attention")});
      }
      const settings = await loadSettings();
      return json({ ok: true, settings });
    }

    if (!req.headers.get("content-type")?.toLowerCase().includes("application/json"))
      return json({error: "設定格式錯誤。"}, 400);
    const reader = req.body?.getReader();
    let length = 0, chunks = [];
    if (reader) {
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          length += value.length;
          if (length > 16384) { await reader.cancel(); return json({error: "設定內容過長。"}, 400); }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null"); } catch { return json({error: "設定格式錯誤。"}, 400); }
    const exact = (...keys) => body && typeof body === "object" && !Array.isArray(body) && Object.keys(body).length === keys.length && keys.every(key=>Object.hasOwn(body,key));
    if (body?.action === "list_surveys" && exact("action","filters","page")) {
      return json({ok:true,...await surveyRows(body.filters,body.page)});
    }
    if (body?.action === "list_trash" && exact("action","filters","page")) {
      return json({ok:true,...await surveyRows(body.filters,body.page,false,true)});
    }
    if (body?.action === "change_lifecycle" && exact("action","operation","items","confirmation")) {
      return json({ok:true,...await changeLifecycle(body.operation,body.items,body.confirmation)});
    }
    if (body?.action === "mark_read" && exact("action","id")) {
      return json({ok:true,...await markSurveyRead(body.id)});
    }
    if (body?.action === "survey_detail" && exact("action","id")) {
      return json({ok:true,survey:await surveyDetail(body.id)});
    }
    if (body?.action === "update_followup" && exact("action","id","status","note","version")) {
      return json({ok:true,followup:await updateFollowup(body)});
    }
    if (body?.action === "export_surveys" && exact("action","filters")) {
      return await exportSurveys(body.filters);
    }
    if (body?.action === "retry_notification") {
      if (Object.keys(body).length !== 3 || typeof body.response_id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.response_id) ||
          !["brevo","line"].includes(body.channel)) return json({error:"補發參數錯誤。"},400);
      const status = await deliverNotification(body.response_id,body.channel,true);
      return json({ok:true,status});
    }
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== Object.keys(DEFAULT_SETTINGS).length ||
        !Object.entries(DEFAULT_SETTINGS).every(([key, val]) => typeof body[key] === typeof val &&
          (typeof val !== "string" || /^([01]\d|2[0-3]):[0-5]\d$/.test(body[key]))))
      return json({error: "設定欄位不完整或格式錯誤。"}, 400);
    const settings = normalizeSettings(body);
    await saveSettings(settings);
    return json({ ok: true, settings });
  } catch (err) {
    if (err instanceof SurveyError) return json({error:err.message},err.status);
    console.error("Settings operation failed");
    return json({ error: "設定服務暫時無法使用，請稍後重試。" }, 503);
  }
};

function checkToken(req) {
  const requiredToken = String(process.env.NOTIFICATION_SETTINGS_TOKEN || "").trim();
  if (!requiredToken) return json({error: "管理功能尚未設定 Token，請在 Netlify 設定 NOTIFICATION_SETTINGS_TOKEN。"}, 503);

  const auth = req.headers.get("authorization") || "";
  const token = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() || "";

  const digest = value => createHash("sha256").update(value).digest();
  if (!token || !timingSafeEqual(digest(token), digest(requiredToken))) {
    return json({ error: "Unauthorized：管理 Token 不正確或尚未輸入。" }, 401);
  }
  return null;
}

async function loadSettings() {
  const store = getStore({name: "survey-notification-settings", consistency: "strong"});
  const saved = await store.get(SETTINGS_KEY, { type: "json" });
  return normalizeSettings(saved || {});
}

async function saveSettings(settings) {
  const store = getStore("survey-notification-settings");
  await store.setJSON(SETTINGS_KEY, normalizeSettings(settings));
}

function normalizeSettings(input = {}) {
  const settings = {
    brevoEmailEnabled: toBoolean(input.brevoEmailEnabled, DEFAULT_SETTINGS.brevoEmailEnabled),
    linePushEnabled: toBoolean(input.linePushEnabled, DEFAULT_SETTINGS.linePushEnabled),
    newSurveyEmailEnabled: toBoolean(input.newSurveyEmailEnabled, DEFAULT_SETTINGS.newSurveyEmailEnabled),
    newSurveyLineEnabled: toBoolean(input.newSurveyLineEnabled, DEFAULT_SETTINGS.newSurveyLineEnabled),
    lineQuietHoursEnabled: toBoolean(input.lineQuietHoursEnabled, DEFAULT_SETTINGS.lineQuietHoursEnabled),
    lineQuietStart: normalizeTime(input.lineQuietStart, DEFAULT_SETTINGS.lineQuietStart),
    lineQuietEnd: normalizeTime(input.lineQuietEnd, DEFAULT_SETTINGS.lineQuietEnd),
  };
  return settings;
}

function toBoolean(value, fallback) {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

function normalizeTime(value, fallback) {
  const text = String(value || "").trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : fallback;
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

export const config = { path: "/api/settings", rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] } };
