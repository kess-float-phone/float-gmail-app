'use strict';
/**
 * GET /api/auth-status?pairing=
 *   { status: "pending" }                                  (known, not yet authorized)
 *   { status: "ready", accountId, email, appKey }          (authorized)
 * Unknown / expired pairing -> 404 { error }.
 */
const http = require('../lib/http');
const util = require('../lib/util');
const storeLib = require('../lib/store');

module.exports = async (req, res) => {
  if (http.handleOptions(req, res)) return;
  if (String(req.method || '').toUpperCase() !== 'GET') {
    http.sendError(res, 405, 'method not allowed');
    return;
  }
  const env = process.env;
  const q = http.queryOf(req);
  const pairing = String(q.pairing || '');
  if (!util.isValidPairing(pairing)) {
    http.sendError(res, 404, 'unknown pairing');
    return;
  }
  let store;
  try {
    store = storeLib.createStore(env);
  } catch (e) {
    http.sendError(res, 500, 'server misconfigured: ' + e.message);
    return;
  }
  let row;
  try {
    row = await store.getPairing(pairing);
  } catch (e) {
    http.sendError(res, 502, 'account store unavailable: ' + e.message);
    return;
  }
  if (!row || storeLib.pairingExpired(row)) {
    http.sendError(res, 404, 'unknown or expired pairing');
    return;
  }
  if (!row.used || !row.account_id) {
    http.sendJson(res, 200, { status: 'pending' });
    return;
  }
  let account;
  try {
    account = await store.getAccount(row.account_id);
  } catch (e) {
    http.sendError(res, 502, 'account store unavailable: ' + e.message);
    return;
  }
  if (!account) {
    http.sendError(res, 404, 'account not found');
    return;
  }
  http.sendJson(res, 200, {
    status: 'ready',
    accountId: account.id,
    email: account.email,
    appKey: account.app_key,
  });
};
