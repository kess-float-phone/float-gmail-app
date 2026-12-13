'use strict';
/**
 * GET /api/messages?accountId=&limit=40&includeSpamTrash=false
 * Bearer <appKey> required (must match this accountId).
 * -> { messages: [{ message_id, id, thread_id, from, subject, preview,
 *                   timestamp, labels, to }] }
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
  const limit = Math.max(1, Math.min(100, Number(q.limit) || 40));
  const includeSpamTrash = String(q.includeSpamTrash) === 'true';
  try {
    const metas = await gmail.listMessages(env, account.refresh_token, {
      maxResults: limit,
      includeSpamTrash,
    });
    const items = [];
    for (const m of metas) {
      const full = await gmail.getMessageMeta(env, account.refresh_token, m.id);
      items.push(mapping.listItemFromMeta(full, account.email));
    }
    http.sendJson(res, 200, { messages: items });
  } catch (e) {
    util.sendUpstreamError(res, e, 'Gmail list failed');
  }
};
