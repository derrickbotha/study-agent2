/**
 * Agent Pipeline Orchestrator
 *
 * Runs the full 8-step pipeline for a job:
 * 1. LMS Scrape (or knowledge graph cache hit)
 * 2. Knowledge Graph update
 * 3. Web Research (Perplexity)
 * 4. Assignment Writing (DeepSeek R1)
 * 5. Document Creation (DOCX)
 * 6. Citation Verification
 * 7. Delivery (LMS submit + download link)
 * 8. Notifications (WhatsApp/SMS/Email)
 *
 * Each step updates the pipeline_steps table in real time,
 * so the frontend can display live progress.
 */

import { getDb }              from '../db/database.js'
import { discoverAssignments, scrapeAssignment, submitToLms } from './lmsScraper.js'
import { researchTopic }      from './webResearcher.js'
import { writeAssignment }    from './assignmentWriter.js'
import { createDocument }     from './documentCreator.js'
import { verifyCitations }    from './citationVerifier.js'
import { notify }             from './notificationAgent.js'
import { v4 as uuid }         from 'uuid'
import { join }               from 'path'

const PUBLIC_URL  = process.env.PUBLIC_URL   || 'http://localhost:8000'
const UPLOADS_DIR = process.env.UPLOADS_DIR  || './uploads'

const STEPS = [
  { key: 'discovering',         label: 'Discover Unsubmitted Work', tech: 'Playwright + Full LMS Crawl' },
  { key: 'lms_scraping',        label: 'Deep Assignment Scrape',    tech: 'Playwright + DOM Analysis' },
  { key: 'knowledge_graph',     label: 'Knowledge Graph Cache',     tech: 'SQLite + JSON' },
  { key: 'researching',         label: 'Web Research',              tech: 'Perplexity Sonar Pro' },
  { key: 'writing',             label: 'Assignment Writing',        tech: 'DeepSeek R1 Reasoner' },
  { key: 'creating_document',   label: 'Document Creation',         tech: 'docx npm / DOCX' },
  { key: 'verifying_citations', label: 'Citation Verification',     tech: 'URL + format check' },
  { key: 'submitting',          label: 'Delivery',                  tech: 'LMS Submit / Download' },
  { key: 'notifying',           label: 'Notifications',             tech: 'WhatsApp + SMS + Email' },
]

/**
 * Run the complete agent pipeline for a job.
 * @param {object} jobData  - Full job row from DB
 */
