import jwt    from 'jsonwebtoken'
import { getDb } from '../db/database.js'

export function requireAuth(req, res, next) {
  const header = req.headers['authorization'] || ''
  const token  = header.replace(/^Bearer\s+/, '')
  if (!token) return res.status(401).json({ status: 'error', message: 'Authentication required.' })

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET)
    const db      = getDb()
    // Only select columns we actually need — never load password_hash into req.user
    const user    = db.prepare(
      'SELECT id, email, first_name, last_name, role, status FROM users WHERE id = ?'
    ).get(payload.sub)
    if (!user)                return res.status(401).json({ status: 'error', message: 'User not found.' })
    if (user.status !== 'active') return res.status(403).json({ status: 'error', message: 'Account suspended.' })
    req.user = user
    next()
  } catch {
    return res.status(401).json({ status: 'error', message: 'Invalid or expired token.' })
  }
}
