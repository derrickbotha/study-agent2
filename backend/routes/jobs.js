import { Router }       from 'express'
import { v4 as uuid }   from 'uuid'
import { getDb }        from '../db/database.js'
import { requireAuth }  from '../middleware/auth.js'
import { enqueueAgentJob } from '../queue/queue.js'

const router = Router()

// POST /jobs — Create a new job
router.post('/', requireAuth, async (req, res) => {
  const db = getDb()
  const {
    title, description, subject, academic_level,
    proposed_price, deadline, paper_type, citation_style,
    delivery_options, notify_phone,
    lms_enabled, lms_url, lms_username, lms_password, lms_assign_id,
  } = req.body

  if (!title || !description || !proposed_price || !deadline) {
    return res.status(400).json({ status: 'error', message: 'title, description, proposed_price, deadline are required.' })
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
    id, req.user.id, title, description,
    subject || null, academic_level || null,
    paper_type || 'Essay', citation_style || 'Harvard',
    proposed_price, deadline,
    JSON.stringify(delivery_options || ['download']), notify_phone || null,
    lms_enabled ? 1 : 0, lms_url || null, lms_username || null,
    lms_password || null, lms_assign_id || null,
  )

  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id)

  // Enqueue agent pipeline
  await enqueueAgentJob(id, { ...job, student_id: req.user.id })

  res.json({ status: 'success', data: sanitizeJob(job) })
})

// GET /jobs/mine — All jobs for current user
router.get('/mine', requireAuth, (req, res) => {
  const db   = getDb()
  const page = parseInt(req.query.page || '1')
  const size = parseInt(req.query.page_size || '20')
  const off  = (page - 1) * size

  const total = db.prepare('SELECT COUNT(*) as c FROM jobs WHERE student_id = ?').get(req.user.id).c
  const items = db.prepare('SELECT * FROM jobs WHERE student_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
                  .all(req.user.id, size, off)
                  .map(sanitizeJob)

  res.json({ status: 'success', data: { items, total, page, page_size: size } })
})

// GET /jobs — Browse open jobs (marketplace)
router.get('/', requireAuth, (req, res) => {
  const db     = getDb()
  const { status, subject, min_price, max_price, page = 1, page_size = 20 } = req.query
  let query    = 'SELECT * FROM jobs WHERE 1=1'
  const params = []

  if (status)    { query += ' AND status = ?';            params.push(status) }
  if (subject)   { query += ' AND subject LIKE ?';        params.push(`%${subject}%`) }
  if (min_price) { query += ' AND proposed_price >= ?';   params.push(parseFloat(min_price)) }
  if (max_price) { query += ' AND proposed_price <= ?';   params.push(parseFloat(max_price)) }

  query += ` ORDER BY created_at DESC LIMIT ? OFFSET ?`
  const size = parseInt(page_size)
  const off  = (parseInt(page) - 1) * size
  params.push(size, off)

  const items = db.prepare(query).all(...params).map(sanitizeJob)
  const total = items.length

  res.json({ status: 'success', data: { items, total, page: parseInt(page), page_size: size } })
})

// GET /jobs/:id
router.get('/:id', requireAuth, (req, res) => {
  const db  = getDb()
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id)
  if (!job) return res.status(404).json({ status: 'error', message: 'Job not found.' })
  res.json({ status: 'success', data: sanitizeJob(job) })
})

// GET /jobs/:id/pipeline — Live pipeline progress
router.get('/:id/pipeline', requireAuth, (req, res) => {
  const db    = getDb()
  const job   = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id)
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
  if (!['queued', 'open'].includes(job.status)) {
    return res.status(400).json({ status: 'error', message: 'Cannot cancel a job already in progress.' })
  }
  db.prepare("UPDATE jobs SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?").run(job.id)
  res.json({ status: 'success', data: { message: 'Job cancelled.' } })
})

function sanitizeJob(job) {
  // Never return LMS credentials to the frontend
  const { lms_password, ...safe } = job
  return { ...safe, delivery_options: JSON.parse(safe.delivery_options || '["download"]') }
}

export default router
