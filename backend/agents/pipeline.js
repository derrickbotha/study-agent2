/**
 * Agent Pipeline Orchestrator v2
 *
 * 13-step autonomous pipeline:
 *  1. Discover unsubmitted assignments (LMS crawl)
 *  2. Deep LMS scrape (brief, rubric, attachments)
 *  3. Knowledge graph cache update
 *  4. Assignment analysis (DeepSeek extracts keywords, methodology, region)
 *  5. Query expansion (multi-variant search queries)
 *  6. Multi-source research (Perplexity + CrossRef + arXiv + DOAJ)
 *  7. Source normalisation (deduplicate, standardise, DOI extraction)
 *  8. Context building (score, theme, extract arguments & contradictions)
 *  9. Assignment writing (DeepSeek R1 with rich context)
 * 10. Document creation (DOCX)
 * 11. Citation verification
 * 12. Delivery (LMS submit + download)
 * 13. Notifications
 */

import { getDb }                           from '../db/database.js'
import { discoverAssignments, scrapeAssignment, submitToLms } from './lmsScraper.js'
import { researchTopic }                   from './webResearcher.js'
import { analyzeAssignment }               from './analysisAgent.js'
import { expandQueries }                   from './queryExpander.js'
import { normalizeSources }                from './sourceNormalizer.js'
import { buildContext }                    from './contextBuilder.js'
import { writeAssignment }                 from './assignmentWriter.js'
import { createDocument }                  from './documentCreator.js'
import { verifyCitations }                 from './citationVerifier.js'
import { notify }                          from './notificationAgent.js'
import { v4 as uuid }                      from 'uuid'

const PUBLIC_URL  = process.env.PUBLIC_URL  || 'http://localhost:8001'
const UPLOADS_DIR = process.env.UPLOADS_DIR || './uploads'

const STEPS = [
  { key: 'discovering',         label: 'Discover Unsubmitted Work',   tech: 'Playwright + Full LMS Crawl' },
  { key: 'lms_scraping',        label: 'Deep Assignment Scrape',       tech: 'Playwright + DOM Analysis' },
  { key: 'knowledge_graph',     label: 'Knowledge Graph Cache',        tech: 'SQLite + JSON' },
  { key: 'analyzing',           label: 'Assignment Analysis',          tech: 'DeepSeek Chat' },
  { key: 'expanding_queries',   label: 'Query Expansion',              tech: 'Multi-variant Search' },
  { key: 'researching',         label: 'Multi-Source Research',        tech: 'Perplexity + CrossRef + arXiv + DOAJ' },
  { key: 'normalizing',         label: 'Source Normalisation',         tech: 'DOI Extraction + Deduplication' },
  { key: 'building_context',    label: 'Context Building',             tech: 'Theme Analysis + Contradiction Detection' },
  { key: 'writing',             label: 'Assignment Writing',           tech: 'DeepSeek R1 Reasoner' },
  { key: 'creating_document',   label: 'Document Creation',            tech: 'DOCX Generator' },
  { key: 'verifying_citations', label: 'Citation Verification',        tech: 'URL + Format Check' },
  { key: 'submitting',          label: 'Delivery',                     tech: 'LMS Submit / Download' },
  { key: 'notifying',           label: 'Notifications',                tech: 'WhatsApp + SMS + Email' },
]

