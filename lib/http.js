'use strict';
/**
 * HTTP plumbing for the Gmail app server: CORS (the phone app calls this
 * directly), JSON / HTML replies, and JSON body reading.
 *
 * Vercel Node functions may pre-parse JSON bodies (req.body is an object)
 * or leave a raw stream. readJsonBody handles object / string / stream.
 */

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}

function applyCors(res) {
  const h = corsHeaders();
  for (const k of Object.keys(h)) res.setHeader(k, h[k]);
}

// OPTIONS preflight. Returns true when the request was fully handled.
function handleOptions(req, res) {
  if (String(req.method || '').toUpperCase() === 'OPTIONS') {
    applyCors(res);
    res.statusCode = 204;
    res.end();
    return true;
  }
  return false;
}

function sendJson(res, status, obj) {
  applyCors(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

function sendHtml(res, status, html) {
  applyCors(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

async function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object') return req.body;
    if (typeof req.body === 'string') {
      const t = req.body.trim();
      return t ? JSON.parse(t) : {};
    }
  }
  if (typeof req.on === 'function') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf-8').trim();
    return raw ? JSON.parse(raw) : {};
  }
  return {};
}

// Bearer token from `Authorization: Bearer <token>` (case-insensitive header).
function bearerToken(req) {
  const headers = req.headers || {};
  const auth = headers.authorization || headers.Authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

// Query params: Vercel fills req.query; the local test adapter fills it too.
// Fall back to parsing req.url so handlers also work bare.
function queryOf(req) {
  if (req.query && typeof req.query === 'object') return req.query;
  const out = {};
  try {
    const u = new URL(String(req.url || '/'), 'http://localhost');
    for (const [k, v] of u.searchParams) out[k] = v;
  } catch (e) { /* ignore */ }
  return out;
}

module.exports = {
  corsHeaders,
  applyCors,
  handleOptions,
  sendJson,
  sendHtml,
  sendError,
  readJsonBody,
  bearerToken,
  queryOf,
};
