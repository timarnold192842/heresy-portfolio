'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const C = require('../../public/lib/capital.js');

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const stock = (o) => Object.assign({ type: 'stock', ticker: 'X', quantity: 10, entry_price: 100, entry_date: '2026-03-02', exit_date: null, exit_price: null }, o);
const option = (o) => Object.assign({ type: 'option', ticker: 'ABC', expiration: '2026-06-19', strike: 10, option_type: 'C', quantity: 1, entry_price: 2, entry_date: '2026-03-02', exit_date: null, exit_price: null }, o);

test('primitives: mult, costBasis, exitValue, marketKey, isOpen', () => {
  assert.equal(C.mult(option()), 100);
  assert.equal(C.mult(stock()), 1);
  assert.equal(C.costBasis(option({ quantity: 3 })), 600);
  assert.equal(C.costBasis(option({ kind: 'cashflow' })), -200);
  assert.equal(C.exitValue(option({ exit_price: 1.5 })), 150);
  assert.equal(C.exitValue(option({ kind: 'cashflow', exit_price: 1 })), -100);
  assert.equal(C.isCashflowKind(option({ kind: 'cashflow' })), true);
  assert.equal(C.marketKey(option({ ticker: 'MU', expiration: '12/17/2027', strike: 820 })), 'O:MU271217C00820000');
  assert.equal(C.marketKey(option({ ticker: 'F', expiration: '2027-01-15', strike: 12.5, option_type: 'P' })), 'O:F270115P00012500');
  assert.equal(C.marketKey(stock({ ticker: 'SPY' })), 'SPY');
  assert.equal(C.isOpen(option({ expiration: '2026-06-19' }), '2026-06-19'), true);
  assert.equal(C.isOpen(option({ expiration: '2026-06-19' }), '2026-06-20'), false);
  assert.equal(C.isOpen(stock({ exit_date: '2026-03-03' }), '2026-03-04'), false);
});

test('priceOn: quote, carried, entry fallback', () => {
  const t = stock({ ticker: 'X' });
  const history = { X: { '2026-03-03': 105, '2026-03-05': 110 } };
  assert.deepEqual(C.priceOn(t, '2026-03-02', history), { price: 100, source: 'entry' });
  assert.deepEqual(C.priceOn(t, '2026-03-03', history), { price: 105, source: 'quote' });
  assert.deepEqual(C.priceOn(t, '2026-03-04', history), { price: 105, source: 'carried' });
  assert.deepEqual(C.priceOn(t, '2026-03-09', history), { price: 110, source: 'carried' });
});

test('(1) same-day rotation: buy 1000, sell 1500, rebuy 1500 → suggestions 1000, recycled 1500', () => {
  const trades = [
    stock({ ticker: 'A', quantity: 100, entry_price: 10, entry_date: '2026-03-02', exit_date: '2026-03-04', exit_price: 15 }),
    stock({ ticker: 'B', quantity: 100, entry_price: 15, entry_date: '2026-03-04' })
  ];
  const r = C.simulateFunding(trades, [], { today: '2026-03-10' });
  assert.equal(r.suggestions.reduce((a, s) => a + s.amount, 0), 1000);
  assert.equal(r.suggestions.length, 1);
  assert.deepEqual(r.suggestions[0], { date: '2026-03-02', amount: 1000, source: 'inferred', confirmed: false, note: r.suggestions[0].note });
  assert.equal(r.recycled, 1500);
  assert.equal(r.newMoney, 0);
  assert.equal(r.cashNow, 0);
  assert.equal(r.days.find((d) => d.date === '2026-03-04').shortfall, 0);
});

test('funding ledger: deposits become newMoney, proceeds held over days are recycled, withdrawals reduce cash', () => {
  const trades = [
    stock({ ticker: 'A', quantity: 100, entry_price: 10, entry_date: '2026-03-02', exit_date: '2026-03-03', exit_price: 15 }),
    stock({ ticker: 'B', quantity: 80, entry_price: 15, entry_date: '2026-03-05' })
  ];
  const funding = [
    { id: 'f1', date: '2026-03-02', amount: 1000, source: 'manual', confirmed: true },
    { id: 'f2', date: '2026-03-04', amount: -200, source: 'manual', confirmed: true },
    { id: 'f3', date: '2026-03-02', amount: 5000, source: 'plaid', confirmed: false } // proposal only, ignored
  ];
  const r = C.simulateFunding(trades, funding, { today: '2026-03-10' });
  assert.equal(r.suggestions.length, 0);
  assert.equal(r.contributed, 1000);
  assert.equal(r.withdrawn, 200);
  assert.equal(r.newMoney, 1000);
  assert.equal(r.recycled, 1200);
  assert.equal(r.cashNow, 100);
  assert.equal(r.unfunded, 0);
});

