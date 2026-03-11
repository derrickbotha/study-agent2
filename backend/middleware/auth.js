import jwt from 'jsonwebtoken'
import { getDb } from '../db/database.js'

export function requireAuth(req, res, next) {
  const header = req.headers['authorization'] || ''
  const token  = header.replace(/^Bearer\s+/, '')

  if (!token) return res.status(401).json({ status: 'error', message: 'Authentication required.' })

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET || 'dev-secret')
    const db      = getDb()
    const user    = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub)
    if (!user) return res.status(401).json({ status: 'error', message: 'User not found.' })
    req.user = user
    next()
  } catch {
    return res.status(401).json({ status: 'error', message: 'Invalid or expired token.' })
  }
}
