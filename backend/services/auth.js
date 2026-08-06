/**
 * Token issuance, rotation and revocation.
 *
 * Problems in the previous scheme:
 *  - One JWT_SECRET signed both access and refresh tokens, so an access token
 *    could be replayed as a refresh token (only a `type` claim distinguished
 *    them, and it was checked in one direction).
 *  - Access tokens lived 7 days.
 *  - No session id and no token version, so nothing could be revoked. Logout
 *    was client-side only; there was no /auth/logout endpoint at all.
 *  - Refresh tokens were neither tracked nor rotated: a stolen one worked for
 *    30 days.
 *
 * Now: distinct secrets, 15-minute access tokens, every refresh token bound to
 * a row in user_sessions (stored hashed), rotated on each use, with reuse
 * detection that kills the whole session family.
 */

import jwt            from 'jsonwebtoken'
import { createHash } from 'crypto'
import { v4 as uuid } from 'uuid'
import { getDb }      from '../db/database.js'

const ACCESS_TTL  = process.env.JWT_ACCESS_TTL  || '15m'
const REFRESH_TTL = process.env.JWT_REFRESH_TTL || '30d'

/** Refresh must use a distinct secret; fall back only when one is not configured. */
function accessSecret()  { return process.env.JWT_SECRET }
function refreshSecret() { return process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET }

const TOKEN_VERSION = parseInt(process.env.JWT_TOKEN_VERSION || '1', 10)

// Rotation invalidates the old refresh token at once, so two tabs refreshing
// simultaneously would look like theft and sign the user out. A superseded
// token stays usable for this long; beyond it, reuse is treated as genuine.
const GRACE_SECONDS = parseInt(process.env.REFRESH_GRACE_SECONDS || '30', 10)

const hash = (t) => createHash('sha256').update(t).digest('hex')

/**
 * Create a session and issue the first token pair.
 * @returns {{access_token, refresh_token, token_type, expires_in, session_id}}
 */
export function createSession({ userId, userAgent = null, ip = null }) {
  const db        = getDb()
  const sessionId = uuid()

  // jti makes every issued token unique. Without it, two tokens minted in the
  // same second carry an identical payload (same iat/exp) and therefore an
  // identical signature — rotation becomes a no-op and reuse detection, which
  // compares the stored hash, never fires.
  const refresh = jwt.sign(
    { sub: userId, sid: sessionId, type: 'refresh', ver: TOKEN_VERSION, jti: uuid() },
    refreshSecret(), { expiresIn: REFRESH_TTL },
  )

  db.prepare(`
    INSERT INTO user_sessions (id, user_id, refresh_token_hash, user_agent, ip_address, expires_at)
    VALUES (?, ?, ?, ?, ?, datetime('now', ?))
  `).run(sessionId, userId, hash(refresh), userAgent, ip, `+${ttlDays(REFRESH_TTL)} days`)

  return { ...signAccess(userId, sessionId), refresh_token: refresh, session_id: sessionId }
}

function signAccess(userId, sessionId) {
  const access = jwt.sign(
    { sub: userId, sid: sessionId, type: 'access', ver: TOKEN_VERSION, jti: uuid() },
    accessSecret(), { expiresIn: ACCESS_TTL },
  )
  return { access_token: access, token_type: 'bearer', expires_in: ttlSeconds(ACCESS_TTL) }
}

/**
 * Exchange a refresh token for a new pair, rotating the stored token.
 *
 * Reuse detection: a refresh token that verifies but no longer matches the
 * stored hash has already been rotated — i.e. it was replayed. The whole
 * session is revoked rather than issuing new tokens to a possible thief.
 */
