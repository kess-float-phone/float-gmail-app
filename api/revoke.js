'use strict';
/**
 * POST /api/revoke?accountId=
 * Bearer <appKey> required.
 * -> { ok: true }
 *
 * Step 1: revoke the refresh token at Google (the account can no longer
 * be used by this server). Step 2: delete the account row from Supabase.
 * If either step fails, the error names the step and the account row is
 * kept so the user can retry (a failed Google revoke must not silently
 * orphan a live refresh token, and a failed delete must not pretend the
 * account is gone).
 */
const http = require('../lib/http');
const util = require('../lib/util');
const storeLib = require('../lib/store');
const gmail = require('../lib/gmail');

module.exports = async (req, res) => {
  if (http.handleOptions(req, res)) return;
  if (String(req.method || '').toUpperCase() !== 'POST') {
    http.sendError(res, 405, 'method not allowed');
    return;
  }
  const env = process.env;
  const account = await util.requireAccount(req, res, env);
  if (!account) return;
  try {
    await gmail.revokeToken(account.refresh_token);
  } catch (e) {
    http.sendError(res, 502, 'Google revoke failed, account kept: ' + (e.message || 'unknown error'));
    return;
  }
  let store;
  try {
    store = storeLib.createStore(env);
  } catch (e) {
    http.sendError(res, 500, 'server misconfigured: ' + e.message);
    return;
  }
  try {
    await store.deleteAccount(account.id);
  } catch (e) {
    http.sendError(res, 502, 'Google token revoked, but deleting the account row failed: ' + e.message);
    return;
  }
  http.sendJson(res, 200, { ok: true });
};
