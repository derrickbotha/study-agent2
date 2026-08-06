/**
 * Contact service — normalization, storage, verification.
 *
 * Contacts are the source of truth for *where to reach a user*. The recipient
 * of any notification is resolved from here, server-side. A caller-supplied
 * address is never trusted: that is what allowed a client to set
 * jobs.notify_phone to an arbitrary number and have the system message it.
 *
 * users.email remains the login identifier; the primary email contact is kept
 * in sync with it.
 */

import { createHash, randomInt, timingSafeEqual } from 'crypto'
import { v4 as uuid }                             from 'uuid'
import { parsePhoneNumberFromString }             from 'libphonenumber-js'
import { getDb }                                  from '../db/database.js'

const DEFAULT_COUNTRY = process.env.DEFAULT_PHONE_COUNTRY || 'KE'
const CODE_TTL_MIN    = parseInt(process.env.VERIFICATION_TTL_MIN || '15', 10)

// ─── Normalization ───────────────────────────────────────────────────────────

/** Lowercase and trim. `Derrick.Botha@Example.com` → `derrick.botha@example.com` */
export function normalizeEmail(value) {
  if (typeof value !== 'string') throw new Error('Email must be a string')
  const out = value.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out)) throw new Error('Invalid email address')
  if (out.length > 254) throw new Error('Email too long')
  return out
}

/**
 * Parse to E.164. Kenyan local `0712 345 678` → `+254712345678`, so the same
 * human number cannot be stored twice in two different formats.
 */
export function normalizePhone(value, defaultCountry = DEFAULT_COUNTRY) {
  if (typeof value !== 'string') throw new Error('Phone must be a string')
  const phone = parsePhoneNumberFromString(value.trim(), defaultCountry)
  if (!phone || !phone.isValid()) throw new Error('Invalid phone number')
  return phone.number
}

export function normalizeContact(type, value, defaultCountry) {
  return type === 'email' ? normalizeEmail(value) : normalizePhone(value, defaultCountry)
}

/** `derrick.botha@example.com` → `de***@example.com`; `+254712345678` → `+2547****678` */
export function maskContact(type, normalized) {
  if (type === 'email') {
    const [local, domain] = normalized.split('@')
    const head = local.slice(0, 2)
    return `${head}${'*'.repeat(Math.max(1, local.length - 2))}@${domain}`
  }
  return `${normalized.slice(0, 5)}${'*'.repeat(Math.max(1, normalized.length - 8))}${normalized.slice(-3)}`
}

// ─── Storage ─────────────────────────────────────────────────────────────────

/**
 * Add a contact. Adding a new value never inherits verified status —
 * changing an email or phone always requires re-verification.
 * @returns {{ id: string, alreadyExists: boolean }}
 */
export function addContact({ userId, type, value, label = 'primary', makePrimary = false }) {
  const db         = getDb()
  const normalized = normalizeContact(type, value)

  const existing = db.prepare(
    'SELECT id, user_id FROM user_contacts WHERE contact_type = ? AND normalized_value = ?'
  ).get(type, normalized)

  if (existing) {
    if (existing.user_id !== userId) {
      // Deliberately the same message as any other conflict — do not disclose
      // that this address belongs to another account.
      throw Object.assign(new Error('That contact is already in use.'), { status: 409 })
    }
    return { id: existing.id, alreadyExists: true }
  }

  const id = uuid()
  const tx = db.transaction(() => {
    if (makePrimary) {
      db.prepare('UPDATE user_contacts SET is_primary = 0, updated_at = datetime(\'now\') WHERE user_id = ? AND contact_type = ?')
        .run(userId, type)
    }
    db.prepare(`
      INSERT INTO user_contacts
        (id, user_id, contact_type, label, contact_value, normalized_value, is_primary, is_verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0)
    `).run(id, userId, type, label, String(value).trim(), normalized, makePrimary ? 1 : 0)
  })
  tx()

  return { id, alreadyExists: false }
}

export function listContacts(userId) {
  return getDb().prepare(
    `SELECT id, contact_type, label, contact_value, normalized_value,
            is_primary, is_verified, verified_at, consent_status, created_at
     FROM user_contacts WHERE user_id = ? ORDER BY contact_type, is_primary DESC`
  ).all(userId)
}

/**
 * The single lookup the notification worker uses. Returns null when the user
 * has no verified contact of that type — the send is then suppressed rather
 * than falling back to an unverified address.
 */
export function findPrimaryVerifiedContact(userId, type) {
  return getDb().prepare(
    `SELECT * FROM user_contacts
     WHERE user_id = ? AND contact_type = ? AND is_verified = 1
     ORDER BY is_primary DESC, created_at ASC LIMIT 1`
  ).get(userId, type) || null
}

