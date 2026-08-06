/**
 * Contacts, verification, notification preferences, consent and
 * data-subject rights.
 *
 * Every route is scoped to req.user.id. No route accepts a userId parameter.
 */

import { Router }      from 'express'
import rateLimit, { ipKeyGenerator } from 'express-rate-limit'
import { requireAuth } from '../middleware/auth.js'
import * as contacts   from '../services/contacts.js'
import { notifyUser, getPreferences, updatePreferences } from '../services/notifications.js'
import { recordConsent, consentState, exportUserData, eraseUserData, CONSENT_PURPOSES } from '../services/telemetry.js'

const router = Router()

const ok    = (res, data, code = 200) => res.status(code).json({ status: 'success', data })
const fail  = (res, message, code = 400) => res.status(code).json({ status: 'error', message })

// Verification dispatch costs money and can be used to harass a number.
const verifyLimiter = rateLimit({
  windowMs: 15 * 60_000,
  max: 5,
  // ipKeyGenerator normalises IPv6 to its /64 prefix; keying on the raw
  // address would let a client rotate through addresses to evade the limit.
  keyGenerator: req => req.user?.id || ipKeyGenerator(req.ip),
  message: { status: 'error', message: 'Too many verification attempts. Try again later.' },
})

// ─── Contacts ─────────────────────────────────────────────────────
router.get('/me/contacts', requireAuth, (req, res) =>
  ok(res, { contacts: contacts.listContacts(req.user.id), verification: contacts.verificationState(req.user.id) }))

router.post('/me/contacts', requireAuth, (req, res) => {
  const { contact_type, value, label, make_primary } = req.body
  if (!['email', 'phone'].includes(contact_type)) return fail(res, 'contact_type must be email or phone.')
  if (!value)                                      return fail(res, 'value is required.')
  try {
    const result = contacts.addContact({
      userId: req.user.id, type: contact_type, value,
      label: label || 'primary', makePrimary: !!make_primary,
    })
    return ok(res, result, result.alreadyExists ? 200 : 201)
  } catch (err) {
    return fail(res, err.message, err.status || 400)
  }
})

router.delete('/me/contacts/:contactId', requireAuth, (req, res) => {
  try {
    const removed = contacts.deleteContact(req.user.id, req.params.contactId)
    return removed ? ok(res, { deleted: true }) : fail(res, 'Contact not found.', 404)
  } catch (err) { return fail(res, err.message, err.status || 400) }
})

router.patch('/me/contacts/:contactId/consent', requireAuth, (req, res) => {
  try {
    contacts.setConsent(req.user.id, req.params.contactId, req.body.consent_status)
    return ok(res, { updated: true })
  } catch (err) { return fail(res, err.message, err.status || 400) }
})

// ─── Verification ─────────────────────────────────────────────────
// Mounted separately at /api/v1/verifications (not under /users).
export const verificationsRouter = Router()

verificationsRouter.post('/start', requireAuth, verifyLimiter, async (req, res) => {
  const { contact_id } = req.body
  if (!contact_id) return fail(res, 'contact_id is required.')
  try {
    const started = contacts.startVerification({ userId: req.user.id, contactId: contact_id })
    if (started.alreadyVerified) return ok(res, { already_verified: true })

    const channel = started.contact.contact_type === 'email' ? 'email' : 'sms'
    await notifyUser({
      userId: req.user.id, channels: [channel], templateKey: 'verification_code',
      contactId: contact_id,
      data: { code: started.code, expiresInMinutes: started.expiresInMinutes },
      // Must be a real logger: NOTIFICATION_MODE=log writes the would-be
      // payload here, and a no-op would discard it.
      log: msg => console.log(`[verification] ${msg}`),
    })
    // The code is never returned in the response.
    return ok(res, { sent: true, channel, expires_in_minutes: started.expiresInMinutes })
  } catch (err) { return fail(res, err.message, err.status || 400) }
})

verificationsRouter.post('/check', requireAuth, verifyLimiter, (req, res) => {
  const { contact_id, code } = req.body
  if (!contact_id || !code) return fail(res, 'contact_id and code are required.')
  const result = contacts.checkVerification({ userId: req.user.id, contactId: contact_id, code })
  return result.ok ? ok(res, { verified: true }) : fail(res, `Verification failed: ${result.reason}`, 400)
})

// ─── Notification preferences ─────────────────────────────────────
router.get('/me/notification-preferences', requireAuth, (req, res) =>
  ok(res, getPreferences(req.user.id)))

router.patch('/me/notification-preferences', requireAuth, (req, res) =>
  ok(res, updatePreferences(req.user.id, req.body || {})))

// ─── Consent ──────────────────────────────────────────────────────
router.get('/me/consent', requireAuth, (req, res) =>
  ok(res, { purposes: CONSENT_PURPOSES, state: consentState(req.user.id) }))

router.post('/me/consent', requireAuth, (req, res) => {
  const { purpose, granted } = req.body
  if (!CONSENT_PURPOSES.includes(purpose)) return fail(res, `purpose must be one of: ${CONSENT_PURPOSES.join(', ')}`)
  if (typeof granted !== 'boolean')        return fail(res, 'granted must be a boolean.')
  recordConsent({
    userId: req.user.id, purpose, granted,
    policyVersion: process.env.PRIVACY_POLICY_VERSION || null,
    ip: req.ip, userAgent: (req.headers['user-agent'] || '').slice(0, 300),
  })
  return ok(res, { state: consentState(req.user.id) })
})

// ─── Data subject rights ──────────────────────────────────────────
router.get('/me/data-export', requireAuth, (req, res) => {
  res.setHeader('Content-Disposition', 'attachment; filename="scholaragent-data-export.json"')
  return ok(res, exportUserData(req.user.id))
})

router.post('/me/delete-account', requireAuth, (req, res) => {
  // Irreversible — require the caller to spell it out.
  if (req.body?.confirm !== 'DELETE MY ACCOUNT')
    return fail(res, 'Send { "confirm": "DELETE MY ACCOUNT" } to proceed.')
  return ok(res, eraseUserData(req.user.id, { reason: 'user_request' }))
})

export default router
