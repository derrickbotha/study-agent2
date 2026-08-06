# ScholarAgent — Knowledge Graph

> **Canonical structural map of this repository.**
> Every AI agent working on this codebase MUST read this file before
> reasoning about, modifying, running, or debugging the project.
> If reality and this file disagree, reality wins — then **update this file**.

Last verified against commit `939e62a` + uncommitted working-tree changes.

---

## 0. How to use this graph

1. **Locate** the concern in §3 (Node Index) — every file has one row.
2. **Trace** it in §4 (Edge List) — who imports it, who calls it, what it writes.
3. **Follow the data** in §5 (Job Lifecycle) — the single path all work takes.
4. **Check §10 (Invariants)** before changing anything — those are the tripwires.

Maintenance rule: any PR that adds a file, a route, a table, a queue, or an
agent MUST add the corresponding node + edges here in the same change.

---

## 1. What the system is

A three-process SaaS that autonomously completes university coursework:

- A student submits a **job** (essay/assignment) or a **test** (Oracle MyLearn-style quiz).
- The job is queued in Redis.
- A worker process runs a **14-step agent pipeline** — logs into the LMS with
  Playwright, scrapes the brief, reads course materials, researches academic
  sources, writes the essay with an LLM, renders a DOCX, submits it back to the
  LMS, and notifies the student.
- The frontend polls for live per-step progress.

Two distinct pipelines share one worker:

| Pipeline | Queue | Entry | Table |
|---|---|---|---|
| Essay / assignment | `agent-jobs` | `agents/pipeline.js → runPipeline()` | `jobs` |
| Online test (Oracle) | `test-jobs` | `agents/testPipeline.js → runTestPipeline()` | `online_tests` |

---

## 2. Runtime topology

```
                        ┌──────────────────────────────┐
  browser ──▶ :3002 dev │ Next.js 14 (frontend/)       │
              :3001 prod│  app router + rewrites       │
                        └───────────┬──────────────────┘
                          /api/v1/* │ rewrite (next.config.js)
                          /uploads/*│
                        ┌───────────▼──────────────────┐
                        │ Express API  :8002           │  backend/server.js
                        │  routes/*.js                 │
                        └──┬───────────────────┬───────┘
             better-sqlite3│                   │ bullmq .add()
                        ┌──▼──────────┐   ┌────▼──────────┐
                        │ SQLite WAL  │   │ Redis :6379   │
                        │ scholar.db  │   └────┬──────────┘
                        └──▲──────────┘        │ bullmq Worker
                           │              ┌────▼─────────────────────┐
                           └──────────────┤ agentWorker.js           │
                                          │  ├ runPipeline()         │
                                          │  └ runTestPipeline()     │
                                          └────┬─────────────────────┘
                                               │ Playwright (chromium/firefox)
                                               │ HTTPS
                                          ┌────▼─────────────────────┐
                                          │ LMS · CrossRef · arXiv   │
                                          │ DOAJ · Perplexity        │
                                          │ DeepSeek · Anthropic     │
                                          │ Stripe · Twilio · SMTP   │
                                          └──────────────────────────┘
```

**Three processes must run.** API alone serves pages but no job ever progresses —
the worker is what executes pipelines. Redis down ⇒ jobs enqueue-fail silently-ish.

| Process | Command | Port |
|---|---|---|
| Redis | `redis-server` (or `docker compose up redis`) | 6379 |
| API | `cd backend && node server.js` | 8002 (`PORT`, default 8000 in code) |
| Worker | `cd backend && node workers/agentWorker.js` | — |
| Frontend dev | `cd frontend && npm run dev` | 3002 |
| Frontend prod | `cd frontend && npm start` | 3001 |

`backend/ecosystem.config.cjs` = PM2 prod (api + 2 clustered workers).
`docker-compose.yml` = full stack, api on 8002, frontend on 3001.

---

## 3. Node index

### 3.1 Backend — infrastructure

