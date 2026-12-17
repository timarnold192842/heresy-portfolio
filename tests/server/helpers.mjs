import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const schema = readFileSync(fileURLToPath(new URL('../../server/schema.sql', import.meta.url)), 'utf8');

// Minimal D1 look-alike backed by node:sqlite.
export function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  const stmt = sql => ({
    sql,
    args: [],
    bind(...a) { this.args = a; return this; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
    async run() { db.prepare(sql).run(...this.args); return { success: true }; }
  });
  return {
    db,
    prepare: stmt,
    async batch(list) {
      db.exec('BEGIN');
      try { for (const s of list) await s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      return [];
    }
  };
}

export const b64key = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');

export function makeEnv(extra = {}) {
  return {
    DB: fakeD1(), APP_PASSPHRASE: 'open sesame', SESSION_SECRET: 'sess-secret', ENC_KEY: b64key(),
    PLAID_CLIENT_ID: 'cid', PLAID_SECRET: 'sec', PLAID_ENV: 'production',
    ASSETS: { fetch: async () => new Response('asset') }, ...extra
  };
}
