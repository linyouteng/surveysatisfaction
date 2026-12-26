import { getStore } from "@netlify/blobs";
import { readSurvey, saveSurvey, updateNotificationStates, SurveyError } from "../lib/survey-data.js";

// netlify/functions/submit.js
// 信件內容美化版本（移除技術資訊與 JSON，時間顯示為台灣時間）
// 通知用環境變數：BREVO_API_KEY, TO_EMAIL, FROM_EMAIL, LINE_CHANNEL_ACCESS_TOKEN, LINE_ADMIN_USER_ID
// 可選：SITE_NAME
// Data Rev1：先由 Neon 確認寫入，再發送通知；通知失敗不影響已儲存的問卷

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store"
  }});
}
function savedResponse(saved, notifications = saved.notifications) {
  return json({ok: true, responseId: saved.responseId, needsFollowUp: saved.needsFollowUp, notifications});
}

export default async (req, context) => {
  let savedSurvey = null;
  try {
    if (req.method !== "POST") return json({error: "Method Not Allowed"}, 405);
    const record = await readSurvey(req);
    const data = record.data;
    const q4Info = getRecommendationInfo(data);
    if (!q4Info.valid) throw new SurveyError("invalid_form", 400, "Q4 評分無效。");

    // ---- 環境變數與主旨 ----
    const siteName = process.env.SITE_NAME || "顧客滿意度調查";
    const toEmail = process.env.TO_EMAIL;
    const fromEmail = process.env.FROM_EMAIL;
    const apiKey = process.env.BREVO_API_KEY;
    const lineChannelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
    const lineAdminUserId = process.env.LINE_ADMIN_USER_ID;

    // 通知設定改成「有設定就送，沒設定或失敗都不擋客人送出」
    const brevoConfigured = Boolean(apiKey && toEmail && fromEmail);
    const lineConfigured = Boolean(lineChannelAccessToken && lineAdminUserId);

    // ---- 從通知設定頁讀取開關狀態 ----
    // 若讀取失敗，會使用預設值：Email 開啟、LINE 開啟、新問卷通知開啟、LINE 22:00~07:00 靜音。
    const notificationSettings = await loadNotificationSettings();
    const emailNotificationsEnabled =
      brevoConfigured &&
      notificationSettings.brevoEmailEnabled &&
      notificationSettings.newSurveyEmailEnabled;

    const lineNotificationDisabled =
      !notificationSettings.linePushEnabled || !notificationSettings.newSurveyLineEnabled;
    const lineCurrentlyQuiet = isLineQuietNow(notificationSettings);
    const lineNotificationsEnabled =
      lineConfigured && !lineNotificationDisabled && !lineCurrentlyQuiet;

    const customerName =
      data.customer_name || data.name || data.line || data["姓名"] || "";

    const followUpInfo = buildFollowUpInfo(data, q4Info);
    const notificationResults = {
      brevo: brevoConfigured
        ? emailNotificationsEnabled
          ? "pending"
          : "skipped_disabled"
        : "skipped_missing_env",
      line: lineConfigured
        ? lineNotificationDisabled
          ? "skipped_disabled"
          : lineCurrentlyQuiet
            ? "skipped_quiet_hours"
            : "pending"
        : "skipped_missing_env",
    };

    savedSurvey = await saveSurvey(record, q4Info, followUpInfo, notificationResults);
    // 相同識別碼重送，只回傳既有的紀錄，不再次寄送通知。
    if (!savedSurvey.created) return savedResponse(savedSurvey);

    const subjectPrefix = followUpInfo.needsFollowUp ? "【需要關注】" : "【服務滿意度】";
    const subject = `${subjectPrefix}新問卷回覆：${customerName || "未填姓名"}`;

    // ---- 題目中文標籤與輸出順序 ----
    const labelMap = {
      customer_name: "姓名 / 稱呼 / LINE",
      service_type: "清洗項目",
      service_type_other: "其他清洗項目補充",
      source: "認識自然大叔的管道",
      source_other: "其他認識管道補充",
      q1: "Q1 服務整體滿意度",
      q2: "Q2 服務人員專業程度",
      q2_extra: "Q2 補充說明",
      q3: "Q3 服務人員表現 (1-5 分)",
      q4: `Q4 推薦意願 (1-${q4Info.scale} 分)`,
      q5: "Q5 再次委託意願",
      q6: "Q6 其他建議 / 鼓勵",
    };

    const skipKeys = new Set([
      "bot-field",
      "form-name",
      "g-recaptcha-response",
      "submit",
      "userAgent",
      "submittedAt",
      "q4_scale",
      "submission_id",
    ]);

    const mergedData = { ...data };

    mergedData.service_type = mergeOtherIntoBase(
      data.service_type,
      data.service_type_other,
      "其他"
    );
    mergedData.source = mergeOtherIntoBase(
      data.source,
      data.source_other,
      "其他"
    );

    // 先依 labelMap 的順序輸出，再補上其他欄位
    const orderedPairs = [];

    for (const key of Object.keys(labelMap)) {
      if (key in mergedData) {
        orderedPairs.push([key, mergedData[key]]);
      }
    }

    for (const [k, v] of Object.entries(mergedData)) {
      if (!labelMap.hasOwnProperty(k)) {
        orderedPairs.push([k, v]);
      }
    }

    const mergedHiddenKeys = new Set(["service_type_other", "source_other"]);

    // 產生每一列（條紋背景 + 中文標籤）
    const rows = orderedPairs
      .filter(([k]) => !skipKeys.has(k) && !mergedHiddenKeys.has(k))
      .map(([k, v], index) => {
        const keyLabel = labelMap[k] || k;
        const val = Array.isArray(v) ? v.join(", ") : String(v ?? "");
        const bgColor = index % 2 === 0 ? "#f9fafb" : "#ffffff";
        return `
          <tr style="background:${bgColor};">
            <td style="padding:8px 10px;font-weight:600;color:#111827;font-size:13px;border-bottom:1px solid #e5e7eb;vertical-align:top;">
              ${escapeHtml(keyLabel)}
            </td>
            <td style="padding:8px 10px;color:#111827;font-size:13px;border-bottom:1px solid #e5e7eb;line-height:1.5;vertical-align:top;">
              ${
                escapeHtml(val).replace(/\n/g, "<br/>") ||
                '<span style="color:#9ca3af">(未填)</span>'
              }
            </td>
          </tr>
        `;
      })
      .join("");


    // 送出時間（顯示為台灣時間）
    const submittedAtRaw = savedSurvey.submittedAt;
    const submittedAtDisplay = formatTaiwanTime(submittedAtRaw);

    // 摘要用的幾個關鍵題目
    const q1 = data.q1 ? escapeHtml(String(data.q1)) : "未填";
    const q3 = data.q3 ? `${escapeHtml(String(data.q3))} / 5` : "未填";
    const q4 = escapeHtml(q4Info.display);
    const q5 = data.q5 ? escapeHtml(String(data.q5)) : "未填";
    const followUpReasonsHtml = followUpInfo.reasons
      .map((reason) => `<li style="margin:0 0 4px;">${escapeHtml(reason)}</li>`)
      .join("");
    const followUpAlertHtml = followUpInfo.needsFollowUp
      ? `
        <tr>
          <td style="padding:12px 18px 0;background-color:#f9fafb;">
            <div style="border:1px solid #fecaca;background:#fef2f2;border-radius:12px;padding:10px 12px;color:#7f1d1d;">
              <div style="font-size:13px;font-weight:700;margin-bottom:5px;">⚠️ 需要優先關心的回覆</div>
              <div style="font-size:12px;line-height:1.6;margin-bottom:6px;">此顧客的部分答案偏低，建議 24 小時內主動關心，了解是否有可補救或改善的地方。</div>
              <ul style="margin:0;padding-left:18px;font-size:12px;line-height:1.5;">${followUpReasonsHtml}</ul>
            </div>
          </td>
        </tr>
      `
      : `
        <tr>
          <td style="padding:12px 18px 0;background-color:#f9fafb;">
            <div style="border:1px solid #bbf7d0;background:#f0fdf4;border-radius:12px;padding:10px 12px;color:#14532d;font-size:12px;line-height:1.6;">
              ✅ 目前未偵測到明顯低分警訊，可視情況邀請顧客留下公開評價或再次預約。
            </div>
          </td>
        </tr>
      `;

    
    const htmlContent = `
      <div style="margin:0;padding:0;background-color:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td align="center" style="padding:16px 8px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:480px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
                <!-- Header -->
                <tr>
                  <td style="padding:16px 18px 14px;background:linear-gradient(135deg,#eff6ff,#fef3c7);border-bottom:1px solid #e5e7eb;">
                    <div style="font-size:12px;color:#6b7280;margin-bottom:4px;">自然大叔清洗服務｜顧客滿意度新回覆</div>
                    <div style="font-size:17px;color:#0f172a;font-weight:600;line-height:1.4;margin-bottom:2px;">
                      ${escapeHtml(customerName || "未填姓名")} 的問卷結果
                    </div>
                    <div style="margin-top:4px;font-size:12px;color:#6b7280;">
                      送出時間：<span>${escapeHtml(submittedAtDisplay)}</span>
                    </div>
                    <div style="margin-top:4px;font-size:11px;color:#6b7280;overflow-wrap:anywhere;">
                      問卷編號：${escapeHtml(savedSurvey.responseId)}
                    </div>
                  </td>
                </tr>

                ${followUpAlertHtml}

                <!-- Summary -->
                <tr>
                  <td style="padding:12px 18px 10px;background-color:#f9fafb;">
                    <div style="font-size:12px;font-weight:600;color:#6b7280;margin-bottom:6px;">重點摘要</div>
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
                      <tr>
                        <td style="padding:8px 10px;border-radius:10px;border:1px solid #e5e7eb;background-color:#ffffff;">
                          <div style="font-size:12px;color:#6b7280;margin-bottom:2px;">整體滿意度</div>
                          <div style="font-size:14px;color:#111827;font-weight:600;">${q1}</div>
                        </td>
                      </tr>
                      <tr><td style="height:4px;font-size:0;line-height:0;"></td></tr>
                      <tr>
                        <td style="padding:8px 10px;border-radius:10px;border:1px solid #e5e7eb;background-color:#ffffff;">
                          <div style="font-size:12px;color:#6b7280;margin-bottom:2px;">服務人員表現</div>
                          <div style="font-size:14px;color:#111827;font-weight:600;">${q3}</div>
                        </td>
                      </tr>
                      <tr><td style="height:4px;font-size:0;line-height:0;"></td></tr>
                      <tr>
                        <td style="padding:8px 10px;border-radius:10px;border:1px solid #e5e7eb;background-color:#ffffff;">
                          <div style="font-size:12px;color:#6b7280;margin-bottom:2px;">推薦意願分數</div>
                          <div style="font-size:14px;color:#111827;font-weight:600;">${q4}</div>
                        </td>
                      </tr>
                      <tr><td style="height:4px;font-size:0;line-height:0;"></td></tr>
                      <tr>
                        <td style="padding:8px 10px;border-radius:10px;border:1px solid #e5e7eb;background-color:#ffffff;">
                          <div style="font-size:12px;color:#6b7280;margin-bottom:2px;">再次委託意願</div>
                          <div style="font-size:14px;color:#111827;font-weight:600;">${q5}</div>
                        </td>
                      </tr>
                      <tr><td style="height:4px;font-size:0;line-height:0;"></td></tr>
                      <tr>
                        <td style="padding:8px 10px;border-radius:10px;border:1px solid #e5e7eb;background-color:#ffffff;">
                          <div style="font-size:12px;color:#6b7280;margin-bottom:2px;">推薦意願分類 / 追蹤狀態</div>
                          <div style="font-size:14px;color:#111827;font-weight:600;">${escapeHtml(q4Info.label)}｜${followUpInfo.needsFollowUp ? "需要主動關心" : "一般追蹤"}</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>

                <!-- Full details -->
                <tr>
                  <td style="padding:14px 18px 10px;">
                    <div style="font-size:13px;font-weight:600;color:#111827;margin-bottom:8px;">完整問卷內容</div>
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;font-size:13px;">
                      <thead>
                        <tr style="background-color:#f3f4f6;">
                          <th align="left" style="padding:8px 10px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#374151;width:36%;">題目</th>
                          <th align="left" style="padding:8px 10px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#374151;">填答內容</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${rows}
                      </tbody>
                    </table>
                  </td>
                </tr>

                <!-- Note -->
                <tr>
                  <td style="padding:10px 18px 8px;background-color:#f9fafb;">
                    <div style="font-size:11px;color:#6b7280;line-height:1.6;">
                      本信件內容僅供服務品質追蹤與內部參考，請妥善保存顧客資訊。如需再次聯繫顧客，建議先透過 LINE 或電話確認意願與聯絡時段。
                    </div>
                  </td>
                </tr>

                <!-- Footer -->
                <tr>
                  <td style="padding:8px 18px 14px;font-size:11px;color:#9ca3af;text-align:right;border-top:1px solid #e5e7eb;background-color:#f9fafb;">
                    此信件由「${escapeHtml(siteName)}」系統自動發送。
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </div>
    `;


    // ---- 通知：Brevo / LINE 都改成失敗不阻擋送出 ----
    const lineText = buildLineMessage({
      siteName,
      customerName,
      submittedAtDisplay,
      responseId: savedSurvey.responseId,
      followUpInfo,
      q4Info,
      data,
      mergedData,
    });

    const tasks = [];

    if (emailNotificationsEnabled) {
      tasks.push(
        sendBrevoEmail({ apiKey, fromEmail, toEmail, siteName, subject, htmlContent })
          .then(() => {
            notificationResults.brevo = "sent";
          })
          .catch((err) => {
            notificationResults.brevo = err?.deliveryStatus === "failed" ? "failed" : "unknown";
            console.error("Brevo notification:", notificationResults.brevo);
          })
      );
    }

    if (lineNotificationsEnabled) {
      tasks.push(
        sendLinePush({
          channelAccessToken: lineChannelAccessToken,
          userId: lineAdminUserId,
          text: lineText,
        })
          .then(() => {
            notificationResults.line = "sent";
          })
          .catch((err) => {
            notificationResults.line = err?.deliveryStatus === "failed" ? "failed" : "unknown";
            console.error("LINE notification:", notificationResults.line);
          })
      );
    }

    await Promise.allSettled(tasks);
    if (tasks.length) {
      try { await updateNotificationStates(savedSurvey.responseId, notificationResults); }
      catch (error) {
        // 問卷已提交，通知明細更新失敗不能讓顧客誤以為未提交。
        // 既有 pending 紀錄可在 Neon 查詢，後續可靠性版本再處理補發。
        console.error("Survey saved; notification status update failed");
      }
    }
    return savedResponse(savedSurvey, notificationResults);
  } catch (err) {
    // 無論發生什麼通知錯誤，已確認儲存的問卷仍是成功。
    if (savedSurvey) {
      console.error("Survey saved; notification processing interrupted");
      return savedResponse(savedSurvey);
    }
    if (err instanceof SurveyError) {
      return json({ok: false, code: err.code, message: err.message}, err.status);
    }
    // 不把連線字串、SQL、顧客欄位或外部服務原始錯誤傳給瀏覽器或日誌。
    console.error("Survey persistence could not be confirmed");
    return json({ok: false, code: "storage_unavailable", message: "目前無法確認問卷儲存，請稍後再試。"}, 503);
  }
};



