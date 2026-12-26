# 自然大叔｜Data Rev1：Neon 資料保存部署說明

此版以 UI Rev2（Q4 五分制）為基礎，保留所有畫面、費用試算、通知設定、GA4、正式網址及 既有 Netlify 部署流程。新增 Neon PostgreSQL 問卷與通知紀錄保存。

## 1. 部署前（務必先完成資料庫）

Data Rev1 不會在資料庫未設定或無法確認寫入時假裝成功。因此請先完成下列兩項，再部署網站；原 UI Rev2 備份請保留。

### A. Neon 建立免費資料庫

1. 前往 https://neon.com/ 或 https://console.neon.tech/ ，登入，選擇 Free 方案並建立新的 project。
2. 專案名稱可填 `naturaluncle-survey`，資料庫名稱可使用預設 `neondb`，區域可依 Neon 免費方案提供的區域選擇靠近使用者或 Netlify Functions 的區域。
3. 在 Neon Console 選擇該正式 project、branch 與 database，再開啟 SQL Editor。
4. 從部署 ZIP 開啟 `database/01-schema.sql`，複製整份 SQL 至 SQL Editor，執行一次。這是新增資料表，不會刪除過往資料；可安全重跑同版 SQL。
5. 在 Tables 或 SQL Editor 確認已建立 `survey_app.survey_responses` 及 `survey_app.survey_notifications`。
6. 在 Neon Console 的 Connect／Connection details 取得該資料庫連線字串（可用 pooled connection string，保留 TLS 參數）。使用能讀寫上述兩張表的資料庫角色，切勿使用錯誤 branch 或 database。

連線字串示意（不是實際資料）：
`postgresql://ROLE:PASSWORD@HOST/DB?sslmode=require`

不要把真正的連線字串、密碼貼上 GitHub、HTML、聊天室或公開文件。

### B. Netlify 環境變數

使用現有的滿意度問卷 Netlify Site，不建立新 Site：

1. 開啟 Project configuration / Site configuration → Environment variables。
2. 新增 Key：`NEON_DATABASE_URL`。
3. Value：從 Neon 複製的完整連線字串，保持機密。
4. 如介面可設定 Scope，至少包含 Functions；正式環境使用正式資料庫。Deploy Preview 若要測試，建議另建 Neon 測試分支／資料庫並執行同份 SQL，設定該環境專用連線字串，以免測試資料寫入正式庫。
5. 保留原有 `BREVO_API_KEY`、`TO_EMAIL`、`FROM_EMAIL`、`LINE_CHANNEL_ACCESS_TOKEN`、`LINE_ADMIN_USER_ID`、`NOTIFICATION_SETTINGS_TOKEN` 等變數。
6. 本版 Neon driver 使用 Node.js 20 以上（建議 Node.js 22 或 Netlify 目前受支援的更新 LTS）；若原站點額外固定在過舊版本，請先調整 Node build/runtime 版本。

### C. 更新 GitHub → Netlify

將完整 ZIP 解壓縮，備份原專案後更新原 GitHub repository，維持原本 Netlify 自動部署流程。不能只上傳 index.html；務必包含 package.json、netlify/functions、netlify/lib、assets 及其他原檔案。Netlify build 時會安裝 @neondatabase/serverless。

如未準備好 Neon、SQL 或環境變數，請先不要發布 Data Rev1 到正式站台。需要回退時部署原 UI Rev2，已經成功寫入 Neon 的資料不會被回退移除。

## 2. 資料庫設計

### survey_app.survey_responses
- id：唯一 UUID，同頁相同內容重試重用
- payload_hash：同一 UUID 的內容一致性核對
- submitted_at：資料庫實際保存時間（timestamptz）
- customer_name、service_type、service_type_other、source、source_other
- q1、q2、q2_extra、q3_score、q4_score、q4_scale、q4_label、q5、q6
- needs_follow_up、follow_up_reasons

Q4 新量表為 1～5；舊版未附 q4_scale 的 1～10 表單仍可處理。兩種量表分開儲存及查詢，不把五分制當成標準 NPS。無填答的分數為 NULL，顧客姓名及各題維持選填，但不接受完全空白問卷。

### survey_app.survey_notifications

每筆問卷有 brevo / line 兩筆通知狀態，與主問卷在同一 SQL 原子操作建立。問卷編號也出現在 Email 與 LINE，方便管理者對照。

| 狀態 | 意義 |
| --- | --- |
| pending | 預計發送，或發送/更新過程中斷，尚無最終結果 |
| sent | 通知服務已接受請求，不代表收件人一定已收到或閱讀 |
| failed | 通知服務明確拒絕 |
| unknown | 網路中斷、逾時或伺服器錯誤，無法確定是否發送 |
| skipped_disabled | 管理者已停用通道 |
| skipped_missing_env | 通知服務環境變數未設定 |
| skipped_quiet_hours | LINE 靜音時段跳過 |

