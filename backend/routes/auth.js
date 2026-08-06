import { Router }      from 'express'
import bcrypt           from 'bcryptjs'
import { v4 as uuid }  from 'uuid'
import { getDb }        from '../db/database.js'
import { requireAuth }   from '../middleware/auth.js'
import { createSession, rotateSession, revokeSession, revokeAllSessions, listSessions } from '../services/auth.js'

const router = Router()

const EMAIL_RE   = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_STR    = 200

const clientMeta = req => ({
  userAgent: (req.headers['user-agent'] || '').slice(0, 300) || null,
  ip:        req.ip || null,
})

// POST /auth/register
router.post('/register', async (req, res) => {
  const { email, password, first_name, last_name, role = 'student', phone } = req.body

  if (!email || !password || !first_name)
    return res.status(400).json({ status: 'error', message: 'email, password, first_name are required.' })
  if (!EMAIL_RE.test(email))
    return res.status(400).json({ status: 'error', message: 'Invalid email address.' })
  if (password.length < 8)
    return res.status(400).json({ status: 'error', message: 'Password must be at least 8 characters.' })
  if (password.length > 128)
    return res.status(400).json({ status: 'error', message: 'Password too long.' })
  if (first_name.length > MAX_STR)
    return res.status(400).json({ status: 'error', message: 'Name too long.' })
  if (!['student', 'researcher', 'admin'].includes(role))
    return res.status(400).json({ status: 'error', message: 'Invalid role.' })

  const db = getDb()
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase())
  if (existing) return res.status(409).json({ status: 'error', message: 'Email already registered.' })

  const hash = await bcrypt.hash(password, 12)
  const id   = uuid()
  db.prepare(`
    INSERT INTO users (id, email, password_hash, first_name, last_name, role, phone)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, email.toLowerCase().trim(), hash,
    first_name.trim(), (last_name || '').trim() || null,
    role, phone ? phone.trim().slice(0, 20) : null)

  db.prepare('INSERT INTO wallets (id, user_id) VALUES (?, ?)').run(uuid(), id)

  res.status(201).json({ status: 'success', data: { id, email, first_name, last_name, role } })
})

// POST /auth/login
router.post('/login', async (req, res) => {
  const { email, password } = req.body
  if (!email || !password)
    return res.status(400).json({ status: 'error', message: 'email and password are required.' })

  const db   = getDb()
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim())
  // Always run bcrypt compare to prevent timing attacks (even if user not found)
  const hash   = user?.password_hash || '$2a$12$invalidhashpadding000000000000000000000000000000000000'
  const ok     = await bcrypt.compare(password, hash)
  if (!user || !ok)
    return res.status(401).json({ status: 'error', message: 'Invalid credentials.' })
  if (user.status !== 'active')
    return res.status(403).json({ status: 'error', message: 'Account suspended.' })

  res.json({ status: 'success', data: createSession({ userId: user.id, ...clientMeta(req) }) })
})

// GET /auth/me
router.get('/me', requireAuth, (req, res) => {
  const user = getDb().prepare(
    'SELECT id, email, first_name, last_name, role, is_verified, created_at FROM users WHERE id = ?'
  ).get(req.user.id)
  if (!user) return res.status(404).json({ status: 'error', message: 'Not found.' })
  res.json({ status: 'success', data: user })
})

// POST /auth/refresh — rotates the refresh token; reuse kills the session
router.post('/refresh', (req, res) => {
  const { refresh_token } = req.body
  if (!refresh_token)
    return res.status(400).json({ status: 'error', message: 'refresh_token is required.' })

  const result = rotateSession({ refreshToken: refresh_token, ...clientMeta(req) })
  if (!result.ok)
    return res.status(401).json({ status: 'error', message: `Refresh failed: ${result.reason}` })

  res.json({ status: 'success', data: result.tokens })
})

// POST /auth/logout — revokes this session immediately
router.post('/logout', requireAuth, (req, res) => {
  if (req.sessionId) revokeSession(req.sessionId)
  res.json({ status: 'success', data: { logged_out: true } })
})

// POST /auth/logout-all — sign out everywhere
router.post('/logout-all', requireAuth, (req, res) => {
  const count = revokeAllSessions(req.user.id)
  res.json({ status: 'success', data: { revoked_sessions: count } })
})

// GET /auth/sessions
router.get('/sessions', requireAuth, (req, res) =>
  res.json({ status: 'success', data: { sessions: listSessions(req.user.id), current: req.sessionId } }))

export default router
