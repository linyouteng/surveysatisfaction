# uncle-satisfaction

自然大叔清洗服務顧客滿意度問卷。

## 主要頁面

- `index.html`：顧客滿意度問卷頁
- `thankyou.html`：送出後感謝頁
- `admin.html`：歷史問卷、追蹤管理與 Brevo／LINE 通知整合後台（需管理 Token）
- `notification-settings.html`：原通知設定網址，自動導向新版後台通知設定頁

## 通知設定功能

新版 `admin.html#settings` 可控制：

- Brevo Email 通知總開關
- LINE 推播通知總開關
- 新問卷通知：Email
- 新問卷通知：LINE
- LINE 夜間靜音模式
- LINE 靜音時間，預設 `22:00` ～ `07:00`

設定會透過 `/api/settings` 儲存到 Netlify Blobs，問卷送出時 `submit.js` 會讀取設定後再決定是否寄送 Email 或 LINE。

## Netlify 環境變數

Email 通知：

- `BREVO_API_KEY`
- `TO_EMAIL`
- `FROM_EMAIL`

LINE 推播：

- `LINE_CHANNEL_ACCESS_TOKEN`
- `LINE_ADMIN_USER_ID`

管理後台保護，必須設定：

- `NOTIFICATION_SETTINGS_TOKEN`

必須輸入與 `NOTIFICATION_SETTINGS_TOKEN` 相同的 Token 才能存取任何管理 API；若未設定，管理功能拒絕存取。


## 正式網域與搜尋隱私（2026-10-07）

- 正式網址：`https://survey.naturaluncle.com/`
- 官方網站：`https://naturaluncle.com/`
- 本系統屬於服務完成後提供給顧客填寫的滿意度問卷，為避免搜尋引擎帶入非顧客流量、假填答與個資相關風險，已設定全站 `noindex, nofollow, noarchive`。
- `robots.txt` 設定為不允許搜尋引擎爬取全站，因此本系統不需要提交 Sitemap 到 Google Search Console。
- `thankyou.html` 與 `notification-settings.html` 亦明確設定為不建立索引。
- 在 Netlify 環境變數設定 `NOTIFICATION_SETTINGS_TOKEN`；未設定時管理 API 拒絕存取。


## GA4 追蹤（2026-10-23）

- 問卷頁與感謝頁接入 GA4：`G-Y1M01156XR`。
- 追蹤問卷開始、送出嘗試／錯誤／成功，以及 LINE、官方網站、Facebook、Google 評價連結點擊。
- 不傳送問卷答案、姓名、聯絡資料或自由填寫內容至 GA4。
- `admin.html` 與舊通知設定導向頁不安裝 GA4。
- 部署與驗收步驟請見 `GA4追蹤部署與驗收說明.md`。

## Data Rev1｜Neon 問卷資料保存

請先依 `Data-Rev1-Neon-部署與驗收說明.md` 建立 Neon 免費資料庫、執行 `database/01-schema.sql`，並在原 Netlify Site 設定 Functions 環境變數 `NEON_DATABASE_URL`，再部署本版本。
問卷先於 Neon 保存，通知發送結果另外記錄；舊通知設定仍保留在 Netlify Blobs。

## Data Rev4｜歷史問卷管理

正式管理頁：`https://survey.naturaluncle.com/admin.html`。部署前依版本執行 database/03-notification-reliability.sql（如尚未執行）及 database/04-survey-management.sql。詳細操作與限制見 Data-Rev4-歷史問卷管理-部署與驗收說明.md。

## Data Rev5｜數據統計與分析＋問卷回收桶

新版後台仍為 `https://survey.naturaluncle.com/admin.html`，新增近 3/6/12 月服務品質分析、各清洗項目比較、刪除／還原／永久刪除（批次最多本頁 20 筆）。回收桶資料排除歷史、統計、CSV 及補發。部署前先完成既有 03/04（若未執行）及新增 `database/05-survey-lifecycle.sql`，再部署 Rev5。資料遷移不會刪除現有記錄。詳細操作、驗收，以及舊版回退的限制，請見 `Data-Rev5-數據分析與問卷回收桶-部署與驗收說明.md`。

## Data Rev6｜顧客回饋未讀同步
搭配 888 Survey Integration Rev2。部署前在問卷 Neon 執行 `database/06-survey-unread.sql`，先部署問卷網站再部署 888。詳細請見 `Data-Rev6-顧客回饋未讀同步-部署與驗收說明.md`。