test('classifyBuys order: same-day proceeds, then pool cash, then unfunded', () => {
  assert.deepEqual(C.classifyBuys(1000, 300, 400), { fromProceeds: 400, fromCash: 300, unfunded: 300 });
  assert.deepEqual(C.classifyBuys(100, 300, 400), { fromProceeds: 100, fromCash: 0, unfunded: 0 });
  assert.deepEqual(C.classifyBuys(0, 300, 0), { fromProceeds: 0, fromCash: 0, unfunded: 0 });
});

test('(2) TWR is unaffected by adding a second purchase at fair value', () => {
  const history = { X: { '2026-03-02': 100, '2026-03-03': 110, '2026-03-04': 121 } };
  const base = [stock()];
  const added = [stock(), stock({ entry_date: '2026-03-03', entry_price: 100 })]; // bought at the prior close
  const opts = { from: '2026-03-02', to: '2026-03-04', today: '2026-03-04', history };
  const a = C.dailySeries(base, opts);
  const b = C.dailySeries(added, opts);
  assert.deepEqual(a.dates, ['2026-03-02', '2026-03-03', '2026-03-04']);
  close(a.twrIndex[0], 1);
  close(a.twrIndex[2], 1.21);
  b.twrIndex.forEach((v, i) => close(v, a.twrIndex[i]));
  assert.equal(b.buys[1], 1000);
  assert.ok(b.pnl[2] > a.pnl[2]);
});

test('(3) position opened before `from` is included; only in-range change counts', () => {
  const t = stock({ ticker: 'Y', quantity: 10, entry_price: 50, entry_date: '2026-01-05' });
  const history = { Y: { '2026-01-30': 80, '2026-02-02': 90, '2026-02-03': 100 } };
  const opts = { from: '2026-02-02', to: '2026-02-03', today: '2026-02-03', history };
  const s = C.dailySeries([t], opts);
  assert.deepEqual(s.dates, ['2026-02-02', '2026-02-03']);
  assert.deepEqual(s.marketValue, [900, 1000]);
  assert.deepEqual(s.buys, [0, 0]);
  assert.deepEqual(s.invested, [500, 500]);
  assert.deepEqual(s.pnl, [100, 200]);
  close(s.twrIndex[1], 1.25);
  const sum = C.summarize([t], opts);
  assert.equal(sum.pnl, 200);
  assert.equal(sum.unrealized, 200);
  assert.equal(sum.investedNow, 500);
  assert.equal(sum.marketValueNow, 1000);
  assert.equal(sum.openCount, 1);
  // closing inside the range realises only the in-range gain
  const closed = C.summarize([{ ...t, exit_date: '2026-02-03', exit_price: 100 }], opts);
  assert.equal(closed.realized, 200);
  assert.equal(closed.pnl, 200);
  assert.equal(closed.closedCount, 1);
  // a position closed before the range is excluded entirely
  assert.equal(C.dailySeries([{ ...t, exit_date: '2026-01-30', exit_price: 80 }], opts).pnl[1], 0);
});

