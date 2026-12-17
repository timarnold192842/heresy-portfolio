// Plaid Investments for the Heresy Portfolio. Access tokens are encrypted (AES-GCM, ENC_KEY secret)
// and never leave the server. Normalization is ported from the Node/Express plaid.js unchanged.

const HOSTS = { sandbox: 'https://sandbox.plaid.com', production: 'https://production.plaid.com' };
const enc = new TextEncoder();
const dec = new TextDecoder();
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// ---------- Token sealing ----------

const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const toB64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));

async function aesKey(env) {
  return crypto.subtle.importKey('raw', fromB64(env.ENC_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(text));
  return `${toB64(iv)}.${toB64(ct)}`;
}
export async function unseal(env, sealed) {
  const [iv, ct] = sealed.split('.');
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, await aesKey(env), fromB64(ct)));
}

// ---------- Plaid HTTP ----------

export class PlaidError extends Error {
  constructor(status, body) {
    super((body && (body.error_message || body.display_message)) || `Plaid request failed (${status})`);
    this.httpStatus = status;
    this.code = body && body.error_code;
    this.displayMessage = body && body.display_message;
  }
}

const plaidEnv = env => (HOSTS[env.PLAID_ENV] ? env.PLAID_ENV : 'sandbox');
export const isConfigured = env => Boolean(env.PLAID_CLIENT_ID && env.PLAID_SECRET);

async function plaidPost(env, path, body) {
  if (!isConfigured(env)) throw new PlaidError(503, { error_code: 'NOT_CONFIGURED', error_message: 'Plaid credentials are missing on the server.' });
  const res = await fetch(HOSTS[plaidEnv(env)] + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, ...body })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new PlaidError(res.status, data);
  return data;
}

// ---------- Normalization ----------

export function brokerName(institutionName) {
  const n = String(institutionName || '');
  if (/fidelity/i.test(n)) return 'Fidelity';
  if (/e\s*\*?\s*trade|morgan\s+stanley/i.test(n)) return 'E*TRADE';
  if (/schwab/i.test(n)) return 'Schwab';
  return n || 'Linked account';
}

export function accountLabel(acct) {
  if (!acct) return '';
  const name = acct.official_name || acct.name || 'Account';
  return acct.mask ? `${name} …${acct.mask}` : name;
}

const OCC_RE = /^([A-Z.]{1,6})\s*(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

// Map a Plaid security to the app's identity fields, or null if it isn't tradable.
export function securityIdentity(sec) {
  if (!sec) return null;
  const oc = sec.option_contract;
  if (oc && oc.underlying_security_ticker && oc.expiration_date && oc.strike_price != null) {
    return {
      type: 'option',
      ticker: String(oc.underlying_security_ticker).toUpperCase(),
      expiration: oc.expiration_date,
      strike: Number(oc.strike_price),
      option_type: String(oc.contract_type || '').toLowerCase() === 'put' ? 'P' : 'C'
    };
  }
  const sym = String(sec.ticker_symbol || '').toUpperCase().replace(/^O:/, '');
  const occ = sym.replace(/\s+/g, ' ').match(OCC_RE) || sym.replace(/\s+/g, '').match(OCC_RE);
  if (occ) {
    return {
      type: 'option',
      ticker: occ[1],
      expiration: `20${occ[2]}-${occ[3]}-${occ[4]}`,
      strike: Number(occ[6]) / 1000,
      option_type: occ[5]
    };
  }
  if (sec.is_cash_equivalent || sec.type === 'cash') return null;
  if (!sym || !/^[A-Z][A-Z.]*$/.test(sym)) return null;
  return { type: 'stock', ticker: sym };
}

const near = (a, b) => Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * 0.02);

// Brokers report option size/price inconsistently (contracts vs. shares, per-share vs. per-contract
// price). Use the reported total to work out which convention applies.
export function normalizeOptionSize(rawQty, rawPrice, total, hint = null) {
  const q = Math.abs(Number(rawQty) || 0);
  const p = Math.abs(Number(rawPrice) || 0);
  const t = Math.abs(Number(total) || 0);
  if (!q) return { contracts: 0, pricePerShare: p, convention: null };
  if (t && p) {
    if (near(q * p * 100, t)) return { contracts: q, pricePerShare: p, convention: 'contracts' };
    if (near(q * p, t)) {
      const shares = hint ? hint === 'shares' : (q >= 100 && q % 100 === 0);
      return shares
        ? { contracts: q / 100, pricePerShare: p, convention: 'shares' }
        : { contracts: q, pricePerShare: p / 100, convention: 'contracts' };
    }
  }
  if (hint === 'shares') return { contracts: q / 100, pricePerShare: p, convention: 'shares' };
  return { contracts: q, pricePerShare: p, convention: null };
}

