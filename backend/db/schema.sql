-- ─── Users ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,
  email       TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  first_name  TEXT NOT NULL,
  last_name   TEXT,
  role        TEXT NOT NULL DEFAULT 'student',  -- student | researcher
  phone       TEXT,
  is_verified INTEGER DEFAULT 0,
  status      TEXT DEFAULT 'active',
  created_at  TEXT DEFAULT (datetime('now'))
);

-- ─── Jobs ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS jobs (
  id              TEXT PRIMARY KEY,
  student_id      TEXT NOT NULL REFERENCES users(id),
  title           TEXT NOT NULL,
  description     TEXT NOT NULL,
  subject         TEXT,
  academic_level  TEXT,
  paper_type      TEXT,
  citation_style  TEXT DEFAULT 'Harvard',
  proposed_price  REAL NOT NULL,
  deadline        TEXT NOT NULL,
  status          TEXT DEFAULT 'queued',
  -- LMS credentials (encrypted at app layer)
  lms_enabled     INTEGER DEFAULT 0,
  lms_url         TEXT,
  lms_username    TEXT,
  lms_password    TEXT,   -- AES encrypted
  lms_assign_id   TEXT,
  -- Delivery config
  delivery_options TEXT DEFAULT '["download"]',  -- JSON array
  notify_phone    TEXT,
  -- Output
  download_url    TEXT,
  submit_url      TEXT,
  lms_status      TEXT,
  error_msg       TEXT,
  created_at      TEXT DEFAULT (datetime('now')),
  updated_at      TEXT DEFAULT (datetime('now'))
);

-- ─── Pipeline Steps ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS pipeline_steps (
  id          TEXT PRIMARY KEY,
  job_id      TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  step_key    TEXT NOT NULL,   -- lms_scraping | researching | writing | etc.
  label       TEXT NOT NULL,
  tech        TEXT,
  status      TEXT DEFAULT 'pending',  -- pending | running | completed | failed | skipped
  started_at  TEXT,
  ended_at    TEXT,
  duration_s  REAL,
  note        TEXT,            -- log output, snippets, error details
  created_at  TEXT DEFAULT (datetime('now'))
);

-- ─── LMS Knowledge Graph ──────────────────────────────────────────
-- Caches scraped DOM maps so the same LMS site is never re-scraped
CREATE TABLE IF NOT EXISTS lms_knowledge (
  id            TEXT PRIMARY KEY,
  url_hash      TEXT UNIQUE NOT NULL,   -- SHA256 of LMS base URL
  base_url      TEXT NOT NULL,
  dom_map       TEXT,                   -- JSON: selector → meaning
  nav_links     TEXT,                   -- JSON: array of { text, href }
  course_data   TEXT,                   -- JSON: course structure
  last_scraped  TEXT DEFAULT (datetime('now')),
  scrape_count  INTEGER DEFAULT 1
);

-- ─── Wallet ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS wallets (
  id      TEXT PRIMARY KEY,
  user_id TEXT UNIQUE NOT NULL REFERENCES users(id),
  balance REAL DEFAULT 0.0
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id),
  amount           REAL NOT NULL,
  transaction_type TEXT NOT NULL,  -- deposit | escrow_lock | release | refund
  reference_id     TEXT,           -- job_id or external ref
  created_at       TEXT DEFAULT (datetime('now'))
);

-- ─── Online Tests ─────────────────────────────────────────────────
-- Separate from university LMS jobs — for standalone platform tests
-- (Oracle MyLearn, Coursera, etc.)
CREATE TABLE IF NOT EXISTS online_tests (
  id                  TEXT PRIMARY KEY,
  student_id          TEXT NOT NULL REFERENCES users(id),
  title               TEXT NOT NULL,
  platform_url        TEXT NOT NULL,     -- e.g. https://mylearn.oracle.com
  platform_username   TEXT NOT NULL,
  platform_password   TEXT NOT NULL,     -- stored as-is (same as lms_password in jobs)
  test_url            TEXT NOT NULL,     -- learning path / test URL
  instructions        TEXT,              -- user notes: which tests, special instructions
  status              TEXT DEFAULT 'queued',  -- queued | running | completed | failed
  result              TEXT,              -- JSON: { score, total, percentage, raw, screenshotPath }
  error_msg           TEXT,
  log_output          TEXT,              -- JSON array of timestamped log lines
  created_at          TEXT DEFAULT (datetime('now')),
  updated_at          TEXT DEFAULT (datetime('now'))
);

-- ─── Agent Runs (Orchestrator tracking) ──────────────────────────
-- Every pipeline execution is registered here for the orchestrator dashboard
CREATE TABLE IF NOT EXISTS agent_runs (
  id            TEXT PRIMARY KEY,
  job_id        TEXT,               -- references jobs(id) or online_tests(id)
  job_type      TEXT NOT NULL,      -- 'essay' | 'test'
  user_id       TEXT NOT NULL REFERENCES users(id),
  agent_name    TEXT NOT NULL,      -- e.g. 'lmsScraper', 'webResearcher', 'assignmentWriter'
  status        TEXT DEFAULT 'pending',  -- pending | running | completed | failed | skipped
  input_summary TEXT,               -- short description of what was passed in
  output_summary TEXT,              -- short description of output
  error_msg     TEXT,
  duration_ms   INTEGER,
  started_at    TEXT DEFAULT (datetime('now')),
  ended_at      TEXT,
  meta          TEXT                -- JSON: arbitrary extra data (tokens used, sources found, etc.)
);

-- ─── Payment Orders ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS payment_orders (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id),
  amount             REAL NOT NULL,
  currency           TEXT DEFAULT 'usd',
  status             TEXT DEFAULT 'pending',  -- pending | paid | failed | refunded
  provider           TEXT DEFAULT 'stripe',
  provider_ref       TEXT,                    -- Stripe PaymentIntent id or session id
  provider_meta      TEXT,                    -- JSON: full Stripe response snapshot
  job_id             TEXT,                    -- optional: which job this payment unlocks
  created_at         TEXT DEFAULT (datetime('now')),
  updated_at         TEXT DEFAULT (datetime('now'))
);

-- ─── Indexes ──────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_jobs_student    ON jobs(student_id);
CREATE INDEX IF NOT EXISTS idx_jobs_status     ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_pipeline_job    ON pipeline_steps(job_id);
CREATE INDEX IF NOT EXISTS idx_tx_user         ON wallet_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_lms_hash        ON lms_knowledge(url_hash);
CREATE INDEX IF NOT EXISTS idx_tests_student   ON online_tests(student_id);
CREATE INDEX IF NOT EXISTS idx_tests_status    ON online_tests(status);
CREATE INDEX IF NOT EXISTS idx_agent_runs_job  ON agent_runs(job_id);
CREATE INDEX IF NOT EXISTS idx_agent_runs_user ON agent_runs(user_id);
CREATE INDEX IF NOT EXISTS idx_agent_runs_name ON agent_runs(agent_name);
CREATE INDEX IF NOT EXISTS idx_payments_user   ON payment_orders(user_id);
