# ScholarAgent — Product Guide for AI Agents

> **Purpose:** This document is the authoritative reference for any AI agent (Claude, GPT, etc.) working on this codebase. Read this before making any changes.

> **Read [`KNOWLEDGE_GRAPH.md`](./KNOWLEDGE_GRAPH.md) first.** It is the canonical
> structural map — node index, import/call edges, DB writers, the full job
> lifecycle, and the invariants that break things. This guide covers product and
> ops; the knowledge graph covers structure and supersedes this file for any
> structural question. Keep it updated in the same change that alters structure.

---

## 1. What This Product Is

**ScholarAgent** is a SaaS platform that autonomously completes academic assignments for students. Users submit assignment details (or LMS credentials), and a multi-agent pipeline researches, writes, cites, formats, and optionally submits the work directly to the LMS.

**Revenue model:** Users pay per job via Stripe (credits wallet). Price = proposed_price set at job creation.

---

## 2. Architecture Overview

```
Browser (port 3002) — Next.js 14
     │ proxies /api/v1/* and /uploads/*
     ▼
Express API (port 8002)   ← JWT auth on every route
     │ enqueues jobs
     ▼
Redis (port 6379) — BullMQ
     │ agent-jobs queue (concurrency 5)
     │ test-jobs queue  (concurrency 2)
     ▼
agentWorker.js  ←→  pipeline.js / testPipeline.js
     │ runs agents sequentially
     ▼
SQLite (backend/data/scholar.db)
```

---

## 3. Key Files & Their Roles

### Backend
| File | Role |
|------|------|
| `server.js` | Express entry: helmet, CORS, rate limiting, route mounting |
| `middleware/auth.js` | JWT verification — requireAuth() middleware |
| `routes/auth.js` | Register, login, refresh, /me |
| `routes/jobs.js` | CRUD for essay jobs + pipeline status |
| `routes/tests.js` | CRUD for online tests (Oracle MyLearn etc.) |
| `routes/wallet.js` | Balance, deposit (test-mode), transactions |
| `routes/orchestrator.js` | Agent run tracking, health stats, run history |
| `routes/payments.js` | Stripe PaymentIntent creation + webhook handler |
| `routes/account.js` | Profile, contact, password management |
| `db/schema.sql` | All table definitions — single source of truth |
| `db/database.js` | SQLite init with WAL mode, foreign keys |
| `queue/queue.js` | BullMQ queue setup for both pipelines |
| `workers/agentWorker.js` | BullMQ consumer — runs runPipeline() and runTestPipeline() |
| `agents/pipeline.js` | 13-step essay orchestrator |
| `agents/testPipeline.js` | 2-step test orchestrator |
| `agents/lmsScraper.js` | Playwright: discovers assignments, scrapes briefs, submits DOCX |
| `agents/oracleScraper.js` | Playwright/Firefox: Oracle IDCS SSO + Shadow DOM + MFA handling |
| `agents/courseReader.js` | Extracts PDFs, DOCX, web pages → Markdown |
| `agents/webResearcher.js` | CrossRef + arXiv + DOAJ + Perplexity research |
| `agents/sourceNormalizer.js` | Deduplication + citation normalisation |
| `agents/assignmentWriter.js` | DeepSeek R1 → Claude fallback writer |
| `agents/assessmentAgent.js` | MCQ answering + test submission |
| `agents/htmlToMarkdown.js` | HTML → clean Markdown (Turndown) |
| `db/knowledgeGraph.js` | SQLite LMS DOM cache (getCachedKnowledge, saveKnowledge) |

### Frontend
| File | Role |
|------|------|
| `lib/api.ts` | All API calls + auto token-refresh on 401 |
| `app/dashboard/page.tsx` | User home with recent jobs + balance |
| `app/jobs/new/page.tsx` | Create job form with LMS toggle |
| `app/jobs/mine/page.tsx` | Paginated job list with live status |
| `app/jobs/[id]/page.tsx` | Job detail + live pipeline progress |
| `app/tests/new/page.tsx` | Online test creation |
| `app/tests/mine/page.tsx` | Test list |
| `app/tests/[id]/page.tsx` | Test detail with log tail + score card |
| `app/orchestrator/page.tsx` | **NEW** — agent health grid + run history table |
| `app/wallet/page.tsx` | Balance + deposit + transaction history |
| `app/account/page.tsx` | Profile settings |
| `components/layout/Sidebar.tsx` | Nav links (student/researcher role-gated) |
| `next.config.js` | API proxy + security headers (env-driven backend URL) |

---

## 4. Database Schema

### Core Tables
| Table | Purpose |
|-------|---------|
| `users` | Accounts (student/researcher roles) |
| `jobs` | Essay/assignment jobs with LMS credentials |
| `pipeline_steps` | 13 per-job step records (pending→running→completed/failed) |
| `online_tests` | Standalone test-taking jobs (Oracle MyLearn etc.) |
| `lms_knowledge` | DOM map cache keyed by SHA256 of LMS URL |
| `wallets` | Per-user balance |
| `wallet_transactions` | Ledger: deposit / escrow_lock / release / refund |
| `agent_runs` | **NEW** — every agent invocation tracked for orchestrator |
| `payment_orders` | **NEW** — Stripe payment records |

