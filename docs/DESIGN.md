# Heresy Portfolio — design and plan

A trade tracker for one person who trades from paid signal sheets ("ground truth"), fills the
orders by hand at Schwab and Fidelity, and wants to know: what do I hold and where, how does it
compare with the sheet, what needs action, and how am I really doing.

This file is the plan of record: what was decided, what is built, and what is left. Setup and
commands are in [../README.md](../README.md) and [../server/README.md](../server/README.md).
The repo holds no personal data; the GitHub Pages copy runs on fictional demo trades.

---

## 1. Goals

1. **Track positions**: what is open and closed, in which account, in which category
   (Asymmetric, Resource, Tactical Cashflow, Special Situations).
2. **Compare with the ground truth**: each category has its own signal sheet. Entries are made by
   hand after the signal, so actual prices and dates differ from the suggestions.
3. **Goals and alerts**: profit targets come only from the sheet; alert when they are reached.
4. **Performance over time**, without having to guess whether a purchase was paid for with new
   money or with the proceeds of an earlier sale.
5. **Low-effort upkeep**: broker data through Plaid instead of CSV exports; the same data on every
   device; usable on a phone.

## 2. Architecture

* **App**: `public/heresy.html`, one file, vanilla JS, no build step. Pure logic lives in
  `public/lib/` so it can be tested in Node:
  * `signals.js` (`HeresySignals`): signal-sheet parser, ground-truth report, alerts.
  * `capital.js` (`HeresyCapital`): P&L, returns, funding simulation, snapshots.
* **Server**: `server/`, one Cloudflare Worker + D1 database, same pattern as the Paths app.
  It serves the app and `/api`. Live at `https://heresy.tarnold.workers.dev`.
* **Static copy**: GitHub Pages serves `public/` with demo data, no sign-in and no sync.
* **Tests**: `npm test` (`tests/lib`, `tests/app`, `tests/server`).
* **Deploy**: `npm run stage`, then `cd server && npx wrangler deploy`.

### Sign-in and storage

* One passphrase (Worker secret `APP_PASSPHRASE`); session token = expiry + HMAC, 90 days.
* The whole portfolio is one JSON state (`schema: "heresy/1"`) with a revision number.
  `PUT /api/state` carries `If-Match: <rev>`; a stale save gets a 409 and the app asks which copy
  to keep. It never merges silently.
* A save that would drop more than half the trades is refused unless explicitly confirmed.
* The server keeps the last 50 revisions plus the last of each day (⋯ → Earlier versions).
* The browser copy is the working copy: saves go to local storage first, push after ~1.5 s, pull
  every 30 s and on focus. Offline edits retry.
* Settings that used to be per browser (categories, market-data provider and key) are part of the
  state, so they follow you to every device.
* State fields: `trades`, `display`, `settings`, `funding`, `snapshots`, `signalSheets`. Saves
  round-trip unknown fields.

### Secrets (Worker)

`APP_PASSPHRASE`, `SESSION_SECRET`, `ENC_KEY` (AES-GCM for Plaid tokens), `PLAID_CLIENT_ID`,
`PLAID_SECRET`, `BRIDGE_KEY`. Vars: `PLAID_ENV`, `SHARED_INSTITUTIONS`. Nothing secret is in the
repo. Market-data keys live in the synced state, not in the code.

## 3. Broker data (Plaid)

**Decision: read Schwab and Fidelity through the connections the Paths app already holds.**

Why: there are two Plaid accounts. Paths runs on a trial account that already has both brokers
linked but is out of connection slots. The pay-as-you-go account (whose keys are on this Worker)
has Investments enabled but has not completed Plaid's OAuth registration, so linking Schwab or
Fidelity directly fails with "isn't available yet".

How:

* Paths exposes `GET /api/internal/investments/items` and `POST /api/internal/investments`
  (`paths-planner/server/src/bridge.js`), reachable only with the shared `BRIDGE_KEY` header.
* This Worker calls them over a Cloudflare service binding (`PATHS`), filters to
  `SHARED_INSTITUTIONS` ("Charles Schwab,Fidelity"), and normalises the raw data with the same
  code as directly linked accounts. Shared items have ids `paths:<item_id>` and show "via Paths".
* If a broker asks for a new sign-in, that is done in Paths.
* Direct linking (`+ Link account`) still exists for the day the OAuth registration is done; it
  asks for Transactions + Investments first and falls back to Investments only.

What a sync returns: holdings (positions with cost basis), up to 24 months of investment
transactions (opens, closes, short-premium legs, expiries), cash movements (deposits,
withdrawals, dividends, interest, fees) and account balances. A daily cron stores the latest
pull; the app shows a badge on Import when there is unreviewed broker data.

**Nothing from the broker changes the portfolio until it is reviewed and applied.** CSV import
(Schwab, Fidelity) remains as a fallback.

## 4. Ground truth (signal sheets)

Sources, as named in the app and the report: **Heresy Financial** = the Heresy Financial website, whose per-category tables (signal sheets) are the ground truth; **Web App** = the trades tracked in this app; **Broker** = Schwab or Fidelity data arriving by sync or CSV.

One sheet per category. On the service's "Table of Open and Closed Trades" page: select all,
copy, paste into ⋯ → Ground truth. The category is detected from the page title. The last sheet
of each category is stored (`signalSheets[category]`) so the report can be reopened.

The report, per category:

