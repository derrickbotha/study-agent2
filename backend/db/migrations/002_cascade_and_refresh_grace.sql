-- ============================================================
-- 002 — ON DELETE CASCADE for user-owned tables, and a grace
--       window for refresh-token rotation.
-- ============================================================

-- ─── ON DELETE CASCADE ───────────────────────────────────────
-- wallets, wallet_transactions, agent_runs and payment_orders all reference
-- users(id) with no delete rule, so a hard DELETE of a user raises
-- SQLITE_CONSTRAINT_FOREIGNKEY. eraseUserData sidesteps it by tombstoning, but
-- any genuine deletion path (test cleanup, admin purge, failed signup rollback)
-- hits the wall.
--
-- SQLite cannot alter a foreign key in place, so each table is rebuilt:
-- create → copy → drop → rename. Nothing references these tables, so no other
-- schema object needs rewiring. Runs inside the migration transaction.

CREATE TABLE wallets_new (
  id      TEXT PRIMARY KEY,
  user_id TEXT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  balance REAL DEFAULT 0.0
);
INSERT INTO wallets_new (id, user_id, balance) SELECT id, user_id, balance FROM wallets;
DROP TABLE wallets;
ALTER TABLE wallets_new RENAME TO wallets;

CREATE TABLE wallet_transactions_new (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount           REAL NOT NULL,
  transaction_type TEXT NOT NULL,
  reference_id     TEXT,
  created_at       TEXT DEFAULT (datetime('now'))
);
INSERT INTO wallet_transactions_new (id, user_id, amount, transaction_type, reference_id, created_at)
  SELECT id, user_id, amount, transaction_type, reference_id, created_at FROM wallet_transactions;
DROP TABLE wallet_transactions;
ALTER TABLE wallet_transactions_new RENAME TO wallet_transactions;
CREATE INDEX IF NOT EXISTS idx_tx_user ON wallet_transactions(user_id);

CREATE TABLE agent_runs_new (
  id             TEXT PRIMARY KEY,
  job_id         TEXT,
  job_type       TEXT NOT NULL,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agent_name     TEXT NOT NULL,
  status         TEXT DEFAULT 'pending',
  input_summary  TEXT,
  output_summary TEXT,
  error_msg      TEXT,
  duration_ms    INTEGER,
  started_at     TEXT DEFAULT (datetime('now')),
  ended_at       TEXT,
  meta           TEXT,
  tokens_in      INTEGER,
  tokens_out     INTEGER,
  cost_usd       REAL,
  model          TEXT,
  search_queries INTEGER,
  error_class    TEXT
);
INSERT INTO agent_runs_new SELECT
  id, job_id, job_type, user_id, agent_name, status, input_summary, output_summary,
  error_msg, duration_ms, started_at, ended_at, meta, tokens_in, tokens_out,
  cost_usd, model, search_queries, error_class FROM agent_runs;
DROP TABLE agent_runs;
ALTER TABLE agent_runs_new RENAME TO agent_runs;
CREATE INDEX IF NOT EXISTS idx_agent_runs_job  ON agent_runs(job_id);
CREATE INDEX IF NOT EXISTS idx_agent_runs_user ON agent_runs(user_id);
CREATE INDEX IF NOT EXISTS idx_agent_runs_name ON agent_runs(agent_name);

CREATE TABLE payment_orders_new (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount        REAL NOT NULL,
  currency      TEXT DEFAULT 'usd',
  status        TEXT DEFAULT 'pending',
  provider      TEXT DEFAULT 'stripe',
  provider_ref  TEXT,
  provider_meta TEXT,
  job_id        TEXT,
  created_at    TEXT DEFAULT (datetime('now')),
  updated_at    TEXT DEFAULT (datetime('now'))
);
INSERT INTO payment_orders_new SELECT
  id, user_id, amount, currency, status, provider, provider_ref, provider_meta,
  job_id, created_at, updated_at FROM payment_orders;
DROP TABLE payment_orders;
ALTER TABLE payment_orders_new RENAME TO payment_orders;
CREATE INDEX IF NOT EXISTS idx_payments_user ON payment_orders(user_id);

-- jobs and online_tests deliberately keep RESTRICT semantics: deleting a user
-- with live work should fail loudly rather than silently discard it. Callers
-- delete the work first (see the purge path) or use eraseUserData.

-- ─── Refresh rotation grace window ───────────────────────────
-- Rotation invalidates the previous token immediately, so two browser tabs
-- refreshing at once would trip reuse detection and sign the user out. This
-- column holds recently-superseded token hashes with the time they were
-- replaced, as a JSON array of {h, t}; entries inside the grace window are
-- still accepted. Anything older is genuine reuse.
ALTER TABLE user_sessions ADD COLUMN recent_token_hashes TEXT;
