/**
 * Telemetry — agent runs and product analytics.
 *
 * agent_runs was previously written only through POST /orchestrator/runs, a
 * route guarded by requireAuth + requireAdmin. The worker holds no admin JWT,
 * so nothing ever wrote to the table and the Orchestrator dashboard rendered
 * over an empty set. These helpers write directly, in-process.
 *
 * Analytics events are gated on recorded consent: with no 'product_analytics'
 * grant, the event is dropped. That is what makes broad collection lawful
 * rather than merely convenient.
 */

import { v4 as uuid } from 'uuid'
import { getDb }      from '../db/database.js'

// ─── Agent runs ──────────────────────────────────────────────────────────────

export const recordRun = {
  /** @returns {string} runId */
  start({ userId, agentName, jobId = null, jobType = 'essay', inputSummary = null, model = null }) {
    const id = uuid()
    try {
      getDb().prepare(`
        INSERT INTO agent_runs (id, job_id, job_type, user_id, agent_name, status, input_summary, model)
        VALUES (?, ?, ?, ?, ?, 'running', ?, ?)
      `).run(id, jobId, jobType, userId, agentName, inputSummary, model)
    } catch (err) {
      // Telemetry must never break the pipeline it is measuring.
      console.error('[telemetry] start failed:', err.message)
    }
    return id
  },

  finish(runId, { status, durationMs, outputSummary = null, errorMsg = null, errorClass = null, usage = null, model = null, meta = null } = {}) {
    if (!runId) return
    try {
      const cost   = usage?.cost?.total_cost ?? usage?.cost?.total ?? (typeof usage?.cost === 'number' ? usage.cost : null)
      getDb().prepare(`
        UPDATE agent_runs SET
          status = ?, ended_at = datetime('now'), duration_ms = ?,
          output_summary = COALESCE(?, output_summary),
          error_msg = ?, error_class = ?,
          tokens_in = COALESCE(?, tokens_in), tokens_out = COALESCE(?, tokens_out),
          cost_usd = COALESCE(?, cost_usd), search_queries = COALESCE(?, search_queries),
          model = COALESCE(?, model), meta = COALESCE(?, meta)
        WHERE id = ?
      `).run(
        status, durationMs ?? null, outputSummary,
        errorMsg ? String(errorMsg).slice(0, 1000) : null, errorClass,
        usage?.prompt_tokens ?? usage?.input_tokens ?? null,
        usage?.completion_tokens ?? usage?.output_tokens ?? null,
        cost ?? null,
        usage?.num_search_queries ?? null,
        model, meta ? JSON.stringify(meta) : null,
        runId,
      )
    } catch (err) {
      console.error('[telemetry] finish failed:', err.message)
    }
  },
}

/** Convenience wrapper: time a function and record the run around it. */
export async function trackAgent({ userId, agentName, jobId, jobType, inputSummary }, fn) {
  const runId = recordRun.start({ userId, agentName, jobId, jobType, inputSummary })
  const t0 = Date.now()
  try {
    const out = await fn()
    recordRun.finish(runId, { status: 'completed', durationMs: Date.now() - t0, usage: out?._meta?.usage, model: out?._meta?.model })
    return out
  } catch (err) {
    recordRun.finish(runId, { status: 'failed', durationMs: Date.now() - t0, errorMsg: err.message, errorClass: err.constructor?.name })
    throw err
  }
}

// ─── Consent ─────────────────────────────────────────────────────────────────

export const CONSENT_PURPOSES = [
  'product_analytics',
  'marketing_email',
  'profile_enrichment',
  'service_operation',   // lawful basis is contract; recorded for completeness
]

export function recordConsent({ userId, purpose, granted, policyVersion = null, ip = null, userAgent = null }) {
  if (!CONSENT_PURPOSES.includes(purpose)) throw new Error(`Unknown consent purpose: ${purpose}`)
  getDb().prepare(`
    INSERT INTO consent_records (id, user_id, purpose, granted, policy_version, ip_address, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(uuid(), userId, purpose, granted ? 1 : 0, policyVersion, ip, userAgent)
}

/** Latest recorded decision for a purpose. Defaults to false — opt-in, not opt-out. */
export function hasConsent(userId, purpose) {
  const row = getDb().prepare(
    'SELECT granted FROM consent_records WHERE user_id = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1'
  ).get(userId, purpose)
  return !!row?.granted
}

export function consentState(userId) {
  return Object.fromEntries(CONSENT_PURPOSES.map(p => [p, hasConsent(userId, p)]))
}

// ─── Product analytics ───────────────────────────────────────────────────────

/**
 * Record a product-analytics event. Silently dropped when the user has not
 * granted 'product_analytics' consent.
 * @returns {boolean} whether the event was stored
 */
export function trackEvent({ userId, eventName, properties = {}, sessionId = null, ip = null, userAgent = null }) {
  if (!eventName) return false
  if (userId && !hasConsent(userId, 'product_analytics')) return false
  try {
    getDb().prepare(`
      INSERT INTO analytics_events (id, user_id, session_id, event_name, properties, ip_address, user_agent)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(uuid(), userId ?? null, sessionId, eventName, JSON.stringify(properties), ip, userAgent)
    return true
  } catch (err) {
    console.error('[analytics] insert failed:', err.message)
    return false
  }
}