export function normalizeHoldings(resp, broker) {
  const secs = new Map((resp.securities || []).map(s => [s.security_id, s]));
  const accts = new Map((resp.accounts || []).map(a => [a.account_id, a]));
  const out = [];
  out.optionConvention = null;
  for (const h of resp.holdings || []) {
    const id = securityIdentity(secs.get(h.security_id));
    if (!id) continue;
    const rawQty = Number(h.quantity) || 0;
    if (!(rawQty > 0)) continue; // short positions are tracked as cashflow legs
    const costBasis = h.cost_basis != null ? Math.abs(Number(h.cost_basis)) : NaN;
    let quantity = rawQty;
    let entryPrice = NaN;
    if (id.type === 'option') {
      const n = normalizeOptionSize(rawQty, h.institution_price, h.institution_value);
      quantity = n.contracts;
      if (n.convention && !out.optionConvention) out.optionConvention = n.convention;
      if (isFinite(costBasis) && quantity) entryPrice = costBasis / (quantity * 100);
    } else if (isFinite(costBasis) && quantity) {
      entryPrice = costBasis / quantity;
    }
    out.push({ source: broker, account: accountLabel(accts.get(h.account_id)), ...id, quantity, entryPrice, costBasis });
  }
  return out;
}

export function transactionAction(tx, id, sellShortIdentities, idKey) {
  const type = String(tx.type || '').toLowerCase();
  const sub = String(tx.subtype || '').toLowerCase();
  if (sub === 'sell short') return 'cashflow_open';
  if (sub === 'buy to cover') return 'cashflow_close';
  if (id.type === 'option' && (sub === 'expire' || sub === 'assignment' || sub === 'exercise')) {
    return sellShortIdentities.has(idKey) ? 'cashflow_close' : 'close';
  }
  if (type === 'buy') return 'open';
  if (type === 'sell') return 'close';
  if (type === 'transfer' && id.type === 'stock') {
    const q = Number(tx.quantity) || 0;
    if (q > 0) return 'open';
    if (q < 0) return 'close';
  }
  return null;
}

function identityKey(id) {
  return id.type === 'option' ? `${id.ticker}|${id.expiration}|${id.strike}|${id.option_type}` : id.ticker;
}

function tradeRows(transactions, securities) {
  const secs = new Map((securities || []).map(s => [s.security_id, s]));
  const rows = [];
  for (const tx of transactions) {
    const id = securityIdentity(secs.get(tx.security_id));
    rows.push({ tx, id, key: id ? identityKey(id) : null });
  }
  const sellShort = new Set(rows.filter(r => r.id && String(r.tx.subtype || '').toLowerCase() === 'sell short').map(r => r.key));
  for (const r of rows) r.action = r.id ? transactionAction(r.tx, r.id, sellShort, r.key) : null;
  return rows;
}

export function normalizeTransactions(transactions, securities, accounts, broker, optionConvention = null) {
  const accts = new Map((accounts || []).map(a => [a.account_id, a]));
  const out = [];
  for (const { tx, id, action } of tradeRows(transactions, securities)) {
    if (!action) continue;
    const sub = String(tx.subtype || '').toLowerCase();
    let quantity = Math.abs(Number(tx.quantity) || 0);
    let price = Math.abs(Number(tx.price) || 0);
    if (id.type === 'option') {
      const gross = Math.abs(Number(tx.amount) || 0) - Math.abs(Number(tx.fees) || 0) * Math.sign(Number(tx.amount) || 0);
      const n = normalizeOptionSize(quantity, price, Math.abs(gross), optionConvention);
      quantity = n.contracts;
      price = n.pricePerShare;
    }
    if (sub === 'expire' && id.type === 'option') price = 0;
    out.push({
      source: broker,
      account: accountLabel(accts.get(tx.account_id)),
      date: tx.date,
      action,
      ...id,
      quantity,
      price,
      plaidSubtype: sub || String(tx.type || ''),
      id: tx.investment_transaction_id,
      amount: Number(tx.amount) || 0,
      fees: Number(tx.fees) || 0
    });
  }
  return out;
}