test('(4) expired option with no exit is treated as closed at 0 on expiration, flagged assumed', () => {
  const t = option({ expiration: '03/06/2026', entry_price: 2 });
  const today = '2026-03-10';
  assert.deepEqual(C.effectiveExit(t, today), { date: '2026-03-06', price: 0, assumed: true });
  assert.deepEqual(C.effectiveExit(option({ exit_date: '2026-03-04', exit_price: 1 }), today), { date: '2026-03-04', price: 1, assumed: false });
  assert.equal(C.effectiveExit(option({ expiration: '2026-06-19' }), today), null);
  assert.equal(C.isExpired(t, today), true);
  assert.equal(C.expiredUnrecorded([stock(), t], today).length, 1);
  assert.equal(C.expiredUnrecorded([stock(), t], today)[0].idx, 1);
  const opts = { from: '2026-03-02', to: today, today };
  const s = C.dailySeries([t], opts);
  const i = s.dates.indexOf('2026-03-06');
  assert.equal(s.sells[i], 0);
  assert.equal(s.marketValue[i], 0);
  assert.equal(s.marketValue[i - 1], 200);
  const sum = C.summarize([t], opts);
  assert.equal(sum.assumedExpired, 1);
  assert.equal(sum.closedCount, 1);
  assert.equal(sum.openCount, 0);
  assert.equal(sum.realized, -200);
  assert.equal(sum.pnl, -200);
  assert.equal(sum.winRate, 0);
  assert.equal(sum.avgTradePct, -100);
});

test('(5) category dollar figures add up to the portfolio totals', () => {
  const history = {
    X: { '2026-03-02': 100, '2026-03-03': 104, '2026-03-04': 111, '2026-03-05': 108 },
    Z: { '2026-03-02': 20, '2026-03-03': 19, '2026-03-04': 25 },
    'O:ABC260619C00010000': { '2026-03-02': 2, '2026-03-03': 2.5, '2026-03-04': 3, '2026-03-05': 3.2 }
  };
  const trades = [
    stock({ category: 'core' }),
    stock({ ticker: 'Z', quantity: 50, entry_price: 20, entry_date: '2026-03-03', exit_date: '2026-03-04', exit_price: 25, category: 'swing' }),
    option({ category: 'swing', quantity: 2, cashflow: [{ premium: 120, entry_date: '2026-03-03', exit_date: '2026-03-05' }] }),
    option({ category: 'core', kind: 'cashflow', entry_date: '2026-03-03', entry_price: 2.5 }),
    stock({ category: 'core', entry_date: '2026-02-20', quantity: 5, entry_price: 90 })
  ];
  const opts = { from: '2026-03-02', to: '2026-03-05', today: '2026-03-05', history };
  const total = C.summarize(trades, opts);
  const parts = ['core', 'swing'].map((c) => C.summarize(trades.filter((t) => t.category === c), opts));
  for (const k of ['investedNow', 'marketValueNow', 'realized', 'unrealized', 'income', 'pnl']) {
    close(parts[0][k] + parts[1][k], total[k], 1e-6);
  }
  assert.equal(total.income, 120);
  assert.equal(total.openCount + total.closedCount, 5);
  const noInc = C.summarize(trades, { ...opts, includeCashflow: false });
  assert.equal(noInc.income, 0);
  close(total.pnl - noInc.pnl, 120);
});

test('(6) cashflow-kind trades are negative: short premium profits when the option decays', () => {
  const t = option({ kind: 'cashflow', entry_price: 3, quantity: 1 });
  assert.equal(C.costBasis(t), -300);
  const history = { 'O:ABC260619C00010000': { '2026-03-02': 3, '2026-03-03': 2, '2026-03-04': 1 } };
  const opts = { from: '2026-03-02', to: '2026-03-04', today: '2026-03-04', history };
  const s = C.dailySeries([t], opts);
  assert.deepEqual(s.marketValue, [-300, -200, -100]);
  assert.deepEqual(s.buys, [-300, 0, 0]);
  assert.deepEqual(s.pnl, [0, 100, 200]);
  assert.deepEqual(s.invested, [-300, -300, -300]);
  const closed = C.summarize([{ ...t, exit_date: '2026-03-04', exit_price: 1 }], opts);
  assert.equal(closed.realized, 200);
  assert.equal(closed.winRate, 1);
  assert.equal(closed.avgTradePct, (200 / 300) * 100);
  const f = C.simulateFunding([{ ...t, exit_date: '2026-03-04', exit_price: 1 }], [], { today: '2026-03-04' });
  assert.equal(f.suggestions.length, 0); // premium received funds the buy-back
  assert.equal(f.recycled, 100);
  assert.equal(f.cashNow, 200);
});

