#!/usr/bin/env node
/**
 * Seed a demo account so the app can be tried immediately.
 *
 * Idempotent: re-running resets the password and re-verifies the contacts
 * rather than erroring on the unique constraints.
 *
 *   docker compose exec -T api node backend/scripts/seed-demo.js
 */

import 'dotenv/config'
import bcrypt         from 'bcryptjs'
import { v4 as uuid } from 'uuid'
import { getDb }      from '../db/database.js'
import { addContact, checkVerification, startVerification } from '../services/contacts.js'
import { updatePreferences } from '../services/notifications.js'
import { recordConsent }     from '../services/telemetry.js'

const EMAIL    = process.env.DEMO_EMAIL    || 'demo@scholar.dev'
const PASSWORD = process.env.DEMO_PASSWORD || 'DemoPass123!'
const PHONE    = process.env.DEMO_PHONE    || '0712 345 678'

const db   = getDb()
const hash = await bcrypt.hash(PASSWORD, 12)

let user = db.prepare('SELECT * FROM users WHERE email = ?').get(EMAIL)

if (user) {
  db.prepare("UPDATE users SET password_hash = ?, status = 'active' WHERE id = ?").run(hash, user.id)
  console.log(`Reset existing demo user ${EMAIL}`)
} else {
  const id = uuid()
  db.prepare(`
    INSERT INTO users (id, email, password_hash, first_name, last_name, role, status, is_verified)
    VALUES (?, ?, ?, 'Demo', 'Student', 'student', 'active', 1)
  `).run(id, EMAIL, hash)
  db.prepare('INSERT OR IGNORE INTO wallets (id, user_id, balance) VALUES (?, ?, 250.0)').run(uuid(), id)
  user = db.prepare('SELECT * FROM users WHERE id = ?').get(id)
  console.log(`Created demo user ${EMAIL}`)
}

// Verified email contact, so notifications resolve to something.
try {
  const c = addContact({ userId: user.id, type: 'email', value: EMAIL, makePrimary: true })
  const v = startVerification({ userId: user.id, contactId: c.id })
  if (!v.alreadyVerified) checkVerification({ userId: user.id, contactId: c.id, code: v.code })
  console.log('  email contact verified')
} catch (err) { console.log(`  email contact: ${err.message}`) }

// Unverified phone, left deliberately unverified so the flow can be walked
// through in the UI.
try {
  const p = addContact({ userId: user.id, type: 'phone', value: PHONE, makePrimary: true })
  console.log(`  phone contact added (unverified — verify it in the UI): ${p.id}`)
} catch (err) { console.log(`  phone contact: ${err.message}`) }

updatePreferences(user.id, { email_transactional: true, email_research_updates: true })
recordConsent({ userId: user.id, purpose: 'service_operation', granted: true })

console.log(`
─────────────────────────────────────────────
  Web app   http://localhost:3001
  Email     ${EMAIL}
  Password  ${PASSWORD}
  Wallet    $250.00 (demo credit)
─────────────────────────────────────────────
  Phone ${PHONE} is added but NOT verified.
  Verify it at /settings/notifications; read
  the code with:
    docker compose logs api | grep verification
─────────────────────────────────────────────`)
