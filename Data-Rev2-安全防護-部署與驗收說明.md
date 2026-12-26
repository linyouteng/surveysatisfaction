# Data Rev2｜安全防護與防重送
基於已驗收的 Data Rev1（Neon）；保留 UI Rev2、Q4 五分制、既有問卷、通知開關、GA4、正式網址及301轉址。

## 新增
- 相同填寫內容在同瀏覽器未確認送出時，保存 SHA-256 指紋、UUID、10 分鐘效期；不寫入問卷原文。支援的瀏覽器使用 Web Locks 降低兩分頁同時產生不同 ID 的機率。成功後移除保存的識別碼；不是全球跨裝置去重，不會阻止不同顧客填寫相同答案。超過10分鐘或停用本地儲存，可能無法跨頁辨認。
- 後端串流限制問卷 64 KB、設定 8 KB，檢查欄位白名單、選項、長度、重複單值、空白問卷、honeypot；保留舊版 Q4 十分制。前端空白提示和429提示沿用客製彈窗。
- Netlify Functions 原生 rateLimit：/api/submit 同 IP/網域每60秒12次；/api/settings 每60秒30次。使用兩條規則，不使用 Neon 記錄 IP。改用 custom path，移除原 API rewrite；原 .netlify/functions/submit 與 settings 預設網址不再開放。共享 IP 可能一起達到限制；非完整 DDoS 或機器人防護。
- 通知管理 API 強制 NOTIFICATION_SETTINGS_TOKEN，常數時間比較、無跨域開放、回應 no-store、不回傳原始錯誤。管理頁 Token 僅可記住在分頁 sessionStorage，移除舊 localStorage Token；需重新輸入。讀取失敗不可直接覆存預設值。設定讀取失敗時問卷仍保存，暫停通知，Rev2 記為 skipped_disabled。
- 無背景排程、無付費依賴、無額外主機。現有 Netlify/Neon/Brevo/LINE 各自用量限制不變，不保證永遠免費。

## 部署
1. 保留 Rev1 ZIP/既有 GitHub 版本；不需再執行 SQL。
2. 確認 Netlify 既有 NEON_DATABASE_URL、BREVO 等環境變數均保留。若尚未設定 NOTIFICATION_SETTINGS_TOKEN，在 Netlify Functions 範圍加入強隨機 Token（建議至少32字元；不要放進 GitHub 或前端）。既有有效 Token 可以沿用，建議強化弱 Token。
3. 解壓本 ZIP，把根目錄檔案更新到 GitHub，等待 Netlify Git 部署成功（不是純靜態拖拉部署）。檢查 Functions /api/submit、/api/settings 存在；若 Netlify 此專案已用滿 rate limit 規則，應先確認方案/既有規則，不要升級付費。
4. 正常填一份測試問卷，Neon SQL Editor 執行 02-query-examples.sql 個別查詢，確認資料和通知。
5. 檢查不填資料直接送出、Q4 1～5、管理頁未輸入 Token 無法讀取、正確 Token 可以讀取/儲存、登出後再讀取被拒絕。
6. 若需要測試 rateLimit，在開發/預覽環境使用同一 IP 對公開提交路由發送無效的空白請求，不建立真實問卷；第13次在60秒內應429。正式站不要刻意大量呼叫。查看預設 /.netlify/functions/submit 無法繞過規則。

## 測試與限制
本版使用本地 JavaScript 語法檢查及模擬 Neon/Blobs/通知 API 驗證；未操作您的真實部署、帳號及資料庫。限流為平台設定，實際生效需部署後驗證。若部署有問題，回退到 Rev1 Git commit，不會改動資料庫。
官方文件：
- https://docs.netlify.com/build/functions/configuration/
- https://docs.netlify.com/manage/security/rate-limiting/