export function deleteContact(userId, contactId) {
  const db  = getDb()
  const row = db.prepare('SELECT * FROM user_contacts WHERE id = ? AND user_id = ?').get(contactId, userId)
  if (!row) return false
  if (row.is_primary && row.contact_type === 'email') {
    throw Object.assign(new Error('Cannot delete the primary email.'), { status: 400 })
  }
  db.prepare('DELETE FROM user_contacts WHERE id = ?').run(contactId)
  return true
}

export function setConsent(userId, contactId, status) {
  const VALID = ['unknown', 'granted', 'withdrawn', 'not_required']
  if (!VALID.includes(status)) throw new Error('Invalid consent status')
  const col = status === 'granted' ? 'consented_at' : status === 'withdrawn' ? 'consent_withdrawn_at' : null
  const db  = getDb()
  db.prepare(
    `UPDATE user_contacts SET consent_status = ?, updated_at = datetime('now')
     ${col ? `, ${col} = datetime('now')` : ''}
     WHERE id = ? AND user_id = ?`
  ).run(status, contactId, userId)
}

// ─── Verification ────────────────────────────────────────────────────────────

function hashCode(code, contactId) {
  // Salted with the contact id so an identical code for two contacts does not
  // produce an identical hash.
  return createHash('sha256').update(`${contactId}:${code}`).digest('hex')
}

/**
 * Issue a verification challenge. Returns the plaintext code so the caller can
 * dispatch it; the code is never persisted in the clear.
 */
export function startVerification({ userId, contactId }) {
  const db      = getDb()
  const contact = db.prepare('SELECT * FROM user_contacts WHERE id = ? AND user_id = ?').get(contactId, userId)
  if (!contact) throw Object.assign(new Error('Contact not found.'), { status: 404 })
  if (contact.is_verified) return { alreadyVerified: true, contact }

  // Invalidate outstanding challenges so only the newest code works.
  db.prepare("UPDATE verification_challenges SET consumed_at = datetime('now') WHERE contact_id = ? AND consumed_at IS NULL")
    .run(contactId)

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const id   = uuid()
  db.prepare(`
    INSERT INTO verification_challenges (id, contact_id, user_id, code_hash, expires_at)
    VALUES (?, ?, ?, ?, datetime('now', ?))
  `).run(id, contactId, userId, hashCode(code, contactId), `+${CODE_TTL_MIN} minutes`)

  return { alreadyVerified: false, contact, code, challengeId: id, expiresInMinutes: CODE_TTL_MIN }
}

/**
 * Check a submitted code. Attempts are counted and capped, and comparison is
 * timing-safe.
 */
export function checkVerification({ userId, contactId, code }) {
  const db = getDb()
  const ch = db.prepare(`
    SELECT * FROM verification_challenges
    WHERE contact_id = ? AND user_id = ? AND consumed_at IS NULL
    ORDER BY created_at DESC LIMIT 1
  `).get(contactId, userId)

  if (!ch)                                   return { ok: false, reason: 'no_active_challenge' }
  if (new Date(ch.expires_at + 'Z') < new Date()) return { ok: false, reason: 'expired' }
  if (ch.attempts >= ch.max_attempts)        return { ok: false, reason: 'too_many_attempts' }

  db.prepare('UPDATE verification_challenges SET attempts = attempts + 1 WHERE id = ?').run(ch.id)

  const expected = Buffer.from(ch.code_hash, 'hex')
  const supplied = Buffer.from(hashCode(String(code || ''), contactId), 'hex')
  const match    = expected.length === supplied.length && timingSafeEqual(expected, supplied)

  if (!match) return { ok: false, reason: 'incorrect', attemptsLeft: ch.max_attempts - ch.attempts - 1 }

  const tx = db.transaction(() => {
    db.prepare("UPDATE verification_challenges SET consumed_at = datetime('now') WHERE id = ?").run(ch.id)
    db.prepare("UPDATE user_contacts SET is_verified = 1, verified_at = datetime('now'), updated_at = datetime('now') WHERE id = ?")
      .run(contactId)
    // First verified contact of its type becomes primary if none is set.
    const contact = db.prepare('SELECT user_id, contact_type FROM user_contacts WHERE id = ?').get(contactId)
    const hasPrimary = db.prepare(
      'SELECT 1 FROM user_contacts WHERE user_id = ? AND contact_type = ? AND is_primary = 1'
    ).get(contact.user_id, contact.contact_type)
    if (!hasPrimary) db.prepare('UPDATE user_contacts SET is_primary = 1 WHERE id = ?').run(contactId)
  })
  tx()

  return { ok: true }
}

/** True when the user has at least one verified contact of each required type. */
export function verificationState(userId) {
  const rows = getDb().prepare(
    'SELECT contact_type, MAX(is_verified) AS verified FROM user_contacts WHERE user_id = ? GROUP BY contact_type'
  ).all(userId)
  const map = Object.fromEntries(rows.map(r => [r.contact_type, !!r.verified]))
  return { email: !!map.email, phone: !!map.phone }
}
