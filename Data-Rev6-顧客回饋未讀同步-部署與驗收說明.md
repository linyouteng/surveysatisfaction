# Data Rev6｜顧客回饋未讀同步
這是配合 888 Survey Integration Rev2 的原問卷網站完整部署版本，保留 Data Rev1～5 與 UI Rev2。未讀狀態放在原問卷 Neon 資料表，不搬遷、不複製問卷。

## 先 SQL，再部署
1. 確認資料庫原 01～05 已完成；在**問卷專案的 Neon** SQL Editor 執行 `database/06-survey-unread.sql`。
2. 本 SQL 新增 `admin_read_at` 與未讀查詢索引，原有歷史問卷視為已讀、新送出的問卷預設 NULL（未讀）。重跑 SQL 不會重設欄位或刪除資料。
3. 本 ZIP 根目錄完整更新到原問卷 GitHub / Netlify 專案，等待部署。沿用原 `NEON_DATABASE_URL`、`NOTIFICATION_SETTINGS_TOKEN` 與其他環境變數。完成之後再部署 888 Survey Integration Rev2。

## 行為
- 管理 API `GET /api/settings?view=unread` 僅回傳全域有效未讀數；同一個 Token 驗證/速率限制。
- 管理 API `POST /api/settings`（action=mark_read, id=問卷 UUID）僅標記有效未讀問卷，重試不重複覆寫原已讀時間。問卷列表／詳細回傳已讀欄位。
- 原獨立後台與 888 都在完整詳細內容顯示後才確認已讀，並標示列表未讀。登入或列表搜尋不會自動標記。所有管理裝置共用同一狀態，不影響評分、追蹤、通知與回收桶版本。
- 回收桶資料不列入計數；還原保留該筆原狀態。問卷填寫頁不須修改。

## 驗收
使用自己的測試問卷確認新回饋在 888 顯示未讀數字、詳細查看後清除，兩站與不同裝置同步。確認已讀不影響追蹤、通知或既有資料。
Node 24 的 2 項自動化測試使用模擬資料庫，未連接正式 Neon 或 Netlify，未執行實際 SQL。可用 Node 24 執行 npm test。實際部署請依上述順序驗收。若回退網站至 Data Rev5，先回退 888 Rev1，保留新增 SQL 欄位與索引。
