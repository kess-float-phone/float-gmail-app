'use strict';
/**
 * Gmail REST client — zero dependencies, uses global fetch.
 *
 * Multi-account version: every call takes the account's own refresh token
 * and the access-token cache is keyed per refresh token. No credentials
 * live in module state except the in-memory access-token cache.
 *
 * Env used: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET.
 *
 * Gmail API v1 docs used:
 *   GET  /gmail/v1/users/me/messages?maxResults=&includeSpamTrash=
 *   GET  /gmail/v1/users/me/messages/{id}?format=metadata|full
 *   GET  /gmail/v1/users/me/profile
 *   POST /gmail/v1/users/me/messages/{id}/modify
 *   POST /gmail/v1/users/me/messages/send
 *   POST https://oauth2.googleapis.com/token (refresh grant + code grant)
 *   POST https://oauth2.googleapis.com/revoke
 */

const GMAIL_BASE = 'https://gmail.googleapis.com/gmail/v1';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

// In-memory access-token cache, keyed by refresh token:
//   refreshToken -> { token, expiresAtMs }
const tokenCache = new Map();

function b64urlDecode(s) {
  const b64 = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(b64 + '='.repeat((4 - (b64.length % 4)) % 4), 'base64').toString('utf-8');
}

function b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function rfc2047Word(text) {
  // Minimal RFC 2047 encoding for non-ASCII Subject headers.
  if (/^[\x20-\x7E]*$/.test(text)) return text;
  return '=?UTF-8?B?' + Buffer.from(text, 'utf-8').toString('base64') + '?=';
}

async function fetchAccessToken(env, refreshToken) {
  const now = Date.now();
  const cached = tokenCache.get(refreshToken);
  if (cached && cached.expiresAtMs > now + 60000) return cached.token;
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error_description || data.error || ('token refresh failed HTTP ' + res.status));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  tokenCache.set(refreshToken, {
    token: data.access_token,
    expiresAtMs: now + (Number(data.expires_in) || 3600) * 1000,
  });
  return data.access_token;
}

