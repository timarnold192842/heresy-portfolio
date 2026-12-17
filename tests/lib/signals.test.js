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

// ---------- ground truth ----------
const GT_SAMPLE = '/Users/tarnold/Library/Application Support/Code/agentSessionData/74658303-35d6-48c4-ae73-3b0d5ca94968/attachments/4936d203-bfba-439b-a3ac-aa37ab9c79a3/Pasted text #1.txt';
const CATS = ['Asymmetric', 'Resource', 'Tactical Cashflow', 'Special Situations'];
const sig = (o) => Object.assign({ type: 'option', option_type: 'P', ticker: 'QQQ', expiration: '2026-12-31', strike: 560, key: 'QQQ|2026-12-31|560|P' }, o);
const gopt = (o) => Object.assign({ type: 'option', ticker: 'QQQ', expiration: '12/31/2026', strike: 560, option_type: 'P', quantity: 1, entry_price: 10, exit_date: null, exit_price: null, category: 'Asymmetric' }, o);
const stockSig = (o) => Object.assign({ type: 'stock', ticker: 'ABC', key: 'ABC' }, o);
const stock = (o) => Object.assign({ type: 'stock', ticker: 'ABC', quantity: 10, entry_price: 5, exit_date: null, exit_price: null, category: 'Asymmetric' }, o);
const gt = (sheet, trades, extra) => S.buildGroundTruthReport({ open: [], closed: [], ...sheet }, trades, { category: 'Asymmetric', today: TODAY, ...extra });
const statuses = (r) => r.rows.map((x) => x.status);

test('detectCategory picks the earliest whole-word match in the first 600 chars', () => {
  const head = 'Previous LessonComplete and Continue Asymmetric Alpha Alerts6% COMPLETEInfo  New Members Start Here (69:08)Portfolio  Table of Open and Closed TradesWeekly Portfolio Report  December 9 (13:26)  November 25 (28:16)';
  assert.equal(S.detectCategory(head, CATS), 'Asymmetric');
  assert.equal(S.detectCategory('x resource then asymmetric', CATS), 'Resource');
  assert.equal(S.detectCategory('Nothing relevant here. ' + ' '.repeat(600) + 'Asymmetric', CATS), null);
  assert.equal(S.detectCategory('Unresourceful', CATS), null);
});

test('ground truth: closed-then-reopened contract pairs lots to the right signals', () => {
  const closed = sig({ opened: '2026-11-05', closed: '2026-11-23', entry: 12, exit: 4.75, pct: -60 });
  const reopened = sig({ opened: '2026-11-25', entry: 9, target: 20 });
  const r = gt({ open: [reopened], closed: [closed] }, [
    gopt({ entry_date: '2026-11-20', entry_price: 13.25 }),
    gopt({ entry_date: '2026-11-26', entry_price: 9.5 })
  ]);
  assert.deepEqual(statuses(r).sort(), ['open_both', 'sheet_closed_app_open']);
  const exitRow = r.rows.find((x) => x.status === 'sheet_closed_app_open');
  assert.deepEqual(exitRow.idx, [0]);
  assert.equal(r.rows.find((x) => x.status === 'open_both').idx[0], 1);
  assert.equal(r.counts.discrepancies, 1);
  assert.equal(exitRow.label, "QQQ $560 Put · Dec 31 '26");
});

test('ground truth: same-day close and reopen prefers the nearest opened date', () => {
  const closed = sig({ ticker: 'AMZN', key: 'AMZN|2026-12-31|370|C', option_type: 'C', opened: '2026-10-01', closed: '2026-11-25', entry: 5, exit: 8 });
  const reopened = Object.assign({}, closed, { opened: '2026-11-25', closed: null, exit: null });
  const t = (o) => gopt(Object.assign({ ticker: 'AMZN', strike: 370, option_type: 'C' }, o));
  const r = gt({ open: [reopened], closed: [closed] }, [
    t({ entry_date: '2026-10-02', exit_date: '2026-11-25', exit_price: 8 }),
    t({ entry_date: '2026-11-25' })
  ]);
  assert.deepEqual(statuses(r).sort(), ['closed_both', 'open_both']);
});

