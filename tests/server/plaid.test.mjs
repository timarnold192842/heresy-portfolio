import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../server/src/index.js';
import { seal, securityIdentity, normalizeOptionSize, normalizeTransactions, normalizeCash } from '../../server/src/plaid.js';
import { makeEnv } from './helpers.mjs';

const optSec = { security_id: 'o1', option_contract: { underlying_security_ticker: 'aapl', expiration_date: '2026-03-20', strike_price: 150, contract_type: 'put' } };
const stockSec = { security_id: 's1', ticker_symbol: 'AAPL' };
const occSec = { security_id: 'o2', ticker_symbol: 'SPY   260116C00450000' };
const cashSec = { security_id: 'c1', ticker_symbol: 'CUR:USD', type: 'cash', is_cash_equivalent: true };
const accts = [{ account_id: 'a1', name: 'Brokerage', mask: '1234' }];

test('securityIdentity', () => {
  assert.deepEqual(securityIdentity(optSec), { type: 'option', ticker: 'AAPL', expiration: '2026-03-20', strike: 150, option_type: 'P' });
  assert.deepEqual(securityIdentity(occSec), { type: 'option', ticker: 'SPY', expiration: '2026-01-16', strike: 450, option_type: 'C' });
  assert.deepEqual(securityIdentity(stockSec), { type: 'stock', ticker: 'AAPL' });
  assert.equal(securityIdentity(cashSec), null);
});

test('normalizeOptionSize', () => {
  assert.deepEqual(normalizeOptionSize(2, 1.5, 300), { contracts: 2, pricePerShare: 1.5, convention: 'contracts' });
  assert.deepEqual(normalizeOptionSize(200, 1.5, 300), { contracts: 2, pricePerShare: 1.5, convention: 'shares' });
  assert.deepEqual(normalizeOptionSize(2, 150, 300), { contracts: 2, pricePerShare: 1.5, convention: 'contracts' });
});

test('normalizeTransactions', () => {
  const tx = [
    { investment_transaction_id: 't1', account_id: 'a1', security_id: 'o1', date: '2026-01-02', type: 'sell', subtype: 'sell short', quantity: 1, price: 2, amount: -200, fees: 1 },
    { investment_transaction_id: 't2', account_id: 'a1', security_id: 'o1', date: '2026-03-20', type: 'cash', subtype: 'expire', quantity: 1, price: 0.5, amount: 0, fees: 0 },
    { investment_transaction_id: 't3', account_id: 'a1', security_id: 's1', date: '2026-01-03', type: 'buy', subtype: 'buy', quantity: 10, price: 100, amount: 1000, fees: 0 },
    { investment_transaction_id: 't4', account_id: 'a1', security_id: 's1', date: '2026-01-04', type: 'transfer', subtype: 'transfer', quantity: 5, price: 0, amount: 0 }
  ];
  const out = normalizeTransactions(tx, [optSec, stockSec], accts, 'Fidelity');
  assert.equal(out.length, 4);
  assert.equal(out[0].action, 'cashflow_open');
  assert.equal(out[0].account, 'Brokerage …1234');
  assert.equal(out[0].id, 't1'); assert.equal(out[0].amount, -200); assert.equal(out[0].fees, 1);
  assert.equal(out[1].action, 'cashflow_close'); assert.equal(out[1].price, 0); assert.equal(out[1].plaidSubtype, 'expire');
  assert.equal(out[2].action, 'open'); assert.equal(out[2].ticker, 'AAPL');
  assert.equal(out[3].action, 'open');
  const shares = normalizeTransactions([{ account_id: 'a1', security_id: 'o1', type: 'buy', subtype: 'buy to open', quantity: 200, price: 1.5, amount: 300 }], [optSec], accts, 'X');
  assert.equal(shares[0].quantity, 2);
});

