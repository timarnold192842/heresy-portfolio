CREATE TABLE IF NOT EXISTS state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  rev INTEGER NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  device TEXT
);
CREATE TABLE IF NOT EXISTS state_history (
  rev INTEGER PRIMARY KEY,
  body TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  device TEXT
);
CREATE TABLE IF NOT EXISTS login_fail (
  at INTEGER NOT NULL,
  ip TEXT
);
CREATE TABLE IF NOT EXISTS plaid_item (
  item_id TEXT PRIMARY KEY,
  institution TEXT NOT NULL,
  institution_id TEXT,
  broker TEXT,
  token TEXT NOT NULL,
  accounts TEXT,
  created_at INTEGER NOT NULL,
  last_synced_at INTEGER,
  needs_reauth INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS plaid_snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS plaid_log (at INTEGER NOT NULL, event TEXT NOT NULL, detail TEXT);