test('(7) no timezone off-by-one: results are identical under America/New_York and UTC', () => {
  const script = `
    const C = require(${JSON.stringify(path.resolve(__dirname, '../../public/lib/capital.js'))});
    const t = { type: 'option', ticker: 'MU', expiration: '2026-11-25', strike: 820, option_type: 'C', quantity: 1, entry_price: 5, entry_date: '2026-11-23' };
    const s = C.dailySeries([t], { from: '2026-11-23', to: '2026-11-30', today: '2026-11-30' });
    console.log(JSON.stringify({
      k1: C.marketKey(t), k2: C.marketKey({ ...t, expiration: '11/25/2026' }),
      days: C.tradingDays('2026-11-23', '2026-11-30'), exit: C.effectiveExit(t, '2026-11-30'), dates: s.dates
    }));`;
  const run = (tz) => JSON.parse(execFileSync(process.execPath, ['-e', script], { env: { ...process.env, TZ: tz } }).toString());
  const ny = run('America/New_York');
  const utc = run('UTC');
  const tokyo = run('Asia/Tokyo');
  assert.deepEqual(ny, utc);
  assert.deepEqual(tokyo, utc);
  assert.equal(ny.k1, 'O:MU261125C00820000');
  assert.equal(ny.k2, ny.k1);
  assert.deepEqual(ny.days, ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30']);
  assert.equal(ny.exit.date, '2026-11-25');
  assert.deepEqual(C.tradingDays('2026-11-28', '2026-11-29'), []);
});

test('(8) xirr: -1000 then +1100 a year later ≈ 10%', () => {
  close(C.xirr([{ date: '2026-01-01', amount: -1000 }, { date: '2027-01-01', amount: 1100 }]), 0.1, 1e-6);
  assert.ok(C.xirr([{ date: '2026-01-01', amount: -1000 }, { date: '2026-07-01', amount: -1000 }, { date: '2027-01-01', amount: 2300 }]) > 0.1);
  assert.equal(C.xirr([{ date: '2026-01-01', amount: -1000 }]), null);
  assert.equal(C.xirr([{ date: '2026-01-01', amount: 1000 }, { date: '2027-01-01', amount: 1100 }]), null);
});

test('snapshots override market value; recordSnapshot upserts, sorts and caps', () => {
  const t = stock();
  const history = { X: { '2026-03-02': 100, '2026-03-03': 110 } };
  const snapshots = [{ date: '2026-03-03', total: 1234, byCategory: { core: 999 } }];
  const opts = { from: '2026-03-02', to: '2026-03-03', today: '2026-03-03', history, snapshots };
  assert.deepEqual(C.dailySeries([t], opts).marketValue, [1000, 1234]);
  assert.deepEqual(C.dailySeries([t], { ...opts, snapshotKey: 'core' }).marketValue, [1000, 999]);
  assert.deepEqual(C.dailySeries([t], { ...opts, snapshotKey: 'other' }).marketValue, [1000, 1100]);

  let snaps = C.recordSnapshot([], { date: '2026-03-03', total: 1 });
  snaps = C.recordSnapshot(snaps, { date: '2026-03-01', total: 2, byCategory: { a: 1 } });
  snaps = C.recordSnapshot(snaps, { date: '2026-03-03', total: 3 });
  assert.deepEqual(snaps.map((s) => [s.date, s.total]), [['2026-03-01', 2], ['2026-03-03', 3]]);
  let big = [];
  for (let i = 0; i < 2005; i++) big = C.recordSnapshot(big, { date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), total: i });
  assert.equal(big.length, 2000);
  assert.equal(big[big.length - 1].total, 2004);
});

test('livePrices override the last day and staleShare flags old quotes', () => {
  const t = stock();
  const history = { X: { '2026-03-02': 100 } };
  const s = C.dailySeries([t], { from: '2026-03-02', to: '2026-03-13', today: '2026-03-13', history, livePrices: { X: 130 } });
  assert.equal(s.marketValue[s.marketValue.length - 1], 1300);
  assert.equal(s.staleShare[s.staleShare.length - 1], 0);
  assert.equal(s.staleShare[3], 0);
  assert.equal(s.staleShare[s.staleShare.length - 2], 1);
  assert.equal(C.summarize([t], { from: '2026-03-02', to: '2026-03-13', today: '2026-03-13', history }).staleShare, 1);
});