export function rotateSession({ refreshToken, userAgent = null, ip = null }) {
  const db = getDb()

  let payload
  try {
    payload = jwt.verify(refreshToken, refreshSecret())
  } catch {
    return { ok: false, reason: 'invalid_token' }
  }
  if (payload.type !== 'refresh')  return { ok: false, reason: 'not_a_refresh_token' }
  if (payload.ver !== TOKEN_VERSION) return { ok: false, reason: 'token_version_revoked' }

  const session = db.prepare('SELECT * FROM user_sessions WHERE id = ?').get(payload.sid)
  if (!session)            return { ok: false, reason: 'unknown_session' }
  if (session.revoked_at)  return { ok: false, reason: 'session_revoked' }

  const presented = hash(refreshToken)
  const recent    = parseRecent(session.recent_token_hashes)
  const isCurrent = session.refresh_token_hash === presented
  const inGrace   = !isCurrent && recent.some(
    e => e.h === presented && (Date.now() - e.t) <= GRACE_SECONDS * 1000
  )

  if (!isCurrent && !inGrace) {
    // Either never issued for this session, or superseded longer ago than the
    // grace window allows. Kill the family rather than serve a possible thief.
    revokeSession(payload.sid)
    return { ok: false, reason: 'token_reuse_detected' }
  }

  const user = db.prepare('SELECT id, status FROM users WHERE id = ?').get(payload.sub)
  if (!user || user.status !== 'active') {
    revokeSession(payload.sid)
    return { ok: false, reason: 'user_inactive' }
  }

  const next = jwt.sign(
    { sub: user.id, sid: payload.sid, type: 'refresh', ver: TOKEN_VERSION, jti: uuid() },
    refreshSecret(), { expiresIn: REFRESH_TTL },
  )
  // Retire the hash being replaced into the grace list, pruning expired entries
  // so the column stays small.
  const cutoff  = Date.now() - GRACE_SECONDS * 1000
  const retired = [...recent.filter(e => e.t > cutoff), { h: session.refresh_token_hash, t: Date.now() }]
    .slice(-10)

  db.prepare(`
    UPDATE user_sessions SET refresh_token_hash = ?, recent_token_hashes = ?,
           last_used_at = datetime('now'),
           user_agent = COALESCE(?, user_agent), ip_address = COALESCE(?, ip_address),
           expires_at = datetime('now', ?)
    WHERE id = ?
  `).run(hash(next), JSON.stringify(retired), userAgent, ip, `+${ttlDays(REFRESH_TTL)} days`, payload.sid)

  return { ok: true, tokens: { ...signAccess(user.id, payload.sid), refresh_token: next } }
}

/** Verify an access token and confirm its session is still live. */
export function verifyAccess(token) {
  let payload
  try {
    payload = jwt.verify(token, accessSecret())
  } catch {
    return { ok: false, reason: 'invalid_token' }
  }
  // Reject a refresh token presented as an access token.
  if (payload.type && payload.type !== 'access') return { ok: false, reason: 'wrong_token_type' }
  if (payload.ver !== undefined && payload.ver !== TOKEN_VERSION)
    return { ok: false, reason: 'token_version_revoked' }

  // Session check makes logout effective immediately rather than at expiry.
  if (payload.sid) {
    const s = getDb().prepare('SELECT revoked_at FROM user_sessions WHERE id = ?').get(payload.sid)
    if (!s)           return { ok: false, reason: 'unknown_session' }
    if (s.revoked_at) return { ok: false, reason: 'session_revoked' }
  }

  return { ok: true, userId: payload.sub, sessionId: payload.sid || null }
}

export function revokeSession(sessionId) {
  const r = getDb().prepare(
    "UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL"
  ).run(sessionId)
  return r.changes > 0
}

/** Revoke every session for a user — password change, or "sign out everywhere". */
export function revokeAllSessions(userId, exceptSessionId = null) {
  const db = getDb()
  const r = exceptSessionId
    ? db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND id != ? AND revoked_at IS NULL").run(userId, exceptSessionId)
    : db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").run(userId)
  return r.changes
}

export function listSessions(userId) {
  return getDb().prepare(
    `SELECT id, user_agent, ip_address, created_at, last_used_at, expires_at, revoked_at
     FROM user_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
  ).all(userId)
}

/** Housekeeping: drop sessions past expiry. */
export function purgeExpiredSessions() {
  return getDb().prepare("DELETE FROM user_sessions WHERE expires_at < datetime('now')").run().changes
}

// ─── helpers ─────────────────────────────────────────────────────
function parseRecent(json) {
  if (!json) return []
  try { const a = JSON.parse(json); return Array.isArray(a) ? a : [] } catch { return [] }
}

function ttlSeconds(ttl) {
  const m = String(ttl).match(/^(\d+)([smhd])$/)
  if (!m) return 900
  const n = parseInt(m[1], 10)
  return n * ({ s: 1, m: 60, h: 3600, d: 86400 }[m[2]])
}
function ttlDays(ttl) { return Math.max(1, Math.ceil(ttlSeconds(ttl) / 86400)) }