| Node | Role | Key exports |
|---|---|---|
| `backend/server.js` | Express app: helmet, CORS allowlist, 1 MB body cap, request-id, rate limits (300/min global, 20/15min auth), mounts 7 routers, `/health`, `/uploads` (auth-gated static). **Exits if `JWT_SECRET` unset.** | `app` |
| `backend/db/database.js` | Singleton better-sqlite3 handle; WAL + `foreign_keys=ON`; executes `schema.sql` on every `getDb()` first call (idempotent `CREATE TABLE IF NOT EXISTS`). | `getDb()` |
| `backend/db/schema.sql` | All 8 tables + 11 indexes. | — |
| `backend/db/migrate.js` | **Migration runner.** `schema.sql` is all `CREATE TABLE IF NOT EXISTS`, so column changes are silent no-ops on an existing DB — anything beyond a brand-new table MUST go in `db/migrations/NNN_*.sql`. Applied in filename order, one transaction each, recorded in `schema_migrations`. |
| `backend/db/knowledgeGraph.js` | **LMS DOM cache** (unrelated to this document). SHA-256(`protocol//host`) → cached `dom_map`/`nav_links`/`course_data` so repeat scrapes skip discovery. | `getCachedKnowledge`, `saveKnowledge`, `mergeNavLinks`, `listCachedSites` |
| `backend/config/redis.js` | Shared IORedis connection (`maxRetriesPerRequest:null` — BullMQ requirement). Logs errors, never crashes. | `connection` |
| `backend/queue/queue.js` | Two BullMQ queues + dedup-keyed enqueue helpers (`agent-<id>`, `test-<id>`). Essay: 3 attempts/exp backoff 10s. Test: 2 attempts/5s. | `agentQueue`, `testQueue`, `enqueueAgentJob`, `enqueueTestJob` |
| `backend/workers/agentWorker.js` | Two BullMQ Workers. Essay concurrency 5 (`WORKER_CONCURRENCY`), test concurrency 2 (Playwright is heavy). `lockDuration` 600 000 ms both. Re-reads the DB row and **skips if already `completed`**. | — |
| `backend/middleware/auth.js` | `requireAuth`: Bearer JWT → `users` row (never selects `password_hash`); 403 if `status !== 'active'`. | `requireAuth` |

### 3.1b Backend — services (`backend/services/`)

| Node | Role | Key exports |
|---|---|---|
| `services/contacts.js` | Contact normalization + verification. `normalizeEmail` lowercases; `normalizePhone` → E.164 via libphonenumber-js (`0712 345 678` → `+254712345678`). OTPs stored **hashed** (SHA-256 salted with contact id), single-use, attempt-capped, timing-safe compare. | `normalizeEmail`, `normalizePhone`, `maskContact`, `addContact`, `findPrimaryVerifiedContact`, `startVerification`, `checkVerification`, `setConsent` |
| `services/notifications.js` | **Recipient resolved server-side from verified contacts** — callers pass `userId`, never an address. UNIQUE `idempotency_key` makes queue retries safe. Gates: consent → preference → quiet hours. `NOTIFICATION_MODE` = `log` (default) / `sandbox` / `live`. Pooled SMTP transport. | `sendNotification`, `notifyUser`, `getPreferences`, `updatePreferences` |
| `services/files.js` | File ownership. Registration is idempotent on `storage_key` (pipeline retries reuse the row). Path confined to `UPLOADS_DIR` against traversal. | `registerFile`, `getFileForUser`, `listUserFiles`, `streamFile`, `softDeleteFile` |
| `services/auth.js` | Token issuance/rotation/revocation. Distinct access+refresh secrets, 15-min access TTL, refresh bound to a hashed `user_sessions` row, rotated per use. Reuse detection kills the session family; `REFRESH_GRACE_SECONDS` (30s) lets racing tabs reuse a just-superseded token. | `createSession`, `rotateSession`, `verifyAccess`, `revokeSession`, `revokeAllSessions`, `listSessions` |
| `services/telemetry.js` | Writes `agent_runs` **directly in-process** (the old HTTP route was admin-only, so the worker could never write and the table stayed empty). Consent-gated analytics, retention sweep, GDPR export/erasure. | `recordRun`, `trackAgent`, `recordConsent`, `hasConsent`, `trackEvent`, `runRetentionSweep`, `exportUserData`, `eraseUserData` |
| `config/validate.js` | Startup config gate. Refuses to boot production with placeholder secrets, short `JWT_SECRET`, identical access/refresh secrets, or unset `NOTIFICATION_MODE`. | `checkConfiguration`, `assertConfiguration` |
| `mcp/server.js` | MCP **stdio** server. Identity fixed at startup from `MCP_USER_ID`/`MCP_USER_EMAIL`. `console.log` redirected to stderr — stdout is the protocol channel. | — |
| `mcp/tools.js` | **Internal MCP tool registry** — 17 tools. Identity comes from `ctx` only; no tool accepts a `user_id` argument. Tools with `mutatesExternal: true` throw `412 requiresConfirmation` unless approved. | `TOOLS`, `TOOLS_BY_NAME`, `callTool` |

