-- ============================================================
-- 001 — Verified contacts, notification governance, files,
--       telemetry, analytics, consent and data-subject rights.
--
-- B2C model: ownership is user_id. No tenants table.
-- ============================================================

-- ─── CONTACTS ────────────────────────────────────────────────
-- Replaces the single users.email / users.phone columns as the
-- source of truth for *where to reach a user*. users.email is
-- retained as the login identifier.
CREATE TABLE IF NOT EXISTS user_contacts (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  contact_type     TEXT NOT NULL CHECK (contact_type IN ('email', 'phone')),
  label            TEXT NOT NULL DEFAULT 'primary',

  contact_value    TEXT NOT NULL,   -- as the user typed it
  normalized_value TEXT NOT NULL,   -- lowercased email / E.164 phone

  is_primary       INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  is_verified      INTEGER NOT NULL DEFAULT 0 CHECK (is_verified IN (0,1)),
  verified_at      TEXT,

  consent_status   TEXT NOT NULL DEFAULT 'unknown'
                   CHECK (consent_status IN ('unknown','granted','withdrawn','not_required')),
  consented_at         TEXT,
  consent_withdrawn_at TEXT,

  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now')),

  UNIQUE (contact_type, normalized_value)
);

CREATE INDEX IF NOT EXISTS idx_user_contacts_user   ON user_contacts(user_id);
CREATE INDEX IF NOT EXISTS idx_user_contacts_lookup ON user_contacts(contact_type, normalized_value);

-- At most one primary per type per user, enforced by the database rather
-- than by application convention.
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_primary_email_per_user
  ON user_contacts(user_id) WHERE contact_type = 'email' AND is_primary = 1;
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_primary_phone_per_user
  ON user_contacts(user_id) WHERE contact_type = 'phone' AND is_primary = 1;