// Cash movements: investment transactions that are not trades. amount is signed from the owner's
// side (positive = money into the brokerage account), i.e. the inverse of Plaid's amount.
export function normalizeCash(transactions, securities, accounts, broker) {
  const accts = new Map((accounts || []).map(a => [a.account_id, a]));
  const out = [];
  for (const { tx, action } of tradeRows(transactions, securities)) {
    if (action) continue;
    const plaidAmount = Number(tx.amount) || 0;
    if (!plaidAmount) continue;
    const amount = -plaidAmount;
    const type = String(tx.type || '').toLowerCase();
    const sub = String(tx.subtype || '').toLowerCase();
    let kind = 'other';
    if (sub.includes('dividend')) kind = 'dividend';
    else if (sub.startsWith('interest')) kind = 'interest';
    else if (type === 'fee') kind = 'fee';
    else if ((type === 'cash' || type === 'transfer') && /^(deposit|contribution|withdrawal|transfer)$/.test(sub)) {
      kind = amount > 0 ? 'deposit' : 'withdrawal';
    }
    out.push({
      id: tx.investment_transaction_id,
      source: broker,
      account: accountLabel(accts.get(tx.account_id)),
      date: tx.date,
      kind,
      amount,
      description: tx.name || ''
    });
  }
  return out;
}

// ---------- Items ----------

const parseAccounts = s => { try { return JSON.parse(s) || []; } catch { return []; } };

export function publicItem(row) {
  return {
    item_id: row.item_id,
    institution: row.institution,
    institution_id: row.institution_id || null,
    broker: row.broker,
    accounts: parseAccounts(row.accounts),
    created_at: new Date(row.created_at).toISOString(),
    last_synced_at: row.last_synced_at ? new Date(row.last_synced_at).toISOString() : null,
    needs_reauth: Boolean(row.needs_reauth)
  };
}

const note = (env, event, detail) =>
  env.DB.prepare('INSERT INTO plaid_log (at, event, detail) VALUES (?,?,?)').bind(Date.now(), event, String(detail ?? '').slice(0, 800)).run()
    .then(() => env.DB.prepare('DELETE FROM plaid_log WHERE at < ?').bind(Date.now() - 14 * 86400000).run()).catch(() => {});

const sleep = ms => new Promise(r => setTimeout(r, ms));
const isoDate = d => d.toISOString().slice(0, 10);

// ---------- Shared connections (read through the Paths Worker) ----------

export async function sharedFetch(env, path, init = {}) {
  if (!env.PATHS || !env.BRIDGE_KEY) return null;
  try {
    const res = await env.PATHS.fetch('https://paths.internal' + path, {
      ...init,
      headers: { 'content-type': 'application/json', 'x-bridge-key': env.BRIDGE_KEY }
    });
    if (res.status !== 200) {
      await note(env, 'bridge-failed', `${path} ${res.status}`);
      return null;
    }
    return await res.json();
  } catch (e) {
    await note(env, 'bridge-failed', `${path} ${e && e.message}`);
    return null;
  }
}