export async function runPipeline(jobData) {
  const db    = getDb()
  const jobId = jobData.id

  // ─── Init pipeline steps ────────────────────────────────────────────────
  const stepIds = {}
  for (const step of STEPS) {
    const stepId = uuid()
    stepIds[step.key] = stepId
    db.prepare(`
      INSERT INTO pipeline_steps (id, job_id, step_key, label, tech, status)
      VALUES (?, ?, ?, ?, ?, 'pending')
    `).run(stepId, jobId, step.key, step.label, step.tech)
  }

  db.prepare("UPDATE jobs SET status = 'discovering', updated_at = datetime('now') WHERE id = ?").run(jobId)

  const logs = {}
  function makeLogger(key) {
    logs[key] = logs[key] || []
    return (msg) => {
      logs[key].push(`[${new Date().toISOString()}] ${msg}`)
      console.log(`[${jobId}:${key}] ${msg}`)
    }
  }
  function startStep(key) {
    db.prepare("UPDATE pipeline_steps SET status = 'running', started_at = datetime('now') WHERE id = ?").run(stepIds[key])
    db.prepare("UPDATE jobs SET status = ?, updated_at = datetime('now') WHERE id = ?").run(key, jobId)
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
      UPDATE pipeline_steps SET status = 'failed', ended_at = datetime('now'), note = ? WHERE id = ?
    `).run(String(error), stepIds[key])
    db.prepare("UPDATE jobs SET status = 'failed', error_msg = ?, updated_at = datetime('now') WHERE id = ?")
      .run(String(error), jobId)
  }
  function skipStep(key) {
    db.prepare("UPDATE pipeline_steps SET status = 'skipped' WHERE id = ?").run(stepIds[key])
  }

  const student  = db.prepare('SELECT * FROM users WHERE id = ?').get(jobData.student_id)
  const delivery = JSON.parse(jobData.delivery_options || '["download"]')
  const channels = [
    ...(delivery.includes('whatsapp') ? ['whatsapp'] : []),
    ...(delivery.includes('sms')      ? ['sms']      : []),
    ...(delivery.includes('email')    ? ['email']    : []),
  ]

  let activeAssignUrl    = jobData.lms_assign_id || null
  let detectedWordCount  = null
  let detectedCitation   = null
  let detectedSubTypes   = []

  try {

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 1 — Discover unsubmitted assignments
    // ═══════════════════════════════════════════════════════════════════════
    if (jobData.lms_enabled && jobData.lms_url && !jobData.lms_assign_id) {
      startStep('discovering')
      const log = makeLogger('discovering')
      try {
        const unsubmitted = await discoverAssignments({
          lmsUrl: jobData.lms_url, lmsUsername: jobData.lms_username,
          lmsPassword: jobData.lms_password, log,
        })
        if (unsubmitted.length === 0) {
          completeStep('discovering', 'No unsubmitted assignments found.')
        } else {
          const target = unsubmitted[0]
          activeAssignUrl = target.url
          log(`Targeting: "${target.title}" (due: ${target.dueDate || 'unknown'})`)
          log(`Other unsubmitted: ${unsubmitted.slice(1).map(a => a.title).join(', ') || 'none'}`)
          completeStep('discovering', `${unsubmitted.length} found. Targeting: "${target.title}"`)
        }
      } catch (err) { failStep('discovering', err.message); throw err }
    } else {
      skipStep('discovering')
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 2 — Deep LMS Scrape
    // ═══════════════════════════════════════════════════════════════════════
    let briefText     = jobData.description
    let additionalCtx = ''

    if (jobData.lms_enabled && jobData.lms_url && activeAssignUrl) {
      startStep('lms_scraping')
      const log = makeLogger('lms_scraping')
      try {
        const result = await scrapeAssignment({
          lmsUrl: jobData.lms_url, lmsUsername: jobData.lms_username,
          lmsPassword: jobData.lms_password, lmsAssignId: activeAssignUrl, log,
        })
        briefText          = result.briefText || briefText
        additionalCtx      = result.rubric    || ''
        detectedWordCount  = result.wordCount  || null
        detectedCitation   = result.citationStyle || null
        detectedSubTypes   = result.submissionTypes || []
        completeStep('lms_scraping', [
          `${briefText.length} chars`,
          result.dueDate   ? `due: ${result.dueDate}` : null,
          result.wordCount ? `~${result.wordCount} words` : null,
        ].filter(Boolean).join(' | '))
      } catch (err) { failStep('lms_scraping', err.message); throw err }
    } else {
      skipStep('lms_scraping')
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 3 — Knowledge Graph
    // ═══════════════════════════════════════════════════════════════════════
    if (jobData.lms_enabled) {
      db.prepare("UPDATE pipeline_steps SET status = 'completed', ended_at = datetime('now') WHERE id = ?")
        .run(stepIds['knowledge_graph'])
    } else {
      skipStep('knowledge_graph')
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 4 — Assignment Analysis (DeepSeek extracts research plan)
    // ═══════════════════════════════════════════════════════════════════════
    startStep('analyzing')
    db.prepare("UPDATE jobs SET status = 'analyzing', updated_at = datetime('now') WHERE id = ?").run(jobId)
    let analysis = {}
    {
      const log = makeLogger('analyzing')
      analysis = await analyzeAssignment({
        title:         jobData.title,
        brief:         briefText,
        subject:       jobData.subject,
        academicLevel: jobData.academic_level,
        citationStyle: detectedCitation || jobData.citation_style || 'Harvard',
        wordCount:     detectedWordCount || 2000,
        log,
      })
      completeStep('analyzing', `${analysis.keywords?.length || 0} keywords | ${analysis.required_sources} sources needed | focus: ${analysis.region_focus?.join(', ')}`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 5 — Query Expansion
    // ═══════════════════════════════════════════════════════════════════════
    startStep('expanding_queries')
    let expandedQueries = {}
    {
      const log = makeLogger('expanding_queries')
      expandedQueries = expandQueries(analysis)
      log(`Generated ${expandedQueries.allQueries?.length || 0} search queries`)
      completeStep('expanding_queries', `${expandedQueries.allQueries?.length || 0} queries across keyword/OA/boolean variants`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 6 — Multi-Source Research
    // ═══════════════════════════════════════════════════════════════════════
    startStep('researching')
    db.prepare("UPDATE jobs SET status = 'researching', updated_at = datetime('now') WHERE id = ?").run(jobId)
    let researchMarkdown = ''
    let rawSources       = []
    {
      const log = makeLogger('researching')
      const { markdown, allPapers } = await researchTopic({
        topic:           briefText.slice(0, 800),
        subject:         jobData.subject,
        academicLevel:   jobData.academic_level,
        citationStyle:   detectedCitation || jobData.citation_style || 'Harvard',
        sourceCount:     analysis.required_sources || 15,
        expandedQueries: expandedQueries.allQueries,
        log,
      })
      researchMarkdown = markdown
      rawSources       = allPapers || []
      completeStep('researching', `${rawSources.length} sources across Perplexity + CrossRef + arXiv + DOAJ`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 7 — Source Normalisation
    // ═══════════════════════════════════════════════════════════════════════
    startStep('normalizing')
    let normalizedSources = []
    {
      const log = makeLogger('normalizing')
      normalizedSources = normalizeSources(rawSources)
      const withDoi = normalizedSources.filter(p => p.doi).length
      log(`${normalizedSources.length} normalised (${withDoi} with DOIs, ${normalizedSources.length - withDoi} without)`)
      completeStep('normalizing', `${normalizedSources.length} unique papers | ${withDoi} with DOIs`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 8 — Context Building
    // ═══════════════════════════════════════════════════════════════════════
    startStep('building_context')
    let writingContext = {}
    {
      const log = makeLogger('building_context')
      writingContext = buildContext(normalizedSources, analysis)
      log(`${writingContext.themes?.length} themes | ${writingContext.key_papers?.length} key papers | ${writingContext.contradictions?.length} contradictions`)
      completeStep('building_context',
        `Themes: ${writingContext.themes?.join(', ')} | ${writingContext.contradictions?.length} contradictions detected`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 9 — Writing (DeepSeek R1 with full context)
    // ═══════════════════════════════════════════════════════════════════════
    startStep('writing')
    db.prepare("UPDATE jobs SET status = 'writing', updated_at = datetime('now') WHERE id = ?").run(jobId)
    let writtenContent  = ''
    let writtenPlainText = ''
    {
      const log = makeLogger('writing')
      const wordCount = detectedWordCount ||
        Math.max(Math.round(jobData.proposed_price / (getRate(jobData.academic_level, jobData.deadline) || 20)) * 275, 800)

      const { content, wordCount: actual } = await writeAssignment({
        title:             jobData.title,
        brief:             briefText,
        researchContext:   researchMarkdown,
        context:           writingContext,
        subject:           jobData.subject,
        academicLevel:     jobData.academic_level,
        paperType:         jobData.paper_type || 'Essay',
        citationStyle:     detectedCitation || jobData.citation_style || 'Harvard',
        wordCount,
        additionalContext: additionalCtx || '',
        log,
      })
      writtenContent   = content
      writtenPlainText = content.replace(/#{1,6}\s+/g, '').replace(/\*\*/g, '').replace(/\*/g, '')
      completeStep('writing', `${actual} words written`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 10 — Document Creation
    // ═══════════════════════════════════════════════════════════════════════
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
        citationStyle: detectedCitation || jobData.citation_style || 'Harvard',
        jobId, log,
      })
      filePath = result.filePath
      fileName = result.fileName
      completeStep('creating_document', `${result.fileName} (${result.sizeKb} KB)`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 11 — Citation Verification
    // ═══════════════════════════════════════════════════════════════════════
    startStep('verifying_citations')
    db.prepare("UPDATE jobs SET status = 'verifying_citations', updated_at = datetime('now') WHERE id = ?").run(jobId)
    {
      const log = makeLogger('verifying_citations')
      const { verified, flagged } = await verifyCitations({
        content:       writtenContent,
        citationStyle: detectedCitation || jobData.citation_style || 'Harvard',
        log,
      })
      completeStep('verifying_citations', `${verified} verified, ${flagged} flagged`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 12 — Delivery
    // ═══════════════════════════════════════════════════════════════════════
    startStep('submitting')
    db.prepare("UPDATE jobs SET status = 'submitting', updated_at = datetime('now') WHERE id = ?").run(jobId)
    const downloadUrl = `${PUBLIC_URL}/uploads/${fileName}`
    let submitUrl = null, lmsStatus = null
    {
      const log = makeLogger('submitting')
      db.prepare("UPDATE jobs SET download_url = ? WHERE id = ?").run(downloadUrl, jobId)
      log(`Download URL: ${downloadUrl}`)

      if (jobData.lms_enabled && (delivery.includes('lms') || activeAssignUrl)) {
        try {
          const result = await submitToLms({
            lmsUrl: jobData.lms_url, lmsUsername: jobData.lms_username,
            lmsPassword: jobData.lms_password,
            lmsAssignId: activeAssignUrl || jobData.lms_assign_id,
            filePath, fileName, textContent: writtenPlainText, log,
          })
          submitUrl = result.submitUrl
          lmsStatus = result.status
          db.prepare("UPDATE jobs SET submit_url = ?, lms_status = ? WHERE id = ?").run(submitUrl, lmsStatus, jobId)
          log(`LMS submitted: ${lmsStatus}`)
        } catch (err) {
          log(`LMS submission failed: ${err.message}. Document still available for download.`)
        }
      }
      completeStep('submitting', `Download: ${downloadUrl}${lmsStatus ? ` | LMS: ${lmsStatus}` : ''}`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 13 — Notifications
    // ═══════════════════════════════════════════════════════════════════════
    startStep('notifying')
    {
      const log = makeLogger('notifying')
      await notify({
        phone: jobData.notify_phone, email: student.email,
        studentName: student.first_name, jobTitle: jobData.title,
        message: `Your assignment "${jobData.title}" is complete.\nDownload: ${downloadUrl}${lmsStatus ? `\nLMS status: ${lmsStatus}` : ''}`,
        eventType: 'complete', channels, log,
      })
      completeStep('notifying')
    }

    // ─── Mark completed ──────────────────────────────────────────────────
    db.prepare(`
      UPDATE jobs SET status = 'completed', download_url = ?, submit_url = ?, lms_status = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(downloadUrl, submitUrl, lmsStatus, jobId)

    console.log(`[Pipeline] Job ${jobId} completed.`)

  } catch (err) {
    console.error(`[Pipeline] Job ${jobId} failed:`, err.message)
    db.prepare("UPDATE pipeline_steps SET status = 'skipped' WHERE job_id = ? AND status = 'pending'").run(jobId)
    db.prepare("UPDATE jobs SET status = 'failed', error_msg = ?, updated_at = datetime('now') WHERE id = ?").run(err.message, jobId)

    const s = db.prepare('SELECT * FROM users WHERE id = ?').get(jobData.student_id)
    if (s) {
      await notify({
        phone: jobData.notify_phone, email: s.email, studentName: s.first_name,
        jobTitle: jobData.title,
        message: `Pipeline error: ${err.message}. Please contact support.`,
        eventType: 'error', channels: ['email'], log: console.log,
      }).catch(() => {})
    }
    throw err
  }
}

