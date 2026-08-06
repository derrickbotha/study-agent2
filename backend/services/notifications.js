/**
 * Notification service.
 *
 * Three guarantees the previous notificationAgent did not provide:
 *
 *  1. The recipient is resolved server-side from a *verified* contact.
 *     Callers pass a userId, never an address. Previously the phone number
 *     came from jobs.notify_phone — client-supplied at job creation and never
 *     verified, so the system would message any number a client asked it to.
 *
 *  2. Every send is recorded in notification_deliveries with a UNIQUE
 *     idempotency_key. The essay queue retries 3x with exponential backoff, so
 *     without this a transient failure after dispatch sends duplicates.
 *
 *  3. NOTIFICATION_MODE gates real dispatch. Default is 'log' — running the
 *     test suite or a dev pipeline cannot send real SMS to a real person.
 *
 * Templates carry a category; the user's notification_preferences decide
 * whether that category may use that channel.
 */

import nodemailer     from 'nodemailer'
import { v4 as uuid } from 'uuid'
import { getDb }      from '../db/database.js'
import { findPrimaryVerifiedContact, maskContact } from './contacts.js'

// log = record only | sandbox = provider test config | live = really send
const MODE = (process.env.NOTIFICATION_MODE || 'log').toLowerCase()

const CATEGORY_BY_TEMPLATE = {
  job_queued:        'transactional',
  job_complete:      'transactional',
  job_failed:        'transactional',
  test_complete:     'transactional',
  research_update:   'research_updates',
  verification_code: 'security',
  password_changed:  'security',
  payment_receipt:   'transactional',
  marketing:         'marketing',
}

