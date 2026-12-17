(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HeresySignals = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad2 = (n) => String(n).padStart(2, '0');
  const monthNum = (s) => MONTHS.findIndex((m) => m.toLowerCase() === String(s).slice(0, 3).toLowerCase()) + 1;

  // Convert 'MM/DD/YYYY', 'YYYY-MM-DD', 'Dec 11, 2026' or '17 Jun 2027' to ISO 'YYYY-MM-DD' (null if unrecognised).
  function normalizeDate(s) {
    if (s == null) return null;
    s = String(s).trim();
    let m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return `${m[1]}-${m[2]}-${m[3]}`;
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) return `${m[3]}-${pad2(m[1])}-${pad2(m[2])}`;
    if ((m = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s)) && monthNum(m[1])) return `${m[3]}-${pad2(monthNum(m[1]))}-${pad2(m[2])}`;
    if ((m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4})$/.exec(s)) && monthNum(m[2])) return `${m[3]}-${pad2(monthNum(m[2]))}-${pad2(m[1])}`;
    return null;
  }

  function dayNumber(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
  }
  // Whole days from ISO date a to ISO date b (UTC math, DST-safe).
  const daysBetween = (a, b) => Math.round(dayNumber(b) - dayNumber(a));

  const cleanTicker = (t) => String(t || '').trim().toUpperCase().replace(/^\$/, '');
  const isStockLike = (x) => x.type === 'stock' || x.option_type == null || x.option_type === 'S';

  // Canonical identity: stocks → TICKER; options → TICKER|YYYY-MM-DD|strike|C/P.
  function identityKey(x) {
    const ticker = cleanTicker(x.ticker);
    if (isStockLike(x)) return ticker;
    return `${ticker}|${normalizeDate(x.expiration) || ''}|${Number(x.strike)}|${String(x.option_type).toUpperCase()}`;
  }

  // ---------- parsing ----------
  const MON = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*';
  const DATE = `${MON} \\d{1,2}, \\d{4}`;
  const EXP = '(\\d{1,2} [A-Za-z]{3} \\d{4}|–)';
  const STRIKE = '(\\$[\\d,]+(?:\\.\\d+)?|–)';
  const MONEY = '\\$[\\d,]+\\.\\d{2}';
  const OPT_MONEY = `(${MONEY}|–)`;
  const PCT = '([-+]?[\\d,]+(?:\\.\\d+)? %|–)';
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const num = (s) => (s == null || s === '–' ? null : Number(String(s).replace(/[$,%\s]/g, '')));

  function decode(s) {
    return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\u00a0/g, ' ');
  }

  function buildSignal(f) {
    const type = f.cp === 'Shares' ? 'stock' : 'option';
    const s = {
      key: '',
      ticker: f.ticker,
      type,
      expiration: type === 'option' ? normalizeDate(f.exp) : null,
      strike: type === 'option' ? num(f.strike) : null,
      option_type: type === 'option' ? (f.cp === 'Call' ? 'C' : 'P') : null,
      opened: normalizeDate(f.opened),
      entry: num(f.entry),
      target: num(f.target),
      targetShare: num(f.targetShare),
      signalPrice: num(f.price),
      sharePrice: num(f.sharePrice),
      isNew: !!f.isNew,
      name: f.name || null,
      status: f.status,
      closed: f.closed ? normalizeDate(f.closed) : null,
      exit: num(f.exit),
      pct: num(f.pct),
      hasNotes: f.notes === 'View'
    };
    s.key = identityKey(s);
    return s;
  }

  function parseOpenRow(chunk, allowBadge) {
    const re = new RegExp(`^(${DATE})${allowBadge ? '(NEW)?' : '()'}(\\$?[A-Z][A-Z.]*?)${EXP}${STRIKE}(Call|Put|Shares)(${MONEY})${OPT_MONEY}${PCT}${OPT_MONEY}${OPT_MONEY}${OPT_MONEY}(View|–)(.*)$`);
    const m = re.exec(chunk);
    if (!m) return null;
    const ticker = cleanTicker(m[3]);
    const roots = [...new Set([ticker, ticker.replace(/\./g, '')])].map(esc).join('|');
    const sym = new RegExp(`^(.*?)\\$?(?:${roots})\\d{6}(?:[CP]|Shares)\\d{8}$`).exec(m[14]);
    if (!sym) return null;
    return buildSignal({
      opened: m[1], isNew: m[2] === 'NEW', ticker, exp: m[4], strike: m[5], cp: m[6], entry: m[7], target: m[8], pct: m[9],
      price: m[10], targetShare: m[11], sharePrice: m[12], notes: m[13], name: sym[1].trim(), status: 'open'
    });
  }

  function parseClosedRow(chunk) {
    const re = new RegExp(`^(${DATE})(${DATE})(\\$?[A-Z][A-Z.]*?)${STRIKE}(Call|Put|Shares)(${MONEY})(${MONEY}|–)${PCT}${EXP}(View|–)?`);
    const m = re.exec(chunk);
    if (!m) return null;
    return buildSignal({
      closed: m[1], opened: m[2], ticker: cleanTicker(m[3]), strike: m[4], cp: m[5], entry: m[6], exit: m[7], pct: m[8], exp: m[9],
      notes: m[10], status: 'closed'
    });
  }

  function splitAt(body, re) {
    const idx = [];
    let m;
    while ((m = re.exec(body))) {
      idx.push(m.index);
      if (m[0] === '') re.lastIndex++;
    }
    return idx.map((start, i) => body.slice(start, idx[i + 1] === undefined ? body.length : idx[i + 1]));
  }

  // Parse the pasted signal-sheet page (collapsed or tab/newline separated) into open and closed signals.
  function parseSignalSheet(text) {
    const out = { open: [], closed: [], updatedText: null, warnings: [] };
    if (!text || typeof text !== 'string') {
      out.warnings.push('No text to parse');
      return out;
    }
    const t = decode(text.replace(/[\t\r\n]+/g, '').replace(/\u2212/g, '-'));

    const upd = /Updated\s+([A-Za-z]{3} \d{1,2}, \d{4} at \d{1,2}:\d{2} [AP]M(?: [A-Z]{2,4})?)/.exec(t);
    if (upd) out.updatedText = `Updated ${upd[1]}`;

    const closedMarker = /Closed Trades\s*Average/.exec(t);
    const openText = closedMarker ? t.slice(0, closedMarker.index) : t;
    const closedText = closedMarker ? t.slice(closedMarker.index) : '';

    const openHdr = /Option Symbol[▲▼↑↓\s]*/.exec(openText);
    if (!openHdr) out.warnings.push('Open table header not found');
    const openBody = openHdr ? openText.slice(openHdr.index + openHdr[0].length) : openText;
    for (const chunk of splitAt(openBody, new RegExp(DATE, 'g'))) {
      const sig = parseOpenRow(chunk, true) || parseOpenRow(chunk, false);
      if (sig) out.open.push(sig);
      else out.warnings.push(`Could not parse open row: ${chunk.slice(0, 60)}`);
    }

    if (closedMarker) {
      const hdr = /Expiration Date[▲▼↑↓\s]*Notes[▲▼↑↓\s]*/.exec(closedText);
      if (!hdr) out.warnings.push('Closed table header not found');
      const body = hdr ? closedText.slice(hdr.index + hdr[0].length) : closedText;
      for (const chunk of splitAt(body, new RegExp(`(?=${DATE}${DATE})`, 'g'))) {
        const sig = parseClosedRow(chunk);
        if (sig) out.closed.push(sig);
        else out.warnings.push(`Could not parse closed row: ${chunk.slice(0, 60)}`);
      }
      const claimed = /(\d+) closed trades/.exec(closedText);
      if (claimed && Number(claimed[1]) !== out.closed.length) out.warnings.push(`Sheet says ${claimed[1]} closed trades but parsed ${out.closed.length}`);
    }
    return out;
  }

  // ---------- reconcile ----------
  const isOptionTrade = (t) => !isStockLike(t);
  const isCashflow = (t) => t && t.kind === 'cashflow';
  const isExpiredTrade = (t, today) => isOptionTrade(t) && (normalizeDate(t.expiration) || '9999-12-31') < today;
  const isOpenTrade = (t, today) => !t.exit_date && !isExpiredTrade(t, today);
  const same = (a, b) => (typeof a === 'number' || typeof b === 'number' ? a != null && b != null && Math.abs(Number(a) - Number(b)) < 1e-9 : a === b);

  // Compare the sheet against the user's trades: held, not held, exit signals, and unmatched open trades.
  function reconcile(signals, trades, today) {
    const res = { held: [], notHeld: [], exitSignals: [], unmatchedOpen: [] };
    const open = [];
    (trades || []).forEach((t, idx) => {
      if (!t || isCashflow(t) || !isOpenTrade(t, today)) return;
      open.push({ idx, trade: t, key: identityKey(t) });
    });
    const byKey = new Map();
    for (const o of open) {
      if (!byKey.has(o.key)) byKey.set(o.key, []);
      byKey.get(o.key).push(o);
    }
    const openSigKeys = new Set((signals.open || []).map((s) => s.key || identityKey(s)));

    for (const signal of signals.open || []) {
      const matches = byKey.get(signal.key || identityKey(signal)) || [];
      if (!matches.length) {
        res.notHeld.push(signal);
        continue;
      }
      const qty = matches.reduce((a, o) => a + (Number(o.trade.quantity) || 0), 0);
      const avgEntry = qty > 0
        ? matches.reduce((a, o) => a + (Number(o.trade.entry_price) || 0) * (Number(o.trade.quantity) || 0), 0) / qty
        : matches.reduce((a, o) => a + (Number(o.trade.entry_price) || 0), 0) / matches.length;
      const first = matches.map((o) => o.trade.entry_date).filter(Boolean).sort()[0];
      const updates = [];
      for (const o of matches) {
        const fields = {};
        if (signal.target != null && !same(o.trade.profit_exit, signal.target)) fields.profit_exit = signal.target;
        if (signal.targetShare != null && !same(o.trade.target_share_price, signal.targetShare)) fields.target_share_price = signal.targetShare;
        if (signal.entry != null && !same(o.trade.signal_entry, signal.entry)) fields.signal_entry = signal.entry;
        if (signal.opened && o.trade.signal_date !== signal.opened) fields.signal_date = signal.opened;
        if (Object.keys(fields).length) updates.push({ idx: o.idx, fields });
      }
      res.held.push({
        signal,
        trades: matches.map((o) => o.trade),
        idx: matches.map((o) => o.idx),
        qty,
        avgEntry,
        slippagePct: signal.entry ? (avgEntry / signal.entry - 1) * 100 : null,
        daysLate: first && signal.opened ? daysBetween(signal.opened, first) : null,
        updates
      });
    }

    for (const signal of signals.closed || []) {
      const matches = (byKey.get(signal.key || identityKey(signal)) || []).filter((o) => signal.closed && signal.closed >= (o.trade.entry_date || ''));
      if (matches.length) res.exitSignals.push({ signal, idx: matches.map((o) => o.idx), trades: matches.map((o) => o.trade) });
    }

    for (const o of open) if (!openSigKeys.has(o.key)) res.unmatchedOpen.push({ idx: o.idx, trade: o.trade });
    return res;
  }

  // Apply reconcile() update fields onto the given trades in place; returns the number of trades changed.
  function applySignalUpdates(trades, updates) {
    let changed = 0;
    for (const u of updates || []) {
      const t = trades[u.idx];
      if (!t) continue;
      let touched = false;
      for (const [k, v] of Object.entries(u.fields || {})) {
        if (!same(t[k], v)) {
          t[k] = v;
          touched = true;
        }
      }
      if (touched) changed++;
    }
    return changed;
  }

  // ---------- alerts ----------
  const money = (n) => `$${Number(n).toFixed(2)}`;
  function prettyDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return `${MONTHS[m - 1]} ${d} ${y}`;
  }
  // Short human label for a trade or signal, e.g. "MU Dec 17 2027 820C" or "FMCC".
  function label(x) {
    const ticker = cleanTicker(x.ticker);
    if (isStockLike(x)) return ticker;
    return `${ticker} ${prettyDate(normalizeDate(x.expiration))} ${Number(x.strike)}${x.option_type}`;
  }

  // Evaluate target/stop/expiry/signal alerts for open trades given quotes; sorted action → warn → info.
  function evaluateAlerts(trades, quotes, opts) {
    const o = Object.assign({ nearPct: 0.8, expiryDays: 21, exitSignals: [], notHeld: [] }, opts || {});
    const today = o.today;
    const alerts = [];
    const add = (idx, key, level, kind, message) => alerts.push({ idx, key, level, kind, message });
    for (const ex of o.exitSignals) {
      for (const idx of ex.idx) {
        const when = ex.signal.closed ? ` on ${prettyDate(ex.signal.closed)}` : '';
        const at = ex.signal.exit != null ? ` at ${money(ex.signal.exit)}` : '';
        add(idx, ex.signal.key || identityKey(ex.signal), 'action', 'signal_closed', `${label(ex.signal)} was closed on the sheet${when}${at} — consider selling`);
      }
    }

    (trades || []).forEach((t, idx) => {
      if (!t || isCashflow(t) || t.exit_date) return;
      const key = identityKey(t);
      const name = label(t);
      const opt = isOptionTrade(t);
      const exp = opt ? normalizeDate(t.expiration) : null;
      if (opt && exp && exp < today) {
        add(idx, key, 'warn', 'expired_unrecorded', `${name} expired ${prettyDate(exp)} but no exit is recorded`);
        return;
      }
      const q = (quotes && quotes[key]) || {};
      const price = q.price;
      const target = Number(t.profit_exit) > 0 ? Number(t.profit_exit) : null;
      const stop = Number(t.loss_exit) > 0 ? Number(t.loss_exit) : null;
      if (price != null && target != null) {
        if (price >= target) add(idx, key, 'action', 'target_hit', `${name} is at ${money(price)} — target ${money(target)} reached`);
        else if (price >= o.nearPct * target) add(idx, key, 'warn', 'target_near', `${name} is at ${money(price)} — ${Math.round((price / target) * 100)}% of ${money(target)} target`);
      }
      if (price != null && stop != null && price <= stop) add(idx, key, 'action', 'stop_hit', `${name} is at ${money(price)} — stop ${money(stop)} hit`);
      const ts = Number(t.target_share_price);
      if (q.underlying != null && ts > 0) {
        const down = opt && t.option_type === 'P';
        if (down ? q.underlying <= ts : q.underlying >= ts) {
          add(idx, key, 'action', 'share_target_hit', `${cleanTicker(t.ticker)} shares at ${money(q.underlying)} — share target ${money(ts)} ${down ? 'fell to' : 'reached'}`);
        }
      }
      if (opt && exp) {
        const days = daysBetween(today, exp);
        if (days <= o.expiryDays) {
          add(idx, key, days <= 5 ? 'action' : 'warn', 'expiring', `${name} expires in ${days} day${days === 1 ? '' : 's'} (${prettyDate(exp)})`);
        }
      }
      if (target == null) add(idx, key, 'info', 'no_target', `${name} has no profit target set`);
    });

    for (const s of o.notHeld) {
      add(-1, s.key || identityKey(s), 'info', 'new_signal', `New signal: ${label(s)} at ${money(s.entry)}${s.target != null ? `, target ${money(s.target)}` : ''} — not held`);
    }
    const rank = { action: 0, warn: 1, info: 2 };
    return alerts.map((a, i) => [a, i]).sort((a, b) => rank[a[0].level] - rank[b[0].level] || a[1] - b[1]).map((p) => p[0]);
  }

  return { parseSignalSheet, identityKey, normalizeDate, reconcile, applySignalUpdates, evaluateAlerts };
});
