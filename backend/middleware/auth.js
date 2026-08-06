import { getDb }       from '../db/database.js'
import { verifyAccess } from '../services/auth.js'

export function requireAuth(req, res, next) {
  const header = req.headers['authorization'] || ''
  const token  = header.replace(/^Bearer\s+/, '')
  if (!token) return res.status(401).json({ status: 'error', message: 'Authentication required.' })

  const result = verifyAccess(token)
  if (!result.ok) {
    return res.status(401).json({ status: 'error', message: 'Invalid or expired token.' })
  }

  try {
    const db      = getDb()
    // Only select columns we actually need — never load password_hash into req.user
    const user    = db.prepare(
      'SELECT id, email, first_name, last_name, role, status FROM users WHERE id = ?'
    ).get(result.userId)
    if (!user)                return res.status(401).json({ status: 'error', message: 'User not found.' })
    if (user.status !== 'active') return res.status(403).json({ status: 'error', message: 'Account suspended.' })
    req.user      = user
    req.sessionId = result.sessionId
    next()
  } catch {
    return res.status(401).json({ status: 'error', message: 'Invalid or expired token.' })
  }
}
