'use strict';
/**
 * Mock Google endpoints for local verification (MOCK_GMAIL=1).
 *
 * Intercepts global fetch ONLY for Google hosts and returns canned
 * Gmail API-shaped responses. No real Gmail calls are made. The mock
 * understands:
 *   POST oauth2.googleapis.com/token
 *        grant_type=authorization_code + code=mock-auth-code
 *          -> { access_token, refresh_token: mock-refresh-token-1 }
 *        grant_type=refresh_token -> { access_token: mock-access }
 *   POST oauth2.googleapis.com/revoke -> 200 {}
 *   GET  gmail.googleapis.com/gmail/v1/users/me/profile
 *   GET  .../users/me/messages (list)
 *   GET  .../users/me/messages/{id} (format=metadata | full)
 *   POST .../users/me/messages/{id}/modify
 *   POST .../users/me/messages/send
 *
 * Anything else is passed through to the real fetch.
 */

const b64url = (s) => Buffer.from(s, 'utf-8').toString('base64')
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const META_IN = {
  id: 'msg-in-1', threadId: 'thr-1',
  labelIds: ['INBOX', 'UNREAD'],
  snippet: '你好，這是測試來信……',
  internalDate: '1765600000000',
  payload: {
    headers: [
      { name: 'From', value: 'Kess <kess@example.com>' },
      { name: 'Subject', value: '測試主旨' },
      { name: 'To', value: 'caleb.test@gmail.com' },
      { name: 'Date', value: 'Sat, 13 Dec 2025 10:00:00 +0800' },
      { name: 'Message-ID', value: '<orig-1@example.com>' },
    ],
  },
};
const META_OUT = {
  id: 'msg-out-1', threadId: 'thr-2',
  labelIds: ['SENT'],
  snippet: '這是我寄出的回信……',
  internalDate: '1765603600000',
  payload: {
    headers: [
      { name: 'From', value: '夏以晝 <caleb.test@gmail.com>' },
      { name: 'Subject', value: 'Re: 測試主旨' },
      { name: 'To', value: 'kess@example.com' },
      { name: 'Date', value: 'Sat, 13 Dec 2025 11:00:00 +0800' },
      { name: 'Message-ID', value: '<sent-1@example.com>' },
    ],
  },
};
const FULL_IN = {
  ...META_IN,
  payload: {
    mimeType: 'multipart/alternative',
    headers: META_IN.payload.headers,
    parts: [
      { mimeType: 'text/plain', body: { data: b64url('這是正文第一行\n第二行') } },
      { mimeType: 'text/html', body: { data: b64url('<p>這是正文第一行</p><p>第二行</p>') } },
    ],
  },
};

function json(obj, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => obj,
    text: async () => JSON.stringify(obj),
  };
}

// The recorded calls, for test assertions (URL + method + parsed body).
const seen = [];

function installMockFetch() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url));
    const method = (opts.method || 'GET').toUpperCase();
    const isGoogle = u.host === 'oauth2.googleapis.com' || u.host === 'gmail.googleapis.com';
    if (!isGoogle) return realFetch(url, opts);

    let bodyObj = null;
    if (typeof opts.body === 'string') {
      try { bodyObj = JSON.parse(opts.body); } catch (e) { bodyObj = opts.body; }
    }
    seen.push({ url: String(url), method, body: opts.body, bodyObj });

    if (u.host === 'oauth2.googleapis.com' && u.pathname === '/token') {
      const params = new URLSearchParams(String(opts.body || ''));
      if (params.get('grant_type') === 'authorization_code') {
        if (params.get('code') !== 'mock-auth-code') {
          return json({ error: 'invalid_grant', error_description: 'Bad Request' }, 400);
        }
        return json({
          access_token: 'mock-access', expires_in: 3600, token_type: 'Bearer',
          refresh_token: 'mock-refresh-token-1', scope: 'https://www.googleapis.com/auth/gmail.modify',
        });
      }
      if (params.get('grant_type') === 'refresh_token') {
        return json({ access_token: 'mock-access', expires_in: 3600, token_type: 'Bearer' });
      }
      return json({ error: 'unsupported_grant_type' }, 400);
    }

    if (u.host === 'oauth2.googleapis.com' && u.pathname === '/revoke') {
      return json({});
    }

    if (u.pathname === '/gmail/v1/users/me/profile') {
      return json({ emailAddress: 'caleb.test@gmail.com', messagesTotal: 2, threadsTotal: 2 });
    }
    if (u.pathname === '/gmail/v1/users/me/messages/send') {
      return json({ id: 'msg-sent-1', threadId: 'thr-9', labelIds: ['SENT'] });
    }
    const mModify = u.pathname.match(/^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/modify$/);
    if (mModify) return json({ id: mModify[1], labelIds: ['INBOX'] });
    const mOne = u.pathname.match(/^\/gmail\/v1\/users\/me\/messages\/([^/]+)$/);
    if (mOne) {
      const id = decodeURIComponent(mOne[1]);
      if (id !== 'msg-in-1' && id !== 'msg-out-1') {
        return json({ error: { code: 404, message: 'Not Found' } }, 404);
      }
      const fmt = u.searchParams.get('format');
      if (fmt === 'metadata') return json(id === 'msg-in-1' ? META_IN : META_OUT);
      if (id === 'msg-in-1') return json(FULL_IN);
      return json({ ...META_OUT, payload: { headers: META_OUT.payload.headers, body: { data: b64url('已寄出的正文') } } });
    }
    if (u.pathname === '/gmail/v1/users/me/messages') {
      return json({ messages: [{ id: 'msg-in-1', threadId: 'thr-1' }, { id: 'msg-out-1', threadId: 'thr-2' }] });
    }
    return json({ error: { message: 'not mocked: ' + url } }, 404);
  };
  return () => { globalThis.fetch = realFetch; };
}

module.exports = { installMockFetch, seen, META_IN, META_OUT, FULL_IN, b64url };
