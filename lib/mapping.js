'use strict';
/**
 * Gmail -> app shape mapping (adapted from the old bridge's
 * listItemFromMeta / singleFromFull; the old bridge's routing is gone).
 *
 * List item fields the app reads:
 *   message_id | id, thread_id, from, subject, preview, timestamp,
 *   labels[] ("unread" when Gmail UNREAD is set, else "read"), to[]
 * Single message adds: text, html.
 */

const gmail = require('./gmail');

function labelsFor(gm) {
  const ids = gm.labelIds || [];
  return ids.includes('UNREAD') ? ['unread'] : ['read'];
}

function listItemFromMeta(gm, myEmail) {
  const h = gmail.headerMap(gm.payload);
  const from = h.from || '';
  const myAddr = String(myEmail || '').toLowerCase();
  const outbound = gmail.emailOf(from).toLowerCase() === myAddr && myAddr !== '';
  return {
    message_id: gm.id,
    id: gm.id,
    thread_id: gm.threadId || '',
    from,
    subject: h.subject || '(無主題)',
    preview: gm.snippet || '',
    timestamp: gmail.toIso(gm.internalDate),
    labels: labelsFor(gm),
    to: outbound ? gmail.splitAddresses(h.to || '') : [myEmail],
  };
}

function singleFromFull(gm, myEmail) {
  const h = gmail.headerMap(gm.payload);
  const bodies = gmail.extractBodies(gm.payload);
  return {
    message_id: gm.id,
    id: gm.id,
    thread_id: gm.threadId || '',
    from: h.from || '',
    subject: h.subject || '(無主題)',
    timestamp: gmail.toIso(gm.internalDate),
    text: bodies.text || '',
    html: bodies.html || '',
    labels: labelsFor(gm),
    to: gmail.splitAddresses(h.to || ''),
  };
}

module.exports = { labelsFor, listItemFromMeta, singleFromFull };