test('ground truth: every status', () => {
  const open = (o) => sig(Object.assign({ opened: '2026-11-01', entry: 10 }, o));
  const k = (n, extra) => ({ ticker: 'T' + n, key: `T${n}|2027-06-18|${n}|C`, option_type: 'C', expiration: '2027-06-18', strike: n, ...extra });
  const tr = (n, o) => gopt(Object.assign({ ticker: 'T' + n, expiration: '06/18/2027', strike: n, option_type: 'C', entry_date: '2026-11-02' }, o));
  const parsed = {
    open: [open(k(1)), open(k(2)), open(k(3)), open(k(4)), open(k(5)), open(k(6))],
    closed: [
      open(k(7, { closed: '2026-11-20', exit: 12 })),
      open(k(8, { closed: '2026-11-20', exit: 12 })),
      open(k(9, { opened: '2024-01-05', closed: '2024-02-01' }))
    ]
  };
  const trades = [
    tr(1), // open_both
    tr(2, { exit_date: '2026-11-10', exit_price: 15 }), // sheet_open_app_closed
    tr(3), tr(3, { exit_date: '2026-11-10', exit_price: 15 }), // app_mixed
    tr(7), // sheet_closed_app_open
    tr(8, { exit_date: '2026-11-21', exit_price: 11 }), // closed_both
    tr(20), // app_only_open
    tr(21, { exit_date: '2026-11-21', exit_price: 1 }), // app_only_closed
    tr(5, { category: 'Resource' }) // other_category
  ];
  const r = gt(parsed, trades);
  const by = (st) => r.rows.filter((x) => x.status === st).map((x) => x.key);
  assert.deepEqual(by('open_both'), ['T1|2027-06-18|1|C']);
  assert.deepEqual(by('sheet_open_app_closed'), ['T2|2027-06-18|2|C']);
  assert.deepEqual(by('app_mixed'), ['T3|2027-06-18|3|C']);
  assert.match(r.rows.find((x) => x.status === 'app_mixed').note, /1 open and 1 closed/);
  assert.deepEqual(by('sheet_closed_app_open'), ['T7|2027-06-18|7|C']);
  assert.deepEqual(by('closed_both'), ['T8|2027-06-18|8|C']);
  assert.equal(by('app_only_open').length, 1);
  assert.equal(by('app_only_closed').length, 1);
  assert.deepEqual(by('sheet_only_open').sort(), ['T4|2027-06-18|4|C', 'T6|2027-06-18|6|C']);
  assert.equal(by('sheet_only_closed').length, 1);
  const oc = r.rows.find((x) => x.status === 'other_category');
  assert.equal(oc.otherCategory, 'Resource');
  assert.deepEqual(oc.idx, [8]);
  assert.equal(r.counts.discrepancies, 5);
  assert.deepEqual(
    { sheetOpen: r.counts.sheetOpen, sheetClosed: r.counts.sheetClosed, appOpen: r.counts.appOpen, appClosed: r.counts.appClosed, matchedOpen: r.counts.matchedOpen, matchedClosed: r.counts.matchedClosed, onlyOnSheetOpen: r.counts.onlyOnSheetOpen, onlyOnSheetClosed: r.counts.onlyOnSheetClosed, onlyInApp: r.counts.onlyInApp },
    { sheetOpen: 6, sheetClosed: 3, appOpen: 4, appClosed: 4, matchedOpen: 1, matchedClosed: 1, onlyOnSheetOpen: 2, onlyOnSheetClosed: 1, onlyInApp: 2 }
  );
  // discrepancies sort first, then open_both, sheet_only_open, closed_both, app_only_closed, sheet_only_closed
  const order = r.rows.map((x) => x.status);
  const rank = (s) => ['sheet_open_app_closed', 'sheet_closed_app_open', 'app_mixed', 'app_only_open', 'other_category'].includes(s) ? 0 : ['open_both', 'sheet_only_open', 'closed_both', 'app_only_closed', 'sheet_only_closed'].indexOf(s) + 1;
  for (let i = 1; i < order.length; i++) assert.ok(rank(order[i - 1]) <= rank(order[i]));
});

test('ground truth: entry verdicts honour the tolerance', () => {
  const s = (entry) => sig({ opened: '2026-11-01', entry });
  const mk = (price, extra) => gt({ open: [s(10)] }, [gopt({ entry_date: '2026-11-04', entry_price: price })], extra).rows[0].entry;
  assert.equal(mk(10.4).verdict, 'same');
  assert.equal(mk(11).verdict, 'worse');
  assert.equal(mk(9).verdict, 'better');
  assert.equal(mk(11, { entryTolerancePct: 10 }).verdict, 'same');
  assert.equal(mk(11).daysLate, 3);
  assert.ok(Math.abs(mk(11).diffPct - 10) < 1e-9);
});

