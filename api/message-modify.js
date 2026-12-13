'use strict';
/**
 * PATCH /api/message-modify?accountId=&id=
 *   { add_labels, remove_labels }   (app labels: "read" / "unread")
 * -> { ok: true, message_id }
 *
 * App labels map onto Gmail UNREAD:
 *   add "read"    -> remove UNREAD     add "unread"    -> add UNREAD
 *   remove "read" -> add UNREAD        remove "unread" -> remove UNREAD
 */
const http = require('../lib/http');
const util = require('../lib/util');
const gmail = require('../lib/gmail');

module.exports = async (req, res) => {
  if (http.handleOptions(req, res)) return;
  if (String(req.method || '').toUpperCase() !== 'PATCH') {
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
  let body;
  try {
    body = await http.readJsonBody(req);
  } catch (e) {
    http.sendError(res, 400, 'invalid JSON body');
    return;
  }
  const norm = (v) => (Array.isArray(v) ? v : []).map((l) => String(l).toLowerCase());
  const add = norm(body.add_labels);
  const remove = norm(body.remove_labels);
  const addIds = new Set();
  const removeIds = new Set();
  if (add.includes('unread')) addIds.add('UNREAD');
  if (add.includes('read')) removeIds.add('UNREAD');
  if (remove.includes('unread')) removeIds.add('UNREAD');
  if (remove.includes('read')) addIds.add('UNREAD');
  // A label cannot be added and removed in the same call; add wins.
  for (const l of addIds) removeIds.delete(l);
  try {
    await gmail.modifyMessage(env, account.refresh_token, id, [...addIds], [...removeIds]);
    http.sendJson(res, 200, { ok: true, message_id: id });
  } catch (e) {
    if (Number(e.status) === 404) {
      http.sendError(res, 404, 'message not found');
      return;
    }
    util.sendUpstreamError(res, e, 'Gmail modify failed');
  }
};
