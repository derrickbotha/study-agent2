/**
 * Orchestrator Dashboard API
 *
 * ── READ FIRST ────────────────────────────────────────────────────
 * Before changing anything here, consult the canonical structural map:
 *   /home/dbm/study-agent2/KNOWLEDGE_GRAPH.md
 * (The pipeline orchestrator itself is agents/pipeline.js.)
 * If code and graph disagree, code wins — then update the graph.
 * ──────────────────────────────────────────────────────────────────
 *
 * Tracks every agent run across all pipelines.
 * Provides aggregated stats for the orchestrator UI.
 *
 * Routes:
 *  GET  /orchestrator/summary       — global stats (admin or own user)
 *  GET  /orchestrator/agents        — list of distinct agents + health
 *  GET  /orchestrator/runs          — paginated run history
 *  GET  /orchestrator/runs/:id      — single run detail
 *  POST /orchestrator/runs          — record a new agent run (internal/worker use)
 *  PATCH /orchestrator/runs/:id     — update run status (internal/worker use)
 */

import { Router }      from 'express'
import { v4 as uuid }  from 'uuid'
import { getDb }       from '../db/database.js'
import { requireAuth } from '../middleware/auth.js'

const router = Router()

// Only admin users may access the orchestrator
function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin')
    return res.status(403).json({ status: 'error', message: 'Admin access required.' })
  next()
}

router.use(requireAuth, requireAdmin)

// ─── GET /orchestrator/summary ────────────────────────────────────
router.get('/summary', (req, res) => {
  const db     = getDb()
  const uid    = req.user.id
  const isAll  = req.user.role === 'admin'   // admins always see all users

  const where = isAll ? '' : 'WHERE user_id = ?'
  const args  = isAll ? []  : [uid]

  const totals = db.prepare(`
    SELECT
      COUNT(*)                                    AS total_runs,
      SUM(status = 'completed')                   AS completed,
      SUM(status = 'failed')                      AS failed,
      SUM(status = 'running')                     AS running,
      SUM(status = 'pending')                     AS pending,
      AVG(CASE WHEN duration_ms IS NOT NULL THEN duration_ms END) AS avg_duration_ms
    FROM agent_runs ${where}
  `).get(...args)

  const byAgent = db.prepare(`
    SELECT agent_name,
           COUNT(*)                  AS total,
           SUM(status='completed')   AS ok,
           SUM(status='failed')      AS err,
           AVG(duration_ms)          AS avg_ms
    FROM agent_runs ${where}
    GROUP BY agent_name
    ORDER BY total DESC
  `).all(...args)

  const recentJobs = db.prepare(`
    SELECT j.id, j.title, j.status, j.created_at,
           u.email AS student_email
    FROM jobs j
    JOIN users u ON u.id = j.student_id
    ${isAll ? '' : 'WHERE j.student_id = ?'}
    ORDER BY j.created_at DESC LIMIT 10
  `).all(...args)

  const recentTests = db.prepare(`
    SELECT t.id, t.title, t.status, t.created_at,
           u.email AS student_email
    FROM online_tests t
    JOIN users u ON u.id = t.student_id
    ${isAll ? '' : 'WHERE t.student_id = ?'}
    ORDER BY t.created_at DESC LIMIT 10
  `).all(...args)

  res.json({ status: 'success', data: { totals, byAgent, recentJobs, recentTests } })
})

// ─── GET /orchestrator/agents ─────────────────────────────────────
router.get('/agents', (req, res) => {
  const db = getDb()
  const rows = db.prepare(`
    SELECT
      agent_name,
      COUNT(*)                                AS total_runs,
      SUM(status = 'completed')               AS completed,
      SUM(status = 'failed')                  AS failed,
      SUM(status = 'running')                 AS running,
      MAX(started_at)                         AS last_run,
      AVG(duration_ms)                        AS avg_duration_ms,
      MIN(started_at)                         AS first_run
    FROM agent_runs
    WHERE user_id = ?
    GROUP BY agent_name
    ORDER BY last_run DESC
  `).all(req.user.id)

  // Augment with static metadata about each agent
  const meta = agentMeta()
  const agents = rows.map(r => ({ ...r, ...meta[r.agent_name] }))
  res.json({ status: 'success', data: agents })
})

// ─── GET /orchestrator/runs ───────────────────────────────────────
router.get('/runs', (req, res) => {
  const db     = getDb()
  const page   = Math.max(1, parseInt(req.query.page || '1'))
  const size   = Math.min(100, Math.max(1, parseInt(req.query.page_size || '20')))
  const off    = (page - 1) * size
  const agent  = req.query.agent_name
  const status = req.query.status
  const jobId  = req.query.job_id

  let q      = "SELECT *, COUNT(*) OVER() AS _total FROM agent_runs WHERE user_id = ?"
  const args = [req.user.id]

  if (agent  && /^[a-zA-Z]+$/.test(agent))  { q += ' AND agent_name = ?'; args.push(agent) }
  if (status && /^[a-z]+$/.test(status))    { q += ' AND status = ?';     args.push(status) }
  if (jobId)                                 { q += ' AND job_id = ?';     args.push(jobId) }

  q += ' ORDER BY started_at DESC LIMIT ? OFFSET ?'
  args.push(size, off)

  const rows  = db.prepare(q).all(...args)
  const total = rows[0]?._total ?? 0
  const items = rows.map(({ _total, ...r }) => ({
    ...r,
    meta: r.meta ? (() => { try { return JSON.parse(r.meta) } catch { return null } })() : null,
  }))

  res.json({ status: 'success', data: { items, total, page, page_size: size } })
})