test('ground truth: updates only for open/open; applying them clears the report', () => {
  const open = sig({ opened: '2026-11-01', entry: 10, target: 30, targetShare: 5 });
  const closedSig = sig({ ticker: 'ZZZ', key: 'ZZZ|2026-12-31|1|P', strike: 1, opened: '2026-11-01', closed: '2026-11-20', entry: 1, exit: 2, target: 9 });
  const trades = [
    gopt({ entry_date: '2026-11-02', loss_exit: 3 }),
    gopt({ ticker: 'ZZZ', strike: 1, entry_date: '2026-11-02' })
  ];
  const r = gt({ open: [open], closed: [closedSig] }, trades);
  const withUpdates = r.rows.filter((x) => x.updates.length);
  assert.equal(withUpdates.length, 1);
  assert.equal(r.counts.targetUpdates, 1);
  assert.deepEqual(Object.keys(withUpdates[0].updates[0].fields).sort(), ['profit_exit', 'signal_date', 'signal_entry', 'target_share_price']);
  assert.equal(S.applyGroundTruthUpdates(trades, r.rows.flatMap((x) => x.updates)), 1);
  assert.equal(trades[0].profit_exit, 30);
  assert.equal(trades[0].loss_exit, 3);
  assert.equal(trades[1].profit_exit, undefined);
  assert.equal(gt({ open: [open], closed: [closedSig] }, trades).counts.targetUpdates, 0);
});

test('ground truth: expired option without exit counts as closed', () => {
  const sg = sig({ expiration: '2024-12-20', key: 'QQQ|2024-12-20|560|P', opened: '2024-09-01', entry: 5 });
  const r = gt({ open: [sg] }, [gopt({ expiration: '12/20/2024', entry_date: '2024-09-02' })]);
  assert.equal(r.rows[0].status, 'sheet_open_app_closed');
  assert.equal(r.rows[0].app.expiredUnrecorded, true);
  assert.match(r.rows[0].note, /Expired/);
  assert.equal(r.counts.appClosed, 1);
  const closedSheet = gt({ closed: [Object.assign({}, sg, { closed: '2024-12-20', exit: 0 })] }, [gopt({ expiration: '12/20/2024', entry_date: '2024-09-02' })]);
  assert.equal(closedSheet.rows[0].status, 'closed_both');
});

test('ground truth: stocks, cashflow exclusion and labels', () => {
  const r = gt({ open: [stockSig({ opened: '2026-03-31', entry: 7 })] }, [
    stock({ entry_date: '2026-04-02', entry_price: 7 }),
    stock({ kind: 'cashflow', entry_date: '2026-04-02' })
  ]);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].label, 'ABC shares');
  assert.equal(r.rows[0].status, 'open_both');
  assert.equal(r.rows[0].entry.verdict, 'same');
});

test('ground truth: real sample sheet against a synthetic portfolio', { skip: !fs.existsSync(GT_SAMPLE) }, () => {
  const text = fs.readFileSync(GT_SAMPLE, 'utf8');
  assert.equal(S.detectCategory(text, CATS), 'Asymmetric');
  const parsed = S.parseSignalSheet(text);
  const mu = parsed.open.find((x) => x.ticker === 'MU');
  const trades = [
    gopt({ ticker: 'MU', expiration: mu.expiration, strike: mu.strike, option_type: 'C', entry_date: mu.opened, entry_price: mu.entry * 1.02 }),
    stock({ ticker: 'NOPE', entry_date: '2026-01-02' })
  ];
  const r = gt(parsed, trades);
  assert.equal(r.counts.sheetOpen, parsed.open.length);
  assert.equal(r.counts.sheetClosed, parsed.closed.length);
  assert.equal(r.counts.matchedOpen, 1);
  assert.equal(r.counts.onlyInApp, 1);
  assert.equal(r.counts.onlyOnSheetOpen, parsed.open.length - 1);
  assert.equal(r.rows.length, parsed.open.length + parsed.closed.length + 1);
  assert.equal(r.rows.find((x) => x.status === 'open_both').entry.verdict, 'same');
});