通知開關仍由既有 Netlify Blobs 保存。本版不建立新的管理登入、問卷查詢 API、定期任務、通知補發、資料匯入或管理後台。

## 3. 按需連線、自動重試與保護措施

- 只在送出問卷時由 Netlify Function 使用 Neon HTTP driver，不在顧客開啟或填寫問卷時喚醒資料庫；沒有定時 ping 或常駐運算。
- 無人使用時 Neon 可休眠，下一次資料庫請求會喚醒。
- 短暫資料庫連線異常時，後端有一次安全重試；每次查詢有 5 秒上限。
- 使用 UUID 主鍵及參數化 SQL，同一識別碼同一內容不會重複新增。相同識別碼不同內容拒絕（409）。
- 新版前端同一頁面相同內容手動重送時沿用識別碼，不把問卷內容存入 localStorage。重整、另開分頁或舊版頁面重新提交不保證跨頁去重；無法確認完成時請不要重整，直接在原畫面重試。
- 後端基本檢查：正常欄位、評分範圍、允許選項、文字長度、空白問卷、機器人隱藏欄位。不是完整防機器人或流量限制機制。
- 問卷資料與兩筆初始通知紀錄先完成同一原子寫入，才呼叫通知服務。確認不了資料保存則回傳失敗，保留已填畫面，不發通知、不進入感謝頁。
- 已儲存但通知中斷／失敗時仍回傳成功；重送不自動補發，避免外部服務重複通知。若資料庫在提交成功後回應遺失，安全重查可找回已儲存問卷，尚未通知的紀錄維持 pending。
- 不新增任何前端資料庫連線或公開讀取問卷 API。請限制 Neon Console 帳號權限，定期匯出資料、規劃保存期限及刪除需求；雲端儲存不等同無限期備份。
- 既有 Email / LINE 歷史紀錄不會自動匯入 Neon，從 Data Rev1 部署後才開始保存新問卷。

## 4. 查詢與驗收

先在測試環境驗收。部署 ZIP 的 `database/02-query-examples.sql` 是純查詢範例，可到 Neon SQL Editor 分段執行（不是安裝 SQL）。

1. 開啟顧客問卷頁，確認 Q4 為五分制、UI Rev2 樣式、試算均正常。
2. 送出測試問卷（顧客稱呼填「DataRev1測試」、Q4 3 分），確認跳轉感謝頁。
3. Neon SQL Editor 執行：
   ```sql
   SELECT id, submitted_at, customer_name, q3_score, q4_score, q4_scale, needs_follow_up
   FROM survey_app.survey_responses
   ORDER BY submitted_at DESC LIMIT 10;
   ```
   應看到新問卷，q4_score=3、q4_scale=5、needs_follow_up=true。
4. 核對通知：若已開啟 Email / LINE 且不在靜音時段，查看實際收件並核對對應 UUID；再查詢：
   ```sql
   SELECT response_id, channel, status, updated_at
   FROM survey_app.survey_notifications
   ORDER BY updated_at DESC LIMIT 20;
   ```
5. 測試兩個通知都關閉，仍能保存問卷，狀態應為 skipped_disabled；別在營運期間任意更動正式通知。可在測試環境測試錯誤資料庫連線、網路中斷及相同內容重送。
6. 閒置至少 5 分鐘後再送另一份測試問卷，確認可以自動喚醒及儲存。
7. 檢查 GA4 原事件、原正式轉址與通知設定；查看 Neon Console usage 確認額度。
8. 不需為了保持連線定時送出假問卷。使用 Free 方案即可，不要主動升級或綁定付款。

## 5. 本地驗證與限制

已完成全站 JavaScript 語法檢查，確認保留 UI Rev2 共用樣式與腳本、通知設定頁及後端、感謝頁、Netlify 設定、品牌圖。後端用模擬 Neon / Blobs / Brevo / LINE 驗證首次保存、相同識別碼重送、內容衝突、並行提交、暫時連線失敗、寫入成功但回應遺失、通知明確失敗／未知、靜音／關閉、通知狀態更新失敗、缺少環境變數及新舊量表。此環境沒有實際 PostgreSQL/Neon 測試資料庫，未安裝實際 Neon npm 套件、未執行正式 SQL、未送出真正通知、未佈署或驗收正式網站；請依上述步驟完成真實連線測試。

官方參考：
- Neon HTTP Driver：https://neon.com/docs/serverless/serverless-driver
- Neon Free Plan：https://neon.com/pricing
- Netlify Functions 環境變數：https://docs.netlify.com/build/functions/environment-variables/
