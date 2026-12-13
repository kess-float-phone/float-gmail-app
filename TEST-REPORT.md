# TEST-REPORT — float Gmail App 服務端

日期：2026-12-13
範圍：`~/workspace/your_files/float-gmail-app/server/`（零依賴、Node ≥ 18）
方式：**全部本地驗證，未部署、未調真實 Gmail、未調真實 Supabase**（MOCK_GMAIL=1 假 Google 端點＋MOCK_STORE=1 記憶體儲存）。

## 1. node --check（全部 js 檔）

```
for f in api/*.js lib/*.js test/*.mjs; do node --check "$f"; done
```

結果：**19 個檔案全部通過**（api 11 個、lib 6 個、test 2 個），無輸出、無錯誤。Node v24.22.1。

## 2. 本機實測路由（node http 轉接器跑同一套 handler）

啟動：`MOCK_GMAIL=1 MOCK_STORE=1 node test/local-server.mjs 18766`，再用 curl 測。

| 路由 | 條件 | 結果 |
|---|---|---|
| `GET /api/health` | 無 key | **200 `{"ok":true}`** |
| `GET /api/messages?accountId=x` | 無 key | **401 `{"error":"unauthorized"}`**（不是 404） |
| `POST /api/send?accountId=x` | 無 key | **401 `{"error":"unauthorized"}`**（不是 404） |
| `GET /api/auth-status?pairing=unknownpairing1234` | 未知 pairing | **404 `{"error":"unknown or expired pairing"}`** |
| `GET /` | — | **200 首頁** |
| `GET /privacy.html` | — | **200 隱私權政策** |

同一批檢查也在 `npm test` 內以 fetch 對 7 條受保護路由逐條驗過（見第 3 節 Layer 1）：`messages`、`message`、`message-modify`、`send`、`reply`、`profile`、`revoke` 無 key 時**全部回 401 JSON `{error}`**。

### 測試中修掉的兩個真問題

1. **無 key＋未知 accountId 時回 404 而非 401**：`requireAccount` 原本先查帳號存在才驗 key。已改成「無 Bearer key 先回 401」，再查帳號、再比對 appKey——未授權者也無法探測 accountId 是否存在。
2. **Mock store 跨 handler 丟失**：`createStore()` 每次新建空記憶體 store，`auth-start` 存的 pairing 下一個 handler 讀不到。已改成程序內單例（只影響 `MOCK_STORE=1`，真實 Supabase 不受影響）。

## 3. Mock 全流程（`npm test` → `node test/mock-test.mjs`）

```
All 40 checks passed. No real Gmail or Supabase calls were made.
```

逐項結果（40 項）：

**Layer 1 — 未授權存取**
- `GET /api/health` 無 key → 200 `{ok:true}`
- 7 條受保護路由無 key → 全部 401 JSON `{error}`（`messages`／`message`／`message-modify`／`send`／`reply`／`profile`／`revoke`）
- `GET /api/auth-status` 未知 pairing → 404 `{error}`

**Layer 2 — 完整授權＋收發流程（假 Gmail 回應）**
- `POST /api/auth-start` 錯誤 pairing → 400
- `POST /api/auth-start` → Google 授權 URL 形狀正確：host `accounts.google.com`、路徑 `/o/oauth2/v2/auth`、scope `https://www.googleapis.com/auth/gmail.modify`、`access_type=offline`、`prompt=consent`、`response_type=code`、redirect_uri `https://float-gmail-app.vercel.app/api/auth-callback`、`state`=pairing
- `GET /api/auth-status` 授權前 → `{status:"pending"}`
- `GET /api/auth-callback` 錯誤 code → 502 HTML 錯誤頁
- `GET /api/auth-callback` 假 code → 200 HTML 成功頁（繁體「已授權，請回到小手機繼續」，含綁定信箱）
- callback 以 `grant_type=authorization_code`＋正確 redirect_uri 向 Google 換 token
- pairing 一次性：第二次 callback → 400 HTML 錯誤頁
- `GET /api/auth-status` 授權後 → `{status:"ready", accountId, email, appKey}`（appKey 為 32 位 hex）
- `GET /api/messages` → 2 封，欄位齊全（`message_id`／`from`／`subject`／`preview`／`timestamp`／`labels`／`to`）；未讀 `["unread"]`、已讀 `["read"]`；轉發給 Gmail 的是 `maxResults=40`、預設不帶 `includeSpamTrash`
- `GET /api/message` → 全文：text/plain 優先、text/html 保留、含 labels
- `PATCH /api/message-modify`（add `read`／remove `unread`）→ `{ok:true, message_id}`，Gmail 端收到 `removeLabelIds: ["UNREAD"]`、`addLabelIds: []`
- `POST /api/send` → `{message_id, id, thread_id}`；RFC822 解碼驗證：`From: caleb.test <caleb.test@gmail.com>`、`To: kess@example.com`、text/plain＋text/html 兩段、中文主旨 RFC 2047 編碼且解碼後正確
- `POST /api/reply` → 解碼驗證：`To` 為原文寄件人、`In-Reply-To`＋`References` 帶原文 Message-ID、主旨解碼後為 `Re: 測試主旨`、body 帶 `threadId: thr-1`
- `GET /api/profile` → `{email, messagesTotal: 2, threadsTotal: 2}`