### agent_runs columns
```sql
id, job_id, job_type (essay|test), user_id, agent_name,
status (pending|running|completed|failed|skipped),
input_summary, output_summary, error_msg, duration_ms,
started_at, ended_at, meta (JSON)
```

### payment_orders columns
```sql
id, user_id, amount, currency, status (pending|paid|failed|refunded),
provider, provider_ref (Stripe intent id), provider_meta (JSON),
job_id, created_at, updated_at
```

---

## 5. API Reference

### Auth
```
POST /api/v1/auth/register     { email, password, first_name, last_name?, role }
POST /api/v1/auth/login        { email, password }  → { access_token, refresh_token }
GET  /api/v1/auth/me           Bearer → UserData
POST /api/v1/auth/refresh      { refresh_token } → new tokens
```

### Jobs
```
POST /api/v1/jobs              Create job (validated, queued)
GET  /api/v1/jobs/mine         Paginated job list
GET  /api/v1/jobs/:id          Job detail
GET  /api/v1/jobs/:id/pipeline Pipeline step progress
POST /api/v1/jobs/:id/cancel   Cancel queued job
```

### Tests
```
POST /api/v1/tests             Create online test
GET  /api/v1/tests/mine        Paginated test list
GET  /api/v1/tests/:id         Test detail
GET  /api/v1/tests/:id/progress Live log + result
```

### Orchestrator (NEW)
```
GET  /api/v1/orchestrator/summary     Global stats + recent jobs/tests
GET  /api/v1/orchestrator/agents      Agent registry with health metrics
GET  /api/v1/orchestrator/runs        Paginated run history (?agent_name=&status=&job_id=)
GET  /api/v1/orchestrator/runs/:id    Single run detail
POST /api/v1/orchestrator/runs        Record run start (internal use)
PATCH /api/v1/orchestrator/runs/:id   Update run status (internal use)
```

### Payments (NEW)
```
POST /api/v1/payments/checkout  Create Stripe PaymentIntent → { client_secret }
POST /api/v1/payments/webhook   Stripe event handler (raw body, no auth)
GET  /api/v1/payments/orders    User's payment history
```

### Wallet
```
GET  /api/v1/wallet                  Balance
POST /api/v1/wallet/deposit          Simulate deposit (dev) — $5–$10,000
GET  /api/v1/wallet/transactions     Paginated ledger
```

---

## 6. Environment Variables

```bash
# Required
JWT_SECRET=<32+ char random string>
REDIS_URL=redis://127.0.0.1:6379
DB_PATH=./data/scholar.db

# Server
PORT=8002
NODE_ENV=production
UPLOADS_DIR=./uploads
PUBLIC_URL=https://your-domain.com
FRONTEND_URL=https://your-domain.com
MAX_DEPOSIT=10000

# AI APIs
PERPLEXITY_API_KEY=pplx-...
DEEPSEEK_API_KEY=sk-...

# Payments
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...

# Notifications (optional)
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_WHATSAPP_FROM=whatsapp:+14155238886
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=noreply@yourdomain.com
SMTP_PASS=...

# Frontend
NEXT_PUBLIC_BACKEND_URL=http://localhost:8002
```

---

## 7. Starting Services

```bash
# 1. Redis (required)
redis-server --daemonize yes

# 2. Backend API
cd backend && node server.js
# Fails fast if JWT_SECRET is not set

# 3. Agent Worker
cd backend && node workers/agentWorker.js

# 4. Frontend (dev)
cd frontend && npm run dev   # http://localhost:3002

# 5. Production (PM2)
cd backend && pm2 start ecosystem.config.cjs
```

---

## 8. Security Controls (as of 2026-03-31)