test('summarize: annualised only after 30 days; winRate and avgTradePct on closed trades', () => {
  const trades = [
    stock({ ticker: 'W', entry_price: 10, quantity: 10, exit_date: '2026-03-10', exit_price: 12 }),
    stock({ ticker: 'L', entry_price: 10, quantity: 10, exit_date: '2026-03-10', exit_price: 9 })
  ];
  const short = C.summarize(trades, { from: '2026-03-02', to: '2026-03-12', today: '2026-03-12' });
  assert.equal(short.annualizedPct, null);
  assert.equal(short.winRate, 0.5);
  close(short.avgTradePct, 5);
  const long = C.summarize(trades, { from: '2026-03-02', to: '2026-05-12', today: '2026-05-12' });
  assert.ok(long.annualizedPct !== null);
});

test('benchmarkTwr aligns to trading days and carries forward', () => {
  const b = C.benchmarkTwr({ '2026-02-27': 100, '2026-03-02': 101, '2026-03-04': 103 }, '2026-03-02', '2026-03-05');
  assert.deepEqual(b.dates, ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05']);
  assert.deepEqual(b.index.map((v) => Math.round(v * 1000) / 1000), [1.01, 1.01, 1.03, 1.03]);
});

test('matchPlaidCash proposes only deposits/withdrawals not already in the ledger', () => {
  const rows = [
    { id: 'a', source: 'plaid', account: 'IRA', date: '2026-03-02', kind: 'deposit', amount: 500, description: 'ACH in' },
    { id: 'b', source: 'plaid', account: 'IRA', date: '2026-03-03', kind: 'withdrawal', amount: -100, description: 'ACH out' },
    { id: 'c', source: 'plaid', account: 'IRA', date: '2026-03-03', kind: 'dividend', amount: 5, description: 'div' },
    { id: 'd', source: 'plaid', account: 'IRA', date: '2026-03-04', kind: 'deposit', amount: 50, description: 'dup' }
  ];
  const out = C.matchPlaidCash(rows, [{ id: 'plaid:d', plaidId: 'd', date: '2026-03-04', amount: 50 }]);
  assert.deepEqual(out, [
    { id: 'plaid:a', plaidId: 'a', date: '2026-03-02', amount: 500, account: 'IRA', note: 'ACH in', source: 'plaid', confirmed: false },
    { id: 'plaid:b', plaidId: 'b', date: '2026-03-03', amount: -100, account: 'IRA', note: 'ACH out', source: 'plaid', confirmed: false }
  ]);
});

test('return on capital = pnl / average invested; sign follows pnl; avgInvested adds across disjoint sets', () => {
  const t = stock({ ticker: 'Y', quantity: 10, entry_price: 50, entry_date: '2026-01-05' });
  const opts = { from: '2026-02-02', to: '2026-02-03', today: '2026-02-03', history: { Y: { '2026-01-30': 80, '2026-02-02': 90, '2026-02-03': 100 } } };
  const s = C.summarize([t], opts);
  assert.equal(s.avgInvested, 500);
  close(s.returnOnCapitalPct, 40); // 200 / 500
  close(s.twrPct, 25);
  // early gain on a small base then a large loss: TWR positive, dollars negative
  const a = stock({ ticker: 'A', quantity: 1, entry_price: 10, entry_date: '2026-03-02' });
  const b = stock({ ticker: 'B', quantity: 100, entry_price: 100, entry_date: '2026-03-04' });
  const history = { A: { '2026-03-02': 10, '2026-03-03': 100, '2026-03-04': 100, '2026-03-05': 100 }, B: { '2026-03-04': 100, '2026-03-05': 60 } };
  const lossy = C.summarize([a, b], { from: '2026-03-02', to: '2026-03-05', today: '2026-03-05', history });
  assert.ok(lossy.pnl < 0 && lossy.twrPct > 0);
  assert.ok(lossy.returnOnCapitalPct < 0);
  assert.equal(C.summarize([], { from: '2026-03-02', to: '2026-03-04', today: '2026-03-04' }).returnOnCapitalPct, 0);
  // two sets invested on every day of the range
  const x = stock({ entry_date: '2026-02-20' });
  const z = stock({ ticker: 'Z', quantity: 5, entry_price: 20, entry_date: '2026-02-25' });
  const o = { from: '2026-03-02', to: '2026-03-05', today: '2026-03-05' };
  close(C.summarize([x], o).avgInvested + C.summarize([z], o).avgInvested, C.summarize([x, z], o).avgInvested);
});
