import { Router }      from 'express'
import bcrypt           from 'bcryptjs'
import jwt              from 'jsonwebtoken'
import { v4 as uuid }  from 'uuid'
import { getDb }        from '../db/database.js'

const router = Router()

const EMAIL_RE   = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_STR    = 200

function SECRET() { return process.env.JWT_SECRET }

function makeTokens(userId) {
  const access  = jwt.sign({ sub: userId }, SECRET(), { expiresIn: '7d' })
  const refresh = jwt.sign({ sub: userId, type: 'refresh' }, SECRET(), { expiresIn: '30d' })
  return { access_token: access, refresh_token: refresh, token_type: 'bearer' }
}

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

  res.json({ status: 'success', data: makeTokens(user.id) })
})

// GET /auth/me
router.get('/me', (req, res) => {
  const header = req.headers['authorization'] || ''
  const token  = header.replace(/^Bearer\s+/, '')
  if (!token) return res.status(401).json({ status: 'error', message: 'Authentication required.' })
  try {
    const payload = jwt.verify(token, SECRET())
    const db      = getDb()
    const user    = db.prepare(
      'SELECT id, email, first_name, last_name, role, is_verified, created_at FROM users WHERE id = ?'
    ).get(payload.sub)
    if (!user) return res.status(404).json({ status: 'error', message: 'Not found.' })
    res.json({ status: 'success', data: user })
  } catch {
    res.status(401).json({ status: 'error', message: 'Invalid token.' })
  }
})

// POST /auth/refresh
router.post('/refresh', (req, res) => {
  const { refresh_token } = req.body
  if (!refresh_token)
    return res.status(400).json({ status: 'error', message: 'refresh_token is required.' })
  try {
    const payload = jwt.verify(refresh_token, SECRET())
    if (payload.type !== 'refresh') throw new Error('Not a refresh token.')
    // Verify user still exists and is active
    const user = getDb().prepare('SELECT id, status FROM users WHERE id = ?').get(payload.sub)
    if (!user || user.status !== 'active')
      return res.status(401).json({ status: 'error', message: 'User not found or suspended.' })
    res.json({ status: 'success', data: makeTokens(payload.sub) })
  } catch {
    res.status(401).json({ status: 'error', message: 'Invalid refresh token.' })
  }
})

export default router
