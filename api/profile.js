'use strict';
/**
 * GET /api/profile?accountId=
 * Bearer <appKey> required.
 * -> { email, messagesTotal, threadsTotal }
 */
const http = require('../lib/http');
const util = require('../lib/util');
const gmail = require('../lib/gmail');

module.exports = async (req, res) => {
  if (http.handleOptions(req, res)) return;
  if (String(req.method || '').toUpperCase() !== 'GET') {
    http.sendError(res, 405, 'method not allowed');
    return;
  }
  const env = process.env;
  const account = await util.requireAccount(req, res, env);
  if (!account) return;
  try {
    const profile = await gmail.getProfile(env, account.refresh_token);
    http.sendJson(res, 200, {
      email: profile.emailAddress || account.email,
      messagesTotal: Number(profile.messagesTotal) || 0,
      threadsTotal: Number(profile.threadsTotal) || 0,
    });
  } catch (e) {
    util.sendUpstreamError(res, e, 'Gmail profile failed');
  }
};