const DEFAULT_NOTIFICATION_SETTINGS = {
  brevoEmailEnabled: true,
  linePushEnabled: true,
  newSurveyEmailEnabled: true,
  newSurveyLineEnabled: true,
  lineQuietHoursEnabled: true,
  lineQuietStart: "22:00",
  lineQuietEnd: "07:00",
};

async function loadNotificationSettings() {
  try {
    const store = getStore("survey-notification-settings");
    const saved = await store.get("notification-settings", { type: "json" });
    return normalizeNotificationSettings(saved || {});
  } catch (err) {
    console.error("Load notification settings failed, using defaults:", err);
    return { ...DEFAULT_NOTIFICATION_SETTINGS };
  }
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

function isLineQuietNow(settings) {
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


async function sendBrevoEmail({ apiKey, fromEmail, toEmail, siteName, subject, htmlContent }) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    signal: AbortSignal.timeout(6000),
    headers: {
      "api-key": apiKey,
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      sender: { email: fromEmail, name: siteName },
      to: [{ email: toEmail }],
      subject,
      htmlContent,
    }),
  });

  if (!res.ok) {
    const error = new Error("Brevo rejected request");
    error.deliveryStatus = res.status >= 500 ? "unknown" : "failed";
    throw error;
  }
}

async function sendLinePush({ channelAccessToken, userId, text }) {
  const res = await fetch("https://api.line.me/v2/bot/message/push", {
    method: "POST",
    signal: AbortSignal.timeout(6000),
    headers: {
      Authorization: `Bearer ${channelAccessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      to: userId,
      messages: [
        {
          type: "text",
          text: trimLineText(text),
        },
      ],
    }),
  });

  if (!res.ok) {
    const error = new Error("LINE rejected request");
    error.deliveryStatus = res.status >= 500 ? "unknown" : "failed";
    throw error;
  }
}

function buildLineMessage({ siteName, customerName, submittedAtDisplay, responseId, followUpInfo, q4Info, data, mergedData }) {
  const title = followUpInfo.needsFollowUp ? "⚠️ 新問卷回覆｜需要關注" : "✅ 新問卷回覆";
  const serviceType = valueToText(mergedData.service_type) || "未填";
  const source = valueToText(mergedData.source) || "未填";
  const q1 = valueToText(data.q1) || "未填";
  const q2 = valueToText(data.q2) || "未填";
  const q2Extra = valueToText(data.q2_extra) || "未填";
  const q3 = valueToText(data.q3) || "未填";
  const q5 = valueToText(data.q5) || "未填";
  const q6 = valueToText(data.q6) || "未填";
  const reasons = followUpInfo.reasons.length
    ? `\n\n需關注原因：\n${followUpInfo.reasons.map((reason) => `・${reason}`).join("\n")}`
    : "";

  return `${title}

姓名：${customerName || "未填姓名"}
清洗項目：${serviceType}
認識管道：${source}
送出時間：${submittedAtDisplay}
問卷編號：${responseId}

整體滿意度：${q1}
專業程度：${q2}
服務人員補充說明：
${q2Extra}
服務表現：${q3} / 5
推薦意願：${q4Info.display}（${q4Info.label}）
再次委託：${q5}

建議 / 鼓勵：
${q6}${reasons}`;
}

function valueToText(value) {
  if (Array.isArray(value)) return value.map((item) => String(item ?? "").trim()).filter(Boolean).join("、");
  return String(value ?? "").trim();
}

function trimLineText(text) {
  // LINE text message 上限通常足夠放摘要；保守截斷避免超長回饋造成通知失敗
  const maxLength = 4500;
  const safeText = String(text || "").trim();
  return safeText.length > maxLength ? `${safeText.slice(0, maxLength)}\n...（內容過長已截斷，完整內容請查看 Email 或後台紀錄）` : safeText;
}

function mergeOtherIntoBase(baseValue, otherValue, otherLabel = "其他") {
  const otherText = String(otherValue ?? "").trim();
  const baseList = Array.isArray(baseValue)
    ? [...baseValue]
    : baseValue == null || baseValue === ""
      ? []
      : [String(baseValue)];

  const normalizedList = baseList.map((item) => String(item ?? "").trim()).filter(Boolean);
  const hasOther = normalizedList.includes(otherLabel);

  if (!hasOther) {
    return Array.isArray(baseValue) ? normalizedList : (normalizedList[0] || "");
  }

  const mergedLabel = otherText ? `${otherLabel}（${otherText}）` : otherLabel;
  const mergedList = normalizedList.map((item) => (item === otherLabel ? mergedLabel : item));

  return Array.isArray(baseValue) ? mergedList : (mergedList[0] || "");
}


function buildFollowUpInfo(data, q4Info) {
  const reasons = [];
  const q1 = String(data.q1 || "").trim();
  const q2 = String(data.q2 || "").trim();
  const q3 = Number(data.q3 || 0);
  const q5 = String(data.q5 || "").trim();

  if (["不太滿意", "非常不滿意"].includes(q1)) {
    reasons.push(`Q1 整體滿意度偏低：${q1}`);
  }
  if (["不太專業", "非常不專業"].includes(q2)) {
    reasons.push(`Q2 專業程度偏低：${q2}`);
  }
  if (q3 > 0 && q3 <= 3) {
    reasons.push(`Q3 服務人員表現為 ${q3} / 5`);
  }
  if (q4Info.needsFollowUp) {
    reasons.push(`Q4 推薦意願為 ${q4Info.display}（${q4Info.label}）`);
  }
  if (["可能不會", "不會"].includes(q5)) {
    reasons.push(`Q5 再次委託意願偏低：${q5}`);
  }

  return {
    needsFollowUp: reasons.length > 0,
    reasons,
  };
}

function getRecommendationInfo(data) {
  const rawScale = data.q4_scale;
  const scale = rawScale === undefined ? 10 : (rawScale === "5" || rawScale === 5) ? 5 : (rawScale === "10" || rawScale === 10) ? 10 : null;
  if (!scale) return { valid: false };
  const value = data.q4;
  if (value === undefined || value === null || value === "") {
    return { valid: true, scale, display: "未填", label: "未分類", needsFollowUp: false };
  }
  if (typeof value !== "string" && typeof value !== "number") return { valid: false };
  if (!/^(?:[1-9]|10)$/.test(String(value))) return { valid: false };
  const score = Number(value);
  if (!Number.isInteger(score) || score < 1 || score > scale) return { valid: false };

  // 五分制為一般推薦意願評分，不稱為 NPS。沿用原先六成以下需關懷的門檻。
  const label = scale === 5
    ? ["", "非常不願意", "不願意", "普通", "願意", "非常願意"][score]
    : score >= 9 ? "推薦者" : score >= 7 ? "中立者" : "批評者";
  return {
    valid: true,
    scale,
    display: `${score} / ${scale}`,
    label,
    needsFollowUp: score <= (scale === 5 ? 3 : 6),
  };
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatTaiwanTime(value) {
  try {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleString("zh-TW", {
      timeZone: "Asia/Taipei",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return String(value);
  }
}
