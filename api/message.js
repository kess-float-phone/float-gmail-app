'use strict';
/**
 * GET /api/message?accountId=&id=
 * Bearer <appKey> required.
 * -> { message_id, id, thread_id, from, to, subject, text, html,
 *      timestamp, labels }
 */
const http = require('../lib/http');
const util = require('../lib/util');
const gmail = require('../lib/gmail');
const mapping = require('../lib/mapping');

module.exports = async (req, res) => {
  if (http.handleOptions(req, res)) return;
  if (String(req.method || '').toUpperCase() !== 'GET') {
    http.sendError(res, 405, 'method not allowed');
    return;
  }
  const env = process.env;
  const account = await util.requireAccount(req, res, env);
  if (!account) return;
  const q = http.queryOf(req);
  const id = String(q.id || '');
  if (!id) {
    http.sendError(res, 400, 'missing id');
    return;
  }
  try {
    const full = await gmail.getMessageFull(env, account.refresh_token, id);
    http.sendJson(res, 200, mapping.singleFromFull(full, account.email));
  } catch (e) {
    if (Number(e.status) === 404) {
      http.sendError(res, 404, 'message not found');
      return;
    }
    util.sendUpstreamError(res, e, 'Gmail get failed');
  }
};
