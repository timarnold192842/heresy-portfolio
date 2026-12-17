import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { makeToken, checkToken } from '../../server/src/index.js';
import { seal, unseal } from '../../server/src/plaid.js';
import { makeEnv, b64key } from './helpers.mjs';

const call = (env, method, path, { token, body, headers = {} } = {}) =>
  worker.fetch(new Request(`https://x.test${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  }), env);

const trades = n => ({ trades: Array.from({ length: n }, (_, i) => ({ id: i })) });
async function signedIn() {
  const env = makeEnv();
  const { token } = await (await call(env, 'POST', '/api/login', { body: { passphrase: 'open sesame' } })).json();
  return { env, token };
}

test('token round-trip and expiry', async () => {
  const env = makeEnv();
  const t = await makeToken(env, 1000);
  assert.equal(await checkToken(env, t, 2000), true);
  assert.equal(await checkToken(env, t, 1000 + 91 * 86400000), false);
  assert.equal(await checkToken(env, t.slice(0, -2) + 'xx', 2000), false);
});

test('seal/unseal round-trip', async () => {
  const env = { ENC_KEY: b64key() };
  const s = await seal(env, 'access-prod-123');
  assert.notEqual(s, 'access-prod-123');
  assert.equal(await unseal(env, s), 'access-prod-123');
});

test('login and auth', async () => {
  const env = makeEnv();
  assert.equal((await call(env, 'POST', '/api/login', { body: { passphrase: 'nope' } })).status, 401);
  assert.equal((await call(env, 'GET', '/api/state')).status, 401);
  const ok = await call(env, 'POST', '/api/login', { body: { passphrase: 'open sesame' } });
  const { token } = await ok.json();
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await (await call(env, 'GET', '/api/ping', { token })).json(), { ok: true });
  assert.equal(await (await call(env, 'GET', '/', {})).text(), 'asset');
});

test('login rate limit', async () => {
  const env = makeEnv();
  for (let i = 0; i < 8; i++) await call(env, 'POST', '/api/login', { body: { passphrase: 'bad' } });
  assert.equal((await call(env, 'POST', '/api/login', { body: { passphrase: 'open sesame' } })).status, 429);
});

test('state save, conflict, validation', async () => {
  const { env, token } = await signedIn();
  assert.deepEqual(await (await call(env, 'GET', '/api/state', { token })).json(), { rev: 0, state: null });
  assert.equal((await call(env, 'PUT', '/api/state', { token, body: { nope: 1 }, headers: { 'if-match': '0' } })).status, 400);
  const r1 = await call(env, 'PUT', '/api/state', { token, body: trades(2), headers: { 'if-match': '0', 'x-device': 'laptop' } });
  assert.equal((await r1.json()).rev, 1);
  const got = await (await call(env, 'GET', '/api/state', { token })).json();
  assert.equal(got.rev, 1); assert.equal(got.device, 'laptop'); assert.equal(got.state.trades.length, 2);
  const stale = await call(env, 'PUT', '/api/state', { token, body: trades(3), headers: { 'if-match': '0' } });
  assert.equal(stale.status, 409);
  const c = await stale.json();
  assert.equal(c.error, 'conflict'); assert.equal(c.rev, 1); assert.equal(c.state.trades.length, 2);
  assert.equal((await (await call(env, 'PUT', '/api/state', { token, body: trades(3), headers: { 'if-match': '1' } })).json()).rev, 2);
});

test('shrink guard', async () => {
  const { env, token } = await signedIn();
  await call(env, 'PUT', '/api/state', { token, body: trades(25), headers: { 'if-match': '0' } });
  const bad = await call(env, 'PUT', '/api/state', { token, body: trades(3), headers: { 'if-match': '1' } });
  assert.equal(bad.status, 409);
  assert.deepEqual(await bad.json(), { error: 'shrink', serverTrades: 25, incomingTrades: 3 });
  const ok = await call(env, 'PUT', '/api/state', { token, body: trades(3), headers: { 'if-match': '1', 'x-allow-shrink': '1' } });
  assert.equal((await ok.json()).rev, 2);
});

test('history list and fetch', async () => {
  const { env, token } = await signedIn();
  await call(env, 'PUT', '/api/state', { token, body: trades(1), headers: { 'if-match': '0' } });
  await call(env, 'PUT', '/api/state', { token, body: trades(4), headers: { 'if-match': '1' } });
  const h = await (await call(env, 'GET', '/api/state/history', { token })).json();
  assert.equal(h.revisions.length, 1);
  assert.equal(h.revisions[0].rev, 1); assert.equal(h.revisions[0].trades, 1); assert.ok(h.revisions[0].size > 0);
  const r = await (await call(env, 'GET', '/api/state/history/1', { token })).json();
  assert.equal(r.state.trades.length, 1);
  assert.equal((await call(env, 'GET', '/api/state/history/9', { token })).status, 404);
});
