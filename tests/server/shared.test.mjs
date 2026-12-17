import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../server/src/index.js';
import { seal } from '../../server/src/plaid.js';
import { makeEnv } from './helpers.mjs';

const stockSec = { security_id: 's1', ticker_symbol: 'AAPL' };
const itemsResp = { env: 'production', items: [
  { item_id: 'x1', institution: 'Charles Schwab', needs_login: false, accounts: [{ name: 'IRA', mask: '5678', type: 'investment', subtype: 'ira' }] },
  { item_id: 'x2', institution: 'Chase', needs_login: false, accounts: [{ name: 'Inv', mask: '1', type: 'investment', subtype: 'brokerage' }] }
] };
const invResp = { env: 'production', fetched_at: '2026-01-05T00:00:00Z', items: [{
  item_id: 'x1', institution: 'Charles Schwab', ok: true, error: null, error_code: null, needs_login: false, refreshed: false,
  holdings: { accounts: [{ account_id: 'a1', name: 'IRA', mask: '5678', balances: { current: 900, available: 40 } }], securities: [stockSec], holdings: [{ account_id: 'a1', security_id: 's1', quantity: 5, cost_basis: 500 }] },
  transactions: [
    { investment_transaction_id: 't1', account_id: 'a1', security_id: 's1', date: '2026-01-02', type: 'buy', subtype: 'buy', quantity: 5, price: 100, amount: 500, fees: 0 },
    { investment_transaction_id: 'd1', account_id: 'a1', type: 'cash', subtype: 'deposit', amount: -50, name: 'Deposit', date: '2026-01-01' }
  ],
  securities: [stockSec], accounts: [{ account_id: 'a1', name: 'IRA', mask: '5678' }]
}] };

const login = async env => (await (await worker.fetch(new Request('https://x.test/api/login', { method: 'POST', body: JSON.stringify({ passphrase: 'open sesame' }) }), env)).json()).token;
const call = async (env, path, method = 'GET', body) => {
  const token = await login(env);
  return worker.fetch(new Request('https://x.test' + path, { method, headers: { authorization: `Bearer ${token}` }, body }), env);
};
const bridge = (calls, over = {}) => ({
  fetch: async (url, init) => {
    calls.push({ url, init });
    if (over.throws) throw new Error('down');
    if (over.status) return new Response('{}', { status: over.status });
    return new Response(JSON.stringify(url.endsWith('/items') ? itemsResp : (over.inv || invResp)), { status: 200 });
  }
});
const shared = (calls, over) => makeEnv({ PLAID_CLIENT_ID: '', PLAID_SECRET: '', PATHS: bridge(calls, over), BRIDGE_KEY: 'bk', SHARED_INSTITUTIONS: 'Charles Schwab,Fidelity' });

test('status lists filtered shared items and sends the bridge key', async () => {
  const calls = [];
  const env = shared(calls);
  const body = await (await call(env, '/api/plaid/status')).json();
  assert.equal(body.configured, true);
  assert.equal(body.items.length, 1);
  assert.deepEqual(body.items[0], { item_id: 'paths:x1', institution: 'Charles Schwab', institution_id: null, broker: 'Schwab',
    accounts: [{ name: 'IRA …5678', type: 'investment', subtype: 'ira' }], created_at: null, last_synced_at: null, needs_reauth: false, shared: true });
  assert.equal(calls[0].init.headers['x-bridge-key'], 'bk');
  assert.ok(calls[0].url.startsWith('https://paths.internal/'));
});

test('sync merges shared data through the normalizers and stores the snapshot', async () => {
  const calls = [];
  const env = shared(calls);
  const res = await call(env, '/api/plaid/sync', 'POST', JSON.stringify({ days: 90 }));
  assert.equal(res.status, 200);
  const body = await res.json();
  const post = calls.find(c => c.init.method === 'POST');
  assert.deepEqual(JSON.parse(post.init.body), { item_ids: ['x1'], days: 90, refresh: false });
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].item_id, 'paths:x1');
  assert.equal(body.items[0].shared, true);
  assert.equal(body.items[0].broker, 'Schwab');
  assert.equal(body.items[0].ok, true);
  assert.equal(body.holdings[0].entryPrice, 100);
  assert.equal(body.transactions.length, 1);
  assert.equal(body.cash[0].amount, 50);
  assert.deepEqual(body.balances, [{ source: 'Schwab', account: 'IRA …5678', cash: 40, value: 900 }]);
  const latest = await (await call(env, '/api/plaid/latest')).json();
  assert.deepEqual(latest, body);
  const status = await (await call(env, '/api/plaid/status')).json();
  assert.equal(status.items[0].last_synced_at, body.items[0].synced_at);
});

test('shared item errors are friendly', async () => {
  const env = shared([], { inv: { items: [{ item_id: 'x1', institution: 'Charles Schwab', ok: false, error: 'raw', error_code: 'ADDITIONAL_CONSENT_REQUIRED', needs_login: false, holdings: null }] } });
  const body = await (await call(env, '/api/plaid/sync', 'POST', '{}')).json();
  assert.equal(body.items[0].ok, false);
  assert.match(body.items[0].error, /without investment access/);
});

test('bridge down: status and sync still work with own items', async () => {
  for (const over of [{ throws: true }, { status: 404 }]) {
    const env = makeEnv({ PATHS: bridge([], over), BRIDGE_KEY: 'bk', SHARED_INSTITUTIONS: 'Schwab' });
    await env.DB.prepare('INSERT INTO plaid_item (item_id, institution, institution_id, broker, token, accounts, created_at) VALUES (?,?,?,?,?,?,?)')
      .bind('own1', 'Fidelity', 'ins_1', 'Fidelity', await seal(env, 'tok'), '[]', Date.now()).run();
    const realFetch = globalThis.fetch;
    globalThis.fetch = async url => new Response(JSON.stringify(url.endsWith('/holdings/get')
      ? { accounts: [], securities: [], holdings: [] }
      : { total_investment_transactions: 0, accounts: [], securities: [], investment_transactions: [] }), { status: 200 });
    try {
      const status = await (await call(env, '/api/plaid/status')).json();
      assert.deepEqual(status.items.map(i => i.item_id), ['own1']);
      const res = await call(env, '/api/plaid/sync', 'POST', '{}');
      assert.equal(res.status, 200);
      assert.deepEqual((await res.json()).items.map(i => i.item_id), ['own1']);
    } finally { globalThis.fetch = realFetch; }
  }
});

test('paths: ids cannot be deleted or re-linked', async () => {
  const env = shared([]);
  const del = await call(env, '/api/plaid/items/paths:x1', 'DELETE');
  assert.equal(del.status, 400);
  assert.deepEqual(await del.json(), { error: 'shared_item', message: 'This connection is managed in Paths.' });
  const link = await call(env, '/api/plaid/link-token', 'POST', JSON.stringify({ item_id: 'paths:x1' }));
  assert.equal(link.status, 400);
});
