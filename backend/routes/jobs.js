import { Router }        from 'express'
import { v4 as uuid }    from 'uuid'
import { getDb }         from '../db/database.js'
import { requireAuth }   from '../middleware/auth.js'
import { enqueueAgentJob } from '../queue/queue.js'

const router = Router()

const MAX_TITLE  = 300
const MAX_DESC   = 20_000
const MAX_PRICE  = 10_000
// Must match the values the UI offers AND the keys the pipeline looks up in
// analysisAgent.SOURCE_REQUIREMENTS / webResearcher.DEPTH_CONFIG /
// pipeline.getRate(). The granular labels are canonical; the coarse ones are
// kept so older clients and API callers keep working.
const VALID_LEVELS  = [
  'High School',
  'Undergraduate', 'Undergraduate 1-2', 'Undergraduate 3-4',
  'Graduate', 'Masters', 'PhD', 'Professional',
]
const VALID_STYLES  = ['Harvard', 'APA', 'MLA', 'Chicago', 'Vancouver', 'IEEE']

function validateUrl(u) { try { return !!new URL(u) } catch { return false } }

// POST /jobs — Create a new job
router.post('/', requireAuth, async (req, res) => {
  const db = getDb()
  const {
    title, description, subject, academic_level,
    proposed_price, deadline, paper_type, citation_style,
    delivery_options, notify_phone,
    lms_enabled, lms_url, lms_username, lms_password, lms_assign_id,
  } = req.body

  // Required fields
  if (!title?.trim())       return res.status(400).json({ status: 'error', message: 'title is required.' })
  if (!description?.trim()) return res.status(400).json({ status: 'error', message: 'description is required.' })
  if (!proposed_price)      return res.status(400).json({ status: 'error', message: 'proposed_price is required.' })
  if (!deadline)            return res.status(400).json({ status: 'error', message: 'deadline is required.' })

  // Length / range guards
  if (title.length > MAX_TITLE)
    return res.status(400).json({ status: 'error', message: `title max ${MAX_TITLE} chars.` })
  if (description.length > MAX_DESC)
    return res.status(400).json({ status: 'error', message: `description max ${MAX_DESC} chars.` })

  const price = parseFloat(proposed_price)
  if (isNaN(price) || price <= 0 || price > MAX_PRICE)
    return res.status(400).json({ status: 'error', message: `proposed_price must be 1–${MAX_PRICE}.` })

  const dl = new Date(deadline)
  if (isNaN(dl.getTime()) || dl < new Date())
    return res.status(400).json({ status: 'error', message: 'deadline must be a future date.' })

  if (academic_level && !VALID_LEVELS.includes(academic_level))
    return res.status(400).json({ status: 'error', message: `academic_level must be one of: ${VALID_LEVELS.join(', ')}` })
  if (citation_style && !VALID_STYLES.includes(citation_style))
    return res.status(400).json({ status: 'error', message: `citation_style must be one of: ${VALID_STYLES.join(', ')}` })

  // LMS field validation
  if (lms_enabled) {
    if (!lms_url || !validateUrl(lms_url))
      return res.status(400).json({ status: 'error', message: 'lms_url must be a valid URL when lms_enabled is true.' })
    if (!lms_username?.trim())
      return res.status(400).json({ status: 'error', message: 'lms_username is required when lms_enabled is true.' })
    if (!lms_password)
      return res.status(400).json({ status: 'error', message: 'lms_password is required when lms_enabled is true.' })
  }

  const id = uuid()
  db.prepare(`
    INSERT INTO jobs (
      id, student_id, title, description, subject, academic_level,
      paper_type, citation_style, proposed_price, deadline,
      delivery_options, notify_phone,
      lms_enabled, lms_url, lms_username, lms_password, lms_assign_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, req.user.id, title.trim(), description.trim(),
    subject?.trim() || null, academic_level || null,
    paper_type || 'Essay', citation_style || 'Harvard',
    price, deadline,
    JSON.stringify(Array.isArray(delivery_options) ? delivery_options : ['download']),
    notify_phone?.trim() || null,
    lms_enabled ? 1 : 0,
    lms_url?.trim() || null,
    lms_username?.trim() || null,
    lms_password || null,
    lms_assign_id?.trim() || null,
  )

  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id)
  await enqueueAgentJob(id, { ...job, student_id: req.user.id })

  res.status(201).json({ status: 'success', data: sanitizeJob(job) })
})

// GET /jobs/mine
router.get('/mine', requireAuth, (req, res) => {
  const db   = getDb()
  const page = Math.max(1, parseInt(req.query.page || '1'))
  const size = Math.min(100, Math.max(1, parseInt(req.query.page_size || '20')))
  const off  = (page - 1) * size

  const rows = db.prepare(`
    SELECT *, COUNT(*) OVER() as _total
    FROM jobs WHERE student_id = ?
    ORDER BY created_at DESC LIMIT ? OFFSET ?
  `).all(req.user.id, size, off)

  const total = rows[0]?._total ?? 0
  const items = rows.map(r => { const { _total, ...j } = r; return sanitizeJob(j) })
  res.json({ status: 'success', data: { items, total, page, page_size: size } })
})

// GET /jobs — Marketplace browse
router.get('/', requireAuth, (req, res) => {
  const db   = getDb()
  const page = Math.max(1, parseInt(req.query.page || '1'))
  const size = Math.min(100, Math.max(1, parseInt(req.query.page_size || '20')))
  const off  = (page - 1) * size
  let query  = "SELECT *, COUNT(*) OVER() as _total FROM jobs WHERE 1=1"
  const params = []

  const { status, subject, min_price, max_price } = req.query
  if (status && /^[a-z_]+$/.test(status))  { query += ' AND status = ?';             params.push(status) }
  if (subject)  { query += ' AND subject LIKE ?';  params.push(`%${String(subject).slice(0, 100)}%`) }
  const minP = parseFloat(min_price)
  const maxP = parseFloat(max_price)
  if (!isNaN(minP)) { query += ' AND proposed_price >= ?'; params.push(minP) }
  if (!isNaN(maxP)) { query += ' AND proposed_price <= ?'; params.push(maxP) }

  query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?'
  params.push(size, off)

  const rows = db.prepare(query).all(...params)
  const total = rows[0]?._total ?? 0
  // Marketplace browse returns other users' jobs, so anything identifying or
  // credential-adjacent is stripped unless the caller owns the row.
  const items = rows.map(r => {
    const { _total, ...j } = r
    return j.student_id === req.user.id ? sanitizeJob(j) : publicJobView(j)
  })
  res.json({ status: 'success', data: { items, total, page, page_size: size } })
})

// GET /jobs/:id
// Owner-scoped. Previously any authenticated user could read any job by id,
// exposing lms_url, lms_username, notify_phone and the full brief (IDOR).
router.get('/:id', requireAuth, (req, res) => {
  const db  = getDb()
  const job = db.prepare('SELECT * FROM jobs WHERE id = ? AND student_id = ?')
                .get(req.params.id, req.user.id)
  if (!job) return res.status(404).json({ status: 'error', message: 'Job not found.' })
  res.json({ status: 'success', data: sanitizeJob(job) })
})

// GET /jobs/:id/pipeline
// Owner-scoped: step `note` fields carry scraped brief text and raw log output.
router.get('/:id/pipeline', requireAuth, (req, res) => {
  const db  = getDb()
  const job = db.prepare('SELECT * FROM jobs WHERE id = ? AND student_id = ?')
                .get(req.params.id, req.user.id)
  if (!job) return res.status(404).json({ status: 'error', message: 'Job not found.' })

  const steps = db.prepare(
    'SELECT * FROM pipeline_steps WHERE job_id = ? ORDER BY created_at ASC'
  ).all(req.params.id)

  res.json({
    status: 'success',
    data: {
      status:       job.status,
      steps:        steps.map(s => ({
        key:        s.step_key,
        label:      s.label,
        tech:       s.tech,
        status:     s.status,
        started_at: s.started_at,
        ended_at:   s.ended_at,
        duration_s: s.duration_s,
        note:       s.note,
      })),
      download_url: job.download_url,
      submit_url:   job.submit_url,
      lms_status:   job.lms_status,
      error:        job.error_msg,
    },
  })
})

// POST /jobs/:id/cancel
router.post('/:id/cancel', requireAuth, (req, res) => {
  const db  = getDb()
  const job = db.prepare('SELECT * FROM jobs WHERE id = ? AND student_id = ?').get(req.params.id, req.user.id)
  if (!job) return res.status(404).json({ status: 'error', message: 'Job not found.' })
  if (!['queued', 'open'].includes(job.status))
    return res.status(400).json({ status: 'error', message: 'Cannot cancel a job already in progress.' })
  db.prepare("UPDATE jobs SET status='cancelled', updated_at=datetime('now') WHERE id=?").run(job.id)
  res.json({ status: 'success', data: { message: 'Job cancelled.' } })
})

/** Owner's own view: everything except the stored LMS password. */
function sanitizeJob(job) {
  const { lms_password, ...safe } = job
  let delivery_options
  try { delivery_options = JSON.parse(safe.delivery_options || '["download"]') } catch { delivery_options = ['download'] }
  return { ...safe, delivery_options }
}

/**
 * Third-party view for marketplace browse. Allowlist, not denylist — a new
 * sensitive column added to `jobs` must be opted in here rather than leaking
 * by default. Excludes: lms_url, lms_username, lms_password, lms_assign_id,
 * notify_phone, download_url, submit_url, error_msg, student_id.
 */
function publicJobView(job) {
  return {
    id:             job.id,
    title:          job.title,
    subject:        job.subject,
    academic_level: job.academic_level,
    paper_type:     job.paper_type,
    citation_style: job.citation_style,
    proposed_price: job.proposed_price,
    deadline:       job.deadline,
    status:         job.status,
    created_at:     job.created_at,
  }
}

export default router
