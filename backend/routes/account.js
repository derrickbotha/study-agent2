import { Router }       from 'express'
import bcrypt           from 'bcryptjs'
import { getDb }        from '../db/database.js'
import { requireAuth }  from '../middleware/auth.js'

const router = Router()

// GET /account
router.get('/', requireAuth, (req, res) => {
  const db   = getDb()
  const user = db.prepare(
    'SELECT id,email,first_name,last_name,role,phone,is_verified,status,created_at FROM users WHERE id = ?'
  ).get(req.user.id)
  res.json({ status: 'success', data: { profile: user } })
})

// PATCH /account/profile
router.patch('/profile', requireAuth, (req, res) => {
  const db = getDb()
  const { first_name, last_name, phone } = req.body
  db.prepare('UPDATE users SET first_name = COALESCE(?,first_name), last_name = COALESCE(?,last_name), phone = COALESCE(?,phone) WHERE id = ?')
    .run(first_name, last_name, phone, req.user.id)
  const user = db.prepare('SELECT id,email,first_name,last_name,role,phone,is_verified,status,created_at FROM users WHERE id = ?').get(req.user.id)
  res.json({ status: 'success', data: user })
})

// PATCH /account/contact
router.patch('/contact', requireAuth, (req, res) => {
  const db = getDb()
  const { email, phone } = req.body
  if (email) {
    const exists = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email.toLowerCase(), req.user.id)
    if (exists) return res.status(409).json({ status: 'error', message: 'Email already in use.' })
    db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email.toLowerCase(), req.user.id)
  }
  if (phone) db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(phone, req.user.id)
  const user = db.prepare('SELECT id,email,first_name,last_name,role,phone,is_verified,status,created_at FROM users WHERE id = ?').get(req.user.id)
  res.json({ status: 'success', data: user })
})

// POST /account/password
router.post('/password', requireAuth, async (req, res) => {
  const { current_password, new_password } = req.body
  if (!current_password || !new_password) return res.status(400).json({ status: 'error', message: 'Both passwords required.' })
  if (new_password.length < 10) return res.status(400).json({ status: 'error', message: 'Password must be at least 10 characters.' })

  const db   = getDb()
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)
  const ok   = await bcrypt.compare(current_password, user.password_hash)
  if (!ok) return res.status(401).json({ status: 'error', message: 'Current password is incorrect.' })

  const hash = await bcrypt.hash(new_password, 12)
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.user.id)
  // A password change must invalidate every other session; otherwise a
  // compromised session survives the very action taken to stop it.
  const revoked = revokeAllSessions(req.user.id, req.sessionId)
  console.log(`[auth] password changed for ${req.user.id}; revoked ${revoked} other session(s)`)
  res.json({ status: 'success', data: { message: 'Password updated.' } })
})

export default router