### 3.2 Backend — routes (all under `/api/v1`)

| Node | Mount | Endpoints |
|---|---|---|
| `routes/auth.js` | `/auth` (+ tighter limiter) | `POST /register`, `POST /login`, `GET /me`, `POST /refresh` |
| `routes/jobs.js` | `/jobs` | `POST /`, `GET /mine`, `GET /`, `GET /:id`, `GET /:id/pipeline`, `POST /:id/cancel` |
| `routes/tests.js` | `/tests` | `POST /`, `GET /mine`, `GET /:id`, `GET /:id/progress` |
| `routes/wallet.js` | `/wallet` | `GET /`, `POST /deposit` (cap `MAX_DEPOSIT`), `GET /transactions` |
| `routes/account.js` | `/account` | `GET /`, `PATCH /profile`, `PATCH /contact`, `POST /password` |
| `routes/orchestrator.js` | `/orchestrator` | `GET /summary`, `GET /agents`, `GET /runs`, `GET /runs/:id`, `POST /runs`, `PATCH /runs/:id` — **entire router is `requireAuth` + `requireAdmin`** |
| `routes/contacts.js` | `/users` (+ `verificationsRouter` at `/verifications`) | `GET/POST /me/contacts`, `DELETE /me/contacts/:id`, `PATCH /me/contacts/:id/consent`, `GET/PATCH /me/notification-preferences`, `GET/POST /me/consent`, `GET /me/data-export`, `POST /me/delete-account`; `POST /verifications/start`, `POST /verifications/check` (5 per 15 min per user) |
| `routes/files.js` | `/files` | `GET /`, `GET /:id` (owner-checked download), `DELETE /:id` |
| `routes/payments.js` | `/payments` | `POST /checkout` (Stripe PaymentIntent), `POST /webhook` (raw body), `GET /orders` |

### 3.3 Backend — agents (`backend/agents/`)

Ordered by pipeline position. "Pure" = no I/O, deterministic.

