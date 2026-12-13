# float Gmail App — 部署說明

> 服務端：Vercel serverless、Node ≥ 18、**零依賴**（只用全域 `fetch` 與 `node:crypto`）。
> 關鍵設計：**每個路由是一個明確的 `api/*.js` 檔案**，讓 Vercel 檔案路由直接對映。**沒有 catch-all、沒有 `vercel.json`、沒有 rewrite**——舊橋接就是死在 catch-all 多段路徑在 Vercel 上回自家 404。

## 一、檔案結構

```
server/
├── api/                  # 一個檔案一個路由（Vercel 檔案路由直接對映）
│   ├── auth-start.js     # POST   /api/auth-start
│   ├── auth-callback.js  # GET    /api/auth-callback
│   ├── auth-status.js    # GET    /api/auth-status
│   ├── messages.js       # GET    /api/messages
│   ├── message.js        # GET    /api/message
│   ├── message-modify.js # PATCH  /api/message-modify
│   ├── send.js           # POST   /api/send
│   ├── reply.js          # POST   /api/reply
│   ├── profile.js        # GET    /api/profile
│   ├── revoke.js         # POST   /api/revoke
│   └── health.js         # GET    /api/health
├── lib/
│   ├── gmail.js          # Gmail REST 客戶端（多帳號：每帳號 refresh token、每帳號獨立 token 快取）
│   ├── store.js          # Supabase REST 儲存（零依賴；MOCK_STORE=1 時用記憶體）
│   ├── http.js           # CORS、JSON/HTML 回應、body 讀取
│   ├── mapping.js        # Gmail → App 形狀對映（列表／全文）
│   ├── util.js           # 隨機 id/appKey、pairing 驗證、OAuth URL、appKey 驗證
│   └── mock.js           # 測試用假 Google 端點（MOCK_GMAIL=1）
├── public/
│   ├── index.html        # 首頁（繁體）
│   └── privacy.html      # 隱私權政策（繁體）
├── test/
│   ├── local-server.mjs  # 本機 node http 轉接器（跑同一套 handler，不用部署也能測）
│   └── mock-test.mjs     # mock 全流程測試（npm test）
├── package.json          # 零依賴，engines node >= 18
├── .env.example          # 環境變數範本（無真實值）
├── supabase.sql          # 建表 SQL
├── DEPLOY.md             # 本文件
└── TEST-REPORT.md        # 驗證報告
```

## 二、Supabase 建表

1. 進 Supabase Dashboard → 專案「AI Phone Personal Cloud」→ SQL Editor。
2. 貼上 `supabase.sql` 全文執行，建兩張表：
   - `gmail_accounts`：`id`、`email`、`display_name`、`refresh_token`、`app_key`（unique）、`created_at`、`last_used_at`
   - `gmail_pairings`：`pairing`、`created_at`、`used`、`account_id`
3. 安全：只用 **service_role key** 從服務端讀寫；**絕對不要用 anon key**，也不要把 service_role key 放進前端或 App。RLS 可開可不開——service_role 會繞過 RLS；若開啟 RLS 但不建任何 policy，anon key 完全碰不到這兩張表（語法在 `supabase.sql` 最下方，預設註解）。

## 三、Google OAuth 用戶端建立

