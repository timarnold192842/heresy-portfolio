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
  const ANY = '(\\$[\\d,]+\\.\\d{2}|–|[-+]?[\\d,]+(?:\\.\\d+)? %)';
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
    if (f.side) s.side = String(f.side).toLowerCase();
    s.key = identityKey(s);
    return s;
  }

  function parseOpenRow(chunk, allowBadge) {
    const re = new RegExp(`^(${DATE})${allowBadge ? '(NEW)?' : '()'}(\\$?[A-Z][A-Z.]*?)${EXP}${STRIKE}(Call|Put|Shares)(${MONEY})${OPT_MONEY}${ANY}${ANY}${OPT_MONEY}${OPT_MONEY}(View|–)(.*)$`);
    const m = re.exec(chunk);
    if (!m) return null;
    // Some sheets list Current Price before Current Gain/Loss; tell them apart by the % sign.
    const pctFirst = /%/.test(m[9]);
    const pctTok = pctFirst ? m[9] : m[10];
    const priceTok = pctFirst ? m[10] : m[9];
    const ticker = cleanTicker(m[3]);
    const roots = [...new Set([ticker, ticker.replace(/\./g, '')])].map(esc).join('|');
    const sym = new RegExp(`^(.*?)\\$?(?:${roots})\\d{6}(?:[CP]|Shares)\\d{8}$`).exec(m[14]);
    if (!sym) return null;
    return buildSignal({
      opened: m[1], isNew: m[2] === 'NEW', ticker, exp: m[4], strike: m[5], cp: m[6], entry: m[7], target: m[8], pct: pctTok,
      price: priceTok, targetShare: m[11], sharePrice: m[12], notes: m[13], name: sym[1].trim(), status: 'open'
    });
  }

  function parseClosedRow(chunk) {
    const re = new RegExp(`^(${DATE})(${DATE})(\\$?[A-Z][A-Z.]*?)${STRIKE}(Call|Put|Shares)(${MONEY})(${MONEY}|–)${PCT}${EXP}(View|–)?`);
    let m = re.exec(chunk);
    if (!m) {
      // Layout with Expiration Date before Strike and no trailing expiration column.
      const re2 = new RegExp(`^(${DATE})(${DATE})(\\$?[A-Z][A-Z.]*?)${EXP}${STRIKE}(Call|Put|Shares)(${MONEY})(${MONEY}|–)${PCT}(View|–)?`);
      const n = re2.exec(chunk);
      if (!n) return null;
      return buildSignal({
        closed: n[1], opened: n[2], ticker: cleanTicker(n[3]), exp: n[4], strike: n[5], cp: n[6], entry: n[7], exit: n[8], pct: n[9],
        notes: n[10], status: 'closed'
      });
    }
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

  const CELL_FIELD = {
    'date opened': 'opened', 'date closed': 'closed', ticker: 'ticker', 'expiration date': 'exp', strike: 'strike', 'c/p/s': 'cp', 'call or put': 'cp',
    'long or short': 'side', 'entry price': 'entry', 'target exit': 'target', 'short leg target': 'target', 'current price': 'price', 'exit price': 'exit',
    'current gain/loss': 'pct', 'percent gain/loss': 'pct', 'target share price': 'targetShare', "today's share price": 'sharePrice',
    'current share price': 'sharePrice', notes: 'notes', 'stock name': 'name', name: 'name', 'option symbol': 'symbol'
  };

  // Header-driven parse for pastes where cells are delimited (tabs, newlines or markdown pipes); copes with extra columns such as Long or Short.
  function parseCellSheet(raw) {
    const out = { open: [], closed: [], warnings: [] };
    const dateRe = new RegExp(`(${DATE})[\\t\\r\\n ]*NEW(?![A-Za-z])`, 'g');
    const t = decode(raw.replace(/\u2212/g, '-'))
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*/g, '').replace(/^#+\s*/gm, '').replace(/\s\|\s/g, '\t').replace(/^\||\|\s*$/gm, '')
      .replace(dateRe, '$1\u0001').replace(/(\d{4})\s*Expiring Soon/g, '$1');
    const cells = t.split(/[\t\r\n]+/).map((c) => c.trim()).filter(Boolean);
    const isDate = (c) => c != null && new RegExp(`^${DATE}\u0001?$`).test(c);
    const hdrName = (c) => c.replace(/[▲▼↑↓]/g, '').trim().toLowerCase();
    let openStart = -1;
    let closedStart = -1;
    cells.forEach((c, i) => {
      if (/^Date Opened/.test(c) && openStart < 0 && !/^Date Closed/.test(cells[i - 1] || '')) openStart = i;
      if (/^Date Closed/.test(c) && closedStart < 0) closedStart = i;
    });
    const rowsOf = (from, to, closed) => {
      const rows = [];
      let cur = null;
      for (let i = from; i < to; i++) {
        const startsRow = isDate(cells[i]) && (!closed || isDate(cells[i + 1]));
        if (startsRow) { cur = []; rows.push(cur); }
        if (cur) cur.push(cells[i]);
      }
      return rows;
    };
    const build = (hdr, rowCells, status) => {
      const f = { status };
      let isNew = false;
      rowCells.forEach((c, i) => {
        const key = CELL_FIELD[hdr[i]];
        if (!key) return;
        if (c.includes('\u0001')) { isNew = true; c = c.replace(/\u0001/g, ''); }
        f[key] = c;
      });
      f.isNew = isNew;
      if (!f.ticker || !f.cp) return null;
      f.ticker = cleanTicker(f.ticker);
      return buildSignal(f);
    };
    if (openStart >= 0) {
      let end = cells.findIndex((c, i) => i > openStart && /^Option Symbol/.test(c));
      const hdr = cells.slice(openStart, end + 1).map(hdrName);
      const stop = cells.findIndex((c, i) => i > end && /^Closed Trades/.test(c));
      const to = stop >= 0 ? stop : closedStart >= 0 ? closedStart : cells.length;
      for (const row of rowsOf(end + 1, to, false)) {
        const sig = build(hdr, row, 'open');
        if (sig) out.open.push(sig); else out.warnings.push(`Could not parse open row: ${row.slice(0, 4).join(' ')}`);
      }
    }
    if (closedStart >= 0) {
      let first = closedStart;
      while (first < cells.length && !(isDate(cells[first]) && isDate(cells[first + 1]))) first++;
      const hdr = cells.slice(closedStart, first).map(hdrName);
      for (const row of rowsOf(first, cells.length, true)) {
        const sig = build(hdr, row, 'closed');
        if (sig) out.closed.push(sig); else out.warnings.push(`Could not parse closed row: ${row.slice(0, 4).join(' ')}`);
      }
    }
    return out;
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
      const hdr = /Expiration Date[▲▼↑↓\s]*Notes[▲▼↑↓\s]*/.exec(closedText) || /Percent Gain\/Loss[▲▼↑↓\s]*(?:Notes[▲▼↑↓\s]*)?/i.exec(closedText);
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
    if (!out.open.length && !out.closed.length) {
      const alt = parseCellSheet(text);
      if (alt.open.length || alt.closed.length) {
        const claimed = /(\d+) closed trades/.exec(text);
        out.open = alt.open;
        out.closed = alt.closed;
        out.warnings = alt.warnings;
        if (claimed && Number(claimed[1]) !== alt.closed.length) out.warnings.push(`Sheet says ${claimed[1]} closed trades but parsed ${alt.closed.length}`);
      }
    }
    return out;
  }

  // ---------- reconcile ----------
  const isOptionTrade = (t) => !isStockLike(t);
  const isCashflow = (t) => t && t.kind === 'cashflow';
  const isExpiredTrade = (t, today) => isOptionTrade(t) && (normalizeDate(t.expiration) || '9999-12-31') < today;
  const isOpenTrade = (t, today) => !t.exit_date && !isExpiredTrade(t, today);
  const same = (a, b) => (typeof a === 'number' || typeof b === 'number' ? a != null && b != null && Math.abs(Number(a) - Number(b)) < 1e-9 : a === b);

  // Matching key that ignores punctuation in the ticker (BRK.B on the sheet vs BRKB at the broker).
  const matchKey = (k) => String(k).replace(/^[^|]*/, (t) => t.replace(/[.\-/\s]/g, ''));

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

  // ---------- ground truth (per-category sheet vs. app trades) ----------
  // Category whose name (whole word, case-insensitive) appears earliest in the first 600 characters of the paste.
  function detectCategory(text, categories) {
    const head = String(text || '').slice(0, 600);
    let best = null;
    let bestAt = Infinity;
    for (const c of categories || []) {
      const m = new RegExp(`(?<![A-Za-z0-9])${esc(String(c).trim())}(?![A-Za-z0-9])`, 'i').exec(head);
      if (m && m.index < bestAt) {
        best = c;
        bestAt = m.index;
      }
    }
    return best;
  }

  const shortDate = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return `${MONTHS[m - 1]} ${d} '${pad2(y % 100)}`;
  };
  // "MU $820 Call · Dec 17 '27" for options, "FMCC shares" for stocks (trade or signal).
  function longLabel(x) {
    const ticker = cleanTicker(x.ticker);
    if (isStockLike(x)) return `${ticker} shares`;
    const exp = normalizeDate(x.expiration);
    return `${ticker} $${Number(x.strike)} ${String(x.option_type).toUpperCase() === 'P' ? 'Put' : 'Call'}${exp ? ` · ${shortDate(exp)}` : ''}`;
  }

  const ROW_RANK = { discrepancy: 0, open_both: 1, sheet_only_open: 2, closed_both: 3, app_only_closed: 4, sheet_only_closed: 5 };
  const DISCREPANCIES = new Set(['sheet_open_app_closed', 'sheet_closed_app_open', 'app_mixed', 'app_only_open', 'other_category', 'app_other_sheet', 'app_wrong_expiry']);
  const SLACK_DAYS = 7;
  const NEAR_DAYS = 45;

  // Pair one lot to a sheet signal of the same contract: window containment first, else nearest opened date.
  function pickSignal(lot, sigs, today) {
    const e = lot.trade.entry_date;
    if (!e || !sigs.length) return null;
    const dist = (s) => Math.abs(daysBetween(s.opened || e, e));
    const stateScore = (s) => ((s.state === 'open') === lot.open ? 0 : 1);
    const best = (list) => list.slice().sort((a, b) => dist(a) - dist(b) || stateScore(a) - stateScore(b))[0] || null;
    const end = (s) => s.closed || today;
    const strict = sigs.filter((s) => s.opened && s.opened <= e && e <= end(s));
    if (strict.length) return best(strict);
    const slack = sigs.filter((s) => s.opened && daysBetween(s.opened, e) >= -SLACK_DAYS && e <= end(s));
    if (slack.length) return best(slack);
    return best(sigs.filter((s) => s.opened && dist(s) <= NEAR_DAYS));
  }

  function summarizeLots(lots, today) {
    const qtyOf = (l) => Number(l.trade.quantity) || 0;
    const wavg = (ls, f) => {
      const vals = ls.filter((l) => f(l) != null && !Number.isNaN(Number(f(l))));
      const q = vals.reduce((a, l) => a + qtyOf(l), 0);
      if (!vals.length) return null;
      return q > 0 ? vals.reduce((a, l) => a + Number(f(l)) * qtyOf(l), 0) / q : vals.reduce((a, l) => a + Number(f(l)), 0) / vals.length;
    };
    const openLots = lots.filter((l) => l.open);
    const closedLots = lots.filter((l) => !l.open);
    const exitDates = closedLots.map((l) => l.trade.exit_date || (l.expiredUnrecorded ? normalizeDate(l.trade.expiration) : null)).filter(Boolean).sort();
    const firstOf = (f) => (lots.map((l) => l.trade[f]).find((v) => v != null && v !== '') ?? null);
    const accounts = [...new Set(lots.map((l) => l.trade.account).filter(Boolean))];
    return {
      state: openLots.length && closedLots.length ? 'mixed' : openLots.length ? 'open' : 'closed',
      qty: lots.reduce((a, l) => a + qtyOf(l), 0),
      avgEntry: wavg(lots, (l) => l.trade.entry_price),
      firstEntryDate: lots.map((l) => l.trade.entry_date).filter(Boolean).sort()[0] || null,
      lastExitDate: exitDates[exitDates.length - 1] || null,
      avgExit: wavg(closedLots.filter((l) => !l.expiredUnrecorded), (l) => (l.trade.exit_price == null || l.trade.exit_price === '' ? null : l.trade.exit_price)),
      profit_exit: firstOf('profit_exit'),
      target_share_price: firstOf('target_share_price'),
      account: accounts.join(', '),
      accounts,
      expiredUnrecorded: lots.some((l) => l.expiredUnrecorded),
      openQty: openLots.reduce((a, l) => a + qtyOf(l), 0)
    };
  }

  // Reconcile one category's sheet (parsed) against the user's trades in that category.
  function buildGroundTruthReport(parsed, trades, opts) {
    const o = Object.assign({ entryTolerancePct: 5 }, opts || {});
    const { category, today } = o;
    const sheetSigs = [];
    const isShort = (s) => s.side === 'short';
    const shortLegs = [...((parsed && parsed.open) || []), ...((parsed && parsed.closed) || [])].filter(isShort).length;
    for (const s of ((parsed && parsed.open) || []).filter((x) => !isShort(x))) sheetSigs.push({ sig: s, state: 'open', key: matchKey(s.key || identityKey(s)), opened: s.opened, closed: null });
    for (const s of ((parsed && parsed.closed) || []).filter((x) => !isShort(x))) sheetSigs.push({ sig: s, state: 'closed', key: matchKey(s.key || identityKey(s)), opened: s.opened, closed: s.closed || null });
    const sigsByKey = new Map();
    for (const s of sheetSigs) {
      if (!sigsByKey.has(s.key)) sigsByKey.set(s.key, []);
      sigsByKey.get(s.key).push(s);
    }
    const lotsIn = [];
    const lotsOther = new Map();
    (trades || []).forEach((t, idx) => {
      if (!t || isCashflow(t)) return;
      const expiredUnrecorded = !t.exit_date && isExpiredTrade(t, today);
      const lot = { idx, trade: t, key: matchKey(identityKey(t)), open: !t.exit_date && !expiredUnrecorded, expiredUnrecorded };
      if (t.category === category) lotsIn.push(lot);
      else {
        if (!lotsOther.has(lot.key)) lotsOther.set(lot.key, []);
        lotsOther.get(lot.key).push(lot);
      }
    });

    const lotsBySig = new Map();
    const orphans = [];
    for (const lot of lotsIn) {
      const sig = pickSignal(lot, sigsByKey.get(lot.key) || [], today);
      if (sig) {
        if (!lotsBySig.has(sig)) lotsBySig.set(sig, []);
        lotsBySig.get(sig).push(lot);
      } else orphans.push(lot);
    }

    const rows = [];
    const sheetInfo = (s) => ({
      state: s.state, opened: s.opened, closed: s.closed, entry: s.sig.entry, exit: s.sig.exit, target: s.sig.target,
      targetShare: s.sig.targetShare, pct: s.sig.pct, price: s.sig.signalPrice, isNew: !!s.sig.isNew
    });
    const sheetClosedWhen = (s) => (s.closed ? ` on ${shortDate(s.closed)}` : '');

    for (const s of sheetSigs) {
      const lots = lotsBySig.get(s);
      const base = { key: s.key, label: longLabel(s.sig), signal: s.sig, sheet: sheetInfo(s) };
      if (!lots) {
        const other = (lotsOther.get(s.key) || []).filter((l) => pickSignal(l, sigsByKey.get(s.key), today) === s);
        if (other.length) {
          rows.push(Object.assign(base, {
            status: 'other_category', idx: other.map((l) => l.idx), app: summarizeLots(other, today), entry: null, exit: null, updates: [],
            otherCategory: other[0].trade.category || 'Uncategorized'
          }));
        } else rows.push(Object.assign(base, { status: s.state === 'open' ? 'sheet_only_open' : 'sheet_only_closed', idx: [], app: null, entry: null, exit: null, updates: [] }));
        continue;
      }
      const app = summarizeLots(lots, today);
      const row = Object.assign(base, { idx: lots.map((l) => l.idx).sort((a, b) => a - b), app, entry: null, exit: null, updates: [] });
      if (app.state === 'mixed') {
        row.status = 'app_mixed';
        row.note = `Heresy Financial ${s.state === 'open' ? 'still open' : `closed${sheetClosedWhen(s)}`}; the Web App has ${app.openQty} open and ${app.qty - app.openQty} closed`;
      } else if (s.state === 'open') {
        row.status = app.state === 'open' ? 'open_both' : 'sheet_open_app_closed';
        if (row.status === 'sheet_open_app_closed' && app.expiredUnrecorded) row.note = 'Expired with no exit recorded';
      } else row.status = app.state === 'closed' ? 'closed_both' : 'sheet_closed_app_open';

      if (s.sig.entry != null && app.avgEntry != null && s.sig.entry > 0) {
        const diffPct = (app.avgEntry / s.sig.entry - 1) * 100;
        row.entry = {
          diffPct,
          daysLate: app.firstEntryDate && s.opened ? daysBetween(s.opened, app.firstEntryDate) : null,
          verdict: Math.abs(diffPct) <= o.entryTolerancePct + 1e-9 ? 'same' : diffPct > 0 ? 'worse' : 'better'
        };
      }
      if (row.status === 'closed_both' && s.sig.exit != null && app.avgExit != null) {
        row.exit = {
          diffPct: s.sig.exit > 0 ? (app.avgExit / s.sig.exit - 1) * 100 : null,
          daysDiff: app.lastExitDate && s.closed ? daysBetween(s.closed, app.lastExitDate) : null,
          sheetPct: s.sig.pct,
          appPct: app.avgEntry > 0 ? (app.avgExit / app.avgEntry - 1) * 100 : null
        };
      }
      if (row.status === 'open_both') {
        for (const l of lots) {
          const fields = {};
          if (s.sig.target != null && !same(l.trade.profit_exit, s.sig.target)) fields.profit_exit = s.sig.target;
          if (s.sig.targetShare != null && !same(l.trade.target_share_price, s.sig.targetShare)) fields.target_share_price = s.sig.targetShare;
          if (s.sig.entry != null && !same(l.trade.signal_entry, s.sig.entry)) fields.signal_entry = s.sig.entry;
          if (s.opened && l.trade.signal_date !== s.opened) fields.signal_date = s.opened;
          if (Object.keys(fields).length) row.updates.push({ idx: l.idx, fields });
        }
      }
      rows.push(row);
    }

    const orphanGroups = new Map();
    for (const l of orphans) {
      const k = `${l.key}#${l.open ? 'o' : 'c'}`;
      if (!orphanGroups.has(k)) orphanGroups.set(k, []);
      orphanGroups.get(k).push(l);
    }
    const otherSigs = [];
    for (const [cat, sh] of Object.entries(o.otherSheets || {})) {
      if (cat === category || !sh) continue;
      for (const [list, state] of [[sh.open, 'open'], [sh.closed, 'closed']]) {
        for (const x of list || []) otherSigs.push({ cat, sig: { sig: x, state, key: matchKey(x.key || identityKey(x)), opened: x.opened, closed: state === 'closed' ? x.closed || null : null } });
      }
    }
    for (const lots of orphanGroups.values()) {
      const app = summarizeLots(lots, today);
      const t0 = lots[0].trade;
      if (isOptionTrade(t0)) {
        const twin = sheetSigs.filter((c) => !isStockLike(c.sig) && cleanTicker(c.sig.ticker).replace(/[.\-/\s]/g, '') === cleanTicker(t0.ticker).replace(/[.\-/\s]/g, '')
          && Number(c.sig.strike) === Number(t0.strike) && c.sig.option_type === String(t0.option_type).toUpperCase() && c.sig.expiration !== normalizeDate(t0.expiration));
        const hitTwin = twin.length ? pickSignal(lots[0], twin, today) : null;
        if (hitTwin) {
          rows.push({
            status: 'app_wrong_expiry', key: lots[0].key, label: longLabel(t0), signal: hitTwin.sig, idx: lots.map((l) => l.idx),
            sheet: sheetInfo(hitTwin), app, entry: null, exit: null, updates: [], sheetExpiration: hitTwin.sig.expiration
          });
          continue;
        }
      }
      const cands = otherSigs.filter((c) => c.sig.key === lots[0].key);
      const hit = cands.find((c) => pickSignal(lots[0], cands.filter((d) => d.cat === c.cat).map((d) => d.sig), today));
      if (hit) {
        rows.push({
          status: 'app_other_sheet', key: lots[0].key, label: longLabel(lots[0].trade), signal: null, idx: lots.map((l) => l.idx),
          sheet: null, app, entry: null, exit: null, updates: [], sheetCategory: hit.cat
        });
        continue;
      }
      rows.push({
        status: app.state === 'open' ? 'app_only_open' : 'app_only_closed', key: lots[0].key, label: longLabel(lots[0].trade), signal: null, idx: lots.map((l) => l.idx),
        sheet: null, app, entry: null, exit: null, updates: []
      });
    }

    const when = (r) => (r.sheet ? r.sheet.closed || r.sheet.opened : null) || (r.app ? r.app.lastExitDate || r.app.firstEntryDate : null) || '';
    const group = (r) => (DISCREPANCIES.has(r.status) ? ROW_RANK.discrepancy : ROW_RANK[r.status]);
    rows.sort((a, b) => group(a) - group(b) || (when(a) < when(b) ? 1 : when(a) > when(b) ? -1 : 0));

    const n = (st) => rows.filter((r) => r.status === st).length;
    const appOpen = lotsIn.filter((l) => l.open).length;
    return {
      category,
      sheetUpdated: (parsed && parsed.updatedText) || null,
      counts: {
        sheetOpen: sheetSigs.filter((x) => x.state === 'open').length,
        sheetClosed: sheetSigs.filter((x) => x.state === 'closed').length,
        shortLegsSkipped: shortLegs,
        appOpen,
        appClosed: lotsIn.length - appOpen,
        matchedOpen: n('open_both'),
        matchedClosed: n('closed_both'),
        discrepancies: rows.filter((r) => DISCREPANCIES.has(r.status)).length,
        onlyOnSheetOpen: n('sheet_only_open'),
        onlyOnSheetClosed: n('sheet_only_closed'),
        onlyInApp: n('app_only_open') + n('app_only_closed'),
        targetUpdates: rows.reduce((a, r) => a + r.updates.length, 0)
      },
      rows
    };
  }

  const applyGroundTruthUpdates = (trades, updates) => applySignalUpdates(trades, updates);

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
        add(idx, ex.signal.key || identityKey(ex.signal), 'action', 'signal_closed', `${label(ex.signal)} was closed on Heresy Financial${when}${at} — consider selling`);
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

  return { parseSignalSheet, identityKey, normalizeDate, reconcile, applySignalUpdates, evaluateAlerts, detectCategory, buildGroundTruthReport, applyGroundTruthUpdates, longLabel };
});
