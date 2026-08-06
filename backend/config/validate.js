/**
 * Startup configuration validation.
 *
 * Fails fast rather than booting a production instance with development
 * credentials, a placeholder secret, or a notification mode that would send
 * real messages from a test run.
 */

const PLACEHOLDERS = [
  'replace-with-random-secret',
  'replace-with-different-random-secret',
  'replace-with-real-secret',
  'replace-with-app-password',
  'dev-secret-local-2025',
  'your@gmail.com',
  'app-password',
  'changeme',
  'secret',
  'ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
]

/**
 * @param {object} [env=process.env]
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function checkConfiguration(env = process.env) {
  const errors = []
  const warnings = []
  const isProd = env.NODE_ENV === 'production'

  // ── Always required ────────────────────────────────────────────
  if (!env.JWT_SECRET) errors.push('JWT_SECRET is not set.')
  else if (isProd && env.JWT_SECRET.length < 32)
    errors.push('JWT_SECRET must be at least 32 characters in production.')

  const mode = (env.NOTIFICATION_MODE || 'log').toLowerCase()
  if (!['log', 'sandbox', 'live'].includes(mode))
    errors.push(`NOTIFICATION_MODE must be log | sandbox | live (got "${mode}").`)

  // ── Production-only ────────────────────────────────────────────
  if (isProd) {
    for (const [key, value] of Object.entries(env)) {
      if (typeof value !== 'string' || !value) continue
      if (PLACEHOLDERS.some(p => value === p)) {
        errors.push(`${key} still holds a placeholder value.`)
      }
    }

    if (!env.NOTIFICATION_MODE)
      errors.push('NOTIFICATION_MODE must be set explicitly in production.')

    if (env.JWT_SECRET && env.JWT_REFRESH_SECRET && env.JWT_SECRET === env.JWT_REFRESH_SECRET)
      errors.push('JWT_SECRET and JWT_REFRESH_SECRET must differ.')

    if (!env.PUBLIC_URL?.startsWith('https://'))
      warnings.push('PUBLIC_URL is not https in production.')

    if (mode === 'live') {
      if (!env.SMTP_HOST || !env.SMTP_USER)
        warnings.push('NOTIFICATION_MODE=live but SMTP is not configured — email will fail.')
      if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN)
        warnings.push('NOTIFICATION_MODE=live but Twilio is not configured — SMS/WhatsApp will fail.')
    }

    if (!env.DATABASE_URL && (env.DB_PATH || '').includes('./'))
      warnings.push('Production is using a relative SQLite path; data may be lost on redeploy.')
  } else if (mode === 'live') {
    warnings.push(`NOTIFICATION_MODE=live outside production — real messages will be sent.`)
  }

  return { errors, warnings }
}

/** Log warnings; throw on any error. Call before the server starts listening. */
export function assertConfiguration(env = process.env, log = console) {
  const { errors, warnings } = checkConfiguration(env)
  for (const w of warnings) log.warn(`[config] WARNING: ${w}`)
  if (errors.length) {
    for (const e of errors) log.error(`[config] FATAL: ${e}`)
    throw new Error(`Configuration invalid: ${errors.length} error(s).`)
  }
  return { errors, warnings }
}
