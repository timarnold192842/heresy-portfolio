# Heresy sync server

Cloudflare Worker + D1. Serves the app (static assets) and `/api` (login, synced state with revision history, Plaid Investments).

## Secrets
`APP_PASSPHRASE`, `SESSION_SECRET`, `ENC_KEY` (32 random bytes, base64), `PLAID_CLIENT_ID`, `PLAID_SECRET`, and optionally `BRIDGE_KEY` (see below).

## First-time setup (from `server/`)
```
npx wrangler d1 create heresy          # paste the id into wrangler.toml
npx wrangler d1 execute heresy --remote --file=schema.sql
npx wrangler secret put APP_PASSPHRASE
npx wrangler secret put SESSION_SECRET
npx wrangler secret put ENC_KEY        # e.g. openssl rand -base64 32
npx wrangler secret put PLAID_CLIENT_ID
npx wrangler secret put PLAID_SECRET
```
Add `https://<your-worker-domain>/` to Allowed redirect URIs in the Plaid dashboard (OAuth brokers).

## Deploy
```
node scripts/stage-server.mjs          # from the repo root: copies public/ to server/public/
cd server && npx wrangler deploy
```

## Local dev
Create `server/.dev.vars` (git-ignored) with the secrets above plus `PLAID_ENV=sandbox`, then:
```
npx wrangler d1 execute heresy --local --file=schema.sql
npx wrangler dev
```

## Tests
`node --test "tests/server/*.test.mjs"` from the repo root.

## Shared connections via Paths
Heresy can read Plaid Investments data through bank connections held by the `paths` Worker (same Cloudflare account), so no extra Plaid link slot is needed.
- `wrangler.toml`: service binding `PATHS` → `paths`; var `SHARED_INSTITUTIONS` (comma-separated, case-insensitive substring of the institution name; `*` = all).
- Secret `BRIDGE_KEY` must be set to the same value on both Workers (`npx wrangler secret put BRIDGE_KEY`).
- Calls `GET /api/internal/investments/items` and `POST /api/internal/investments` on Paths with an `x-bridge-key` header. Shared items appear with ids `paths:<item_id>`, are included in sync/cron, and can't be unlinked or re-linked here. If the bridge is missing or down, only Heresy's own items sync.