// ─── GET /orchestrator/runs/:id ───────────────────────────────────
router.get('/runs/:id', requireAuth, (req, res) => {
  const db  = getDb()
  const run = db.prepare('SELECT * FROM agent_runs WHERE id = ? AND user_id = ?')
               .get(req.params.id, req.user.id)
  if (!run) return res.status(404).json({ status: 'error', message: 'Run not found.' })
  let meta = null
  try { meta = run.meta ? JSON.parse(run.meta) : null } catch { /* ignore */ }
  res.json({ status: 'success', data: { ...run, meta } })
})

// ─── POST /orchestrator/runs — internal: record run start ─────────
router.post('/runs', (req, res) => {
  const { job_id, job_type, agent_name, input_summary } = req.body
  if (!agent_name || !job_type)
    return res.status(400).json({ status: 'error', message: 'agent_name and job_type are required.' })

  const db = getDb()
  const id = uuid()
  db.prepare(`
    INSERT INTO agent_runs (id, job_id, job_type, user_id, agent_name, status, input_summary)
    VALUES (?, ?, ?, ?, ?, 'running', ?)
  `).run(id, job_id || null, job_type, req.user.id, agent_name, input_summary || null)

  res.status(201).json({ status: 'success', data: { id } })
})

// ─── PATCH /orchestrator/runs/:id — internal: update run result ───
router.patch('/runs/:id', requireAuth, (req, res) => {
  const { status, output_summary, error_msg, duration_ms, meta } = req.body
  const VALID_STATUSES = ['running', 'completed', 'failed', 'skipped']
  if (status && !VALID_STATUSES.includes(status))
    return res.status(400).json({ status: 'error', message: 'Invalid status.' })

  const db = getDb()
  const run = db.prepare('SELECT id FROM agent_runs WHERE id = ? AND user_id = ?')
               .get(req.params.id, req.user.id)
  if (!run) return res.status(404).json({ status: 'error', message: 'Run not found.' })

  db.prepare(`
    UPDATE agent_runs
    SET status          = COALESCE(?, status),
        output_summary  = COALESCE(?, output_summary),
        error_msg       = COALESCE(?, error_msg),
        duration_ms     = COALESCE(?, duration_ms),
        meta            = COALESCE(?, meta),
        ended_at        = CASE WHEN ? IN ('completed','failed','skipped') THEN datetime('now') ELSE ended_at END
    WHERE id = ?
  `).run(
    status || null,
    output_summary || null,
    error_msg || null,
    duration_ms != null ? parseInt(duration_ms) : null,
    meta ? JSON.stringify(meta) : null,
    status || null,
    req.params.id,
  )

  res.json({ status: 'success', data: { updated: true } })
})

// ─── Static agent metadata registry ──────────────────────────────
function agentMeta() {
  return {
    lmsScraper:       { description: 'Discovers & scrapes LMS assignments via Playwright', category: 'Scraping',    icon: 'Globe' },
    courseReader:     { description: 'Reads course materials (PDFs, web pages, DOCX)',      category: 'Ingestion',   icon: 'BookOpen' },
    analysisAgent:    { description: 'Extracts keywords, methodology & region from brief',  category: 'Analysis',    icon: 'Brain' },
    queryExpander:    { description: 'Generates diverse search query variants',             category: 'Analysis',    icon: 'Search' },
    researchArchitect:{ description: 'PhD-level research: multi-pass search, appraisal, evidence synthesis', category: 'Research', icon: 'BookOpen' },
    webResearcher:    { description: 'Multi-source research: CrossRef, arXiv, DOAJ, Perplexity', category: 'Research', icon: 'Database' },
    sourceNormalizer: { description: 'Deduplicates & normalises citation records',          category: 'Processing',  icon: 'Filter' },
    contextBuilder:   { description: 'Scores & themes research sources for writing',        category: 'Processing',  icon: 'Layers' },
    assignmentWriter: { description: 'Writes the essay using DeepSeek R1 / Claude',        category: 'Writing',     icon: 'PenTool' },
    documentCreator:  { description: 'Converts essay to formatted DOCX document',          category: 'Output',      icon: 'FileText' },
    citationVerifier: { description: 'Validates citation URLs and format compliance',       category: 'QA',          icon: 'CheckCircle' },
    notificationAgent:{ description: 'Sends completion notification via WhatsApp/email',   category: 'Delivery',    icon: 'Bell' },
    oracleScraper:    { description: 'Oracle MyLearn: Firefox + IDCS SSO + Shadow DOM',    category: 'Scraping',    icon: 'Monitor' },
    assessmentAgent:  { description: 'Autonomous MCQ answering and test submission',        category: 'Assessment',  icon: 'ClipboardCheck' },
  }
}

export default router