// Which preference column governs (channel, category).
const PREFERENCE_COLUMN = {
  'email:transactional':    'email_transactional',
  'email:research_updates': 'email_research_updates',
  'email:marketing':        'email_marketing',
  'email:security':         null,   // security email is never opt-out
  'sms:transactional':      'sms_transactional',
  'sms:security':           'sms_security',
  'sms:research_updates':   'sms_transactional',
  'sms:marketing':          null,   // not offered
  'whatsapp:transactional':    'whatsapp_transactional',
  'whatsapp:research_updates': 'whatsapp_research_updates',
  'whatsapp:security':         'whatsapp_transactional',
  'whatsapp:marketing':        null,
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Send one notification. Safe to call repeatedly with the same
 * idempotencyKey — subsequent calls are no-ops.
 *
 * @param {object}   opts
 * @param {string}   opts.userId
 * @param {'email'|'sms'|'whatsapp'} opts.channel
 * @param {string}   opts.templateKey
 * @param {object}   [opts.data]           - template variables
 * @param {string}   opts.idempotencyKey   - stable across retries
 * @param {string}   [opts.jobId]
 * @param {function} [opts.log]
 * @returns {Promise<{status: string, deliveryId?: string, reason?: string}>}
 */
export async function sendNotification({
  userId, channel, templateKey, data = {}, idempotencyKey, jobId = null,
  contactId = null, log = () => {},
}) {
  const db = getDb()

  if (!idempotencyKey) throw new Error('idempotencyKey is required')

  // ── Idempotency gate ──────────────────────────────────────────────
  const prior = db.prepare('SELECT id, status FROM notification_deliveries WHERE idempotency_key = ?')
                  .get(idempotencyKey)
  if (prior) {
    log(`Notification ${idempotencyKey} already ${prior.status} — skipping duplicate.`)
    return { status: 'duplicate', deliveryId: prior.id }
  }

  const deliveryId = uuid()
  const category   = CATEGORY_BY_TEMPLATE[templateKey] || 'transactional'

  const record = (status, extra = {}) => {
    db.prepare(`
      INSERT OR IGNORE INTO notification_deliveries
        (id, user_id, channel, template_key, recipient_masked, provider, status,
         failure_code, failure_message, idempotency_key, job_id, provider_message_id,
         sent_at, failed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      deliveryId, userId, channel, templateKey,
      extra.recipientMasked || 'unknown',
      extra.provider || providerFor(channel),
      status,
      extra.failureCode || null, extra.failureMessage || null,
      idempotencyKey, jobId, extra.providerMessageId || null,
      status === 'sent' ? new Date().toISOString() : null,
      status === 'failed' ? new Date().toISOString() : null,
    )
  }

  // ── Resolve recipient ─────────────────────────────────────────────
  // Normally the recipient must be a *verified* contact. Verification codes are
  // the one bootstrap exception: the contact is unverified by definition, so
  // requiring verification here would make it undeliverable. The exception is
  // still safe — the target is an existing contact row owned by this user,
  // addressed by id. A caller can never supply a raw address.
  const contactType   = channel === 'email' ? 'email' : 'phone'
  const allowUnverified = templateKey === 'verification_code' && !!contactId

  let contact
  if (contactId) {
    contact = db.prepare('SELECT * FROM user_contacts WHERE id = ? AND user_id = ? AND contact_type = ?')
                .get(contactId, userId, contactType)
    if (contact && !contact.is_verified && !allowUnverified) contact = null
  } else {
    contact = findPrimaryVerifiedContact(userId, contactType)
  }

  if (!contact) {
    record('suppressed', { failureCode: 'NO_VERIFIED_CONTACT' })
    log(`Suppressed ${templateKey}/${channel}: no verified ${contactType} for user.`)
    return { status: 'suppressed', reason: 'NO_VERIFIED_CONTACT', deliveryId }
  }

  const masked = maskContact(contactType, contact.normalized_value)

  // ── Consent ───────────────────────────────────────────────────────
  if (contact.consent_status === 'withdrawn') {
    record('suppressed', { recipientMasked: masked, failureCode: 'CONSENT_WITHDRAWN' })
    log(`Suppressed ${templateKey}/${channel}: consent withdrawn.`)
    return { status: 'suppressed', reason: 'CONSENT_WITHDRAWN', deliveryId }
  }

  // ── Preferences ───────────────────────────────────────────────────
  if (!isChannelEnabled(userId, channel, category)) {
    record('suppressed', { recipientMasked: masked, failureCode: 'USER_PREFERENCE_DISABLED' })
    log(`Suppressed ${templateKey}/${channel}: disabled by user preference (${category}).`)
    return { status: 'suppressed', reason: 'USER_PREFERENCE_DISABLED', deliveryId }
  }

  // ── Quiet hours (transactional and security bypass) ───────────────
  if (category !== 'security' && category !== 'transactional' && inQuietHours(userId)) {
    record('suppressed', { recipientMasked: masked, failureCode: 'QUIET_HOURS' })
    log(`Suppressed ${templateKey}/${channel}: quiet hours.`)
    return { status: 'suppressed', reason: 'QUIET_HOURS', deliveryId }
  }

  // ── Dispatch ──────────────────────────────────────────────────────
  const rendered = renderTemplate(templateKey, data)

  if (MODE === 'log') {
    record('sent', { recipientMasked: masked, provider: 'log', providerMessageId: `log-${deliveryId}` })
    // Show what would actually have been transmitted on this channel. SMS and
    // WhatsApp carry only the body; logging the email subject there hid the
    // real payload (including verification codes) from operators.
    // In log mode nothing is transmitted, so the body is shown in full — that
    // is the mode's purpose (inspecting what *would* have been sent, including
    // verification codes, without messaging a real person).
    const body    = rendered.text.replace(/\s+/g, ' ').slice(0, 200)
    const preview = channel === 'email' ? `subject="${rendered.subject}" | ${body}` : body
    log(`[NOTIFICATION_MODE=log] ${channel} → ${masked} | ${templateKey} | ${preview}`)
    return { status: 'sent', deliveryId, simulated: true }
  }

  try {
    const providerMessageId = await dispatch(channel, contact.normalized_value, rendered)
    record('sent', { recipientMasked: masked, providerMessageId })
    log(`Sent ${templateKey} via ${channel} → ${masked}`)
    return { status: 'sent', deliveryId, providerMessageId }
  } catch (err) {
    record('failed', {
      recipientMasked: masked,
      failureCode:     err.code ? String(err.code) : 'DISPATCH_ERROR',
      failureMessage:  err.message?.slice(0, 500),
    })
    log(`Failed ${templateKey} via ${channel} → ${masked}: ${err.message}`)
    return { status: 'failed', deliveryId, reason: err.message }
  }
}

/** Fan out one event across several channels, each independently idempotent. */
export async function notifyUser({ userId, channels = [], templateKey, data = {}, jobId = null, contactId = null, log = () => {} }) {
  const results = await Promise.allSettled(
    channels.map(channel => sendNotification({
      userId, channel, templateKey, data, jobId, contactId, log,
      // Verification codes must be re-sendable, so they get a unique key.
      idempotencyKey: templateKey === 'verification_code'
        ? `verify:${contactId}:${Date.now()}`
        : `${jobId || 'nojob'}:${templateKey}:${channel}:${userId}`,
    }))
  )
  return results.map(r => (r.status === 'fulfilled' ? r.value : { status: 'failed', reason: String(r.reason) }))
}

// ─── Preferences ─────────────────────────────────────────────────────────────

export function getPreferences(userId) {
  const db = getDb()
  let row = db.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').get(userId)
  if (!row) {
    db.prepare('INSERT OR IGNORE INTO notification_preferences (user_id) VALUES (?)').run(userId)
    row = db.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').get(userId)
  }
  return row
}

export function updatePreferences(userId, patch) {
  const ALLOWED = [
    'email_transactional', 'email_research_updates', 'email_marketing',
    'sms_transactional', 'sms_security',
    'whatsapp_transactional', 'whatsapp_research_updates',
    'quiet_hours_enabled', 'quiet_hours_start', 'quiet_hours_end', 'timezone',
  ]
  getPreferences(userId)   // ensure the row exists

  const sets = [], args = []
  for (const [k, v] of Object.entries(patch)) {
    if (!ALLOWED.includes(k)) continue
    sets.push(`${k} = ?`)
    args.push(typeof v === 'boolean' ? (v ? 1 : 0) : v)
  }
  if (!sets.length) return getPreferences(userId)

  args.push(userId)
  getDb().prepare(
    `UPDATE notification_preferences SET ${sets.join(', ')}, updated_at = datetime('now') WHERE user_id = ?`
  ).run(...args)
  return getPreferences(userId)
}

function isChannelEnabled(userId, channel, category) {
  const column = PREFERENCE_COLUMN[`${channel}:${category}`]
  if (column === null) {
    // Security messages are always allowed; unmapped combinations are denied.
    return category === 'security'
  }
  if (column === undefined) return false
  return !!getPreferences(userId)[column]
}

function inQuietHours(userId) {
  const p = getPreferences(userId)
  if (!p.quiet_hours_enabled || !p.quiet_hours_start || !p.quiet_hours_end) return false
  try {
    const now = new Date().toLocaleTimeString('en-GB', { timeZone: p.timezone, hour12: false })
    const hhmm = now.slice(0, 5)
    const { quiet_hours_start: s, quiet_hours_end: e } = p
    // Window may wrap midnight (e.g. 22:00 → 07:00).
    return s <= e ? (hhmm >= s && hhmm < e) : (hhmm >= s || hhmm < e)
  } catch { return false }
}

// ─── Templates ───────────────────────────────────────────────────────────────

function renderTemplate(key, d) {
  switch (key) {
    case 'verification_code':
      return {
        subject: 'Your ScholarAgent verification code',
        text: `Your verification code is ${d.code}. It expires in ${d.expiresInMinutes || 15} minutes.`,
        html: emailShell('Verify your contact',
          `<p>Your verification code is:</p>
           <p style="font-size:28px;letter-spacing:.3em;font-weight:600;margin:16px 0;">${escapeHtml(d.code)}</p>
           <p style="color:#9B8E82;font-size:13px;">Expires in ${d.expiresInMinutes || 15} minutes. If you did not request this, ignore this message.</p>`),
      }
    case 'job_complete':
      return {
        subject: `Your assignment is ready — ${d.jobTitle}`,
        text: `Your assignment "${d.jobTitle}" is complete. Sign in to download it.`,
        html: emailShell('Your assignment is ready',
          `<p>Dear ${escapeHtml(d.studentName || 'student')},</p>
           <p>Your assignment "<strong>${escapeHtml(d.jobTitle)}</strong>" is complete and available in your account.</p>
           ${d.lmsStatus ? `<p style="color:#9B8E82;font-size:13px;">LMS status: ${escapeHtml(d.lmsStatus)}</p>` : ''}`),
      }
    case 'job_failed':
      return {
        subject: `Issue with your assignment — ${d.jobTitle}`,
        text: `We hit a problem processing "${d.jobTitle}": ${d.error || 'unknown error'}.`,
        html: emailShell('There was a problem',
          `<p>Dear ${escapeHtml(d.studentName || 'student')},</p>
           <p>We could not finish "<strong>${escapeHtml(d.jobTitle)}</strong>".</p>
           <p style="color:#9B8E82;font-size:13px;">${escapeHtml(d.error || 'Unknown error')}</p>`),
      }
    case 'test_complete':
      return {
        subject: `Assessment completed — ${d.jobTitle}`,
        text: `Assessment "${d.jobTitle}" completed.${d.score != null ? ` Score: ${d.score}%` : ''}`,
        html: emailShell('Assessment completed',
          `<p>Assessment "<strong>${escapeHtml(d.jobTitle)}</strong>" completed.</p>
           ${d.score != null ? `<p>Score: <strong>${escapeHtml(String(d.score))}%</strong></p>` : ''}`),
      }
    default:
      return {
        subject: d.subject || 'ScholarAgent update',
        text:    d.message || '',
        html:    emailShell(d.subject || 'ScholarAgent update', `<p>${escapeHtml(d.message || '')}</p>`),
      }
  }
}

function emailShell(heading, body) {
  return `<div style="font-family:'Helvetica Neue',sans-serif;max-width:540px;margin:0 auto;color:#1A1A18;">
    <div style="border-bottom:1px solid #EDE8DF;padding:24px 0 12px;">
      <span style="font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#C4A882;">ScholarAgent</span>
    </div>
    <div style="padding:32px 0;">
      <h2 style="font-size:22px;font-weight:400;margin:0 0 16px;">${escapeHtml(heading)}</h2>
      ${body}
    </div>
    <div style="border-top:1px solid #EDE8DF;padding:16px 0;font-size:11px;color:#DDD8CF;">
      ScholarAgent — you are receiving this because you verified this contact.
    </div>
  </div>`
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

// ─── Providers ───────────────────────────────────────────────────────────────

function providerFor(channel) {
  return channel === 'email' ? (process.env.EMAIL_PROVIDER || 'smtp') : 'twilio'
}

async function dispatch(channel, recipient, rendered) {
  if (channel === 'email')    return sendEmail(recipient, rendered)
  if (channel === 'sms')      return sendSms(recipient, rendered.text)
  if (channel === 'whatsapp') return sendWhatsApp(recipient, rendered.text)
  throw new Error(`Unsupported channel: ${channel}`)
}

// Reused across sends — the previous implementation built a fresh SMTP
// transport for every email.
let _transport = null
function transport() {
  if (_transport) return _transport
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER) throw new Error('SMTP is not configured')
  _transport = nodemailer.createTransport({
    host:   process.env.SMTP_HOST,
    port:   parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    pool:   true,
    auth:   { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  })
  return _transport
}

async function sendEmail(to, { subject, html, text }) {
  const res = await transport().sendMail({
    from: {
      name:    process.env.EMAIL_FROM_NAME    || 'ScholarAgent',
      address: process.env.EMAIL_FROM_ADDRESS || process.env.SMTP_USER,
    },
    replyTo: process.env.EMAIL_REPLY_TO || undefined,
    to, subject, html, text,
  })
  return res.messageId
}

let _twilio = null
async function twilio() {
  if (_twilio) return _twilio
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token } = process.env
  if (!sid || !token) throw new Error('Twilio is not configured')
  const mod = await import('twilio')
  _twilio = mod.default(sid, token)
  return _twilio
}

async function sendSms(to, body) {
  const client = await twilio()
  // A Messaging Service handles sender selection and compliance; prefer it.
  const from = process.env.TWILIO_MESSAGING_SERVICE_SID
    ? { messagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID }
    : { from: process.env.TWILIO_SMS_FROM }
  if (!from.messagingServiceSid && !from.from) throw new Error('No SMS sender configured')
  const msg = await client.messages.create({ to, body, ...from })
  return msg.sid
}

async function sendWhatsApp(to, body) {
  const client = await twilio()
  if (!process.env.TWILIO_WHATSAPP_FROM) throw new Error('No WhatsApp sender configured')
  const msg = await client.messages.create({
    from: process.env.TWILIO_WHATSAPP_FROM,
    to:   `whatsapp:${to}`,
    body,
  })
  return msg.sid
}

export const NOTIFICATION_MODE = MODE