test('ground truth: app-only trade that is on another category sheet is flagged', () => {
  const t = gopt({ ticker: 'ZZ', expiration: '06/18/2027', strike: 5, option_type: 'C', entry_date: '2026-11-02' });
  const other = { open: [sig({ ticker: 'ZZ', key: 'ZZ|2027-06-18|5|C', option_type: 'C', expiration: '2027-06-18', strike: 5, opened: '2026-11-01', entry: 10 })], closed: [] };
  const r = gt({}, [t], { otherSheets: { Resource: other } });
  assert.equal(r.rows[0].status, 'app_other_sheet');
  assert.equal(r.rows[0].sheetCategory, 'Resource');
  assert.equal(r.counts.discrepancies, 1);
});

test('ground truth: ticker punctuation does not block a match', () => {
  const s = sig({ ticker: 'BRK.B', key: 'BRK.B|2027-06-18|5|C', option_type: 'C', expiration: '2027-06-18', strike: 5, opened: '2026-11-01', entry: 10 });
  const t = gopt({ ticker: 'BRKB', expiration: '06/18/2027', strike: 5, option_type: 'C', entry_date: '2026-11-02' });
  assert.equal(gt({ open: [s] }, [t]).rows[0].status, 'open_both');
});

test('parser: layout with Current Price before Gain/Loss and Expiration before Strike', () => {
  const text = [
    'Table of Open and Closed Trades', 'Open Positions', 'Updated Dec 16, 2026 at 10:03 PM EST · prices may be delayed',
    'Date Opened▲\tTicker▲\tExpiration Date▲\tStrike▲\tC/P/S▲\tEntry Price▲\tTarget Exit▲\tCurrent Price▲\tCurrent Gain/Loss▲\tTarget Share Price▲\tToday\'s Share Price▲\tNotes▲\tStock Name▲\tOption Symbol▲',
    'Dec 16, 2026', 'NEW', 'TLN\t21 May 2027\t$450\tCall\t$30.00\t$150.00\t$31.00\t3.3 %\t$600.00\t$375.30\tView\tTalen Energy Corp\tTLN270521C00450000',
    'Dec 3, 2026\tRAL\t21 May 2027\t$75\tCall\t$12.25\t$50.00\t$9.30\t-24.1 %\t$125.00\t$72.65\t–\tRalliant Corp\tRAL270521C00075000',
    'Closed Trades', 'Average Trade Performance: -9.1 %', '2 closed trades',
    'Date Closed▲\tDate Opened▲\tTicker▲\tExpiration Date▲\tStrike▲\tC/P/S▲\tEntry Price▲\tExit Price▲\tPercent Gain/Loss▲\tnotes▲',
    'Nov 25, 2026\tNov 20, 2026\tXLB\t19 Mar 2027\t$45\tPut\t$1.10\t$0.70\t-36.4 %\tView',
    'Nov 4, 2026\tNov 21, 2025\tCMDB\t–\t–\tShares\t$15.00\t$18.50\t23.3 %\t–'
  ].join('\n');
  const r = S.parseSignalSheet(text);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.open.length, 2);
  assert.equal(r.open[0].signalPrice, 31);
  assert.equal(r.open[0].pct, 3.3);
  assert.equal(r.open[0].isNew, true);
  assert.equal(r.closed.length, 2);
  assert.equal(r.closed[0].key, 'XLB|2027-03-19|45|P');
  assert.equal(r.closed[1].type, 'stock');
});

