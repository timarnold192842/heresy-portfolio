(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HeresyCapital = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const EPS = 0.01; // minimum denominator ($) for a daily return
  const STALE_DAYS = 5;
  const MAX_SNAPSHOTS = 2000;

  // ---------- date helpers (UTC / string only) ----------
  const dayNum = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Math.round(Date.UTC(y, m - 1, d) / 86400000);
  };
  const isoOf = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
  const isWeekday = (n) => { const w = (((n + 4) % 7) + 7) % 7; return w !== 0 && w !== 6; };
  const pad2 = (n) => String(n).padStart(2, '0');
  const weekdaysBefore = (n) => { const m = n + 3; return Math.floor(m / 7) * 5 + Math.min(((m % 7) + 7) % 7, 5); };
  const weekdaysBetween = (a, b) => weekdaysBefore(dayNum(b) + 1) - weekdaysBefore(dayNum(a) + 1);
  const daysBetween = (a, b) => dayNum(b) - dayNum(a);
  const nz = (v) => v + 0; // avoid -0

  // Normalise 'MM/DD/YYYY' or 'YYYY-MM-DD' to ISO (null if unrecognised).
  function toISO(s) {
    if (s == null) return null;
    s = String(s).trim();
    let m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return `${m[1]}-${m[2]}-${m[3]}`;
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) return `${m[3]}-${pad2(m[1])}-${pad2(m[2])}`;
    return null;
  }

  // ISO weekdays from `from` to `to`, inclusive.
  function tradingDays(from, to) {
    const out = [];
    if (!from || !to) return out;
    for (let n = dayNum(from), end = dayNum(to); n <= end; n++) if (isWeekday(n)) out.push(isoOf(n));
    return out;
  }
  const prevWeekday = (iso) => { let n = dayNum(iso) - 1; while (!isWeekday(n)) n--; return isoOf(n); };
  const lastWeekdayOnOrBefore = (iso) => { let n = dayNum(iso); while (!isWeekday(n)) n--; return isoOf(n); };

  // ---------- trade primitives ----------
  const isOption = (t) => t.type === 'option';
  // Contract multiplier: 100 for options, 1 for stock.
  const mult = (t) => (isOption(t) ? 100 : 1);
  // True for short-premium trades whose cost/value are negated.
  const isCashflowKind = (t) => !!t && t.kind === 'cashflow';
  const sign = (t) => (isCashflowKind(t) ? -1 : 1);
  const qtyOf = (t) => Number(t.quantity) || 0;
  const valueAt = (t, price) => nz(sign(t) * (Number(price) || 0) * qtyOf(t) * mult(t));

  // Dollars paid at entry (negative for cashflow-kind).
  const costBasis = (t) => valueAt(t, t.entry_price);
  // Dollars received at the recorded exit (negative for cashflow-kind); 0 if none recorded.
  const exitValue = (t) => valueAt(t, t.exit_price);

  // Polygon market-data key: stock → TICKER, option → O:TICKERYYMMDD{C|P}{strike*1000 padded to 8}.
  function marketKey(t) {
    const ticker = String(t.ticker || '').trim().toUpperCase();
    if (!isOption(t)) return ticker;
    const iso = toISO(t.expiration) || '';
    const yymmdd = iso ? iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10) : '000000';
    return `O:${ticker}${yymmdd}${String(t.option_type || 'C').toUpperCase()}${String(Math.round(Number(t.strike) * 1000)).padStart(8, '0')}`;
  }

  // True when an option's expiration is before `today`.
  function isExpired(t, today) {
    if (!isOption(t)) return false;
    const e = toISO(t.expiration);
    return !!e && e < today;
  }
  // True when the trade has no exit date and is not an expired option.
  const isOpen = (t, today) => !t.exit_date && !isExpired(t, today);

  // Recorded exit, or an assumed worthless expiry for an expired option without one; null while open.
  function effectiveExit(t, today) {
    if (t.exit_date) return { date: toISO(t.exit_date), price: Number(t.exit_price) || 0, assumed: false };
    if (isExpired(t, today)) return { date: toISO(t.expiration), price: 0, assumed: true };
    return null;
  }

  // Expired options with no recorded exit: [{idx, trade}].
  function expiredUnrecorded(trades, today) {
    const out = [];
    (trades || []).forEach((trade, idx) => { if (trade && !trade.exit_date && isExpired(trade, today)) out.push({ idx, trade }); });
    return out;
  }

  // ---------- pricing ----------
  const sortedCache = new WeakMap();
  function sortedDates(series) {
    let c = sortedCache.get(series);
    if (!c) {
      c = Object.keys(series).sort();
      sortedCache.set(series, c);
    }
    return c;
  }
  function priceInfo(t, date, history) {
    const series = history && history[marketKey(t)];
    if (series) {
      const ds = sortedDates(series);
      let lo = 0, hi = ds.length - 1, found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (ds[mid] <= date) { found = mid; lo = mid + 1; } else hi = mid - 1;
      }
      if (found >= 0 && series[ds[found]] != null) {
        return { price: Number(series[ds[found]]), source: ds[found] === date ? 'quote' : 'carried', refDate: ds[found] };
      }
    }
    return { price: Number(t.entry_price) || 0, source: 'entry', refDate: toISO(t.entry_date) || date };
  }
  // Last known price on or before `date` from history; before the first quote falls back to entry_price.
  function priceOn(t, date, history) {
    const p = priceInfo(t, date, history);
    return { price: p.price, source: p.source };
  }

  // ---------- core engine ----------
  function lowerBound(arr, v) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] < v) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  function snapshotValue(snap, key) {
    if (!snap) return null;
    const v = !key || key === 'total' ? snap.total : snap.byCategory && snap.byCategory[key];
    return v == null || !Number.isFinite(Number(v)) ? null : Number(v);
  }

  function empty() {
    return { dates: [], marketValue: [], buys: [], sells: [], income: [], invested: [], realized: [], unrealized: [], pnl: [], twrIndex: [], staleShare: [] };
  }

  function compute(trades, opts) {
    const o = opts || {};
    const today = o.today;
    const list = (trades || []).filter((t) => t && toISO(t.entry_date));
    let from = o.from || list.map((t) => toISO(t.entry_date)).sort()[0];
    let to = o.to || today;
    if (today && to > today) to = today;
    const res = { series: empty(), recs: [], N: 0, from, to };
    if (!from || !to || to < from) return res;
    const td = tradingDays(from, to);
    if (!td.length) return res;
    const ds = [prevWeekday(from), ...td];
    const N = td.length;
    res.N = N;
    const dayIdx = (iso) => lowerBound(ds, iso) >= ds.length ? Infinity : lowerBound(ds, iso);
    const includeCashflow = o.includeCashflow !== false;
    const history = o.history || {};
    const live = o.livePrices || {};
    const liveDay = o.to === undefined || o.to >= today ? lastWeekdayOnOrBefore(today) : null;

    const MV = new Array(N + 1).fill(0);
    const stale = new Array(N + 1).fill(0);
    const absMV = new Array(N + 1).fill(0);
    const buys = new Array(N + 1).fill(0);
    const sells = new Array(N + 1).fill(0);
    const income = new Array(N + 1).fill(0);
    const invested = new Array(N + 1).fill(0);
    const realizedDelta = new Array(N + 1).fill(0);

    const recs = [];
    for (const t of list) {
      const entryIdx = dayIdx(toISO(t.entry_date));
      if (entryIdx === Infinity) continue;
      const ex = effectiveExit(t, today);
      let exitIdx = ex ? dayIdx(ex.date) : Infinity;
      if (exitIdx < entryIdx) exitIdx = entryIdx;
      if (exitIdx === 0) continue; // closed before the range
      const rec = { trade: t, entryIdx, exitIdx, exit: ex, cost: costBasis(t), exitVal: ex ? valueAt(t, ex.price) : null, base: 0 };
      recs.push(rec);
      const key = marketKey(t);
      const last = Math.min(exitIdx - 1, N);
      for (let i = entryIdx; i <= last; i++) {
        let price, fresh;
        if (ds[i] === liveDay && live[key] != null) {
          price = Number(live[key]);
          fresh = true;
        } else {
          const p = priceInfo(t, ds[i], history);
          price = p.price;
          fresh = p.source === 'quote' || weekdaysBetween(p.refDate, ds[i]) <= STALE_DAYS;
        }
        const v = valueAt(t, price);
        if (i === 0) rec.mark0 = v;
        MV[i] += v;
        absMV[i] += Math.abs(v);
        if (!fresh) stale[i] += Math.abs(v);
        invested[i] += rec.cost;
      }
      rec.base = entryIdx === 0 ? rec.mark0 : rec.cost;
      if (entryIdx >= 1) buys[entryIdx] += rec.cost;
      if (exitIdx <= N) {
        sells[exitIdx] += rec.exitVal;
        realizedDelta[exitIdx] += rec.exitVal - rec.base;
      }
      if (includeCashflow && Array.isArray(t.cashflow)) {
        for (const leg of t.cashflow) {
          const d = leg && toISO(leg.entry_date);
          if (!d) continue;
          const i = dayIdx(d);
          if (i >= 1 && i <= N) income[i] += Number(leg.premium) || 0;
        }
      }
    }

    if (o.snapshots && o.snapshots.length) {
      const byDate = new Map(o.snapshots.map((s) => [s.date, s]));
      for (let i = 0; i <= N; i++) {
        const v = snapshotValue(byDate.get(ds[i]), o.snapshotKey);
        if (v != null) MV[i] = v;
      }
    }

    const s = empty();
    let twr = 1, cumFlow = 0, cumReal = 0, cumInc = 0;
    for (let i = 1; i <= N; i++) {
      const denom = MV[i - 1] + buys[i];
      if (denom > EPS) twr *= 1 + (MV[i] + sells[i] + income[i]) / denom - 1;
      cumFlow += sells[i] - buys[i] + income[i];
      cumReal += realizedDelta[i];
      cumInc += income[i];
      const pnl = MV[i] - MV[0] + cumFlow;
      s.dates.push(ds[i]);
      s.marketValue.push(nz(MV[i]));
      s.buys.push(nz(buys[i]));
      s.sells.push(nz(sells[i]));
      s.income.push(nz(income[i]));
      s.invested.push(nz(invested[i]));
      s.realized.push(nz(cumReal));
      s.pnl.push(nz(pnl));
      s.unrealized.push(nz(pnl - cumReal - cumInc));
      s.twrIndex.push(twr);
      s.staleShare.push(absMV[i] > EPS ? stale[i] / absMV[i] : 0);
    }
    res.series = s;
    res.recs = recs;
    return res;
  }

  // Per-day market value, flows, P&L and time-weighted index for the trades overlapping [from, to].
  function dailySeries(trades, opts) {
    return compute(trades, opts).series;
  }

  // Headline figures for a trade set; dollar figures are additive across disjoint trade sets.
  function summarize(trades, opts) {
    const c = compute(trades, opts);
    const s = c.series;
    const N = c.N;
    const out = {
      investedNow: 0, marketValueNow: 0, unrealized: 0, realized: 0, income: 0, pnl: 0, twrPct: 0, avgInvested: 0, returnOnCapitalPct: 0, annualizedPct: null, days: 0,
      openCount: 0, closedCount: 0, winRate: null, avgTradePct: null, assumedExpired: 0, staleShare: 0
    };
    if (!N) return out;
    const L = N - 1;
    out.investedNow = s.invested[L];
    out.marketValueNow = s.marketValue[L];
    out.unrealized = s.unrealized[L];
    out.realized = s.realized[L];
    out.income = s.income.reduce((a, b) => a + b, 0);
    out.pnl = s.pnl[L];
    out.twrPct = (s.twrIndex[L] - 1) * 100;
    // Average capital at work over the days with positions; the return's sign always follows pnl.
    const live = s.invested.filter((v) => v > 0);
    if (live.length) out.avgInvested = live.reduce((a, b) => a + b, 0) / live.length;
    out.returnOnCapitalPct = out.avgInvested > 0 ? (out.pnl / out.avgInvested) * 100 : 0;
    out.days = daysBetween(c.from, c.to);
    if (out.days >= 30 && s.twrIndex[L] > 0) out.annualizedPct = (Math.pow(s.twrIndex[L], 365 / out.days) - 1) * 100;
    out.staleShare = s.staleShare[L];
    const pcts = [];
    let wins = 0;
    for (const r of c.recs) {
      if (r.exitIdx >= 1 && r.exitIdx <= N) {
        out.closedCount++;
        if (r.exit && r.exit.assumed) out.assumedExpired++;
        const gain = r.exitVal - r.cost;
        if (gain > 0) wins++;
        if (Math.abs(r.cost) > 0) pcts.push((gain / Math.abs(r.cost)) * 100);
      } else if (r.entryIdx <= N) {
        out.openCount++;
      }
    }
    if (out.closedCount) out.winRate = wins / out.closedCount;
    if (pcts.length) out.avgTradePct = pcts.reduce((a, b) => a + b, 0) / pcts.length;
    return out;
  }

  // Cumulative index of a {date: price} map over trading days (carried forward), starting from the pre-range price.
  function benchmarkTwr(prices, from, to) {
    const keys = Object.keys(prices || {}).sort();
    const dates = tradingDays(from, to);
    const at = (d) => {
      const i = lowerBound(keys, d + '\u0000') - 1;
      return i >= 0 ? Number(prices[keys[i]]) : null;
    };
    const index = [];
    if (!dates.length) return { dates, index };
    let base = at(prevWeekday(from));
    if (base == null) base = at(dates[0]);
    if (base == null) base = keys.length ? Number(prices[keys[0]]) : null;
    let prev = 1;
    for (const d of dates) {
      const p = at(d);
      prev = p != null && base ? p / base : prev;
      index.push(prev);
    }
    return { dates, index };
  }

  // ---------- funding ----------
  // Split a day's buys into: same-day sale proceeds first, then existing pool cash, then unfunded.
  function classifyBuys(dayBuys, cashBefore, sellsToday) {
    const buysAmt = Math.max(Number(dayBuys) || 0, 0);
    const fromProceeds = Math.min(buysAmt, Math.max(Number(sellsToday) || 0, 0));
    const fromCash = Math.min(buysAmt - fromProceeds, Math.max(Number(cashBefore) || 0, 0));
    return { fromProceeds, fromCash, unfunded: buysAmt - fromProceeds - fromCash };
  }

  // Ledger entries that count: confirmed ones and manual ones (unconfirmed plaid/inferred are only proposals).
  const countsInLedger = (f) => f && f.date && (f.confirmed !== false || f.source === 'manual');

  // Simulate the cash pool day by day; returns per-day detail, inferred funding suggestions, and recycled vs new money.
  function simulateFunding(trades, funding, opts) {
    const o = opts || {};
    const today = o.today;
    const upTo = o.upTo || today;
    const byDate = new Map();
    const day = (d) => {
      if (!byDate.has(d)) byDate.set(d, { buys: 0, sells: 0, dep: 0, wd: 0 });
      return byDate.get(d);
    };
    // Short-premium cash flows are folded in as the opposite direction; premium legs are not part of the pool.
    for (const t of trades || []) {
      if (!t || !toISO(t.entry_date)) continue;
      const ed = toISO(t.entry_date);
      const c = costBasis(t);
      if (ed <= upTo && c !== 0) { if (c > 0) day(ed).buys += c; else day(ed).sells -= c; }
      const ex = effectiveExit(t, today);
      if (ex && ex.date <= upTo) {
        const v = valueAt(t, ex.price);
        if (v > 0) day(ex.date).sells += v; else if (v < 0) day(ex.date).buys -= v;
      }
    }
    let contributed = 0, withdrawn = 0;
    for (const f of funding || []) {
      if (!countsInLedger(f) || f.date > upTo) continue;
      const a = Number(f.amount) || 0;
      if (a > 0) { day(f.date).dep += a; contributed += a; } else if (a < 0) { day(f.date).wd += -a; withdrawn += -a; }
    }
    let F = 0, P = 0, recycled = 0, newMoney = 0, unfundedTotal = 0;
    const days = [], suggestions = [];
    for (const date of [...byDate.keys()].sort()) {
      const d = byDate.get(date);
      F += d.dep;
      const cls = classifyBuys(d.buys, F + P, d.sells);
      const takeP = Math.min(cls.fromCash, P);
      const takeF = cls.fromCash - takeP;
      P -= takeP;
      F -= takeF;
      P += d.sells - Math.min(Math.max(d.buys, 0), d.sells);
      let wdShort = 0;
      if (d.wd) {
        const fromF = Math.min(d.wd, F);
        F -= fromF;
        const fromP = Math.min(d.wd - fromF, P);
        P -= fromP;
        wdShort = d.wd - fromF - fromP;
      }
      recycled += cls.fromProceeds + takeP;
      newMoney += takeF;
      const shortfall = cls.unfunded + wdShort;
      unfundedTotal += shortfall;
      days.push({ date, buys: d.buys, sells: d.sells, funding: d.dep - d.wd, cashAfter: F + P, shortfall });
      if (shortfall > 0.005) {
        suggestions.push({
          date, amount: shortfall, source: 'inferred', confirmed: false,
          note: wdShort > 0 && !cls.unfunded ? 'Inferred deposit to cover withdrawal' : 'Inferred deposit to cover purchases not funded by cash or sales'
        });
      }
    }
    return { days, suggestions, contributed, withdrawn, cashNow: F + P, recycled, newMoney, unfunded: unfundedTotal };
  }

  // Propose ledger entries for Plaid deposit/withdrawal rows that are not already in the ledger.
  function matchPlaidCash(cashRows, funding) {
    const known = new Set((funding || []).map((f) => f.plaidId).filter((x) => x != null));
    const out = [];
    for (const r of cashRows || []) {
      if (!r || (r.kind !== 'deposit' && r.kind !== 'withdrawal') || known.has(r.id)) continue;
      known.add(r.id);
      out.push({ id: 'plaid:' + r.id, plaidId: r.id, date: r.date, amount: Number(r.amount), account: r.account, note: r.description, source: 'plaid', confirmed: false });
    }
    return out;
  }

  // Upsert a {date,total,byCategory} snapshot; returns a new date-sorted array capped at 2000 entries.
  function recordSnapshot(snapshots, snap) {
    const map = new Map((snapshots || []).map((s) => [s.date, s]));
    map.set(snap.date, { date: snap.date, total: snap.total, byCategory: snap.byCategory || {} });
    const arr = [...map.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return arr.length > MAX_SNAPSHOTS ? arr.slice(arr.length - MAX_SNAPSHOTS) : arr;
  }

  // Annualised money-weighted return (fraction, 0.10 = 10%) from [{date, amount}] (negative = money in); null if no solution.
  function xirr(flows) {
    const fl = (flows || []).filter((f) => f && f.date && Number.isFinite(Number(f.amount)) && Number(f.amount) !== 0);
    if (fl.length < 2 || !fl.some((f) => f.amount < 0) || !fl.some((f) => f.amount > 0)) return null;
    const t0 = Math.min(...fl.map((f) => dayNum(f.date)));
    const pts = fl.map((f) => ({ a: Number(f.amount), t: (dayNum(f.date) - t0) / 365 }));
    const npv = (r) => pts.reduce((s, p) => s + p.a / Math.pow(1 + r, p.t), 0);
    let lo = -0.9999, hi = 1;
    let flo = npv(lo), fhi = npv(hi);
    while (flo * fhi > 0 && hi < 1e6) { hi *= 2; fhi = npv(hi); }
    if (!(flo * fhi <= 0) || !Number.isFinite(flo) || !Number.isFinite(fhi)) return null;
    for (let i = 0; i < 300; i++) {
      const mid = (lo + hi) / 2;
      const fm = npv(mid);
      if (Math.abs(fm) < 1e-9) return mid;
      if (flo * fm <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
    }
    return (lo + hi) / 2;
  }

  return {
    mult, isCashflowKind, costBasis, exitValue, marketKey, isExpired, isOpen, effectiveExit, expiredUnrecorded, tradingDays, priceOn,
    dailySeries, summarize, benchmarkTwr, simulateFunding, classifyBuys, matchPlaidCash, recordSnapshot, xirr
  };
});
