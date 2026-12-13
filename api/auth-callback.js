'use strict';
/**
 * GET /api/auth-callback?code=&state=
 *
 * Google redirects here after the user authorizes. `state` is the pairing
 * code. We exchange the code for tokens, read the Gmail profile for the
 * account email, create the account row (refresh token stays server-side;
 * only the per-account appKey is ever returned to the app), mark the
 * pairing used, and show a Traditional Chinese success page.
 */
const http = require('../lib/http');
const util = require('../lib/util');
const storeLib = require('../lib/store');
const gmail = require('../lib/gmail');

function page(title, bodyHtml, status) {
  return { status, html: '<!DOCTYPE html>\n<html lang="zh-Hant">\n<head>\n<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    + '<title>' + title + '</title>\n'
    + '<style>body{font-family:-apple-system,"PingFang TC",sans-serif;'
    + 'max-width:560px;margin:48px auto;padding:0 20px;color:#222;line-height:1.7}'
    + 'h1{font-size:22px}.ok{color:#0a7a3d}.err{color:#b3261e}'
    + 'p{font-size:16px}.small{font-size:14px;color:#666}</style>\n</head>\n<body>\n'
    + bodyHtml + '\n</body>\n</html>\n' };
}

const SUCCESS = (email) => page('授權完成', '<h1 class="ok">已授權</h1>'
  + '<p>已授權，請回到小手機繼續。</p>'
  + '<p class="small">已綁定信箱：' + escapeHtml(email) + '</p>', 200);

const FAIL = (message, status) => page('授權失敗', '<h1 class="err">授權失敗</h1>'
  + '<p>' + escapeHtml(message) + '</p>'
  + '<p class="small">請回到小手機重新開始授權流程。</p>', status || 400);

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = async (req, res) => {
  if (http.handleOptions(req, res)) return;
  const env = process.env;
  const q = http.queryOf(req);
  const code = String(q.code || '');
  const pairing = String(q.state || '');

  if (!code || !util.isValidPairing(pairing)) {
    const f = FAIL('缺少授權碼或配對碼不正確。', 400);
    http.sendHtml(res, f.status, f.html);
    return;
  }
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    const f = FAIL('伺服器尚未設定 Google OAuth 用戶端。', 500);
    http.sendHtml(res, f.status, f.html);
    return;
  }

  let store;
  try {
    store = storeLib.createStore(env);
  } catch (e) {
    const f = FAIL('伺服器尚未設定帳號儲存。', 500);
    http.sendHtml(res, f.status, f.html);
    return;
  }

  let pairingRow;
  try {
    pairingRow = await store.getPairing(pairing);
  } catch (e) {
    const f = FAIL('帳號儲存暫時無法使用，請稍後再試。', 502);
    http.sendHtml(res, f.status, f.html);
    return;
  }
  if (!pairingRow || pairingRow.used || storeLib.pairingExpired(pairingRow)) {
    const f = FAIL('配對碼未知、已使用或已過期（10 分鐘）。請回到小手機重新開始授權流程。', 400);
    http.sendHtml(res, f.status, f.html);
    return;
  }

  let tokens;
  try {
    tokens = await gmail.exchangeCode(env, code, util.redirectUri(env));
  } catch (e) {
    const f = FAIL('向 Google 換取授權失敗：' + (e.message || '未知錯誤'), 502);
    http.sendHtml(res, f.status, f.html);
    return;
  }
  if (!tokens.refresh_token) {
    const f = FAIL('Google 未回傳 refresh token，請重新授權（授權畫面需允許離線存取）。', 502);
    http.sendHtml(res, f.status, f.html);
    return;
  }

  let profile;
  try {
    profile = await gmail.getProfile(env, tokens.refresh_token);
  } catch (e) {
    const f = FAIL('讀取 Gmail 帳號資料失敗：' + (e.message || '未知錯誤'), 502);
    http.sendHtml(res, f.status, f.html);
    return;
  }
  const email = profile.emailAddress || '';
  if (!email) {
    const f = FAIL('無法取得授權帳號的信箱地址。', 502);
    http.sendHtml(res, f.status, f.html);
    return;
  }

  const accountId = util.newAccountId();
  const appKey = util.newAppKey();
  const displayName = email.split('@')[0] || email;
  try {
    await store.createAccount({
      id: accountId,
      email,
      display_name: displayName,
      refresh_token: tokens.refresh_token,
      app_key: appKey,
    });
    await store.markPairingUsed(pairing, accountId);
  } catch (e) {
    const f = FAIL('儲存帳號失敗，請稍後再試。', 502);
    http.sendHtml(res, f.status, f.html);
    return;
  }

  const s = SUCCESS(email);
  http.sendHtml(res, s.status, s.html);
};