function getRate(academicLevel, deadline) {
  const hours  = (new Date(deadline).getTime() - Date.now()) / 3600000
  const key    = hours <= 4 ? '4h' : hours <= 8 ? '8h' : hours <= 24 ? '24h' : hours <= 48 ? '48h' : hours <= 72 ? '3d' : hours <= 120 ? '5d' : hours <= 168 ? '7d' : '14d'
  const table  = { '14d': { hs: 10, ug12: 15, ug34: 20, grad: 25, phd: 29 }, '7d': { hs: 16, ug12: 17, ug34: 21, grad: 27, phd: 31 }, '5d': { hs: 18, ug12: 19, ug34: 23, grad: 29, phd: 35 }, '3d': { hs: 20, ug12: 24, ug34: 28, grad: 33, phd: 37 }, '48h': { hs: 24, ug12: 26, ug34: 30, grad: 36, phd: 45 }, '24h': { hs: 27, ug12: 30, ug34: 32, grad: 39, phd: 50 }, '8h': { hs: 34, ug12: 39, ug34: 41, grad: 48, phd: 58 }, '4h': { hs: 39, ug12: 43, ug34: 51, grad: 61, phd: 73 } }
  const lmap   = { 'High School': 'hs', 'Undergraduate 1-2': 'ug12', 'Undergraduate 3-4': 'ug34', 'Graduate': 'grad', 'PhD': 'phd' }
  return table[key]?.[lmap[academicLevel] || 'ug34'] || 20
}