const sharedFilter = env => String(env.SHARED_INSTITUTIONS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
const sharedMatches = (env, institution) => {
  const f = sharedFilter(env);
  return f.includes('*') || f.some(x => String(institution || '').toLowerCase().includes(x));
};

async function sharedItems(env) {
  if (!sharedFilter(env).length) return [];
  const d = await sharedFetch(env, '/api/internal/investments/items', { method: 'GET' });
  return d && Array.isArray(d.items) ? d.items.filter(i => sharedMatches(env, i.institution)) : [];
}

const SHARED_NO_INVESTMENTS = ['ADDITIONAL_CONSENT_REQUIRED', 'PRODUCTS_NOT_SUPPORTED', 'NO_INVESTMENT_ACCOUNTS'];

function friendlyError(err, code) {
  if (code === 'PRODUCT_NOT_READY') return 'Plaid is still pulling data from this account. Try again in a minute or two.';
  if (SHARED_NO_INVESTMENTS.includes(code)) return 'This connection was made in Paths without investment access. Reconnect it in Paths to share trades.';
  return err;
}

// Normalize one item's raw Plaid data (holdings response + all transaction pages); used for own and shared items.
function normalizeItem(broker, h, txPages) {
  const itemHoldings = normalizeHoldings(h, broker);
  const securities = [...(h.securities || []), ...txPages.securities];
  const accounts = [...(h.accounts || []), ...txPages.accounts];
  const itemTx = normalizeTransactions(txPages.transactions, securities, accounts, broker, itemHoldings.optionConvention);
  const itemCash = normalizeCash(txPages.transactions, securities, accounts, broker);
  const balances = (h.accounts || []).map(a => {
    const b = a.balances || {};
    return { source: broker, account: accountLabel(a), cash: b.available != null ? b.available : null, value: b.current != null ? b.current : null };
  });
  return { itemHoldings, itemTx, itemCash, balances };
}

// ---------- Sync ----------

export async function runSync(env, { refresh = false, days = 730 } = {}) {
  const shared = await sharedItems(env);
  if (!isConfigured(env) && !shared.length) throw new PlaidError(503, { error_code: 'NOT_CONFIGURED', error_message: 'Plaid credentials are missing on the server.' });
  days = Math.min(730, Math.max(1, Number(days) || 730));
  const end = new Date();
  const start = new Date(end.getTime() - days * 86400000);
  const { results: rows } = isConfigured(env) ? await env.DB.prepare('SELECT * FROM plaid_item ORDER BY created_at').all() : { results: [] };
  const items = [], holdings = [], transactions = [], cash = [], balances = [];

  for (const item of rows) {
    const r = { item_id: item.item_id, institution: item.institution, broker: item.broker, ok: false, holdings: 0, transactions: 0, cash: 0, refreshed: false, error: null, error_code: null, needs_reauth: false, synced_at: null };
    try {
      const token = await unseal(env, item.token);
      if (refresh) {
        try {
          await plaidPost(env, '/investments/refresh', { access_token: token });
          r.refreshed = true;
          await sleep(4000); // refresh is asynchronous; give the broker a moment
        } catch (err) {
          r.refresh_error = err.displayMessage || err.message;
        }
      }
      const h = await plaidPost(env, '/investments/holdings/get', { access_token: token });
      const pages = { transactions: [], securities: [], accounts: [] };
      let offset = 0, total = Infinity;
      while (offset < total) {
        const t = await plaidPost(env, '/investments/transactions/get', {
          access_token: token, start_date: isoDate(start), end_date: isoDate(end), options: { count: 500, offset }
        });
        total = t.total_investment_transactions || 0;
        pages.securities.push(...(t.securities || []));
        pages.accounts.push(...(t.accounts || []));
        const batch = t.investment_transactions || [];
        pages.transactions.push(...batch);
        if (!batch.length) break;
        offset += batch.length;
      }
      const { itemHoldings, itemTx, itemCash, balances: itemBalances } = normalizeItem(item.broker, h, pages);
      holdings.push(...itemHoldings);
      transactions.push(...itemTx);
      cash.push(...itemCash);
      balances.push(...itemBalances);
      r.ok = true;
      r.holdings = itemHoldings.length;
      r.transactions = itemTx.length;
      r.cash = itemCash.length;
      r.synced_at = new Date().toISOString();
    } catch (err) {
      r.error = friendlyError(err.displayMessage || err.message, err.code);
      r.error_code = err.code || null;
      if (['ITEM_LOGIN_REQUIRED', 'PENDING_EXPIRATION', 'PENDING_DISCONNECT'].includes(err.code)) r.needs_reauth = true;
      if (!(err instanceof PlaidError)) console.log('plaid sync error', item.item_id, err && err.message);
    }
    items.push(r);
  }

  const ownCount = items.length;
  if (shared.length) {
    const d = await sharedFetch(env, '/api/internal/investments', {
      method: 'POST', body: JSON.stringify({ item_ids: shared.map(i => i.item_id), days, refresh })
    });
    for (const it of (d && d.items) || []) {
      const broker = brokerName(it.institution);
      const r = { item_id: 'paths:' + it.item_id, institution: it.institution, broker, shared: true, ok: false, holdings: 0, transactions: 0, cash: 0, refreshed: Boolean(it.refreshed), error: null, error_code: null, needs_reauth: false, synced_at: null };
      if (it.refresh_error) r.refresh_error = it.refresh_error;
      try {
        if (!it.ok || !it.holdings) throw Object.assign(new Error(it.error || 'Paths could not read this connection.'), { code: it.error_code });
        const n = normalizeItem(broker, it.holdings, { transactions: it.transactions || [], securities: it.securities || [], accounts: it.accounts || [] });
        holdings.push(...n.itemHoldings);
        transactions.push(...n.itemTx);
        cash.push(...n.itemCash);
        balances.push(...n.balances);
        r.ok = true;
        r.holdings = n.itemHoldings.length;
        r.transactions = n.itemTx.length;
        r.cash = n.itemCash.length;
        r.synced_at = new Date().toISOString();
      } catch (err) {
        r.error = friendlyError(err.message, err.code);
        r.error_code = err.code || null;
        r.needs_reauth = Boolean(it.needs_login) || ['ITEM_LOGIN_REQUIRED', 'PENDING_EXPIRATION', 'PENDING_DISCONNECT'].includes(err.code);
      }
      items.push(r);
    }
  }

  const stmts = [];
  for (const r of items.slice(0, ownCount)) {
    if (r.ok) stmts.push(env.DB.prepare('UPDATE plaid_item SET last_synced_at = ?, needs_reauth = 0 WHERE item_id = ?').bind(Date.parse(r.synced_at), r.item_id));
    else if (r.needs_reauth) stmts.push(env.DB.prepare('UPDATE plaid_item SET needs_reauth = 1 WHERE item_id = ?').bind(r.item_id));
  }
  const fetchedAt = Date.now();
  const body = { env: plaidEnv(env), fetched_at: new Date(fetchedAt).toISOString(), items, holdings, transactions, cash, balances };
  stmts.push(env.DB.prepare('INSERT INTO plaid_snapshot (id, body, fetched_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at')
    .bind(JSON.stringify(body), fetchedAt));
  await env.DB.batch(stmts);
  return body;
}

export async function scheduledSync(env) {
  try {
    await runSync(env, { refresh: false, days: 730 });
  } catch (e) {
    console.log('scheduled plaid sync failed', e && e.code, e && e.message);
    await note(env, 'cron-failed', `${(e && e.code) || ''} ${e && e.message}`);
  }
}

// ---------- Routes ----------

const SHARED_ITEM = { error: 'shared_item', message: 'This connection is managed in Paths.' };

export async function handlePlaid(request, env, url) {
  const path = url.pathname;
  const method = request.method;
  const readBody = async () => { try { return (await request.json()) || {}; } catch { return {}; } };
  try {
    if (path === '/api/plaid/status' && method === 'GET') {
      const { results } = await env.DB.prepare('SELECT * FROM plaid_item ORDER BY created_at').all();
      const shared = await sharedItems(env);
      let synced = new Map();
      if (shared.length) {
        const snap = await env.DB.prepare('SELECT body FROM plaid_snapshot WHERE id = 1').first();
        try { synced = new Map(((snap && JSON.parse(snap.body).items) || []).map(i => [i.item_id, i.synced_at])); } catch { /* no snapshot */ }
      }
      const sharedOut = shared.map(i => ({
        item_id: 'paths:' + i.item_id,
        institution: i.institution,
        institution_id: null,
        broker: brokerName(i.institution),
        accounts: (i.accounts || []).map(a => ({ name: a.mask ? `${a.name || 'Account'} …${a.mask}` : (a.name || 'Account'), type: a.type, subtype: a.subtype })),
        created_at: null,
        last_synced_at: synced.get('paths:' + i.item_id) || null,
        needs_reauth: Boolean(i.needs_login),
        shared: true
      }));
      return json({ configured: isConfigured(env) || sharedOut.length > 0, env: plaidEnv(env), items: [...results.map(publicItem), ...sharedOut] });
    }

    if (path === '/api/plaid/latest' && method === 'GET') {
      const row = await env.DB.prepare('SELECT body FROM plaid_snapshot WHERE id = 1').first();
      return json(row ? JSON.parse(row.body) : { fetched_at: null });
    }

    if (path === '/api/plaid/link-token' && method === 'POST') {
      const body = await readBody();
      const req = { client_name: 'Heresy Portfolio', user: { client_user_id: 'heresy-portfolio-owner' }, country_codes: ['US'], language: 'en' };
      if (String(body.item_id || '').startsWith('paths:')) return json(SHARED_ITEM, 400);
      if (body.item_id) { // update mode: re-authenticate an existing login
        const item = await env.DB.prepare('SELECT token FROM plaid_item WHERE item_id = ?').bind(body.item_id).first();
        if (!item) return json({ error: 'item_not_found', message: 'That linked account no longer exists.' }, 404);
        req.access_token = await unseal(env, item.token);
      }
      // New links first use the same product set as the Paths app (the one Schwab/Fidelity OAuth access was
      // granted for); accounts without Transactions fall back to Investments only.
      const variants = body.item_id ? [{}] : [
        { products: ['transactions'], optional_products: ['investments'] },
        { products: ['investments'] }
      ];
      let lastErr;
      for (const v of variants) {
        // OAuth brokers return to this address; it must be an allowed redirect URI in the Plaid dashboard.
        for (const redirect of [true, false]) {
          try {
            const d = await plaidPost(env, '/link/token/create', { ...req, ...v, ...(redirect ? { redirect_uri: `${url.origin}/` } : {}) });
            return json({ link_token: d.link_token, redirect, products: v.products || null });
          } catch (e) {
            lastErr = e;
            if (e.code === 'INVALID_PRODUCT') break;
            if (!(redirect && ['INVALID_FIELD', 'INVALID_REQUEST'].includes(e.code))) throw e;
          }
        }
      }
      throw lastErr;
    }

    if (path === '/api/plaid/exchange' && method === 'POST') {
      const { public_token: publicToken, institution } = await readBody();
      if (typeof publicToken !== 'string' || !publicToken) return json({ error: 'missing_public_token', message: 'No public token supplied.' }, 400);
      const ex = await plaidPost(env, '/item/public_token/exchange', { public_token: publicToken });
      const instName = String((institution && institution.name) || 'Linked account').slice(0, 80);
      const instId = (institution && institution.institution_id) || null;
      const dup = instId
        ? await env.DB.prepare('SELECT item_id FROM plaid_item WHERE institution_id = ? AND item_id != ?').bind(instId, ex.item_id).first()
        : null;
      const created = Date.now();
      // Save the connection first so a failing accounts fetch cannot lose it.
      await env.DB.prepare(
        `INSERT INTO plaid_item (item_id, institution, institution_id, broker, token, accounts, created_at, needs_reauth)
         VALUES (?,?,?,?,?,'[]',?,0)
         ON CONFLICT(item_id) DO UPDATE SET token = excluded.token, institution = excluded.institution, institution_id = excluded.institution_id, broker = excluded.broker, needs_reauth = 0`
      ).bind(ex.item_id, instName, instId, brokerName(instName), await seal(env, ex.access_token), created).run();
      await note(env, 'exchange:saved', instName);
      try {
        const acc = await plaidPost(env, '/accounts/get', { access_token: ex.access_token });
        const all = acc.accounts || [];
        const investment = all.filter(a => a.type === 'investment');
        const accounts = (investment.length ? investment : all).map(a => ({ name: accountLabel(a), type: a.type, subtype: a.subtype }));
        await env.DB.prepare('UPDATE plaid_item SET accounts = ? WHERE item_id = ?').bind(JSON.stringify(accounts), ex.item_id).run();
      } catch { /* accounts are display-only */ }
      const row = await env.DB.prepare('SELECT * FROM plaid_item WHERE item_id = ?').bind(ex.item_id).first();
      return json({ item: publicItem(row), duplicate_of: dup ? dup.item_id : null });
    }

    if (method === 'DELETE' && path.startsWith('/api/plaid/items/paths:')) return json(SHARED_ITEM, 400);
    const del = path.match(/^\/api\/plaid\/items\/([\w-]+)$/);
    if (del && method === 'DELETE') {
      const item = await env.DB.prepare('SELECT token FROM plaid_item WHERE item_id = ?').bind(del[1]).first();
      if (!item) return json({ error: 'item_not_found', message: 'That linked account no longer exists.' }, 404);
      try {
        await plaidPost(env, '/item/remove', { access_token: await unseal(env, item.token) });
      } catch (err) {
        if (err.code !== 'ITEM_NOT_FOUND' && err.code !== 'INVALID_ACCESS_TOKEN') throw err;
      }
      await env.DB.prepare('DELETE FROM plaid_item WHERE item_id = ?').bind(del[1]).run();
      return json({ ok: true });
    }

    if (path === '/api/plaid/sync' && method === 'POST') {
      const body = await readBody();
      return json(await runSync(env, { refresh: Boolean(body.refresh), days: body.days }));
    }
  } catch (err) {
    const status = err.code === 'NOT_CONFIGURED' ? 503 : (err.httpStatus && err.httpStatus < 500 ? 400 : 502);
    if (!(err instanceof PlaidError)) console.log('plaid route error', path, err && err.message);
    await note(env, 'server-error', `${path} ${err.code || ''} ${err.message}`);
    return json({ error: err.code || 'plaid_error', message: err.displayMessage || err.message }, status);
  }
  return json({ error: 'Not found' }, 404);
}
