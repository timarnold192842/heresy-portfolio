'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const S = require('../../public/lib/signals.js');

const SAMPLE_PATH = '/Users/tarnold/Library/Application Support/Code/agentSessionData/74658303-35d6-48c4-ae73-3b0d5ca94968/attachments/6d509f95-0e53-4e7b-b343-bcbb7165e894/Pasted text #1.txt';

const OPEN_HDR = 'Table of Open and Closed TradesTableCardsShow filtersOpen PositionsAverage Trade Performance: -10.1 %Updated Dec 16, 2026 at 5:59 PM EST · prices may be delayedDate Opened▲Ticker▲Expiration Date▲Strike▲C/P/S▲Entry Price▲Target Exit▲Current Gain/Loss▲Current Price▲Target Share Price▲Today\'s Share Price▲Notes▲Stock Name▲Option Symbol▲';
const CLOSED_HDR = 'Closed TradesAverage Trade Performance: 26.9 %6 closed tradesDate Closed▲Date Opened▲Ticker▲Strike▲C/P/S▲Entry Price▲Exit Price▲Percent Gain/Loss▲Expiration Date▲Notes▲';
const EXCERPT = OPEN_HDR +
  'Dec 11, 2026NEWLAES17 Jun 2027$7Call$0.15$3.00-26.7 %$0.11$10.00$3.00ViewSealsq CorpLAES270617C00007000' +
  'Nov 25, 2026MU17 Dec 2027$820Call$105.00$1,200.0095.0 %$204.78$2,020.00$801.79ViewMicron Technology IncMU271217C00820000' +
  'Nov 24, 2026PLNT21 May 2027$25Put$0.20$3.00125.0 %$0.45$22.00$50.85ViewPlanet Fitness IncPLNT270521P00025000' +
  'Aug 25, 2026SOXX17 Dec 2027$180Call$15.00$100.00-11.0 %$13.35$280.00$136.84–iShares Semiconductor ETFSOXX271217C00180000' +
  'Mar 31, 2026FMCC––Shares$7.00$50.00-49.9 %$3.51$50.00$3.51–Federal Home Loan Mortgage CorpFMCC991230Shares00000000' +
  CLOSED_HDR +
  'Nov 25, 2026Mar 31, 2026FNMA–Shares$8.00$4.15-48.1 %––' +
  'Nov 25, 2026May 1, 2026ZM$140Call$20.00$5.25-73.8 %21 Jan 2028View' +
  'Apr 17, 2026Nov 15, 2025BRK.B$600Call$3.00$0.00-100.0 %17 Apr 2026–' +
  'Jul 16, 2025Apr 17, 2025$VIX$30Call$4.00$0.00-100.0 %16 Jul 2025–' +
  'Jun 1, 2026May 20, 2026SPY$500Put$0.45$0.90100.0 %15 Jan 2027–' +
  'Jun 2, 2026May 21, 2026ABC–Shares$10.00$12.00+20.0 %––';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MON[m - 1]} ${d}, ${y}`; };
const expDate = (iso) => { if (!iso) return '–'; const [y, m, d] = iso.split('-').map(Number); return `${d} ${MON[m - 1]} ${y}`; };
const usd = (n) => (n == null ? '–' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pctStr = (n) => (n == null ? '–' : `${n.toFixed(1)} %`);
const strikeStr = (s) => (s.strike == null ? '–' : `$${s.strike}`);
const cpStr = (s) => (s.type === 'stock' ? 'Shares' : s.option_type === 'C' ? 'Call' : 'Put');
function occ(s) {
  if (s.type === 'stock') return `${s.ticker}991230Shares00000000`;
  const [y, m, d] = s.expiration.split('-');
  return `${s.ticker}${y.slice(2)}${m}${d}${s.option_type}${String(Math.round(s.strike * 1000)).padStart(8, '0')}`;
}

// Render parsed rows the way a browser copies a table: tabs between cells, newlines between rows.
function toTabbed(parsed) {
  const rows = [OPEN_HDR.replace(/▲(?=[A-Z])/g, '▲\t'), ...parsed.open.map((s) => [
    longDate(s.opened), s.isNew ? 'NEW' : null, s.ticker, expDate(s.expiration), strikeStr(s), cpStr(s), usd(s.entry), usd(s.target), pctStr(s.pct),
    usd(s.signalPrice), usd(s.targetShare), usd(s.sharePrice), s.hasNotes ? 'View' : '–', s.name, occ(s)
  ].filter((c) => c !== null).join('\t'))];
  rows.push('Closed Trades\nAverage Trade Performance: 26.9 %\n120 closed trades');
  rows.push('Date Closed▲\tDate Opened▲\tTicker▲\tStrike▲\tC/P/S▲\tEntry Price▲\tExit Price▲\tPercent Gain/Loss▲\tExpiration Date▲\tNotes▲');
  for (const s of parsed.closed) {
    rows.push([longDate(s.closed), longDate(s.opened), s.ticker, strikeStr(s), cpStr(s), usd(s.entry), usd(s.exit), pctStr(s.pct), expDate(s.expiration), s.hasNotes ? 'View' : '–'].join('\t'));
  }
  return rows.join('\n');
}

const find = (arr, key) => arr.find((s) => s.key === key);

test('excerpt parses open and closed rows with field-level accuracy', () => {
  const r = S.parseSignalSheet(EXCERPT);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.open.length, 5);
  assert.equal(r.closed.length, 6);
  assert.equal(r.updatedText, 'Updated Dec 16, 2026 at 5:59 PM EST');

  const laes = find(r.open, 'LAES|2027-06-17|7|C');
  assert.deepEqual(laes, {
    key: 'LAES|2027-06-17|7|C', ticker: 'LAES', type: 'option', expiration: '2027-06-17', strike: 7, option_type: 'C', opened: '2026-12-11',
    entry: 0.15, target: 3, targetShare: 10, signalPrice: 0.11, sharePrice: 3, isNew: true, name: 'Sealsq Corp', status: 'open', closed: null,
    exit: null, pct: -26.7, hasNotes: true
  });
  const mu = find(r.open, 'MU|2027-12-17|820|C');
  assert.equal(mu.entry, 105); assert.equal(mu.target, 1200); assert.equal(mu.pct, 95); assert.equal(mu.signalPrice, 204.78);
  assert.equal(mu.targetShare, 2020); assert.equal(mu.sharePrice, 801.79); assert.equal(mu.isNew, false);
  assert.equal(find(r.open, 'SOXX|2027-12-17|180|C').hasNotes, false);

  const put = find(r.open, 'PLNT|2027-05-21|25|P');
  assert.equal(put.option_type, 'P'); assert.equal(put.entry, 0.2);

  const fmcc = find(r.open, 'FMCC');
  assert.equal(fmcc.type, 'stock'); assert.equal(fmcc.expiration, null); assert.equal(fmcc.strike, null); assert.equal(fmcc.option_type, null);
  assert.equal(fmcc.entry, 7); assert.equal(fmcc.target, 50); assert.equal(fmcc.name, 'Federal Home Loan Mortgage Corp'); assert.equal(fmcc.opened, '2026-03-31');

  const fnma = find(r.closed, 'FNMA');
  assert.equal(fnma.status, 'closed'); assert.equal(fnma.closed, '2026-11-25'); assert.equal(fnma.opened, '2026-03-31'); assert.equal(fnma.exit, 4.15); assert.equal(fnma.pct, -48.1);
  const brk = find(r.closed, 'BRK.B|2026-04-17|600|C');
  assert.equal(brk.ticker, 'BRK.B'); assert.equal(brk.exit, 0); assert.equal(brk.hasNotes, false);
  const vix = find(r.closed, 'VIX|2025-07-16|30|C');
  assert.equal(vix.ticker, 'VIX');
  assert.equal(find(r.closed, 'SPY|2027-01-15|500|P').exit, 0.9);
  assert.equal(find(r.closed, 'ABC').pct, 20);
});

test('tab/newline-separated copy parses identically to the collapsed text (excerpt)', () => {
  const a = S.parseSignalSheet(EXCERPT);
  const b = S.parseSignalSheet(toTabbed(a));
  assert.deepEqual(b.open, a.open);
  assert.deepEqual(b.closed, a.closed);
  assert.equal(b.updatedText, a.updatedText);
});

test('real pasted sample: 15 open / 120 closed, and tab variant is identical', (t) => {
  if (!fs.existsSync(SAMPLE_PATH)) return t.skip(`sample file not found at ${SAMPLE_PATH}`);
  const text = fs.readFileSync(SAMPLE_PATH, 'utf8');
  const r = S.parseSignalSheet(text);
  assert.equal(r.open.length, 15);
  assert.equal(r.closed.length, 120);
  assert.deepEqual(r.warnings, []);
  const mu = find(r.open, 'MU|2027-12-17|820|C');
  assert.equal(mu.entry, 105); assert.equal(mu.name, 'Micron Technology Inc');
  assert.equal(find(r.open, 'FMCC').type, 'stock');
  assert.equal(find(r.open, 'SPY|2027-01-15|810|C').name, 'State Street SPDR S&P 500 ETF Trust');
  assert.ok(r.closed.some((s) => s.ticker === 'BRK.B') && r.closed.some((s) => s.ticker === 'VIX'));
  const b = S.parseSignalSheet(toTabbed(r));
  assert.equal(b.open.length, 15);
  assert.equal(b.closed.length, 120);
  assert.deepEqual(b.open, r.open);
  assert.deepEqual(b.closed, r.closed);
});

test('garbage input yields warnings, not exceptions', () => {
  assert.equal(S.parseSignalSheet('').open.length, 0);
  assert.ok(S.parseSignalSheet('hello').warnings.length > 0);
});

test('normalizeDate and identityKey handle both expiration formats', () => {
  assert.equal(S.normalizeDate('12/17/2027'), '2027-12-17');
  assert.equal(S.normalizeDate('2027-12-17'), '2027-12-17');
  assert.equal(S.normalizeDate('Dec 11, 2026'), '2026-12-11');
  assert.equal(S.normalizeDate('17 Jun 2027'), '2027-06-17');
  assert.equal(S.normalizeDate('nope'), null);
  const a = S.identityKey({ type: 'option', ticker: 'mu', expiration: '12/17/2027', strike: '820', option_type: 'C' });
  const b = S.identityKey({ type: 'option', ticker: 'MU', expiration: '2027-12-17', strike: 820, option_type: 'C' });
  assert.equal(a, 'MU|2027-12-17|820|C');
  assert.equal(a, b);
  assert.equal(S.identityKey({ type: 'stock', ticker: '$VIX' }), 'VIX');
});

const TODAY = '2026-12-16';
const opt = (o) => Object.assign({ type: 'option', ticker: 'MU', expiration: '12/17/2027', strike: 820, option_type: 'C', quantity: 1, entry_price: 100, entry_date: '2026-11-27', exit_date: null }, o);

test('reconcile: held with slippage, daysLate and updates; notHeld; exitSignals; unmatchedOpen', () => {
  const sheet = S.parseSignalSheet(EXCERPT);
  const trades = [
    opt({ entry_price: 110, quantity: 2, profit_exit: 500 }),            // 0: MU held, paid more, wrong target
    opt({ entry_price: 100, quantity: 2, profit_exit: 1200, target_share_price: 2020, signal_entry: 105, signal_date: '2026-11-25', entry_date: '2026-12-01' }), // 1: MU, already in sync
    opt({ ticker: 'ZM', expiration: '2028-01-21', strike: 140, entry_date: '2026-05-01' }),              // 2: closed on sheet 11/25
    opt({ ticker: 'ZM', expiration: '2028-01-21', strike: 140, entry_date: '2026-12-01' }),              // 3: entered after the close -> no exit signal
    { type: 'stock', ticker: 'XYZ', quantity: 10, entry_price: 5, entry_date: '2026-10-01', exit_date: null }, // 4: unmatched
    opt({ ticker: 'OLD', expiration: '2026-01-15', strike: 10 }),         // 5: expired -> not open
    opt({ ticker: 'CF', kind: 'cashflow' }),                              // 6: cashflow ignored
    opt({ ticker: 'PLNT', expiration: '2027-05-21', strike: 25, option_type: 'P', exit_date: '2026-12-10' }) // 7: closed trade -> not held
  ];
  const r = S.reconcile(sheet, trades, TODAY);
  const mu = r.held.find((h) => h.signal.ticker === 'MU');
  assert.deepEqual(mu.idx, [0, 1]);
  assert.equal(mu.qty, 4);
  assert.equal(mu.avgEntry, 105);
  assert.equal(mu.slippagePct, 0);
  assert.equal(mu.daysLate, 2);
  assert.deepEqual(mu.updates, [{ idx: 0, fields: { profit_exit: 1200, target_share_price: 2020, signal_entry: 105, signal_date: '2026-11-25' } }]);

  const noSlip = S.reconcile(sheet, [opt({ entry_price: 115.5 })], TODAY).held[0];
  assert.ok(Math.abs(noSlip.slippagePct - 10) < 1e-9);

  assert.deepEqual(r.notHeld.map((s) => s.ticker).sort(), ['FMCC', 'LAES', 'PLNT', 'SOXX']);
  assert.equal(r.exitSignals.length, 1);
  assert.equal(r.exitSignals[0].signal.ticker, 'ZM');
  assert.deepEqual(r.exitSignals[0].idx, [2]);
  assert.deepEqual(r.unmatchedOpen.map((u) => u.idx), [2, 3, 4]);
});

test('applySignalUpdates mutates trades and returns the number changed', () => {
  const sheet = S.parseSignalSheet(EXCERPT);
  const trades = [opt({ profit_exit: 500 })];
  const { held } = S.reconcile(sheet, trades, TODAY);
  const updates = held[0].updates;
  assert.equal(S.applySignalUpdates(trades, updates), 1);
  assert.equal(trades[0].profit_exit, 1200);
  assert.equal(trades[0].signal_date, '2026-11-25');
  assert.equal(S.applySignalUpdates(trades, updates), 0);
  assert.deepEqual(S.reconcile(sheet, trades, TODAY).held[0].updates, []);
});

test('evaluateAlerts emits every alert kind, action first', () => {
  const trades = [
    opt({ profit_exit: 200 }),                                                    // 0 target_hit
    opt({ ticker: 'AMZN', expiration: '2028-12-15', strike: 370, profit_exit: 30 }), // 1 target_near
    opt({ ticker: 'IREN', expiration: '2028-09-15', strike: 140, profit_exit: 860, loss_exit: 1 }), // 2 stop_hit
    opt({ ticker: 'IREN', expiration: '2029-01-19', strike: 40, profit_exit: 60, target_share_price: 100 }), // 3 share_target_hit (call)
    opt({ ticker: 'QQQ', expiration: '2026-12-31', strike: 560, option_type: 'P', profit_exit: 40, target_share_price: 520 }), // 4 put share target + expiring(15d, warn)
    opt({ ticker: 'SPY', expiration: '2026-12-20', strike: 700, profit_exit: 10 }), // 5 expiring ≤5d action
    opt({ ticker: 'OLD', expiration: '2026-01-15', strike: 10, profit_exit: 5 }),   // 6 expired_unrecorded
    opt({ ticker: 'ZM', expiration: '2028-01-21', strike: 140, entry_date: '2026-05-01', profit_exit: 50 }), // 7 signal_closed
    { type: 'stock', ticker: 'FMCC', quantity: 10, entry_price: 7, entry_date: '2026-03-31', exit_date: null }, // 8 no_target
    opt({ ticker: 'DONE', exit_date: '2026-12-01', profit_exit: 1 }),              // 9 closed -> nothing
    opt({ ticker: 'CF', kind: 'cashflow' })                                        // 10 ignored
  ];
  const quotes = {
    'MU|2027-12-17|820|C': { price: 204.78, underlying: 800 },
    'AMZN|2028-12-15|370|C': { price: 25, underlying: 250 },
    'IREN|2028-09-15|140|C': { price: 0.8, underlying: 12 },
    'IREN|2029-01-19|40|C': { price: 3, underlying: 101 },
    'QQQ|2026-12-31|560|P': { price: 5, underlying: 510 },
    'SPY|2026-12-20|700|C': { price: 1, underlying: 600 },
    DONE: { price: 999 }
  };
  const sheet = S.parseSignalSheet(EXCERPT);
  const rec = S.reconcile(sheet, trades, TODAY);
  const alerts = S.evaluateAlerts(trades, quotes, { today: TODAY, exitSignals: rec.exitSignals, notHeld: rec.notHeld });
  const has = (idx, kind) => alerts.find((a) => a.idx === idx && a.kind === kind);

  assert.equal(has(0, 'target_hit').level, 'action');
  assert.equal(has(0, 'target_hit').message, 'MU Dec 17 2027 820C is at $204.78 — target $200.00 reached');
  assert.equal(has(1, 'target_near').level, 'warn');
  assert.ok(!has(1, 'target_hit'));
  assert.equal(has(2, 'stop_hit').level, 'action');
  assert.equal(has(3, 'share_target_hit').level, 'action');
  assert.equal(has(4, 'share_target_hit').level, 'action');
  assert.equal(has(4, 'expiring').level, 'warn');
  assert.equal(has(5, 'expiring').level, 'action');
  assert.equal(has(6, 'expired_unrecorded').level, 'warn');
  assert.equal(has(7, 'signal_closed').level, 'action');
  assert.equal(has(8, 'no_target').level, 'info');
  assert.ok(!alerts.some((a) => a.idx === 9 || a.idx === 10));
  assert.ok(!has(0, 'share_target_hit'));
  const news = alerts.filter((a) => a.kind === 'new_signal');
  assert.equal(news.length, rec.notHeld.length);
  assert.ok(news.every((a) => a.idx === -1 && a.level === 'info'));
  const rank = { action: 0, warn: 1, info: 2 };
  for (let i = 1; i < alerts.length; i++) assert.ok(rank[alerts[i - 1].level] <= rank[alerts[i].level]);
});
