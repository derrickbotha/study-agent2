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

-- ─── Indexes ──────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_jobs_student ON jobs(student_id);
CREATE INDEX IF NOT EXISTS idx_jobs_status  ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_pipeline_job ON pipeline_steps(job_id);
CREATE INDEX IF NOT EXISTS idx_tx_user      ON wallet_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_lms_hash     ON lms_knowledge(url_hash);