// Exchange an authorization code for tokens (auth-callback flow).
async function exchangeCode(env, code, redirectUri) {
  const body = new URLSearchParams({
    code,
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error_description || data.error || ('code exchange failed HTTP ' + res.status));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data; // { access_token, refresh_token, expires_in, ... }
}

async function revokeToken(refreshToken) {
  const body = new URLSearchParams({ token: refreshToken });
  const res = await fetch(REVOKE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(data.error_description || data.error || ('token revoke failed HTTP ' + res.status));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return true;
}

async function gmailFetch(env, refreshToken, path, opts) {
  opts = opts || {};
  const token = await fetchAccessToken(env, refreshToken);
  const doFetch = async (accessToken) => {
    const headers = { Authorization: 'Bearer ' + accessToken };
    if (opts.json) headers['Content-Type'] = 'application/json';
    return fetch(GMAIL_BASE + path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  };
  let res = await doFetch(token);
  if (res.status === 401) {
    // Token may have been revoked/expired between cache and call: force refresh once.
    tokenCache.delete(refreshToken);
    res = await doFetch(await fetchAccessToken(env, refreshToken));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && (data.error.message || data.error.status)) || ('Gmail API failed HTTP ' + res.status);
    const err = new Error(String(msg));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function headerMap(payload) {
  const map = {};
  const headers = (payload && payload.headers) || [];
  for (const h of headers) {
    const name = String(h.name || '').toLowerCase();
    if (name && map[name] === undefined) map[name] = h.value || '';
  }
  return map;
}

// Recursively walk MIME parts; prefer text/plain, keep text/html as fallback.
function extractBodies(payload) {
  let text = '';
  let html = '';
  const walk = (part) => {
    if (!part) return;
    const mime = String(part.mimeType || '').toLowerCase();
    if (mime === 'text/plain' && part.body && part.body.data && !text) {
      text = b64urlDecode(part.body.data);
    } else if (mime === 'text/html' && part.body && part.body.data && !html) {
      html = b64urlDecode(part.body.data);
    } else if (part.parts) {
      for (const p of part.parts) walk(p);
    } else if (part.body && part.body.data && mime.startsWith('text/') && !text) {
      text = b64urlDecode(part.body.data);
    }
  };
  walk(payload);
  return { text, html };
}

function toIso(internalDate) {
  const n = Number(internalDate);
  if (!Number.isFinite(n) || n <= 0) return new Date().toISOString();
  return new Date(n).toISOString();
}

function splitAddresses(raw) {
  // Split a header like 'A <a@x>, B <b@y>' on commas outside angle brackets.
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of String(raw || '')) {
    if (ch === '<') depth++;
    if (ch === '>') depth--;
    if (ch === ',' && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function emailOf(raw) {
  const m = String(raw || '').match(/<([^>]+)>/);
  return (m ? m[1] : String(raw || '')).trim();
}

async function listMessages(env, refreshToken, opts) {
  opts = opts || {};
  const q = new URLSearchParams();
  if (opts.maxResults) q.set('maxResults', String(opts.maxResults));
  if (opts.includeSpamTrash) q.set('includeSpamTrash', 'true');
  const data = await gmailFetch(env, refreshToken, '/users/me/messages?' + q.toString());
  return Array.isArray(data.messages) ? data.messages : [];
}

async function getMessageMeta(env, refreshToken, id) {
  const q = new URLSearchParams({ format: 'metadata' });
  for (const h of ['From', 'Subject', 'To', 'Date', 'Message-ID']) q.append('metadataHeaders', h);
  return gmailFetch(env, refreshToken, '/users/me/messages/' + encodeURIComponent(id) + '?' + q.toString());
}

async function getMessageFull(env, refreshToken, id) {
  return gmailFetch(env, refreshToken, '/users/me/messages/' + encodeURIComponent(id) + '?format=full');
}

async function getProfile(env, refreshToken) {
  return gmailFetch(env, refreshToken, '/users/me/profile');
}

async function modifyMessage(env, refreshToken, id, addLabelIds, removeLabelIds) {
  return gmailFetch(env, refreshToken, '/users/me/messages/' + encodeURIComponent(id) + '/modify', {
    method: 'POST',
    json: true,
    body: { addLabelIds: addLabelIds || [], removeLabelIds: removeLabelIds || [] },
  });
}

function buildRfc822(opts) {
  // opts: { from, to (array), subject, text, html, inReplyTo, references }
  const boundary = 'gmail-app-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const lines = [];
  lines.push('From: ' + opts.from);
  lines.push('To: ' + opts.to.join(', '));
  lines.push('Subject: ' + rfc2047Word(opts.subject || '(無主題)'));
  if (opts.inReplyTo) lines.push('In-Reply-To: ' + opts.inReplyTo);
  if (opts.references) lines.push('References: ' + opts.references);
  lines.push('MIME-Version: 1.0');
  lines.push('Content-Type: multipart/alternative; boundary="' + boundary + '"');
  lines.push('');
  lines.push('--' + boundary);
  lines.push('Content-Type: text/plain; charset="UTF-8"');
  lines.push('Content-Transfer-Encoding: base64');
  lines.push('');
  lines.push(Buffer.from(opts.text || '', 'utf-8').toString('base64'));
  lines.push('');
  if (opts.html) {
    lines.push('--' + boundary);
    lines.push('Content-Type: text/html; charset="UTF-8"');
    lines.push('Content-Transfer-Encoding: base64');
    lines.push('');
    lines.push(Buffer.from(opts.html, 'utf-8').toString('base64'));
    lines.push('');
  }
  lines.push('--' + boundary + '--');
  return lines.join('\r\n');
}

async function sendMessage(env, refreshToken, opts) {
  const raw = b64urlEncode(buildRfc822(opts));
  const body = { raw };
  if (opts.threadId) body.threadId = opts.threadId;
  return gmailFetch(env, refreshToken, '/users/me/messages/send', { method: 'POST', json: true, body });
}

module.exports = {
  fetchAccessToken,
  exchangeCode,
  revokeToken,
  gmailFetch,
  listMessages,
  getMessageMeta,
  getMessageFull,
  getProfile,
  modifyMessage,
  sendMessage,
  headerMap,
  extractBodies,
  toIso,
  splitAddresses,
  emailOf,
  buildRfc822,
  b64urlDecode,
  b64urlEncode,
  _clearTokenCache: () => { tokenCache.clear(); },
};