**Layer 3 — 負面案例**
- 錯誤 appKey → 401；未知 accountId → 404；未知 message id → 404（`message` 與 `reply` 皆然）；`send` 缺收件人 → 400
- `POST /api/revoke` → 有調 Google revoke 端點、回 `{ok:true}`；之後再打該帳號 → 404（資料列已刪）
- `GET /privacy.html` → 200，內容含「不儲存信件內容」與 refresh token 說明

**Layer 5 — gmail.js 對真實 Gmail API 形狀**
- `fetchAccessToken` 以 `grant_type=refresh_token`＋該帳號 refresh token 換 token
- access-token 快取**按 refresh token 分 key**：兩個不同 refresh token 各自觸發一次換 token（多帳號隔離）

## 4. 真實 Gmail API 形狀對照（不調真實 Gmail）

以 Google 官方文件（developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages）對照本次實作的每個呼叫：

| 本服務呼叫 | 官方形狀 | 對照 |
|---|---|---|
| `GET /gmail/v1/users/me/messages?maxResults=&includeSpamTrash=` | `list(userId='me', maxResults, includeSpamTrash)` | ✓ |
| `GET /gmail/v1/users/me/messages/{id}?format=metadata&metadataHeaders=From&Subject&To&Date&Message-ID` | `get(userId, id, format='metadata', metadataHeaders)` | ✓ |
| `GET /gmail/v1/users/me/messages/{id}?format=full` | `get(userId, id, format='full')` | ✓ |
| `GET /gmail/v1/users/me/profile` | `getProfile` 回 `emailAddress`／`messagesTotal`／`threadsTotal` | ✓ |
| `POST /gmail/v1/users/me/messages/{id}/modify {addLabelIds, removeLabelIds}` | `modify` | ✓ |
| `POST /gmail/v1/users/me/messages/send {raw, threadId?}` | `send`：body 為 base64url 編碼 RFC 2822 全文；`threadId` 選填 | ✓ |
| 回覆 threading | 官方三要件：請求帶 `threadId`＋`In-Reply-To`／`References` 合 RFC 2822＋主旨一致 | ✓（三項皆有） |
| `POST oauth2.googleapis.com/token`（code／refresh 兩種 grant） | OAuth 2.0 token endpoint | ✓ |
| `POST oauth2.googleapis.com/revoke` | token revocation endpoint | ✓ |
| scope `gmail.modify` | 讀＋改標籤＋寄，不含永久刪除 | ✓ |

## 5. 靜態檢查（測試內自動執行，皆通過）

- repo 內**無 `[...path]` 檔案**、**無 `vercel.json`**、程式碼無 catch-all／rewrite 字樣
- **無 agentmail／outlook／Microsoft 整合殘留**（「Microsoft JhengHei」字型名已排除；測試檔自身不列入掃描）
- **無任何真實憑證值**：掃描 `ya29.` access token、`1//` refresh token、`GOCSPX-` client secret、`sbp_` service_role key、JWT 五種形狀皆無命中；`.env.example` 只有變數名、無任何值
- `api/` 恰好 **11 個明確檔案**，一個路由一個檔案

## 6. 未驗證項目（需部署後或 Kess 配合）

- 真實 Vercel 部署：檔案路由是否如預期對映（本機轉接器只能證明 handler 邏輯，不能證明 Vercel 行為）——部署後照 `DEPLOY.md` 第六節檢查清單逐項驗。
- 真實 Google OAuth：code 換 token、profile 讀取、refresh token 取得（需 Google Cloud client 已建＋redirect URI 已登錄）。
- 真實 Supabase：`supabase.sql` 建表、service_role key 讀寫（需進 Dashboard 執行）。
- 真實 Gmail 收發：需上述三項都通之後，用 Kess 的帳號實測一輪。
- iOS／小手機 App 端：Base URL `https://float-gmail-app.vercel.app/api`＋accountId＋appKey 的實際串接（App 端邏輯不在本次交付範圍）。
