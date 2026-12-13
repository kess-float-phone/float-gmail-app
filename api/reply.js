'use strict';
/**
 * POST /api/reply?accountId=&id=  { text, html }
 * Bearer <appKey> required.
 * -> { message_id, id, thread_id }
 *
 * Fetches the original first (sender / subject / Message-ID / threadId),
 * then sends with In-Reply-To + References + the same threadId so Gmail
 * keeps the conversation threaded.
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
  let orig;
  try {
    orig = await gmail.getMessageFull(env, account.refresh_token, id);
  } catch (e) {
    if (Number(e.status) === 404) {
      http.sendError(res, 404, 'message not found');
      return;
    }
    util.sendUpstreamError(res, e, 'Gmail get failed');
    return;
  }
  const h = gmail.headerMap(orig.payload);
  const origFrom = gmail.emailOf(h.from || '');
  if (!origFrom) {
    http.sendError(res, 400, 'cannot determine the original sender');
    return;
  }
  const origSubject = h.subject || '(無主題)';
  const subject = /^re:/i.test(origSubject) ? origSubject : 'Re: ' + origSubject;
  const fromName = account.display_name || account.email.split('@')[0] || account.email;
  try {
    const sent = await gmail.sendMessage(env, account.refresh_token, {
      from: fromName + ' <' + account.email + '>',
      to: [origFrom],
      subject,
      text: body.text || '',
      html: body.html || '',
      threadId: orig.threadId || undefined,
      inReplyTo: h['message-id'] || undefined,
      references: h['message-id'] || undefined,
    });
    http.sendJson(res, 200, { message_id: sent.id, id: sent.id, thread_id: sent.threadId || '' });
  } catch (e) {
    util.sendUpstreamError(res, e, 'Gmail reply failed');
  }
};
