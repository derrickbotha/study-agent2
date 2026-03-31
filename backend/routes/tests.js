/**
 * Online Tests API
 *
 * Separate from university LMS jobs — handles standalone platform tests
 * (Oracle MyLearn, Coursera, etc.)
 *
 * Routes:
 *  POST   /tests          — create and queue a test
 *  GET    /tests/mine     — list current user's tests
 *  GET    /tests/:id      — get a single test
 *  GET    /tests/:id/progress — live log stream + status
 */

import { Router }     from 'express'
import { v4 as uuid } from 'uuid'
import { getDb }      from '../db/database.js'
import { requireAuth } from '../middleware/auth.js'
import { enqueueTestJob } from '../queue/queue.js'

const router = Router()

// ─── POST /tests — create & queue ─────────────────────────────────
router.post('/', requireAuth, async (req, res) => {
  const {
    title, platform_url, platform_username,
    platform_password, test_url, instructions,
  } = req.body

  if (!title || !platform_url || !platform_username || !platform_password || !test_url) {
    return res.status(400).json({
      status: 'error',
      message: 'title, platform_url, platform_username, platform_password, test_url are required.',
    })
  }

  const db = getDb()
  const id = uuid()

  db.prepare(`
    INSERT INTO online_tests
      (id, student_id, title, platform_url, platform_username, platform_password, test_url, instructions)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user.id, title, platform_url, platform_username, platform_password, test_url, instructions || null)

  const test = db.prepare('SELECT * FROM online_tests WHERE id = ?').get(id)

  await enqueueTestJob(id, test)

  res.json({ status: 'success', data: sanitize(test) })
})

// ─── GET /tests/mine ──────────────────────────────────────────────
router.get('/mine', requireAuth, (req, res) => {
  const db   = getDb()
  const page = parseInt(req.query.page || '1')
  const size = parseInt(req.query.page_size || '20')
  const off  = (page - 1) * size

  const total = db.prepare('SELECT COUNT(*) as c FROM online_tests WHERE student_id = ?').get(req.user.id).c
  const items = db.prepare(
    'SELECT * FROM online_tests WHERE student_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?'
  ).all(req.user.id, size, off).map(sanitize)

  res.json({ status: 'success', data: { items, total, page, page_size: size } })
})

// ─── GET /tests/:id ───────────────────────────────────────────────
router.get('/:id', requireAuth, (req, res) => {
  const db   = getDb()
  const test = db.prepare('SELECT * FROM online_tests WHERE id = ? AND student_id = ?')
                 .get(req.params.id, req.user.id)
  if (!test) return res.status(404).json({ status: 'error', message: 'Test not found.' })
  res.json({ status: 'success', data: sanitize(test) })
})

// ─── GET /tests/:id/progress — live log + status ──────────────────
router.get('/:id/progress', requireAuth, (req, res) => {
  const db   = getDb()
  const test = db.prepare('SELECT * FROM online_tests WHERE id = ? AND student_id = ?')
                 .get(req.params.id, req.user.id)
  if (!test) return res.status(404).json({ status: 'error', message: 'Test not found.' })

  let result   = null
  let logLines = []

  try { result   = test.result     ? JSON.parse(test.result)     : null } catch { /* ignore */ }
  try { logLines = test.log_output ? JSON.parse(test.log_output) : []   } catch { /* ignore */ }

  res.json({
    status: 'success',
    data: {
      status:    test.status,
      log_lines: logLines,
      result,
      error:     test.error_msg || null,
    },
  })
})

// ─── Sanitize: never return platform_password ─────────────────────
function sanitize(test) {
  const { platform_password, log_output, ...safe } = test
  let result = null
  try { result = safe.result ? JSON.parse(safe.result) : null } catch { /* ignore */ }
  return { ...safe, result }
}

export default router
