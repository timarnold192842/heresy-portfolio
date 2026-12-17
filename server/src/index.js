// Heresy Portfolio sync server: one Cloudflare Worker + D1. Serves the app (static assets) and /api.
// Secrets (wrangler secret put): APP_PASSPHRASE, SESSION_SECRET, ENC_KEY, PLAID_CLIENT_ID, PLAID_SECRET.

import { handlePlaid, scheduledSync } from './plaid.js';

const MAX_BODY = 8 * 1024 * 1024;
const KEEP_REVISIONS = 50;
const SESSION_DAYS = 90;
const SHRINK_MIN_TRADES = 20;
const enc = new TextEncoder();

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

function safeEqual(a, b) {
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

export async function makeToken(env, now = Date.now()) {
  const exp = now + SESSION_DAYS * 86400000;
  return `${exp}.${await hmac(env.SESSION_SECRET, String(exp))}`;
}

export async function checkToken(env, token, now = Date.now()) {
  if (!token || !env.SESSION_SECRET) return false;
  const [exp, sig] = token.split('.');
  if (!exp || !sig || Number(exp) < now) return false;
  return safeEqual(sig, await hmac(env.SESSION_SECRET, exp));
}

async function login(request, env) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const since = Date.now() - 15 * 60000;
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_fail WHERE at > ?').bind(since).first();
  if ((row ? row.n : 0) >= 8) return json({ error: 'Too many tries. Wait 15 minutes.' }, 429);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Bad request' }, 400); }
  if (!body || !env.APP_PASSPHRASE || typeof body.passphrase !== 'string' || !safeEqual(body.passphrase, env.APP_PASSPHRASE)) {
    await env.DB.prepare('INSERT INTO login_fail (at, ip) VALUES (?, ?)').bind(Date.now(), ip).run();
    return json({ error: 'Wrong passphrase' }, 401);
  }
  await env.DB.prepare('DELETE FROM login_fail').run();
  return json({ token: await makeToken(env) });
}

async function getState(env) {
  const row = await env.DB.prepare('SELECT rev, body, updated_at, device FROM state WHERE id = 1').first();
  if (!row) return json({ rev: 0, state: null });
  return json({ rev: row.rev, state: JSON.parse(row.body), updatedAt: row.updated_at, device: row.device });
}

// If-Match carries the revision the client last saw; a mismatch means another device saved first.
async function putState(request, env) {
  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: 'State too large' }, 413);
  let state;
  try { state = JSON.parse(text); } catch { return json({ error: 'Bad JSON' }, 400); }
  if (!state || typeof state !== 'object' || !Array.isArray(state.trades)) return json({ error: 'Not a portfolio state' }, 400);
  const base = Number(request.headers.get('if-match') || 0);
  const device = (request.headers.get('x-device') || '').slice(0, 60);
  const now = new Date().toISOString();
  const cur = await env.DB.prepare('SELECT rev, body, updated_at, device FROM state WHERE id = 1').first();
  const curRev = cur ? cur.rev : 0;
  if (curRev !== base) return json({ error: 'conflict', rev: cur ? cur.rev : 0, state: cur ? JSON.parse(cur.body) : null, updatedAt: cur ? cur.updated_at : null, device: cur ? cur.device : null }, 409);
  if (cur && request.headers.get('x-allow-shrink') !== '1') {
    let serverTrades = 0;
    try { const t = JSON.parse(cur.body).trades; serverTrades = Array.isArray(t) ? t.length : 0; } catch { /* unreadable */ }
    if (serverTrades >= SHRINK_MIN_TRADES && state.trades.length < serverTrades / 2) {
      return json({ error: 'shrink', serverTrades, incomingTrades: state.trades.length }, 409);
    }
  }
  const rev = base + 1;
  const stmts = [];
  if (cur) stmts.push(env.DB.prepare('INSERT INTO state_history (rev, body, saved_at, device) VALUES (?, ?, ?, ?)').bind(cur.rev, cur.body, cur.updated_at, cur.device));
  stmts.push(env.DB.prepare('INSERT INTO state (id, rev, body, updated_at, device) VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET rev = excluded.rev, body = excluded.body, updated_at = excluded.updated_at, device = excluded.device WHERE state.rev = ?')
    .bind(rev, text, now, device, base));
  // Keep the newest KEEP_REVISIONS, plus the last revision of each day.
  stmts.push(env.DB.prepare('DELETE FROM state_history WHERE rev <= ? AND rev NOT IN (SELECT MAX(rev) FROM state_history GROUP BY substr(saved_at, 1, 10))').bind(rev - KEEP_REVISIONS));
  await env.DB.batch(stmts);
  return json({ rev, updatedAt: now });
}

async function history(env) {
  const { results } = await env.DB.prepare(
    "SELECT rev, saved_at, device, length(body) AS size, json_array_length(json_extract(body, '$.trades')) AS trades FROM state_history ORDER BY rev DESC LIMIT 100").all();
  return json({ revisions: results });
}

async function revision(env, rev) {
  const row = await env.DB.prepare('SELECT body, saved_at, device FROM state_history WHERE rev = ?').bind(rev).first();
  if (!row) return json({ error: 'Not found' }, 404);
  return json({ rev, state: JSON.parse(row.body), savedAt: row.saved_at, device: row.device });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (url.pathname === '/api/login' && request.method === 'POST') return login(request, env);
    const auth = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
    if (!(await checkToken(env, auth))) return json({ error: 'Sign in required' }, 401);
    if (url.pathname === '/api/ping') return json({ ok: true });
    if (url.pathname.startsWith('/api/plaid/')) return handlePlaid(request, env, url);
    if (url.pathname === '/api/state' && request.method === 'GET') return getState(env);
    if (url.pathname === '/api/state' && request.method === 'PUT') return putState(request, env);
    if (url.pathname === '/api/state/history' && request.method === 'GET') return history(env);
    const m = url.pathname.match(/^\/api\/state\/history\/(\d+)$/);
    if (m && request.method === 'GET') return revision(env, Number(m[1]));
    return json({ error: 'Not found' }, 404);
  },

  // Daily Plaid sync, so the app opens with recent fills.
  async scheduled(event, env, ctx) { ctx.waitUntil(scheduledSync(env)); }
};