| Control | Implementation |
|---------|---------------|
| JWT auth | All routes except /auth/* and /health |
| JWT fallback removed | Server crashes on startup if JWT_SECRET not set |
| Helmet headers | X-Content-Type-Options, X-Frame-Options, X-XSS-Protection |
| Rate limiting | 300 req/min global; 20 req/15min on /auth/* |
| Input validation | Max lengths, enum checks, deadline future-check, URL validation |
| CORS whitelist | Explicit origin list, fails on unknown origins |
| Uploads auth-gated | /uploads requires valid JWT — no anonymous file browsing |
| Body size limit | 1 MB max (was 10 MB) |
| Wallet max deposit | $10,000 per transaction |
| Error messages | Internal stack traces hidden in production |
| Request IDs | x-request-id header for tracing |
| Password timing | Constant-time bcrypt compare even for non-existent users |
| Token refresh | Frontend auto-refreshes on 401, redirects to login on failure |

### Still TODO (for full production hardening)
- [ ] AES-256 encryption of `lms_password` and `platform_password` in DB
- [ ] Email verification flow (is_verified flag exists but not enforced)
- [ ] Admin role + admin-scoped orchestrator view
- [ ] Per-user job creation rate limit (currently only IP-based)
- [ ] Playwright `--no-sandbox` removal (needs unprivileged namespaces or Docker)
- [ ] DOCX file cleanup for cancelled/failed jobs

---

## 9. Orchestrator Dashboard — How It Works

### Backend: `agent_runs` table
Every time a pipeline step runs, it should insert a row:

```javascript
// At the start of an agent function:
db.prepare(`
  INSERT INTO agent_runs (id, job_id, job_type, user_id, agent_name, status, input_summary)
  VALUES (?, ?, ?, ?, ?, 'running', ?)
`).run(runId, jobId, 'essay', userId, 'webResearcher', 'CrossRef+arXiv+DOAJ search')

// On completion:
db.prepare(`
  UPDATE agent_runs SET status='completed', output_summary=?, duration_ms=?, ended_at=datetime('now')
  WHERE id=?
`).run(`Found 14 sources`, elapsed, runId)
```

### Frontend: `/orchestrator`
- Auto-polls every 5 seconds
- Shows stat cards: total runs, completed, failed, running, avg duration
- Agent health grid: one card per agent with success rate bar
- Run history table with filter by agent and status
- Pagination

---

## 10. Payment Integration (Stripe)

### Flow
1. User clicks "Add Funds" → frontend calls `POST /api/v1/payments/checkout`
2. Backend creates Stripe PaymentIntent, returns `client_secret`
3. Frontend renders Stripe Elements with `client_secret`
4. User completes payment → Stripe fires `payment_intent.succeeded` webhook
5. Backend validates webhook signature, credits wallet atomically

### Webhook Setup
```bash
# Development (Stripe CLI)
stripe listen --forward-to localhost:8002/api/v1/payments/webhook

# Production
# Add webhook in Stripe Dashboard → https://your-domain.com/api/v1/payments/webhook
# Events: payment_intent.succeeded
```

---

## 11. Adding a New Agent Function

When adding a new pipeline step or agent:

1. **Create the agent file** in `backend/agents/myAgent.js`
2. **Add it to pipeline.js** — insert the step in the correct sequence
3. **Register in schema** — add a `pipeline_steps` row with a new `step_key`
4. **Track in orchestrator** — insert/update `agent_runs` at start and end of the function
5. **Add to agentMeta()** in `routes/orchestrator.js`:
   ```javascript
   myAgent: { description: 'What it does', category: 'Category', icon: 'LucideIconName' }
   ```
6. **Expose in frontend** — add the icon to `ICON_MAP` in `app/orchestrator/page.tsx`
7. **Document here** — add a row to section 3 (Key Files) and section 7 (API Reference)

---

## 12. SaaS Scalability Notes

### Current limits
- SQLite: single writer, WAL mode. Good for ~100 concurrent reads, ~50 concurrent writes.
- BullMQ: concurrency 5 (essays) + 2 (tests) per worker process.
- Playwright: 1 browser per job, ~30–120s per job.

### Scaling to 1,000 concurrent users
| Layer | Action |
|-------|--------|
| DB | Migrate to PostgreSQL when > 500 concurrent writers |
| Queue | Increase WORKER_CONCURRENCY env var, add more worker processes |
| Playwright | Use a browser pool (playwright-chromium pool or Browserless.io) |
| API | Run multiple API instances behind nginx/Caddy (stateless JWT auth) |
| Cache | Add Redis caching for /orchestrator/summary (cache 10s) |
| Files | Move uploads to S3 / Cloudflare R2 |

### PM2 Cluster Mode (current)
```javascript
// ecosystem.config.cjs
module.exports = {
  apps: [
    { name: 'api',    script: 'server.js',          instances: 'max', exec_mode: 'cluster' },
    { name: 'worker', script: 'workers/agentWorker.js', instances: 2 },
  ]
}
```

---

## 13. Known Bugs & Caveats

| Issue | File | Status |
|-------|------|--------|
| Oracle browser not closed on success | `oracleScraper.js:744` | Fixed — `// Caller must call browser.close()` |
| BullMQ lock 30min → zombie jobs | `agentWorker.js:47` | Fixed → 10min |
| JWT fallback 'dev-secret' | `auth.js`, `middleware/auth.js` | Fixed → server exits if not set |
| console.log of credentials | `login/page.tsx:26` | Fixed — removed |
| 10MB body limit (DoS) | `server.js:39` | Fixed → 1MB |
| No wallet max deposit | `wallet.js:18` | Fixed → $10,000 |
| No deadline validation | `jobs.js` | Fixed → must be future |
| Hardcoded localhost in next.config | `next.config.js` | Fixed → env var |
| No token refresh on 401 | `lib/api.ts` | Fixed → auto-refresh |
| No security headers | Frontend | Fixed → next.config.js |
| Uploads publicly browsable | `server.js:43` | Fixed → requireAuth |

---

## 14. Test User

```
Email:    test@scholar.dev
Password: testpass123
Role:     student
API:      POST http://localhost:8002/api/v1/auth/login
```

---

## 15. LMS Test Account

```
URL:      https://vle-uel.unicaf.org
Username: user17076418
Password: m7YaaA9fCZyXEKm
Course:   Mental Wealth: Professional Life (Data Ecology) — 89730
Target:   https://vle-uel.unicaf.org/mod/assign/view.php?id=680893
```