-- ─── VERIFICATION CHALLENGES ─────────────────────────────────
-- Codes are stored hashed: a database leak must not yield usable OTPs.
CREATE TABLE IF NOT EXISTS verification_challenges (
  id           TEXT PRIMARY KEY,
  contact_id   TEXT NOT NULL REFERENCES user_contacts(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  code_hash    TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,

  expires_at   TEXT NOT NULL,
  consumed_at  TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_verif_contact ON verification_challenges(contact_id, consumed_at);

-- ─── NOTIFICATION PREFERENCES ────────────────────────────────
CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id                   TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,

  email_transactional       INTEGER NOT NULL DEFAULT 1,
  email_research_updates    INTEGER NOT NULL DEFAULT 1,
  email_marketing           INTEGER NOT NULL DEFAULT 0,

  sms_transactional         INTEGER NOT NULL DEFAULT 0,
  sms_security              INTEGER NOT NULL DEFAULT 1,

  whatsapp_transactional    INTEGER NOT NULL DEFAULT 0,
  whatsapp_research_updates INTEGER NOT NULL DEFAULT 0,

  quiet_hours_enabled       INTEGER NOT NULL DEFAULT 0,
  quiet_hours_start         TEXT,
  quiet_hours_end           TEXT,

  timezone                  TEXT NOT NULL DEFAULT 'Africa/Nairobi',
  updated_at                TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ─── DELIVERY AUDIT ──────────────────────────────────────────
-- idempotency_key is UNIQUE: this is what makes BullMQ retries safe.
CREATE TABLE IF NOT EXISTS notification_deliveries (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  channel             TEXT NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  template_key        TEXT NOT NULL,

  recipient_masked    TEXT NOT NULL,   -- never the full address

  provider            TEXT NOT NULL,
  provider_message_id TEXT,

  status              TEXT NOT NULL
                      CHECK (status IN ('queued','processing','sent','delivered',
                                        'failed','suppressed','cancelled')),
  failure_code        TEXT,
  failure_message     TEXT,

  idempotency_key     TEXT NOT NULL UNIQUE,

  job_id              TEXT,
  queued_at           TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at             TEXT,
  delivered_at        TEXT,
  failed_at           TEXT
);

CREATE INDEX IF NOT EXISTS idx_delivery_user ON notification_deliveries(user_id, queued_at);
CREATE INDEX IF NOT EXISTS idx_delivery_job  ON notification_deliveries(job_id);

-- ─── FILES ───────────────────────────────────────────────────
-- Gives generated documents an owner. Previously /uploads was served by
-- static middleware behind requireAuth only, so any authenticated user
-- could fetch any file by guessing its name.
CREATE TABLE IF NOT EXISTS files (
  id                TEXT PRIMARY KEY,
  owner_user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  job_id            TEXT,
  original_filename TEXT NOT NULL,
  storage_key       TEXT NOT NULL UNIQUE,   -- path relative to UPLOADS_DIR
  storage_driver    TEXT NOT NULL DEFAULT 'local',
  mime_type         TEXT NOT NULL,
  size_bytes        INTEGER NOT NULL,

  visibility        TEXT NOT NULL DEFAULT 'private'
                    CHECK (visibility IN ('private','public')),

  expires_at        TEXT,                   -- retention window
  deleted_at        TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_files_owner ON files(owner_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_files_job   ON files(job_id);

-- ─── SESSIONS (token revocation) ─────────────────────────────
-- Without this a leaked JWT is valid until expiry; there is no logout.
CREATE TABLE IF NOT EXISTS user_sessions (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  refresh_token_hash TEXT UNIQUE,
  user_agent        TEXT,
  ip_address        TEXT,

  revoked_at        TEXT,
  last_used_at      TEXT,
  expires_at        TEXT NOT NULL,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id, revoked_at);

-- ─── CONSENT RECORDS ─────────────────────────────────────────
-- Required to evidence lawful basis under UK GDPR (LMS target is a UK
-- institution) and Kenya's Data Protection Act 2019.
CREATE TABLE IF NOT EXISTS consent_records (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  purpose      TEXT NOT NULL,   -- e.g. 'product_analytics', 'marketing_email'
  granted      INTEGER NOT NULL CHECK (granted IN (0,1)),
  policy_version TEXT,

  ip_address   TEXT,
  user_agent   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_consent_user ON consent_records(user_id, purpose, created_at);

-- ─── PRODUCT ANALYTICS ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS analytics_events (
  id          TEXT PRIMARY KEY,
  user_id     TEXT REFERENCES users(id) ON DELETE CASCADE,
  session_id  TEXT,

  event_name  TEXT NOT NULL,
  properties  TEXT,             -- JSON

  ip_address  TEXT,             -- purge on retention expiry
  user_agent  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_analytics_user  ON analytics_events(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_event ON analytics_events(event_name, created_at);

-- ─── DATA SUBJECT REQUESTS ───────────────────────────────────
CREATE TABLE IF NOT EXISTS data_subject_requests (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  request_type TEXT NOT NULL CHECK (request_type IN ('export','erasure')),
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','processing','completed','failed')),

  result_path  TEXT,
  error_msg    TEXT,
  requested_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_dsr_user ON data_subject_requests(user_id, status);

-- ─── USER PROFILE ENRICHMENT ─────────────────────────────────
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id           TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,

  institution       TEXT,
  course_or_program TEXT,
  academic_level    TEXT,
  field_of_study    TEXT,
  student_number    TEXT,
  country           TEXT,
  city              TEXT,

  locale            TEXT NOT NULL DEFAULT 'en',
  timezone          TEXT NOT NULL DEFAULT 'Africa/Nairobi',

  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ─── TELEMETRY: extend agent_runs ────────────────────────────
-- agent_runs already exists in schema.sql. These columns are added here
-- because editing the CREATE TABLE body would not affect existing databases.
ALTER TABLE agent_runs ADD COLUMN tokens_in       INTEGER;
ALTER TABLE agent_runs ADD COLUMN tokens_out      INTEGER;
ALTER TABLE agent_runs ADD COLUMN cost_usd        REAL;
ALTER TABLE agent_runs ADD COLUMN model           TEXT;
ALTER TABLE agent_runs ADD COLUMN search_queries  INTEGER;
ALTER TABLE agent_runs ADD COLUMN error_class     TEXT;