export async function runPipeline(jobData) {
  const db     = getDb()
  const jobId  = jobData.id

  // ─── Initialise pipeline steps in DB ─────────────────────────────
  const stepIds = {}
  for (const step of STEPS) {
    const stepId = uuid()
    stepIds[step.key] = stepId
    db.prepare(`
      INSERT INTO pipeline_steps (id, job_id, step_key, label, tech, status)
      VALUES (?, ?, ?, ?, ?, 'pending')
    `).run(stepId, jobId, step.key, step.label, step.tech)
  }

  // Update job status
  db.prepare("UPDATE jobs SET status = 'lms_scraping', updated_at = datetime('now') WHERE id = ?").run(jobId)

  // Collect logs per step
  const logs = {}
  function makeLogger(key) {
    logs[key] = logs[key] || []
    return (msg) => {
      logs[key].push(`[${new Date().toISOString()}] ${msg}`)
      console.log(`[${jobId}:${key}] ${msg}`)
    }
  }

  function startStep(key) {
    db.prepare(`
      UPDATE pipeline_steps SET status = 'running', started_at = datetime('now') WHERE id = ?
    `).run(stepIds[key])
    db.prepare(`UPDATE jobs SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(key, jobId)
  }

  function completeStep(key, note = null) {
    const noteTxt = note || logs[key]?.slice(-5).join('\n') || null
    db.prepare(`
      UPDATE pipeline_steps SET
        status     = 'completed',
        ended_at   = datetime('now'),
        duration_s = ROUND((julianday('now') - julianday(started_at)) * 86400, 1),
        note       = ?
      WHERE id = ?
    `).run(noteTxt, stepIds[key])
  }

  function failStep(key, error) {
    db.prepare(`
      UPDATE pipeline_steps SET
        status   = 'failed',
        ended_at = datetime('now'),
        note     = ?
      WHERE id = ?
    `).run(String(error), stepIds[key])
    db.prepare(`UPDATE jobs SET status = 'failed', error_msg = ?, updated_at = datetime('now') WHERE id = ?`)
       .run(String(error), jobId)
  }

  function skipStep(key) {
    db.prepare("UPDATE pipeline_steps SET status = 'skipped' WHERE id = ?").run(stepIds[key])
  }

  // ─── Get student info ─────────────────────────────────────────────
  const student = db.prepare('SELECT * FROM users WHERE id = ?').get(jobData.student_id)
  const delivery = JSON.parse(jobData.delivery_options || '["download"]')
  const notifyPhone = jobData.notify_phone
  const channels = [
    ...(delivery.includes('whatsapp') ? ['whatsapp'] : []),
    ...(delivery.includes('sms')      ? ['sms'] : []),
    ...(delivery.includes('email')    ? ['email'] : []),
  ]

  // Carry enriched data across steps
  let activeAssignUrl = jobData.lms_assign_id || null
  let detectedWordCount = null
  let detectedCitation  = null
  let detectedSubTypes  = []

  try {

    // ═══════════════════════════════════════════════════════════════
    // STEP 1 — Discover unsubmitted assignments (when no specific ID)
    // ═══════════════════════════════════════════════════════════════
    if (jobData.lms_enabled && jobData.lms_url && !jobData.lms_assign_id) {
      startStep('discovering')
      const log = makeLogger('discovering')
      try {
        const unsubmitted = await discoverAssignments({
          lmsUrl:      jobData.lms_url,
          lmsUsername: jobData.lms_username,
          lmsPassword: jobData.lms_password,
          log,
        })

        if (unsubmitted.length === 0) {
          completeStep('discovering', 'No unsubmitted assignments found.')
        } else {
          // Pick the most urgent (already sorted by due date)
          const target = unsubmitted[0]
          activeAssignUrl  = target.url
          log(`Targeting: "${target.title}" (due: ${target.dueDate || 'unknown'})`)
          log(`Other unsubmitted: ${unsubmitted.slice(1).map(a => a.title).join(', ') || 'none'}`)
          completeStep('discovering',
            `${unsubmitted.length} unsubmitted found. Targeting: "${target.title}"`)
        }
      } catch (err) {
        failStep('discovering', err.message)
        throw err
      }
    } else {
      skipStep('discovering')
    }

    // ═══════════════════════════════════════════════════════════════
    // STEP 2 — Deep LMS Scrape
    // ═══════════════════════════════════════════════════════════════
    let briefText      = jobData.description
    let additionalCtx  = ''

    if (jobData.lms_enabled && jobData.lms_url && activeAssignUrl) {
      startStep('lms_scraping')
      const log = makeLogger('lms_scraping')
      try {
        const result = await scrapeAssignment({
          lmsUrl:      jobData.lms_url,
          lmsUsername: jobData.lms_username,
          lmsPassword: jobData.lms_password,
          lmsAssignId: activeAssignUrl,
          log,
        })

        briefText            = result.briefText || briefText
        additionalCtx        = result.rubric    || ''
        detectedWordCount    = result.wordCount  || null
        detectedCitation     = result.citationStyle || null
        detectedSubTypes     = result.submissionTypes || []

        const notes = [
          `Scraped ${briefText.length} chars`,
          result.dueDate    ? `due: ${result.dueDate}` : null,
          result.wordCount  ? `~${result.wordCount} words required` : null,
          result.attachments?.length ? `${result.attachments.length} attachment(s)` : null,
          result.fromCache  ? '(cache hit)' : null,
        ].filter(Boolean).join(' | ')

        completeStep('lms_scraping', notes)
      } catch (err) {
        failStep('lms_scraping', err.message)
        throw err
      }
    } else {
      skipStep('lms_scraping')
    }

    // ═══════════════════════════════════════════════════════════════
    // STEP 3 — Knowledge Graph
    // ═══════════════════════════════════════════════════════════════
    if (jobData.lms_enabled) {
      db.prepare("UPDATE pipeline_steps SET status = 'completed', ended_at = datetime('now') WHERE id = ?")
        .run(stepIds['knowledge_graph'])
    } else {
      skipStep('knowledge_graph')
    }

    // ═══════════════════════════════════════════════════════════════
    // STEP 4 — Web Research (Perplexity)
    // Use full brief for richer, more targeted research
    // ═══════════════════════════════════════════════════════════════
    startStep('researching')
    db.prepare("UPDATE jobs SET status = 'researching', updated_at = datetime('now') WHERE id = ?").run(jobId)
    let researchContext = ''
    {
      const log = makeLogger('researching')

      // Build a focused research query from the brief
      const researchTopic_str = briefText.length > 200
        ? briefText.slice(0, 800)   // Use more of the brief for better research
        : `${jobData.title} — ${briefText}`

      const { markdown } = await researchTopic({
        topic:         researchTopic_str,
        subject:       jobData.subject,
        academicLevel: jobData.academic_level,
        citationStyle: detectedCitation || jobData.citation_style || 'Harvard',
        sourceCount:   10,
        log,
      })
      researchContext = markdown
      completeStep('researching', `${researchContext.length} chars, 10 sources gathered.`)
    }

    // ═══════════════════════════════════════════════════════════════
    // STEP 5 — Writing (DeepSeek R1)
    // ═══════════════════════════════════════════════════════════════
    startStep('writing')
    db.prepare("UPDATE jobs SET status = 'writing', updated_at = datetime('now') WHERE id = ?").run(jobId)
    let writtenContent = ''
    let writtenPlainText = ''
    {
      const log = makeLogger('writing')

      // Use detected word count from LMS if available, else estimate from price
      let wordCount = detectedWordCount
      if (!wordCount) {
        const pages = Math.round(jobData.proposed_price /
          (getRate(jobData.academic_level, jobData.deadline) || 20))
        wordCount = Math.max(pages * 275, 800)
      }

      const { content, wordCount: actual } = await writeAssignment({
        title:             jobData.title,
        brief:             briefText,
        researchContext,
        subject:           jobData.subject,
        academicLevel:     jobData.academic_level,
        paperType:         jobData.paper_type  || 'Essay',
        citationStyle:     detectedCitation || jobData.citation_style || 'Harvard',
        wordCount,
        additionalContext: additionalCtx || jobData.description,
        log,
      })
      writtenContent   = content
      writtenPlainText = content.replace(/#{1,6}\s+/g, '').replace(/\*\*/g, '').replace(/\*/g, '')
      completeStep('writing', `${actual} words written.`)
    }

    // ═══════════════════════════════════════════════════════════════
    // STEP 6 — Document creation
    // ═══════════════════════════════════════════════════════════════
    startStep('creating_document')
    db.prepare("UPDATE jobs SET status = 'creating_document', updated_at = datetime('now') WHERE id = ?").run(jobId)
    let filePath = '', fileName = ''
    {
      const log = makeLogger('creating_document')
      const result = await createDocument({
        content:       writtenContent,
        title:         jobData.title,
        studentName:   `${student.first_name} ${student.last_name || ''}`.trim(),
        subject:       jobData.subject,
        academicLevel: jobData.academic_level,
        citationStyle: jobData.citation_style || 'Harvard',
        jobId,
        log,
      })
      filePath = result.filePath
      fileName = result.fileName
      completeStep('creating_document', `${result.fileName} (${result.sizeKb} KB)`)
    }

    // ═══════════════════════════════════════════════════════════════
    // STEP 7 — Citation verification
    // ═══════════════════════════════════════════════════════════════
    startStep('verifying_citations')
    db.prepare("UPDATE jobs SET status = 'verifying_citations', updated_at = datetime('now') WHERE id = ?").run(jobId)
    {
      const log = makeLogger('verifying_citations')
      const { verified, flagged, issues } = await verifyCitations({
        content:       writtenContent,
        citationStyle: jobData.citation_style || 'Harvard',
        log,
      })
      completeStep('verifying_citations', `${verified} verified, ${flagged} flagged.`)
    }

    // ═══════════════════════════════════════════════════════════════
    // STEP 8 — Delivery + LMS Submit
    // ═══════════════════════════════════════════════════════════════
    startStep('submitting')
    db.prepare("UPDATE jobs SET status = 'submitting', updated_at = datetime('now') WHERE id = ?").run(jobId)

    const downloadUrl = `${PUBLIC_URL}/uploads/${fileName}`
    let submitUrl = null
    let lmsStatus = null

    {
      const log = makeLogger('submitting')

      // Always create download link
      db.prepare("UPDATE jobs SET download_url = ? WHERE id = ?").run(downloadUrl, jobId)
      log(`Download URL: ${downloadUrl}`)

      // LMS submission if enabled
      if (jobData.lms_enabled && (delivery.includes('lms') || activeAssignUrl)) {
        try {
          const result = await submitToLms({
            lmsUrl:      jobData.lms_url,
            lmsUsername: jobData.lms_username,
            lmsPassword: jobData.lms_password,
            lmsAssignId: activeAssignUrl || jobData.lms_assign_id,
            filePath,
            fileName,
            textContent: writtenPlainText,   // for online text submissions
            log,
          })
          submitUrl  = result.submitUrl
          lmsStatus  = result.status
          db.prepare("UPDATE jobs SET submit_url = ?, lms_status = ? WHERE id = ?")
            .run(submitUrl, lmsStatus, jobId)
          log(`LMS submission complete: ${lmsStatus}`)
        } catch (err) {
          log(`LMS submission failed: ${err.message}. Document is still available for download.`)
        }
      }

      completeStep('submitting', `Download: ${downloadUrl}${lmsStatus ? ` | LMS: ${lmsStatus}` : ''}`)
    }

    // ═══════════════════════════════════════════════════════════════
    // STEP 9 — Notifications
    // ═══════════════════════════════════════════════════════════════
    startStep('notifying')
    {
      const log = makeLogger('notifying')
      await notify({
        phone:       notifyPhone,
        email:       student.email,
        studentName: student.first_name,
        jobTitle:    jobData.title,
        message:     `Your assignment "${jobData.title}" is complete.\n` +
                     `Download: ${downloadUrl}` +
                     (lmsStatus ? `\nLMS status: ${lmsStatus}` : ''),
        eventType:   'complete',
        channels,
        log,
      })
      completeStep('notifying')
    }

    // ─── Mark job completed ───────────────────────────────────────
    db.prepare(`
      UPDATE jobs SET
        status       = 'completed',
        download_url = ?,
        submit_url   = ?,
        lms_status   = ?,
        updated_at   = datetime('now')
      WHERE id = ?
    `).run(downloadUrl, submitUrl, lmsStatus, jobId)

    console.log(`[Pipeline] Job ${jobId} completed successfully.`)

  } catch (err) {
    console.error(`[Pipeline] Job ${jobId} failed:`, err.message)

    // Mark any remaining pending steps as skipped
    db.prepare(`
      UPDATE pipeline_steps SET status = 'skipped'
      WHERE job_id = ? AND status = 'pending'
    `).run(jobId)

    db.prepare(`
      UPDATE jobs SET status = 'failed', error_msg = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(err.message, jobId)

    // Send failure notification
    const student = db.prepare('SELECT * FROM users WHERE id = ?').get(jobData.student_id)
    const delivery = JSON.parse(jobData.delivery_options || '["download"]')
    if (student) {
      await notify({
        phone:       jobData.notify_phone,
        email:       student.email,
        studentName: student.first_name,
        jobTitle:    jobData.title,
        message:     `The pipeline encountered an error: ${err.message}. Please contact support.`,
        eventType:   'error',
        channels:    ['email'],
        log:         console.log,
      }).catch(() => {})
    }

    throw err
  }
}

/**
 * Simple pricing rate lookup (avoids importing the TS pricing module).
 */
function getRate(academicLevel, deadline) {
  const hoursToKey = (h) => {
    if (h <= 4) return '4h'
    if (h <= 8) return '8h'
    if (h <= 24) return '24h'
    if (h <= 48) return '48h'
    if (h <= 72) return '3d'
    if (h <= 120) return '5d'
    if (h <= 168) return '7d'
    return '14d'
  }
  const hours = (new Date(deadline).getTime() - Date.now()) / 3600000
  const key   = hoursToKey(hours)
  const table = {
    '14d': { hs: 10, ug12: 15, ug34: 20, grad: 25, phd: 29 },
    '7d':  { hs: 16, ug12: 17, ug34: 21, grad: 27, phd: 31 },
    '5d':  { hs: 18, ug12: 19, ug34: 23, grad: 29, phd: 35 },
    '3d':  { hs: 20, ug12: 24, ug34: 28, grad: 33, phd: 37 },
    '48h': { hs: 24, ug12: 26, ug34: 30, grad: 36, phd: 45 },
    '24h': { hs: 27, ug12: 30, ug34: 32, grad: 39, phd: 50 },
    '8h':  { hs: 34, ug12: 39, ug34: 41, grad: 48, phd: 58 },
    '4h':  { hs: 39, ug12: 43, ug34: 51, grad: 61, phd: 73 },
  }
  const levelMap = { 'High School': 'hs', 'Undergraduate 1-2': 'ug12', 'Undergraduate 3-4': 'ug34', 'Graduate': 'grad', 'PhD': 'phd' }
  return table[key]?.[levelMap[academicLevel] || 'ug34'] || 20
}