1. 進 [Google Cloud Console](https://console.cloud.google.com/)，選一個專案（可沿用舊橋接的專案，或新建）。
2. **啟用 Gmail API**：APIs & Services → Library → 搜尋「Gmail API」→ Enable。
3. **建立 OAuth 用戶端**：APIs & Services → Credentials → Create Credentials → OAuth client ID → 類型選 **Web application**。
4. Authorized redirect URIs 加入（**一字不差**）：
   ```
   https://float-gmail-app.vercel.app/api/auth-callback
   ```
   ⚠️ 這是固定值，寫在程式裡（`lib/util.js` 的 `DEFAULT_REDIRECT_URI`）；若 Vercel 專案網域不同，改程式與這裡要同步。
5. 記下 **Client ID** 與 **Client secret**（secret 之後只走 Vercel 環境變數或 Secure Vault，**不要貼進聊天、不要寫進檔案**）。

## 四、OAuth 同意畫面發佈（關鍵：否則 refresh token 7 天過期）

舊橋接就是缺首頁＋隱私權網址，發佈不了。**這版已經內建這兩個頁面**：

1. APIs & Services → OAuth consent screen。
2. App name、User support email、Developer contact 填好。
3. **Scopes**：加入 `https://www.googleapis.com/auth/gmail.modify`（讀、寄、改標籤；不含永久刪除）。
4. **Authorized domains**：加入 `float-gmail-app.vercel.app`。
5. **App domain**：
   - Application home page：`https://float-gmail-app.vercel.app/`
   - Application privacy policy link：`https://float-gmail-app.vercel.app/privacy.html`
6. 按 **Publish app**（發佈應用程式）。發佈後 refresh token 不再 7 天過期。
   - 注意：若 App 仍在 Testing 模式，只有測試用戶能授權；發佈後或把授權帳號加進測試用戶都可以。Kess 自己的 Gmail 帳號要能授權。
7. 部署完成後先打開首頁與隱私權頁確認 200，再發佈。

## 五、Vercel 建專案

1. 把 `server/` 目錄推到一個新 GitHub repo（例如 `kess-float-phone/float-gmail-app`，可公開——程式裡沒有任何憑證）。
   - 只推 `server/` 內容（`api/`、`lib/`、`public/`、`package.json` 等）到 repo 根目錄。
2. Vercel → Add New Project → 匯入該 repo。
3. **不需要 build 指令、沒有依賴要裝**（零依賴、純 Node 檔案路由）。Framework Preset 選 Other。
4. Deploy。第一次部署會得到 `https://float-gmail-app.vercel.app`（專案名就取 `float-gmail-app`；若網域不同，記得同步改 Google redirect URI 與程式預設值）。
5. Settings → Environment Variables，加入（Production，全部）：
   | 變數 | 值 |
   |---|---|
   | `GOOGLE_CLIENT_ID` | Google OAuth 用戶端 ID |
   | `GOOGLE_CLIENT_SECRET` | Google OAuth 用戶端 secret |
   | `SUPABASE_URL` | 例如 `https://xqafwjsftjahxykaylpo.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role key（**不是 anon key**） |
6. 加完環境變數後 **Redeploy**（Vercel 環境變數要重部署才生效）。

## 六、部署後檢查清單

```
□ GET  https://float-gmail-app.vercel.app/api/health
    → 200 {"ok":true}
□ GET  https://float-gmail-app.vercel.app/api/messages?accountId=x（不帶 key）
    → 401 {"error":"unauthorized"}（是 401 不是 404）
□ GET  https://float-gmail-app.vercel.app/
    → 200 首頁（繁體）
□ GET  https://float-gmail-app.vercel.app/privacy.html
    → 200 隱私權政策（繁體，寫明只存 refresh token 與 email、不存信件內容）
□ POST https://float-gmail-app.vercel.app/api/auth-start {"pairing":"<手機產生的隨機碼>"}
    → 200 {"authUrl":"https://accounts.google.com/o/oauth2/v2/auth?..."}
□ 打開 authUrl，用 Gmail 帳號授權 → 應看到「已授權，請回到小手機繼續」
□ GET  /api/auth-status?pairing=<同一組>
    → 200 {"status":"ready","accountId":"...","email":"...","appKey":"..."}
□ App 端用 Base URL https://float-gmail-app.vercel.app/api + accountId + appKey
  測連通性（打 /api/profile 應回 email 與總數）
```

## 七、App 端授權流程（給 Kess 的步驟）

1. 在小手機郵箱 App 進入 Gmail 帳號設定，App 產生一組 pairing 碼。
2. App 打 `POST /api/auth-start` 拿 `authUrl`，在瀏覽器打開。
3. 用要綁定的 Gmail 帳號登入並允許授權（範圍只有 `gmail.modify`）。
4. 看到「已授權，請回到小手機繼續」後回 App；App 輪詢 `GET /api/auth-status?pairing=` 直到 `ready`，拿到 `accountId` 與 `appKey` 存進本機帳號。
5. 之後 App 每次呼叫都帶 `?accountId=` 與 `Authorization: Bearer <appKey>`。
6. **refresh token 只存 Supabase，絕不回傳 App**；App 拿到的只有 appKey。appKey 外洩只影響該帳號，解除綁定（`POST /api/revoke`）即失效。

## 八、錯誤碼

| 狀態 | 意義 |
|---|---|
| 200 | 成功 |
| 400 | 參數錯（pairing 不合法、缺收件人、pairing 已使用／過期——callback 回 HTML 錯誤頁） |
| 401 | 未授權（沒帶 appKey、appKey 對不上該帳號） |
| 404 | 未知帳號／pairing／信件 |
| 405 | 方法不對 |
| 502 | Gmail 上游錯（換 token 失敗、Gmail API 失敗、Supabase 暫時不可用） |
| 500 | 伺服器設定錯（環境變數缺了） |

## 九、注意事項

- Vercel Hobby 函數逾時 10 秒：Gmail 呼叫通常 1–2 秒，夠用；`messages` 列表會逐封取 metadata，limit 預設 40、上限 100。
- pairing 10 分鐘過期、一次性；過期要重新產生。
- 解除綁定：`POST /api/revoke?accountId=` 會先向 Google 撤銷 refresh token 再刪 Supabase 資料列；任一步失敗都會回明確錯誤、帳號保留以便重試。
- 本機測試：`npm test`（mock 全流程，不調真實 Gmail／Supabase）；`MOCK_GMAIL=1 MOCK_STORE=1 node test/local-server.mjs 18765` 起本機 server 再用 curl 測。