test('parser: Tactical Cashflow layout (Long or Short, short legs)', () => {
  const text = `## Open Positions
Updated Dec 16, 2026 at 10:05 PM EST · prices may be delayed

Date Opened▲ | Ticker▲ | Expiration Date▲ | Strike▲ | Call or Put▲ | Long or Short▲ | Entry Price▲ | Short Leg Target▲ | Current Price▲ | Current Gain/Loss▲ | Current Share Price▲ | Intrinsic Value▲ | Days to Expiry▲ | Notes▲ | Name▲ | Option Symbol▲

Nov 13, 2026 | [KO](https://finance.yahoo.com/quote/KO290119C00080000/) | 19 Jan 2029 | $80 | Call | Long | $26.00 | – | $21.20 | -18.5 % | $93.14 | $13.14 | 765 | – | Coca-Cola Co | KO290119C00080000

Dec 10, 2026NEW | [NKE](https://finance.yahoo.com/quote/NKE261218P00032000/) | 18 Dec 2026Expiring Soon | $32 | Put | Short | $0.64 | $0.32 | $0.62 | 3.1 % | $33.59 | $0.00 | 2 | – | Nike Inc | NKE261218P00032000

## Closed Trades
Average Trade Performance: **-5.6 %**2 closed trades

Date Closed▲ | Date Opened▲ | Ticker▲ | Expiration Date▲ | Strike▲ | Call or Put▲ | Long or Short▲ | Entry Price▲ | Exit Price▲ | Percent Gain/Loss▲ | Name▲ | Current Share Price▲

Dec 14, 2026NEW | Dec 10, 2026 | [ABBV](https://finance.yahoo.com/quote/ABBV/) | 18 Dec 2026 | $300 | Call | Short | $1.90 | $0.95 | 50.0 % | AbbVie Common Stock | $284.50

Nov 6, 2026 | Aug 3, 2026 | [XOM](https://finance.yahoo.com/quote/XOM/) | 21 Jan 2028 | $125 | Call | Long | $38.00 | $47.00 | 23.7 % | Exxonmobil Holdings Corp | $146.90
`;
  const r = S.parseSignalSheet(text);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.open.length, 2);
  assert.equal(r.open[1].side, 'short');
  assert.equal(r.open[1].isNew, true);
  assert.equal(r.open[0].signalPrice, 21.2);
  assert.equal(r.closed.length, 2);
  assert.equal(r.closed[1].key, 'XOM|2028-01-21|125|C');
  assert.equal(r.closed[1].exit, 47);
  const rep = gt(r, []);
  assert.equal(rep.counts.shortLegsSkipped, 2);
  assert.equal(rep.counts.sheetOpen, 1);
});

test('parser: Special Situations layout (stocks, no symbol, no trailing notes)', () => {
  const text = `Date Opened▲ | Ticker▲ | Expiration Date▲ | Strike▲ | C/P/S▲ | Long or Short▲ | Entry Price▲ | Target Exit▲ | Current Price▲ | Current Gain/Loss▲ | Target Share Price▲ | Today's Share Price▲ | NOTES▲ | Stock Name▲ | Option Symbol▲

Nov 19, 2026 | [ANT](https://finance.yahoo.com/quote/ANT/) | – | – | Shares | Long | $100.00 | $500.00 | $131.40 | 31.4 % | $500.00 | $131.40 | View | Anthropic, PBC | –

## Closed Trades
Average Trade Performance: **-20.5 %**2 closed trades

Date Closed▲ | Date Opened▲ | Ticker▲ | Expiration Date▲ | Strike▲ | C/P/S▲ | Long or Short▲ | Entry Price▲ | Exit Price▲ | Percent Gain/Loss▲ | Notes▲

Dec 3, 2026 | Jun 3, 2026 | [VSXY](https://finance.yahoo.com/quote/VSXY/) | 21 Jan 2028 | $40 | Call | Long | $43.01 | $38.50 | -10.5 % | –

Aug 20, 2026 | Aug 3, 2026 | [MSTR](https://finance.yahoo.com/quote/MSTR/) | 18 Dec 2026 | $50 | Put | Long | $2.60 | $1.04 | -60.0 %
`;
  const r = S.parseSignalSheet(text);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.open[0].type, 'stock');
  assert.equal(r.open[0].targetShare, 500);
  assert.equal(r.closed.length, 2);
  assert.equal(r.closed[1].ticker, 'MSTR');
});

test('ground truth: same strike and type with a different expiration is flagged as a possible wrong expiration', () => {
  const sg = sig({ ticker: 'BAC', key: 'BAC|2028-01-21|45|C', option_type: 'C', expiration: '2028-01-21', strike: 45, opened: '2026-08-07', entry: 21, closed: '2026-09-15', exit: 17.9 });
  const t = gopt({ ticker: 'BAC', expiration: '09/25/2026', strike: 45, option_type: 'C', entry_date: '2026-08-21', exit_date: '2026-08-27', exit_price: 16.5 });
  const r = gt({ closed: [sg] }, [t]);
  const row = r.rows.find((x) => x.status === 'app_wrong_expiry');
  assert.ok(row);
  assert.equal(row.sheetExpiration, '2028-01-21');
  assert.equal(r.counts.discrepancies, 1);
});
