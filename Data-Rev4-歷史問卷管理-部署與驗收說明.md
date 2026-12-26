# Data Rev4｜歷史問卷管理後台

本版本累積 Data Rev1～Rev3 的功能，延續 GitHub + Netlify + Neon + Brevo + LINE。
顧客問卷與感謝頁維持原樣；新增整合式管理後台。

## 1. 部署前的 Neon 增量 SQL

進入原本的 Neon 專案 **naturaluncle-survey / production / neondb / SQL Editor**。

1. 如果已完成 Data Rev3 的 SQL，略過這一步。若仍在 Data Rev1 或 Rev2，先開啟 `database/03-notification-reliability.sql`，將完整內容複製至 SQL Editor 並按 Run。
2. 開啟本 ZIP 的 `database/04-survey-management.sql`，將完整內容複製至 SQL Editor，按 Run。
3. 確認執行成功。兩個 SQL 均可安全重複執行，不刪除任何既有問卷。Rev4 建立獨立的 `survey_app.survey_followups`，只有管理者保存追蹤紀錄才新增／更新該表。

可用以下 SQL 確認三張表存在（查詢，不修改資料）：
```sql
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'survey_app'
ORDER BY table_name;
```
應見 survey_followups、survey_notifications、survey_responses。

## 2. Netlify / GitHub 正式部署

- 保留現有環境變數，包括 NEON_DATABASE_URL、Brevo、LINE 等。
- 必須設定 NOTIFICATION_SETTINGS_TOKEN（若 Data Rev2/Rev3 已設定，不需再新增）。若尚未設定，於 Netlify 的 Project configuration → Environment variables 新增同名 Key，Value 為自行保存的強隨機密碼。免費方案維持預設作用範圍即可。請勿將金鑰提交 GitHub 或貼給他人。
- 將 ZIP 解壓後，把全部根目錄檔案更新至原 GitHub repository，等待 Netlify Git 部署成功。保留先前部署版本供回退；不要只做靜態檔案拖曳部署。
- 正式管理網址：https://survey.naturaluncle.com/admin.html
- 舊的 /notification-settings.html 自動導向新版後台的通知設定頁。顧客問卷入口不變。
- 管理 Token 僅保存在本頁記憶體，未使用 localStorage/sessionStorage；重新整理、離開頁面或 30 分鐘未操作需重新登入。管理者的私密資料與 Token 不傳至 GA4。
- 管理 API 全部沿用原 /api/settings 及既有速率限制（同 IP/網域每分鐘 30 次），沒有新增第三條限流規則。

## 3. 操作說明

### 歷史問卷
- 總覽顯示累計、本月、Q3 平均、Q4 新版五分制平均、待追蹤數；Q1 滿意比例僅計入有填答的問卷。舊版 Q4 十分制另外顯示平均，不轉換、不混計。
- 以姓名／問卷編號、服務、追蹤狀態、Q1、Q3、Q4、日期任一條件篩選。日期為台灣時間且含結束當日；日期輸入格式 YYYY-MM-DD。
- 點「查詢問卷」才讀取資料，每頁 20 筆，最新在前。輸入過程不查詢；更換篩選後須重新按查詢。
- 點「詳細」可查看原始顧客答案 Q1～Q6、關注原因與該筆 Email／LINE 通知紀錄。
- 管理狀態：無須追蹤、待處理、處理中、已完成。低評分的問卷初始為待處理，原始警示不會因處理完成而被清除；未被自動標示的問卷亦可人工設成待處理。
- 備註最多 3000 字元，採單份最新備註及更新時間保存（不是多筆處理日誌）。原始顧客填寫資料不可在本版後台修改或刪除。
- 儲存時檢查版本，若他人先儲存會提示衝突，須重新讀取後確認，不會靜默覆寫。若網路中斷造成結果不明，應重新讀取確認。
- 匯出 CSV 使用已套用的篩選條件，不只當前一頁。每次最多 200 筆且檔案上限 4 MB；超過時不截斷，須縮短日期／篩選範圍再匯出。CSV 支援 UTF-8 BOM、引號／換行轉義、公式注入防護，可使用 Excel 開啟。匯出包含個資與管理備註，請妥善保存。

### 通知紀錄及通知設定
- 延續 Rev3 服務商接受、失敗、狀態不明、靜音未送等紀錄。查詢最近或待處理最多 60 筆；任一歷史問卷明細可讀到該問卷的兩個通道紀錄。
- 已確定發送失敗或未嘗試且符合 Rev3 安全條件才可補發，補發依目前開關、設定及靜音時段。已接受、送達不明、歷史未知失敗不可強制補發。
- Email / LINE 開關及靜音時間仍保存在 Netlify Blobs，沿用原設定。
- 沒有背景排程、定時讀取 Neon 或自動靜音補發。管理登入、查詢與儲存才讀寫 Neon；不需要新增主機或其他付費服務，但既有各服務用量仍須遵守各方案限制。

## 4. 正式驗收清單

- [ ] Neon 三張資料表存在；原先的問卷筆數不變。
- [ ] 不輸入 Token 或輸入錯誤 Token 無法取得資料，正確 Token 才可登入。
- [ ] 新增一份實際測試問卷；感謝頁、Neon 儲存、通知如原先設定。
- [ ] 管理後台總覽、歷史清單正常；搜尋姓名與服務，按下一頁／上一頁。
- [ ] 點開測試問卷，確認 Q1～Q6 與原始答案一致、Q4 原始量表正確。
- [ ] 設為處理中、輸入管理備註、儲存，重開詳情確認；測試改為已完成。
- [ ] 在兩個管理分頁讀取同一問卷，先於 A 儲存，B 再儲存應提示衝突。
- [ ] 匯出 CSV，確認列數、中文、日期、顧客資料與備註正確。
- [ ] 通知紀錄及原本通知開關／靜音設定可正常讀取；不要為測試而在正式站重複寄送真實通知。
- [ ] 手機／電腦畫面、下拉篩選、彈窗及儲存操作正常。
- [ ] 登出後不得看見顧客資料；重新整理需再輸入 Token。
- [ ] 如需退回 Rev3，回退 GitHub 版本即可；保留管理資料表，不需刪除資料。

## 5. 實作測試範圍

已完成 JS 語法、HTML 結構與 DOM ID 檢查，以及模擬 DOM 登入、篩選、明細、管理儲存、通知頁籤、登出的流程測試；使用模擬 Neon／Blobs／通知 API 驗證管理 Token、錯誤參數、分頁及 SQL 參數綁定、舊版量表、版本衝突、CSV 格式與上限、Rev3 通知正常／失敗／補發防重複流程。
環境未提供可執行 Chromium 或 PostgreSQL，無法進行真實瀏覽器視覺測試或實際 SQL 執行；未登入您的 Neon／Netlify、未部署及未讀取真實顧客資料，請依上述步驟完成正式驗收。
