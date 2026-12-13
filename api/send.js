'use strict';
/**
 * POST /api/send?accountId=  { to: [], subject, text, html }
 * Bearer <appKey> required.
 * -> { message_id, id, thread_id }
 *
 * RFC822 multipart/alternative, From: <display name> <account email>,
 * where the display name is the email prefix stored at authorization time.
 */
const http = require('../lib/http');
const util = require('../lib/util');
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
  let body;
  try {
    body = await http.readJsonBody(req);
  } catch (e) {
    http.sendError(res, 400, 'invalid JSON body');
    return;
  }
  const to = Array.isArray(body.to) ? body.to : (body.to ? [body.to] : []);
  if (!to.length) {
    http.sendError(res, 400, 'missing recipient (to)');
    return;
  }
  const fromName = account.display_name || account.email.split('@')[0] || account.email;
  try {
    const sent = await gmail.sendMessage(env, account.refresh_token, {
      from: fromName + ' <' + account.email + '>',
      to,
      subject: body.subject || '(無主題)',
      text: body.text || '',
      html: body.html || '',
    });
    http.sendJson(res, 200, { message_id: sent.id, id: sent.id, thread_id: sent.threadId || '' });
  } catch (e) {
    util.sendUpstreamError(res, e, 'Gmail send failed');
  }
};