* **Summary**: open/closed counts on the sheet and in the app, how many match.
* **Discrepancies**: sheet closed but still held; sheet open but closed in the app; expired with
  no exit recorded; in the app but not on the sheet; on the sheet but filed under another
  category (with "Move to"); in the app under this category but on another category's stored sheet (with "Move to"); in the Web App with no match but the same strike and type expiring on another date on Heresy Financial (possible wrong expiration, with a one-click fix).
* **Entries, yours vs. the sheet**: price difference with a verdict (same within 5%, paid more,
  paid less) and days late; for closed trades also exit vs. exit.
* **Targets**: the sheet's target exit and target share price against the trade's, with
  checkboxes and an Update button. Targets come only from here.
* Lists of sheet trades never taken and app trades not on the sheet.

Rules:

* Matching is by contract identity, then by time, because the same contract can be closed and
  reopened on the sheet and can be held in several lots.
* The sheet has no loss-exit column, so loss exits stay manual.
* Updating targets also records the sheet's entry price and date on the trade (for the slippage
  column). The report never changes entries, quantities or exits.

## 5. Alerts

Bell in the header and a "Needs attention" strip: target reached, near target (default 80%),
stop reached, share-price target reached, expiring (default 21 days; urgent at 5), sheet closed a
position still held, expired options with no exit recorded (one grouped item with a bulk
"Record as closed at $0"), new sheet signals not taken. Each category is checked only against
its own sheet. Optional browser notifications while the page is open.

## 6. Performance: new money vs. recycled proceeds

The old approach inferred "basis" as the peak capital ever deployed. That guessed at deposits,
depended on the order of same-day buys and sells, and gave category figures that did not add up
to the portfolio. It is replaced by two explicit things:

* **Figures that need no funding information.**
  * P&L in a date range = realized + unrealized + premium collected. It is additive: category
    figures sum to the total.
  * A date range includes every position open at any time in it, not just those entered in it.
  * Return on cards = P&L ÷ average capital invested (for open-only views: unrealized gain ÷ cost
    of open positions). Its sign always matches the P&L.
  * Charts use the time-weighted return against the S&P 500, which is unaffected by deposits or
    reinvestment, or dollars (market value vs. invested).
* **A funding ledger** (`state.funding`) for the cash side. Sales refill a cash pool, purchases
  spend it, and only purchases the pool cannot cover need new money. Those shortfalls are shown
  as suggestions to accept or edit; broker deposits and withdrawals are listed as candidates.
  Nothing is added automatically, because broker deposits may fund other things.

Supporting rules:

* An expired option with no recorded exit is treated as closed worthless on its expiry date.
* A position with no quote shows "—" and is valued at cost, with a note; it is never shown as a
  loss.
* Price history is cached in the browser (IndexedDB), fetched only for what is on screen, paced
  to stay under the provider's limit, and closed trades are never refetched.
* A daily snapshot of total and per-category value is stored so past days use observed values.

## 7. UI

Mobile-first; the same page on desktop.

* **Overview**: total P&L, return, day change, invested, value, S&P comparison; "Needs
  attention"; a category breakdown that sums to the total. Custom summary cards are still
  available, collapsed on phones.
* **Positions**: category tabs, Open / Closed / All, everything else behind Filters. Phone rows
  are two lines with a progress-to-target bar and an expiry chip; tapping opens a detail sheet
  with labelled actions. Desktop is a table with a row menu.
* Dialogs are bottom sheets on phones. Sticky bottom bar: Refresh, Add, Import, Alerts.
* Dark mode follows the system setting.

## 8. Known limits

* The market-data provider returns no history for most expired options, so older stretches of
  charts are approximate (entry and exit prices only).
* The first load on a new device fetches about 200 price histories in the background (a few
  minutes); after that they are cached.
* Alerts only fire while the page is open. No email or push.
* Fidelity returns every account under the login, so its cash movements include unrelated items
  (retirement-plan activity, money-market sweeps). They are candidates only.
* The desktop table keeps a previously saved column layout; the leaner default applies after
  Filters → Defaults.
* The Ground truth report has been run against real Asymmetric data only. The parser also reads the Resource-style, Tactical Cashflow and Special Situations layouts (checked on sample pastes). Tactical Cashflow short legs are parsed but not compared, because the app stores them as legs on the long trade.

## 9. Open items

Needs the owner:

1. Rotate the two market-data keys that were once hard-coded; they are still in this repo's git
   history, as are trades up to September 2026. Consider rewriting history or making the repo
   private.
2. First broker import: review the proposed changes against existing trades before applying.
3. Paste the sheets for Resource, Tactical Cashflow and Special Situations and check the reports.
4. Optional: complete Plaid's OAuth registration on the pay-as-you-go account to link brokers
   directly (needed for E*TRADE). That account bills per request.

Roadmap:

1. **Broker-import matching at scale**: the first sync brings roughly 900 transactions; check how
   well the review list matches existing trades and add bulk accept for clean matches.
2. **Account filter for shared connections**: choose which Fidelity/Schwab accounts count, to cut
   the cash-movement noise.
3. **Alerts when the page is closed**: a server-side check on the daily cron with email or push.
4. **Loss exits**: a source for them (the sheet's Notes pages, or manual rules per category).
5. **Option price history**: a provider or a server-side store that keeps expired-contract
   prices, so charts are accurate further back.
6. **E*TRADE**: CSV parser or direct Plaid link.
7. **Tax lots and wash sales**: out of scope for now.