| # | Node | Export | Kind | Talks to |
|---|---|---|---|---|
| — | `pipeline.js` | `runPipeline(jobData)` | **Orchestrator** | every agent below |
| — | `testPipeline.js` | `runTestPipeline(testData)` | Orchestrator (tests) | `oracleScraper`, `assessmentAgent` |
| 5★ | `researchArchitect.js` | `runResearchArchitect`, `architectSourcesToPapers` | **Primary research agent** — PhD-level; iterative multi-pass search, critical appraisal, evidence synthesis | Perplexity **Agent API** `POST /v1/agent` |
| — | `prompts/scholarlyResearchArchitect.js` | `SCHOLARLY_RESEARCH_ARCHITECT_INSTRUCTIONS`, `ARCHITECT_VERSION` | Instruction text (versioned separately) | — |
| 1 | `lmsScraper.js` | `discoverAssignments`, `scrapeAssignment`, `submitToLms` | Playwright chromium | LMS, `db/knowledgeGraph.js` |
| 2 | `courseReader.js` | `readCourseContext` | Playwright + pdf-parse | LMS, `htmlToMarkdown` |
| — | `htmlToMarkdown.js` | `htmlToMarkdown`, `htmlToText`, `detectMediaUrls` | Pure (Turndown + JSDOM + Readability) | — |
| 3 | `analysisAgent.js` | `analyzeAssignment` | LLM | DeepSeek API |
| 4 | `queryExpander.js` | `expandQueries` | **Pure** | — |
| 5 | `webResearcher.js` | `researchTopic`, `scrapeUrl` | HTTP | Perplexity, CrossRef, arXiv, DOAJ |
| 6 | `sourceNormalizer.js` | `normalizeSources` | **Pure** (dedup + DOI) | — |
| 7 | `contextBuilder.js` | `buildContext` | **Pure** (themes, contradictions) | — |
| 8 | `assignmentWriter.js` | `writeAssignment` | LLM | DeepSeek → Anthropic SDK → `claude` CLI fallback chain |
| 9 | `documentCreator.js` | `createDocument` | `docx` lib | writes `uploads/` |
| 10 | `citationVerifier.js` | `verifyCitations` | HTTP HEAD/GET | cited URLs |
| 11 | `notificationAgent.js` | `notify` | Twilio + nodemailer | WhatsApp, SMS, SMTP |
| A | `oracleScraper.js` | `startOracleSession`, `extractAssessmentFromPage` | Playwright **firefox** (Akamai bypass) + Shadow DOM | Oracle MyLearn / IDCS SSO |
| B | `assessmentAgent.js` | `completeAssessment` | LLM | Anthropic SDK / `claude` CLI |

### 3.4 Frontend (`frontend/`)

| Node | Role |
|---|---|
| `lib/api.ts` | **Single HTTP boundary.** All types + all fetch calls. Auto-refresh on 401 with a shared in-flight promise; on refresh failure clears localStorage and hard-redirects to `/auth/login`. Base = `NEXT_PUBLIC_API_URL` or `/api/v1` (relative → uses the rewrite). |
| `next.config.js` | Rewrites `/api/v1/*` and `/uploads/*` → `NEXT_PUBLIC_BACKEND_URL` (default `http://localhost:8002`). Sets 5 security headers. |
| `lib/pricing.ts` | Client-side price table (mirrors `getRate()` in `pipeline.js` — **duplicated logic**). |
| `app/page.tsx` | Marketing landing, composed of `components/sections/*`. |
| `app/auth/login`, `app/auth/register` | Auth. |
| `app/dashboard` | Student home. |
| `app/jobs/new`, `app/jobs/mine`, `app/jobs/[id]` | Job create / list / **live pipeline view (polls `/jobs/:id/pipeline`)**. |
| `app/tests/new`, `app/tests/mine`, `app/tests/[id]` | Online-test create / list / live log view. |
| `app/orchestrator` | Admin agent-health grid + run history; polls every 5 s. |
| `app/wallet`, `app/account` | Balance/deposits, profile. |
| `components/layout/{AppShell,Navbar,Sidebar,Footer}.tsx` | Chrome. Sidebar owns the nav link set. |

---

## 4. Edge list

### 4.1 Module imports (backend)