test('normalizeCash', () => {
  const tx = [
    { investment_transaction_id: 'c1', account_id: 'a1', type: 'cash', subtype: 'deposit', amount: -500, name: 'ACH in', date: '2026-01-01' },
    { investment_transaction_id: 'c2', account_id: 'a1', type: 'cash', subtype: 'withdrawal', amount: 200, name: 'ACH out', date: '2026-01-02' },
    { investment_transaction_id: 'c3', account_id: 'a1', security_id: 's1', type: 'cash', subtype: 'qualified dividend', amount: -12, date: '2026-01-03' },
    { investment_transaction_id: 'c4', account_id: 'a1', type: 'cash', subtype: 'interest receivable', amount: -1, date: '2026-01-04' },
    { investment_transaction_id: 'c5', account_id: 'a1', type: 'fee', subtype: 'account fee', amount: 5, date: '2026-01-05' },
    { investment_transaction_id: 'c6', account_id: 'a1', type: 'cash', subtype: 'misc', amount: -3, date: '2026-01-06' },
    { investment_transaction_id: 'c7', account_id: 'a1', type: 'cash', subtype: 'deposit', amount: 0, date: '2026-01-07' },
    { investment_transaction_id: 'c8', account_id: 'a1', security_id: 's1', type: 'transfer', subtype: 'transfer', quantity: 5, amount: 0, date: '2026-01-08' },
    { investment_transaction_id: 'c9', account_id: 'a1', security_id: 's1', type: 'buy', subtype: 'buy', quantity: 1, price: 1, amount: 1, date: '2026-01-09' }
  ];
  const out = normalizeCash(tx, [stockSec], accts, 'Fidelity');
  assert.deepEqual(out.map(c => [c.id, c.kind, c.amount]), [
    ['c1', 'deposit', 500], ['c2', 'withdrawal', -200], ['c3', 'dividend', 12],
    ['c4', 'interest', 1], ['c5', 'fee', -5], ['c6', 'other', 3]
  ]);
  assert.deepEqual(Object.keys(out[0]), ['id', 'source', 'account', 'date', 'kind', 'amount', 'description']);
  assert.equal(out[0].description, 'ACH in');
});

test('sync route with stubbed Plaid', async () => {
  const env = makeEnv();
  await env.DB.prepare('INSERT INTO plaid_item (item_id, institution, institution_id, broker, token, accounts, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind('item1', 'Fidelity Investments', 'ins_1', 'Fidelity', await seal(env, 'access-secret'), '[{"name":"Brokerage","type":"investment","subtype":"brokerage"}]', Date.now()).run();
  const t = n => ({ investment_transaction_id: `tx${n}`, account_id: 'a1', security_id: 's1', date: '2026-01-02', type: 'buy', subtype: 'buy', quantity: 1, price: 10, amount: 10, fees: 0 });
  const dep = { investment_transaction_id: 'dep', account_id: 'a1', type: 'cash', subtype: 'deposit', amount: -100, name: 'Deposit', date: '2026-01-01' };
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(new URL(url).pathname);
    assert.equal(body.access_token, 'access-secret');
    const respond = o => new Response(JSON.stringify(o), { status: 200 });
    if (url.endsWith('/investments/holdings/get')) {
      return respond({ accounts: [{ account_id: 'a1', name: 'Brokerage', mask: '1234', balances: { current: 5000, available: 250 } }], securities: [stockSec], holdings: [{ account_id: 'a1', security_id: 's1', quantity: 10, cost_basis: 1000 }] });
    }
    const page = body.options.offset === 0 ? [t(1), t(2)] : [t(3), dep];
    assert.ok([0, 2].includes(body.options.offset));
    return respond({ total_investment_transactions: 4, accounts: [], securities: [stockSec], investment_transactions: page });
  };
  try {
    const { token } = await (await worker.fetch(new Request('https://x.test/api/login', { method: 'POST', body: JSON.stringify({ passphrase: 'open sesame' }) }), env)).json();
    const res = await worker.fetch(new Request('https://x.test/api/plaid/sync', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' }), env);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.env, 'production');
    assert.ok(body.fetched_at);
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].ok, true);
    assert.equal(body.items[0].holdings, 1); assert.equal(body.items[0].transactions, 3); assert.equal(body.items[0].cash, 1);
    assert.equal(body.holdings[0].entryPrice, 100);
    assert.equal(body.transactions.length, 3);
    assert.equal(body.cash[0].amount, 100); assert.equal(body.cash[0].kind, 'deposit');
    assert.deepEqual(body.balances, [{ source: 'Fidelity', account: 'Brokerage …1234', cash: 250, value: 5000 }]);
    assert.equal(calls.filter(c => c.endsWith('/transactions/get')).length, 2);

    const latest = await (await worker.fetch(new Request('https://x.test/api/plaid/latest', { headers: { authorization: `Bearer ${token}` } }), env)).json();
    assert.deepEqual(latest, body);
    const status = await (await worker.fetch(new Request('https://x.test/api/plaid/status', { headers: { authorization: `Bearer ${token}` } }), env)).json();
    assert.equal(status.configured, true);
    assert.ok(status.items[0].last_synced_at);
    assert.equal('token' in status.items[0], false);
  } finally { globalThis.fetch = realFetch; }
});

test('sync without keys is 503, latest empty', async () => {
  const env = makeEnv({ PLAID_SECRET: '' });
  const { token } = await (await worker.fetch(new Request('https://x.test/api/login', { method: 'POST', body: JSON.stringify({ passphrase: 'open sesame' }) }), env)).json();
  const h = { authorization: `Bearer ${token}` };
  assert.equal((await worker.fetch(new Request('https://x.test/api/plaid/sync', { method: 'POST', headers: h, body: '{}' }), env)).status, 503);
  assert.deepEqual(await (await worker.fetch(new Request('https://x.test/api/plaid/latest', { headers: h }), env)).json(), { fetched_at: null });
});
