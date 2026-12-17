# Heresy Portfolio

A single-file dashboard (`public/heresy.html`, vanilla JS, no build step) for tracking trades, plus a small Cloudflare Worker (`server/`) that serves it, keeps your portfolio in sync across devices, and brokers Plaid account linking.

See [docs/DESIGN.md](docs/DESIGN.md) for the design, decisions and roadmap.

## Architecture

- **Worker (`server/`)** — serves `public/` as static assets and exposes `/api/*`: sign-in, the portfolio state (Cloudflare D1, with revision history), and Plaid. See [`server/README.md`](server/README.md) for the API and secrets.
- **App (`public/heresy.html`)** — keeps a copy in the browser and syncs it with the Worker.
- **GitHub Pages copy** — a demo only: fictional data from `public/heresy-trades.js`, no sign-in, no sync, nothing leaves the browser.

## Sign-in

On the synced site you get a passphrase prompt (the `APP_PASSPHRASE` secret). The session token is kept in `localStorage['heresy.sync.v1']`. **⋯ → Sign out** clears the token and the locally cached portfolio.

## Sync, conflicts and history

- Every change is saved to the browser at once and pushed to the Worker about 1.5 s later. The dot and text next to "Updated" show the status: synced, saving, offline (retries every 8 s), needs attention, signed out, or browser-only.
- The app pulls every 30 s, when the tab becomes visible and when the network returns. A newer server copy replaces this device's copy only when this device has no unsynced edits.
- If both sides changed, a banner asks which to keep (**Use the saved copy** / **Keep this device's version**). Changes are never merged silently. A save that would shrink the server's portfolio sharply asks before replacing it.
- **⋯ → Earlier versions…** lists saved revisions; **Restore** loads one and saves it as the newest.
- **Export JSON backup** / **Restore from JSON backup** still work; restores go through the same path and ask before shrinking the portfolio.
- Categories and market-data settings travel with the portfolio (`state.settings`). Unknown fields in the state and in trades are preserved on every save.

## Market data

Add a provider key in **⋯ → Market data settings**. The key is stored with your synced settings. Without a key, quotes are not fetched.

## Importing from your broker

Use **Import** (or **⋯ → Import / sync broker…**):

- **Linked accounts (Plaid)** — link Schwab, Fidelity or E*TRADE once, then press **Sync now**. Positions and trades flow into the review list; nothing changes until you click **Apply**. New broker data the Worker has stored shows as **Import •**.
- **CSV files** — per-broker instructions are in the dialog.

**Shared connections via Paths:** if the Paths Worker already holds your Schwab/Fidelity logins, Heresy reads Investments data through a server-to-server bridge (service binding `PATHS`, secret `BRIDGE_KEY`, var `SHARED_INSTITUTIONS`) and no extra Plaid slot is used. Shared items show "via Paths" and are managed there.

Plaid keys live only on the Worker (`PLAID_CLIENT_ID`, `PLAID_SECRET`); access tokens are stored encrypted. Plaid's free Trial plan allows 10 linked logins and unlinking does not free a slot — test in Sandbox first.

## Local development

Create `server/.dev.vars` (git-ignored):

```
APP_PASSPHRASE=dev-pass
SESSION_SECRET=<random string>
ENC_KEY=<openssl rand -base64 32>
# optional: PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ENV=sandbox
```

```bash
cd server && npx wrangler d1 execute heresy --local --file=schema.sql   # once
cd .. && npm run dev        # stages public/ into server/public and runs wrangler dev
npm test                    # unit tests
```

## Deploy

```bash
npm run stage
cd server && npx wrangler deploy
```

Set the secrets first with `npx wrangler secret put …` (see `server/README.md`). The GitHub Pages workflow (`.github/workflows/deploy-pages.yml`) publishes `public/` as a static demo.

## Your data

This repo holds no personal data: the only portfolio in it is the fictional demo in `public/heresy-trades.js`. Your real trades, settings and broker tokens live in the Worker's database. Keep JSON backups (`*.backup.json` is git-ignored) outside the repo.