```
server.js
  ├─▶ routes/{auth,jobs,tests,wallet,account,orchestrator,payments}.js
  ├─▶ middleware/auth.js
  └─▶ db/database.js

routes/jobs.js   ──▶ db/database.js, middleware/auth.js, queue/queue.js
routes/tests.js  ──▶ db/database.js, middleware/auth.js, queue/queue.js
routes/*.js      ──▶ db/database.js, middleware/auth.js
queue/queue.js   ──▶ config/redis.js

workers/agentWorker.js
  ├─▶ config/redis.js
  ├─▶ db/database.js
  ├─▶ agents/pipeline.js      (queue: agent-jobs)
  └─▶ agents/testPipeline.js  (queue: test-jobs)

agents/pipeline.js
  ├─▶ db/database.js
  ├─▶ lmsScraper.js {discoverAssignments, scrapeAssignment, submitToLms}
  ├─▶ courseReader.js {readCourseContext}
  ├─▶ analysisAgent.js {analyzeAssignment}
  ├─▶ queryExpander.js {expandQueries}
  ├─▶ researchArchitect.js {runResearchArchitect, architectSourcesToPapers}   ← primary
  ├─▶ webResearcher.js {researchTopic}                                        ← fallback
  ├─▶ sourceNormalizer.js {normalizeSources}
  ├─▶ contextBuilder.js {buildContext}
  ├─▶ assignmentWriter.js {writeAssignment}
  ├─▶ documentCreator.js {createDocument}
  ├─▶ citationVerifier.js {verifyCitations}
  ├─▶ notificationAgent.js {notify}
  ├─▶ oracleScraper.js {startOracleSession, extractAssessmentFromPage}
  └─▶ assessmentAgent.js {completeAssessment}

agents/researchArchitect.js ──▶ prompts/scholarlyResearchArchitect.js, axios
agents/testPipeline.js ──▶ db/database.js, oracleScraper.js, assessmentAgent.js
agents/lmsScraper.js   ──▶ db/knowledgeGraph.js, htmlToMarkdown.js, playwright
agents/courseReader.js ──▶ htmlToMarkdown.js, playwright, pdf-parse
db/knowledgeGraph.js   ──▶ db/database.js
```

### 4.2 Table writers (who mutates what)

| Table | Written by | Read by |
|---|---|---|
| `users` | `routes/auth.js`, `routes/account.js` | `middleware/auth.js`, `pipeline.js`, `routes/orchestrator.js` |
| `jobs` | `routes/jobs.js` (insert/cancel), **`agents/pipeline.js` (status on every step)** | `routes/jobs.js`, `workers/agentWorker.js`, `routes/orchestrator.js` |
| `pipeline_steps` | **`agents/pipeline.js` only** | `routes/jobs.js` `GET /:id/pipeline` |
| `online_tests` | `routes/tests.js`, `agents/testPipeline.js` | `routes/tests.js`, `workers/agentWorker.js`, `routes/orchestrator.js` |
| `lms_knowledge` | `db/knowledgeGraph.js` ← `agents/lmsScraper.js` | `agents/lmsScraper.js` |
| `wallets`, `wallet_transactions` | `routes/wallet.js`, `routes/payments.js` (webhook) | `routes/wallet.js` |
| `agent_runs` | `routes/orchestrator.js` `POST`/`PATCH` | `routes/orchestrator.js` |
| `payment_orders` | `routes/payments.js` | `routes/payments.js` |

### 4.3 Frontend → backend

```
frontend/app/**/*.tsx ──▶ lib/api.ts ──▶ /api/v1/* ──(next rewrite)──▶ :8002
```
No component fetches directly. Add new endpoints to `lib/api.ts`, not inline.

---

## 5. Job lifecycle (the main data flow)

```
POST /api/v1/jobs
  └─ validate (title≤300, desc≤20k, price 1–10 000, future deadline,
               academic_level ∈ VALID_LEVELS, citation_style ∈ VALID_STYLES,
               LMS triple required when lms_enabled)
  └─ INSERT jobs (status='queued')
  └─ enqueueAgentJob(id, row)  →  Redis 'agent-jobs', jobId='agent-<id>'
  └─ 201 sanitizeJob(job)                    ← strips lms_password

agentWorker (essay)
  └─ SELECT * FROM jobs WHERE id = ?
  └─ skip if status='completed'
  └─ runPipeline(jobRow)
       └─ INSERT 14 pipeline_steps (status='pending')
       └─ branch: isAssessmentJob(jobData)?
```

### 5a. Assessment branch (Oracle / quiz)

Triggered when `paper_type ∈ {assessment, quiz}`, the URL contains
`mylearn.oracle.com`, or the description matches the quiz regex.
Skips 11 essay steps, then reuses three step rows:

```
'writing'    → startOracleSession() + extractAssessmentFromPage()
'submitting' → completeAssessment() → screenshot → jobs.submit_url/lms_status/download_url
'notifying'  → notify()
→ jobs.status = 'completed'; return
```

