import { getStore } from "@netlify/blobs";
const DEFAULT_NOTIFICATION_SETTINGS = {
  brevoEmailEnabled: true,
  linePushEnabled: true,
  newSurveyEmailEnabled: true,
  newSurveyLineEnabled: true,
  lineQuietHoursEnabled: true,
  lineQuietStart: "22:00",
  lineQuietEnd: "07:00",
};

export async function loadNotificationSettings() {
  const store = getStore({name: "survey-notification-settings", consistency: "strong"});
  const saved = await store.get("notification-settings", { type: "json" });
  return normalizeNotificationSettings(saved || {});
}

function normalizeNotificationSettings(input = {}) {
  return {
    brevoEmailEnabled: toBoolean(input.brevoEmailEnabled, DEFAULT_NOTIFICATION_SETTINGS.brevoEmailEnabled),
    linePushEnabled: toBoolean(input.linePushEnabled, DEFAULT_NOTIFICATION_SETTINGS.linePushEnabled),
    newSurveyEmailEnabled: toBoolean(input.newSurveyEmailEnabled, DEFAULT_NOTIFICATION_SETTINGS.newSurveyEmailEnabled),
    newSurveyLineEnabled: toBoolean(input.newSurveyLineEnabled, DEFAULT_NOTIFICATION_SETTINGS.newSurveyLineEnabled),
    lineQuietHoursEnabled: toBoolean(input.lineQuietHoursEnabled, DEFAULT_NOTIFICATION_SETTINGS.lineQuietHoursEnabled),
    lineQuietStart: normalizeTime(input.lineQuietStart, DEFAULT_NOTIFICATION_SETTINGS.lineQuietStart),
    lineQuietEnd: normalizeTime(input.lineQuietEnd, DEFAULT_NOTIFICATION_SETTINGS.lineQuietEnd),
  };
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

export function isLineQuietNow(settings) {
  if (!settings.lineQuietHoursEnabled) return false;

  const current = getTaiwanCurrentMinutes();
  const start = timeToMinutes(settings.lineQuietStart);
  const end = timeToMinutes(settings.lineQuietEnd);

  if (start === end) return false;
  if (start < end) return current >= start && current < end;
  return current >= start || current < end;
}

function getTaiwanCurrentMinutes() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());

  const hour = Number(parts.find((part) => part.type === "hour")?.value || 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value || 0);
  return hour * 60 + minute;
}

function timeToMinutes(value) {
  const [h, m] = String(value || "00:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}


