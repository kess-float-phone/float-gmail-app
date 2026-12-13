'use strict';
/**
 * Storage for accounts + pairings, backed by Supabase REST (zero deps).
 *
 * Tables (see supabase.sql):
 *   gmail_accounts (id, email, display_name, refresh_token, app_key,
 *                   created_at, last_used_at)
 *   gmail_pairings (pairing, created_at, used, account_id)
 *
 * Only the service_role key is used, server-side only. The anon key is
 * never used and must never be put in env.
 *
 * MOCK_STORE=1 switches to an in-memory store (used by the mock tests;
 * same interface, no network).
 */

const PAIRING_TTL_MS = 10 * 60 * 1000; // pairings expire after 10 minutes

function pairingExpired(row) {
  if (!row || !row.created_at) return true;
  return Date.now() - new Date(row.created_at).getTime() > PAIRING_TTL_MS;
}

// ---------------- in-memory store (mock) ----------------

function createMemoryStore() {
  const accounts = new Map(); // id -> row
  const pairings = new Map(); // pairing -> row
  return {
    async getPairing(pairing) {
      return pairings.get(pairing) || null;
    },
    async createPairing(pairing) {
      const row = { pairing, created_at: new Date().toISOString(), used: false, account_id: null };
      pairings.set(pairing, row);
      return row;
    },
    async touchPairing(pairing) {
      const row = pairings.get(pairing);
      if (!row) return null;
      row.created_at = new Date().toISOString();
      return row;
    },
    async markPairingUsed(pairing, accountId) {
      const row = pairings.get(pairing);
      if (!row) return null;
      row.used = true;
      row.account_id = accountId;
      return row;
    },
    async createAccount(row) {
      const now = new Date().toISOString();
      const full = { ...row, created_at: now, last_used_at: now };
      accounts.set(full.id, full);
      return full;
    },
    async getAccount(id) {
      return accounts.get(id) || null;
    },
    async deleteAccount(id) {
      return accounts.delete(id);
    },
    async touchAccount(id) {
      const row = accounts.get(id);
      if (row) row.last_used_at = new Date().toISOString();
      return row || null;
    },
  };
}

// ---------------- Supabase REST store ----------------

function supabaseHeaders(env) {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY,
    'Content-Type': 'application/json',
  };
}

function createSupabaseStore(env) {
  const base = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  if (!base || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Supabase is not configured: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing');
  }
  const rest = base + '/rest/v1';

  async function call(path, opts) {
    opts = opts || {};
    const res = await fetch(rest + path, {
      method: opts.method || 'GET',
      headers: { ...supabaseHeaders(env), ...(opts.headers || {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = (data && (data.message || data.error)) || ('Supabase request failed HTTP ' + res.status);
      const err = new Error(String(msg));
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  const eq = (v) => encodeURIComponent(String(v));

  return {
    async getPairing(pairing) {
      const rows = await call('/gmail_pairings?pairing=eq.' + eq(pairing) + '&select=*');
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
    async createPairing(pairing) {
      const rows = await call('/gmail_pairings', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: { pairing, used: false, account_id: null },
      });
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
    async touchPairing(pairing) {
      const rows = await call('/gmail_pairings?pairing=eq.' + eq(pairing), {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: { created_at: new Date().toISOString() },
      });
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
    async markPairingUsed(pairing, accountId) {
      const rows = await call('/gmail_pairings?pairing=eq.' + eq(pairing), {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: { used: true, account_id: accountId },
      });
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
    async createAccount(row) {
      const rows = await call('/gmail_accounts', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: row,
      });
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
    async getAccount(id) {
      const rows = await call('/gmail_accounts?id=eq.' + eq(id) + '&select=*');
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
    async deleteAccount(id) {
      await call('/gmail_accounts?id=eq.' + eq(id), { method: 'DELETE' });
      return true;
    },
    async touchAccount(id) {
      const rows = await call('/gmail_accounts?id=eq.' + eq(id), {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: { last_used_at: new Date().toISOString() },
      });
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
  };
}

function createStore(env) {
  env = env || process.env;
  if (env.MOCK_STORE === '1') {
    // One shared in-memory store per process, so state survives across
    // handler invocations (like a real database would).
    if (!globalThis.__floatGmailMockStore) {
      globalThis.__floatGmailMockStore = createMemoryStore();
    }
    return globalThis.__floatGmailMockStore;
  }
  return createSupabaseStore(env);
}

module.exports = { createStore, createMemoryStore, createSupabaseStore, pairingExpired, PAIRING_TTL_MS };