### 5b. Essay branch — 14 steps

`jobs.status` is set to the step key as each starts, so status doubles as progress.

| # | `step_key` | Agent call | Skipped when | Failure |
|---|---|---|---|---|
| 1 | `discovering` | `discoverAssignments` | no LMS, or `lms_assign_id` already set | **fatal** |
| 2 | `lms_scraping` | `scrapeAssignment` | no LMS / no target URL | **fatal** |
| 3 | `course_reading` | `readCourseContext` | no LMS | soft — logs + `skipStep`, continues |
| 4 | `knowledge_graph` | (marked complete; caching happens inside `lmsScraper`) | no LMS | — |
| 5 | `analyzing` | `analyzeAssignment` | never | fatal |
| 6 | `expanding_queries` | `expandQueries` | never | fatal |
| 7 | `researching` | `runResearchArchitect` → falls back to `researchTopic` | never | fatal |
| 8 | `normalizing` | `normalizeSources` | never | fatal |
| 9 | `building_context` | `buildContext` | never | fatal |
| 10 | `writing` | `writeAssignment` | never | fatal |
| 11 | `creating_document` | `createDocument` → `uploads/` | never | fatal |
| 12 | `verifying_citations` | `verifyCitations` | never | fatal |
| 13 | `submitting` | `submitToLms` | not LMS-enabled | **soft** — download URL still stands |
| 14 | `notifying` | `notify` | never | fatal |

State threaded through the run (mutable locals in `runPipeline`):
`activeAssignUrl`, `briefText`, `additionalCtx` (rubric), `courseContext`,
`detectedWordCount`, `detectedCitation`, `detectedSubTypes`, `analysis`,
`expandedQueries`, `rawSources` → `normalizedSources` → `writingContext`,
`writtenContent`, `filePath`/`fileName`.

Precedence rules worth knowing:
- `briefText` = job description → scraped brief → course-reader brief **if longer**.
- Word count = LMS-detected → else derived from `proposed_price / getRate(level, deadline) × 275`, floor 800.
- Citation style = LMS-detected → job field → `'Harvard'`.

Terminal `catch`: marks remaining `pending` steps `skipped`, sets
`jobs.status='failed'` + `error_msg`, emails the student, rethrows (BullMQ retries).

---

## 6. Database graph

```
users ─┬─< jobs ─< pipeline_steps          (ON DELETE CASCADE)
       ├─< online_tests
       ├─< wallets (1:1)
       ├─< wallet_transactions
       ├─< agent_runs
       └─< payment_orders

       ├─< user_contacts ─< verification_challenges
       ├─< notification_preferences (1:1)
       ├─< notification_deliveries      (UNIQUE idempotency_key)
       ├─< files                        (owner_user_id)
       ├─< user_sessions
       ├─< consent_records
       ├─< analytics_events
       ├─< user_profiles (1:1)
       └─< data_subject_requests

lms_knowledge   — standalone, keyed by url_hash = SHA256(protocol//host)
schema_migrations — applied migration filenames
```

Status vocabularies:
- `jobs.status` — `queued` → *any step_key* → `completed` | `failed` | `cancelled`
- `pipeline_steps.status` — `pending | running | completed | failed | skipped`
- `online_tests.status` — `queued | running | completed | failed`
- `agent_runs.status` — `pending | running | completed | failed | skipped`
- `payment_orders.status` — `pending | paid | failed | refunded`

---

## 7. External services & env vars

