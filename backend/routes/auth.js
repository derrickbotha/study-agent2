import { Router }  from 'express'
import bcrypt       from 'bcryptjs'
import jwt          from 'jsonwebtoken'
import { v4 as uuid } from 'uuid'
import { getDb }    from '../db/database.js'

const router = Router()
const SECRET = () => process.env.JWT_SECRET || 'dev-secret'

function makeTokens(userId) {
  const access  = jwt.sign({ sub: userId }, SECRET(), { expiresIn: '7d' })
  const refresh = jwt.sign({ sub: userId, type: 'refresh' }, SECRET(), { expiresIn: '30d' })
  return { access_token: access, refresh_token: refresh, token_type: 'bearer' }
}

// POST /auth/register
router.post('/register', async (req, res) => {
  const { email, password, first_name, last_name, role = 'student', phone } = req.body
  if (!email || !password || !first_name) {
    return res.status(400).json({ status: 'error', message: 'email, password, first_name are required.' })
  }

  const db = getDb()
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email)
  if (existing) return res.status(409).json({ status: 'error', message: 'Email already registered.' })

  const hash = await bcrypt.hash(password, 12)
  const id   = uuid()
  db.prepare(`
    INSERT INTO users (id, email, password_hash, first_name, last_name, role, phone)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, email.toLowerCase(), hash, first_name, last_name || null, role, phone || null)

  // Create wallet
  db.prepare('INSERT INTO wallets (id, user_id) VALUES (?, ?)').run(uuid(), id)

  res.json({ status: 'success', data: { id, email, first_name, last_name, role } })
})

// POST /auth/login
router.post('/login', async (req, res) => {
  console.log('[auth/login] body:', JSON.stringify(req.body))
  const { email, password } = req.body
  const db   = getDb()
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email?.toLowerCase())
  console.log('[auth/login] user found:', !!user)
  if (!user) return res.status(401).json({ status: 'error', message: 'Invalid credentials.' })

  const ok = await bcrypt.compare(password, user.password_hash)
  if (!ok) return res.status(401).json({ status: 'error', message: 'Invalid credentials.' })

  res.json({ status: 'success', data: makeTokens(user.id) })
})

// GET /auth/me
router.get('/me', (req, res) => {
  const header = req.headers['authorization'] || ''
  const token  = header.replace(/^Bearer\s+/, '')
  try {
    const payload = jwt.verify(token, SECRET())
    const db   = getDb()
    const user = db.prepare('SELECT id,email,first_name,last_name,role,is_verified,created_at FROM users WHERE id = ?').get(payload.sub)
    if (!user) return res.status(404).json({ status: 'error', message: 'Not found.' })
    res.json({ status: 'success', data: user })
  } catch {
    res.status(401).json({ status: 'error', message: 'Invalid token.' })
  }
})

// POST /auth/refresh
router.post('/refresh', (req, res) => {
  const { refresh_token } = req.body
  try {
    const payload = jwt.verify(refresh_token, SECRET())
    if (payload.type !== 'refresh') throw new Error('Not a refresh token.')
    res.json({ status: 'success', data: makeTokens(payload.sub) })
  } catch {
    res.status(401).json({ status: 'error', message: 'Invalid refresh token.' })
  }
})

export default router
