# Data Rev3｜通知可靠性（包含 Data Rev2）
保留現有 Neon 資料與原有問卷 UI；本版增量加入通知紀錄及補發，不開啟 LINE、不改動既有通知開關、不增加常駐工作。

## 必須先執行 SQL
1. 備份現行版本。進入原 Neon 專案 naturaluncle-survey 的 production / neondb / SQL Editor。
2. 開啟 ZIP 中 database/03-notification-reliability.sql，完整複製到 SQL Editor，按 Run 一次。此 SQL 只新增欄位（可重複執行），既有資料不刪除。
3. 確認執行成功；再上傳 Rev3 ZIP 內根目錄檔案到 GitHub 並等待 Netlify 部署。
4. 沿用 Rev2 的環境變數設定。NOTIFICATION_SETTINGS_TOKEN 必須存在；若先前無 Token，新增強隨機值（不要放進 GitHub）。若暫時回退 Rev2，新增資料在舊版欄位不含已知嘗試次數，不會被 Rev3 誤認為可安全補發。

## 通知流程
- 顧客送出 -> Neon 確認問卷+兩筆通知狀態 -> 獨立嘗試 Email/LINE -> 記錄結果。
- 已儲存的問卷不受通知成功/失敗影響。相同 UUID 不再次觸發通知。
- 單次通知最多兩次呼叫服務商。LINE 網路失敗/逾時/5xx 可用同一 X-Line-Retry-Key、同一內容重試一次；服務商明確回應已接受時標記 sent。Brevo/LINE 明確429且 Retry-After 為0～2秒時重試一次；Brevo 網路或5xx不自動再寄，避免重複通知。其他拒絕需先修正設定。
- 每次對服務商呼叫前以 Neon 原子更新記錄嘗試次數及 claim，避免同時補發。歷史資料無從推斷次數，顯示舊版未記錄。若寫入狀態中斷，保留 pending，不能保證送達，部分舊資料或中斷資料須到服務商查核。
- 沒有定時輪詢、排程或常駐工作；靜音結束不會自動補送。管理者查詢通知紀錄，經確認才補發；補發仍遵守當下通知開關、環境設定與靜音規則。
- sent 代表服務商接受請求，不代表收件人已閱讀或實際投遞成功。
- LINE/Brevo 免費用量仍受各自上限影響。所有呼叫均按顧客送出或管理者操作觸發。

## 管理者操作
開啟 https://survey.naturaluncle.com/notification-settings.html
輸入管理 Token，按「查詢待處理」或「查詢最近紀錄」。每次最多60筆通知；包含姓名、問卷編號、通道、時間、狀態、發送次數與錯誤代碼。
- 可補發：已確認失敗（Rev3）、因關閉/缺設定/靜音未送的通知，以及 Rev3 尚未嘗試且無進行中 claim 的 pending。點補發、再確認。
- 不可補發：已接受、送達不明、舊版未記錄嘗試次數的 failed/pending、正在處理、曾嘗試但剩 pending。先到 Brevo 或 LINE 紀錄查核，避免重複通知；沒有提供強制解除的危險操作。
- 送出後可查詢結果；若遇 429 或服務連線錯誤，等候後再查詢，勿反覆按。

## 驗收
1. 確認原先 DataRev1測試資料仍在。
2. 新增一筆測試問卷，確認 Q4=5分制、感謝頁、Neon 問卷與通知紀錄更新。
3. 管理頁查詢最近紀錄；正常 Email 顯示服務商已接受、次數1（若 LINE 原本關閉則顯示關閉、0次）。不應自動開啟 LINE。
4. 可使用測試環境模擬通知失敗、靜音補發；不要在正式站故意更改既有 Brevo/LINE 密鑰、製造大量請求或誤送實際通知。
5. 查詢 DB（可直接貼到 Neon SQL Editor）：
```sql
SELECT response_id, channel, status, attempt_count, last_error_code,
       attempted_at AT TIME ZONE 'Asia/Taipei' AS attempted_taiwan,
       updated_at AT TIME ZONE 'Asia/Taipei' AS updated_taiwan
FROM survey_app.survey_notifications ORDER BY updated_at DESC LIMIT 20;
```
6. 若有問題，回退 Rev2 Git commit，保留新增欄位，不需刪除或重建資料表。

## 測試範圍
已本地模擬正常、LINE 重試鍵與409接受、Brevo 明確失敗與短429重試、Brevo未知禁止補發、並發補發、開關關閉、設定失效、狀態更新失敗、管理驗證與查詢。未在真實 Neon/Netlify/Brevo/LINE 上測試；SQL 請先執行並依畫面驗收，亦未進行真實瀏覽器視覺驗收。
官方文件：https://developers.line.biz/en/docs/messaging-api/retrying-api-request/
