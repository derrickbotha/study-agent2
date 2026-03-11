/**
 * Notification Agent
 *
 * Sends progress and completion messages via:
 * - WhatsApp (Twilio sandbox)
 * - SMS (Twilio)
 * - iMessage (AppleScript, macOS only)
 * - Email (nodemailer SMTP)
 */

import nodemailer from 'nodemailer'

// Lazy-load twilio to avoid startup crash if not configured
let twilioClient = null
async function getTwilio() {
  if (!twilioClient && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
    const mod = await import('twilio').catch(() => null)
    if (mod?.default) twilioClient = mod.default(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
  }
  return twilioClient
}

/**
 * Send a pipeline update to the student.
 *
 * @param {object} opts
 * @param {string}   opts.phone          - E.164 format, e.g. +447700900000
 * @param {string}   opts.email
 * @param {string}   opts.studentName
 * @param {string}   opts.jobTitle
 * @param {string}   opts.message        - Short status update
 * @param {'start'|'progress'|'complete'|'error'} opts.eventType
 * @param {string[]} opts.channels       - ['whatsapp', 'sms', 'email']
 * @param {function} opts.log
 */
export async function notify({ phone, email, studentName, jobTitle, message, eventType, channels = [], log }) {
  const emoji  = eventType === 'complete' ? '✅' : eventType === 'error' ? '❌' : '⚙️'
  const body   = `${emoji} ScholarAgent | ${jobTitle}\n${message}`

  const tasks = []

  // ─── WhatsApp via Twilio ──────────────────────────────────────────
  if (channels.includes('whatsapp') && phone && process.env.TWILIO_WHATSAPP_FROM) {
    tasks.push(
      sendWhatsApp(phone, body, log)
    )
  }

  // ─── SMS via Twilio ───────────────────────────────────────────────
  if (channels.includes('sms') && phone && process.env.TWILIO_SMS_FROM) {
    tasks.push(
      sendSms(phone, body, log)
    )
  }

  // ─── Email ────────────────────────────────────────────────────────
  if (channels.includes('email') && email) {
    tasks.push(
      sendEmail(email, studentName, jobTitle, message, eventType, log)
    )
  }

  // ─── iMessage (macOS only) ────────────────────────────────────────
  if (channels.includes('imessage') && phone) {
    tasks.push(
      sendImessage(phone, body, log)
    )
  }

  await Promise.allSettled(tasks)
}

async function sendWhatsApp(phone, body, log) {
  try {
    const client = await getTwilio()
    if (!client) { log('Twilio not configured — skipping WhatsApp.'); return }
    await client.messages.create({
      body,
      from: process.env.TWILIO_WHATSAPP_FROM,
      to:   `whatsapp:${phone}`,
    })
    log(`WhatsApp sent to ${phone}`)
  } catch (err) {
    log(`WhatsApp failed: ${err.message}`)
  }
}

async function sendSms(phone, body, log) {
  try {
    const client = await getTwilio()
    if (!client) { log('Twilio not configured — skipping SMS.'); return }
    await client.messages.create({
      body,
      from: process.env.TWILIO_SMS_FROM,
      to:   phone,
    })
    log(`SMS sent to ${phone}`)
  } catch (err) {
    log(`SMS failed: ${err.message}`)
  }
}

async function sendEmail(to, name, jobTitle, message, eventType, log) {
  if (!process.env.SMTP_USER) { log('SMTP not configured — skipping email.'); return }
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: parseInt(process.env.SMTP_PORT || '587'),
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })

    const subject =
      eventType === 'complete' ? `✅ Your assignment is ready — ${jobTitle}` :
      eventType === 'error'    ? `❌ Pipeline issue — ${jobTitle}` :
      `⚙️ ScholarAgent update — ${jobTitle}`

    await transporter.sendMail({
      from:    `"ScholarAgent" <${process.env.SMTP_USER}>`,
      to,
      subject,
      html: `
        <div style="font-family: 'Helvetica Neue', sans-serif; max-width: 540px; margin: 0 auto; color: #1A1A18;">
          <div style="border-bottom: 1px solid #EDE8DF; padding: 24px 0 12px;">
            <span style="font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: #C4A882;">
              ScholarAgent
            </span>
          </div>
          <div style="padding: 32px 0;">
            <h2 style="font-size: 22px; font-weight: 400; margin: 0 0 16px;">${subject}</h2>
            <p style="color: #9B8E82; line-height: 1.7;">Dear ${name},</p>
            <p style="color: #9B8E82; line-height: 1.7;">${message}</p>
            ${eventType === 'complete' ? `
            <div style="margin: 24px 0; padding: 16px; background: #F5F0E8; border-left: 2px solid #C4A882;">
              <p style="margin: 0; font-size: 13px; color: #1A1A18;">
                Your assignment "${jobTitle}" is complete and ready to download from your account.
              </p>
            </div>
            ` : ''}
          </div>
          <div style="border-top: 1px solid #EDE8DF; padding: 16px 0; font-size: 11px; color: #DDD8CF;">
            ScholarAgent — Autonomous Academic Excellence
          </div>
        </div>
      `,
    })
    log(`Email sent to ${to}`)
  } catch (err) {
    log(`Email failed: ${err.message}`)
  }
}

async function sendImessage(phone, body, log) {
  // Only works on macOS with Messages.app
  if (process.platform !== 'darwin') {
    log('iMessage only available on macOS — skipping.')
    return
  }
  try {
    const { exec } = await import('child_process')
    const { promisify } = await import('util')
    const execAsync = promisify(exec)
    const escaped   = body.replace(/"/g, '\\"').replace(/\n/g, '\\n')
    await execAsync(
      `osascript -e 'tell application "Messages" to send "${escaped}" to buddy "${phone}"'`
    )
    log(`iMessage sent to ${phone}`)
  } catch (err) {
    log(`iMessage failed: ${err.message}`)
  }
}