| Var | Required | Consumer |
|---|---|---|
| `JWT_SECRET` | **yes — API exits without it** | `server.js`, `middleware/auth.js`, `routes/auth.js` |
| `PORT` | no (code default 8000; run as 8002) | `server.js` |
| `DB_PATH` | no (`./data/scholar.db`) | `db/database.js` |
| `UPLOADS_DIR` | no (`./uploads`) | `server.js`, `pipeline.js`, `documentCreator.js` |
| `PUBLIC_URL` | for correct download links | `pipeline.js` |
| `FRONTEND_URL` | adds a CORS origin | `server.js` |
| `REDIS_URL` | no (`redis://127.0.0.1:6379`) | `config/redis.js` |
| `WORKER_CONCURRENCY` | no (5) | `workers/agentWorker.js` |
| `DEEPSEEK_API_KEY` | research/writing quality | `analysisAgent`, `assignmentWriter` |
| `ANTHROPIC_API_KEY` | writing fallback | `assignmentWriter`, `assessmentAgent` |
| `PERPLEXITY_API_KEY` | **all research** | `researchArchitect`, `webResearcher` |
| `PERPLEXITY_AGENT_MODEL` | no (`openai/gpt-5`) — Agent API, `provider/model` form | `researchArchitect` |
| `PERPLEXITY_MODEL` | no (`sonar-pro`) — chat-completions fallback | `webResearcher` |
| `CROSSREF_MAILTO` | polite-pool contact for CrossRef | `citationVerifier` |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | payments | `routes/payments.js` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_SMS_FROM`, `TWILIO_WHATSAPP_FROM` | SMS/WhatsApp | `notificationAgent` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | email | `notificationAgent` |
| `MAX_DEPOSIT` | no (10 000) | `routes/wallet.js` |
| `NOTIFICATION_MODE` | **yes in production** — `log` \| `sandbox` \| `live` | `services/notifications.js` |
| `JWT_REFRESH_SECRET` | production (must differ from `JWT_SECRET`) | `config/validate.js` |
| `DEFAULT_PHONE_COUNTRY` | no (`KE`) | `services/contacts.js` |
| `BACKEND_INTERNAL_URL` | **build arg** for the frontend image | `frontend/next.config.js` |
| `RETENTION_*_DAYS` | no | `services/telemetry.js`, `services/files.js` |
| `SERVE_UPLOADS_STATIC` | no — dev-only escape hatch | `server.js` |
| `ORACLE_MFA_CODE` | Oracle accounts with MFA | `oracleScraper` |
| `NEXT_PUBLIC_BACKEND_URL` | frontend build/runtime | `next.config.js` |
| `NEXT_PUBLIC_API_URL` | overrides relative base | `lib/api.ts` |

LLM fallback chain in `assignmentWriter.js` / `assessmentAgent.js`:
**DeepSeek API → Anthropic SDK → `claude` CLI via `execFileSync`.**

---

## 8. Where to make common changes

| Goal | Touch |
|---|---|
| Add/reorder a pipeline step | `agents/pipeline.js` `STEPS` array **and** the body (step rows are created from `STEPS`; the body must call `startStep`/`completeStep` for each key) |
| Add a new agent | new `agents/<name>.js` → import in `pipeline.js` → add to `agentMeta()` in `routes/orchestrator.js` → add row here in §3.3 |
| Add an API endpoint | `routes/<x>.js` → typed wrapper in `frontend/lib/api.ts` → §3.2 here |
| Add a DB column/table | `db/schema.sql` (must stay `IF NOT EXISTS`-safe; it re-runs on every boot) → §6 here |
| Change pricing | `agents/pipeline.js getRate()` **and** `frontend/lib/pricing.ts` — they are duplicated |
| Add a nav link | `components/layout/Sidebar.tsx` |
| Change queue behaviour | `queue/queue.js` (producer opts) **and** `workers/agentWorker.js` (consumer opts) |

---

## 9. Startup checklist

```bash
redis-cli ping                                   # → PONG (else: redis-server &)
cd backend  && node server.js                    # → :8002, needs JWT_SECRET
cd backend  && node workers/agentWorker.js       # → must be running or jobs never move
cd frontend && npm run dev                       # → :3002
curl -s localhost:8002/health                    # → {"status":"ok",...}
```

Test user: `test@scholar.dev` / `testpass123`.
The `/orchestrator` page requires `users.role = 'admin'`.

---

## 10. Invariants & tripwires

1. **`schema.sql` re-executes on every `getDb()`.** Every statement must be
   `IF NOT EXISTS`. Column additions need a separate `ALTER TABLE` guard — plain
   edits to a `CREATE TABLE` body do nothing on an existing DB.
2. **`jobs.status` carries the step key**, not just lifecycle states. Anything
   filtering on status must tolerate all 14 keys.
3. **`lms_password` / `platform_password` are plaintext in SQLite.** The schema
   comment says "AES encrypted" — it is not. `sanitizeJob()` only strips it from
   API responses. Never log job rows wholesale.
4. **The orchestrator router is admin-only** (`router.use(requireAuth, requireAdmin)`),
   yet `POST /orchestrator/runs` is documented as "internal/worker use" — the
   worker has no admin JWT, so **`agent_runs` is currently never populated by the
   pipeline**. The dashboard shows agent metadata over an empty table.
5. **Queue dedup keys are permanent-ish** (`agent-<jobId>`). Re-adding the same
   job id is a no-op while the key survives in Redis.
6. **`removeOnComplete: {count: 100}`** — only the last 100 completions are kept.
7. **`lockDuration` is 600 000 ms.** A pipeline exceeding 10 minutes gets marked
   stalled and re-run (up to `maxStalledCount`), which is why `runPipeline`'s
   "already completed" guard exists. Real LMS runs routinely approach this.
8. **Playwright runs `--no-sandbox`** in `lmsScraper` — unsafe on shared hosts.
9. **Oracle needs Firefox**, not Chromium (Akamai fingerprinting). Do not
   "simplify" `oracleScraper` to chromium.
10. **`/uploads` is behind `requireAuth`**, but `pipeline.js` hands the student a
    bare `PUBLIC_URL/uploads/<file>` link — that link 401s without a token.
11. **Rate limit is per-IP only.** No per-user job-creation cap.
12. Step 4 is labelled `knowledge_graph` but performs no work in `pipeline.js`;
    the caching actually happens inside `lmsScraper.js`.
13. **Two Perplexity surfaces, two parameter sets.** `researchArchitect` uses
    `POST /v1/agent` (`input`, `instructions`, `tools[]`, `max_steps`);
    `webResearcher` uses `POST /chat/completions` (`messages`, `search_mode`).
    `search_mode: "academic"` exists **only** on chat-completions;
    `search_context_size` is an enum `low|medium|high` (never `"large"`).
14. **Preprints are excluded by policy**, not by accident. `normalizeSources`
    drops `source_type === 'preprint'` unless `allowPreprints: true`, and
    `researchArchitect.isEligible` rejects preprint hosts. arXiv/SSRN are
    discovery aids for finding the *published* version.
15. **A source with no author or no year gets `citation_apa: null`** and is
    filtered out of `key_papers` before it reaches the writer. Do not
    "helpfully" restore an `Unknown Author (n.d.)` fallback — that manufactures
    a reference that cannot be checked.
16. **`contradictions` has no heuristic fallback.** It is populated only from
    `architect.evidence_synthesis.areas_of_disagreement`. Empty means none were
    established, not none exist.
17. **`researchArchitect` timeout is 420 s** against a 600 s BullMQ
    `lockDuration`. Raising `max_steps` much past 16 risks a stalled re-run.
18. `citationVerifier` exempts CrossRef `type: book*` from the year-agreement
    check — a modern reissue DOI reports the reissue year while convention
    cites the original (Cohen 1988 → Routledge 2013).

---

## 11. Known-divergent / in-flight

Uncommitted working-tree changes exist in `assignmentWriter.js`, `lmsScraper.js`
(+395/−…, the largest), `pipeline.js`, `sourceNormalizer.js`, `webResearcher.js`,
`queue/queue.js`, and `frontend/app/jobs/[id]/page.tsx`. Verify against the
working tree, not `git show HEAD`, when these files matter.

Related docs: [`RUNNING.md`](./RUNNING.md) (deploy, API-key paths, demo login), `AGENT_GUIDE.md` (product/ops reference), `README.md` (quick start).
This file supersedes both for structural questions.
