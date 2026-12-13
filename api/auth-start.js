'use strict';
/**
 * POST /api/auth-start  { pairing } -> { authUrl }
 *
 * The phone app generates a random pairing code, POSTs it here, opens the
 * returned Google auth URL in a browser, and polls /api/auth-status until
 * the user finishes authorizing. The pairing is single-use and expires
 * after 10 minutes.
 */
const http = require('../lib/http');
const util = require('../lib/util');
const storeLib = require('../lib/store');

module.exports = async (req, res) => {
  if (http.handleOptions(req, res)) return;
  if (String(req.method || '').toUpperCase() !== 'POST') {
    http.sendError(res, 405, 'method not allowed');
    return;
  }
  let body;
  try {
    body = await http.readJsonBody(req);
  } catch (e) {
    http.sendError(res, 400, 'invalid JSON body');
    return;
  }
  const pairing = body && body.pairing;
  if (!util.isValidPairing(pairing)) {
    http.sendError(res, 400, 'invalid pairing: expected 16-64 URL-safe characters');
    return;
  }
  const env = process.env;
  if (!env.GOOGLE_CLIENT_ID) {
    http.sendError(res, 500, 'server misconfigured: GOOGLE_CLIENT_ID is not set');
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
    const existing = await store.getPairing(pairing);
    if (existing) {
      if (existing.used) {
        http.sendError(res, 400, 'pairing already used');
        return;
      }
      if (storeLib.pairingExpired(existing)) {
        await store.touchPairing(pairing); // expired: restart the 10-minute window
      }
      // Known + unused + unexpired: re-issue the same auth URL.
    } else {
      await store.createPairing(pairing);
    }
  } catch (e) {
    http.sendError(res, 502, 'account store unavailable: ' + e.message);
    return;
  }
  http.sendJson(res, 200, { authUrl: util.buildAuthUrl(env, pairing) });
};