// ─── Retention ───────────────────────────────────────────────────────────────

const RETENTION_DAYS = {
  analytics_events:        parseInt(process.env.RETENTION_ANALYTICS_DAYS || '400', 10),
  notification_deliveries: parseInt(process.env.RETENTION_DELIVERIES_DAYS || '180', 10),
  agent_runs:              parseInt(process.env.RETENTION_AGENT_RUNS_DAYS || '365', 10),
}

/**
 * Purge data past its retention window. IP and user-agent on analytics events
 * are cleared earlier than the row itself — the identifying part expires first.
 */
export function runRetentionSweep(log = console.log) {
  const db = getDb()
  const out = {}

  const ipDays = parseInt(process.env.RETENTION_ANALYTICS_IP_DAYS || '30', 10)
  out.analytics_ip_cleared = db.prepare(
    `UPDATE analytics_events SET ip_address = NULL, user_agent = NULL
     WHERE ip_address IS NOT NULL AND created_at < datetime('now', ?)`
  ).run(`-${ipDays} days`).changes

  for (const [table, days] of Object.entries(RETENTION_DAYS)) {
    const col = table === 'notification_deliveries' ? 'queued_at' : table === 'agent_runs' ? 'started_at' : 'created_at'
    out[table] = db.prepare(`DELETE FROM ${table} WHERE ${col} < datetime('now', ?)`).run(`-${days} days`).changes
  }

  // Expired generated documents
  out.files_expired = db.prepare(
    `UPDATE files SET deleted_at = datetime('now')
     WHERE deleted_at IS NULL AND expires_at IS NOT NULL AND expires_at < datetime('now')`
  ).run().changes

  log(`[retention] ${JSON.stringify(out)}`)
  return out
}

// ─── Data subject rights ─────────────────────────────────────────────────────

/** Everything held about a user, for a UK GDPR / Kenya DPA access request. */
export function exportUserData(userId) {
  const db = getDb()
  const one  = (sql) => db.prepare(sql).get(userId) ?? null
  const many = (sql) => db.prepare(sql).all(userId)

  return {
    exported_at: new Date().toISOString(),
    user:        one('SELECT id,email,first_name,last_name,role,phone,is_verified,status,created_at FROM users WHERE id=?'),
    profile:     one('SELECT * FROM user_profiles WHERE user_id=?'),
    contacts:    many('SELECT id,contact_type,label,contact_value,is_primary,is_verified,verified_at,consent_status,created_at FROM user_contacts WHERE user_id=?'),
    preferences: one('SELECT * FROM notification_preferences WHERE user_id=?'),
    consents:    many('SELECT purpose,granted,policy_version,created_at FROM consent_records WHERE user_id=? ORDER BY created_at'),
    jobs:        many('SELECT id,title,description,subject,academic_level,paper_type,proposed_price,deadline,status,created_at FROM jobs WHERE student_id=?'),
    tests:       many('SELECT id,title,platform_url,test_url,status,created_at FROM online_tests WHERE student_id=?'),
    files:       many('SELECT id,original_filename,mime_type,size_bytes,created_at FROM files WHERE owner_user_id=?'),
    wallet:      one('SELECT balance FROM wallets WHERE user_id=?'),
    transactions: many('SELECT amount,transaction_type,created_at FROM wallet_transactions WHERE user_id=?'),
    notifications: many('SELECT channel,template_key,recipient_masked,status,queued_at FROM notification_deliveries WHERE user_id=?'),
    analytics:   many('SELECT event_name,properties,created_at FROM analytics_events WHERE user_id=?'),
    agent_runs:  many('SELECT agent_name,status,duration_ms,cost_usd,started_at FROM agent_runs WHERE user_id=?'),
  }
}

/**
 * Erasure. Personal data is removed; the user row is tombstoned rather than
 * deleted so foreign keys and financial records stay coherent. Wallet
 * transactions are retained (statutory record-keeping) but de-identified.
 */
export function eraseUserData(userId, { reason = 'user_request' } = {}) {
  const db = getDb()
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM user_contacts WHERE user_id=?').run(userId)
    db.prepare('DELETE FROM verification_challenges WHERE user_id=?').run(userId)
    db.prepare('DELETE FROM analytics_events WHERE user_id=?').run(userId)
    db.prepare('DELETE FROM user_profiles WHERE user_id=?').run(userId)
    db.prepare('DELETE FROM user_sessions WHERE user_id=?').run(userId)
    db.prepare('UPDATE files SET deleted_at = datetime(\'now\') WHERE owner_user_id=?').run(userId)
    db.prepare(`UPDATE jobs SET description='[erased]', lms_url=NULL, lms_username=NULL,
                lms_password=NULL, notify_phone=NULL WHERE student_id=?`).run(userId)
    db.prepare(`UPDATE users SET email = 'erased+' || id || '@invalid',
                first_name='[erased]', last_name=NULL, phone=NULL,
                password_hash='!', status='deleted' WHERE id=?`).run(userId)
    db.prepare(`INSERT INTO consent_records (id,user_id,purpose,granted,policy_version)
                VALUES (?,?,?,0,?)`).run(uuid(), userId, 'service_operation', `erasure:${reason}`)
  })
  tx()
  return { erased: true, user_id: userId }
}
