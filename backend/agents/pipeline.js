/**
 * Agent Pipeline Orchestrator v2
 *
 * ╔══════════════════════════════════════════════════════════════════════════╗
 * ║  READ FIRST — MANDATORY FOR ANY AI AGENT OR DEVELOPER TOUCHING THIS APP  ║
 * ╠══════════════════════════════════════════════════════════════════════════╣
 * ║  This file is the orchestrator: it determines how the app runs and       ║
 * ║  functions. Before reasoning about, modifying, running, or debugging     ║
 * ║  ANY part of this project, you MUST read and refer to:                   ║
 * ║                                                                          ║
 * ║      /home/dbm/study-agent2/KNOWLEDGE_GRAPH.md                           ║
 * ║                                                                          ║
 * ║  It is the canonical structural map of the system — node index, import   ║
 * ║  and call edges, DB writers/readers, the full job lifecycle, env vars,   ║
 * ║  runtime topology, and the invariants that break things when violated.   ║
 * ║  Consult it FIRST; do not reconstruct the architecture by guesswork.     ║
 * ║                                                                          ║
 * ║  If the code and the knowledge graph disagree, the code wins — then      ║
 * ║  UPDATE KNOWLEDGE_GRAPH.md in the same change. Any change that adds or   ║
 * ║  reorders a pipeline step, adds an agent, route, table, or queue MUST    ║
 * ║  update the graph as part of that change.                                ║
 * ╚══════════════════════════════════════════════════════════════════════════╝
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
import { readCourseContext }               from './courseReader.js'
import { researchTopic }                   from './webResearcher.js'
import { analyzeAssignment }               from './analysisAgent.js'
import { expandQueries }                   from './queryExpander.js'
import { normalizeSources }                from './sourceNormalizer.js'
import { buildContext }                    from './contextBuilder.js'
import { writeAssignment }                 from './assignmentWriter.js'
import { createDocument }                  from './documentCreator.js'
import { verifyCitations }                 from './citationVerifier.js'
import { notifyUser }                      from '../services/notifications.js'
import { startOracleSession, extractAssessmentFromPage } from './oracleScraper.js'
import { completeAssessment }              from './assessmentAgent.js'
import { runResearchArchitect, architectSourcesToPapers } from './researchArchitect.js'
import { registerFile, buildDownloadUrl }  from '../services/files.js'
import { recordRun }                       from '../services/telemetry.js'
import { v4 as uuid }                      from 'uuid'

// ─── Detect quiz/assessment tasks (not essay) ─────────────────────────────────
function isAssessmentJob(jobData) {
  const paperType = (jobData.paper_type || '').toLowerCase()
  const desc      = (jobData.description || '').toLowerCase()
  const url       = (jobData.lms_url || '').toLowerCase()
  const assignId  = (jobData.lms_assign_id || '').toLowerCase()
  if (paperType === 'assessment' || paperType === 'quiz') return true
  if (url.includes('mylearn.oracle.com') || assignId.includes('mylearn.oracle.com')) return true
  if (/\b(quiz|multiple.?choice|click (the |on )?answers?|watch video.*transcript|complete.*module|online assessment)\b/i.test(desc)) return true
  return false
}

const PUBLIC_URL  = process.env.PUBLIC_URL  || 'http://localhost:8002'
const UPLOADS_DIR = process.env.UPLOADS_DIR || './uploads'

const STEPS = [
  { key: 'discovering',         label: 'Discover Unsubmitted Work',   tech: 'Playwright + Full LMS Crawl' },
  { key: 'lms_scraping',        label: 'Deep Assignment Scrape',       tech: 'Playwright + DOM Analysis' },
  { key: 'course_reading',      label: 'Deep Course Material Read',    tech: 'PDF + Pages + Media → Markdown' },
  { key: 'knowledge_graph',     label: 'Knowledge Graph Cache',        tech: 'SQLite + JSON' },
  { key: 'analyzing',           label: 'Assignment Analysis',          tech: 'DeepSeek / Claude' },
  { key: 'expanding_queries',   label: 'Query Expansion',              tech: 'Multi-variant Search' },
  { key: 'researching',         label: 'Multi-Source Research',        tech: 'Perplexity + CrossRef + arXiv + DOAJ' },
  { key: 'normalizing',         label: 'Source Normalisation',         tech: 'DOI Extraction + Deduplication' },
  { key: 'building_context',    label: 'Context Building',             tech: 'Theme Analysis + Contradiction Detection' },
  { key: 'writing',             label: 'Assignment Writing',           tech: 'DeepSeek R1 / Claude Sonnet' },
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

  /**
   * Wrap an agent invocation so every call lands in agent_runs: duration,
   * status, error class, and token/cost usage where the agent reports it.
   * recordRun swallows its own errors, so telemetry can never break the
   * pipeline it is measuring.
   */
  async function track(agentName, inputSummary, fn) {
    const runId = recordRun.start({
      userId:  jobData.student_id,
      agentName,
      jobId,
      jobType: 'essay',
      inputSummary: inputSummary == null ? null : String(inputSummary).slice(0, 200),
    })
    const t0 = Date.now()
    try {
      const out = await fn()
      recordRun.finish(runId, {
        status:        'completed',
        durationMs:    Date.now() - t0,
        outputSummary: summariseAgentOutput(out),
        usage:         out?._meta?.usage,
        model:         out?._meta?.model,
      })
      return out
    } catch (err) {
      recordRun.finish(runId, {
        status:     'failed',
        durationMs: Date.now() - t0,
        errorMsg:   err.message,
        errorClass: err.constructor?.name || 'Error',
      })
      throw err
    }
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
    // ORACLE / ASSESSMENT BRANCH — skip essay pipeline entirely
    // ═══════════════════════════════════════════════════════════════════════
    if (isAssessmentJob(jobData)) {
      // Skip all essay-specific steps
      ;['discovering', 'lms_scraping', 'course_reading', 'knowledge_graph',
        'analyzing', 'expanding_queries', 'researching', 'normalizing',
        'building_context', 'creating_document', 'verifying_citations'].forEach(k => skipStep(k))

      let oracleBrowser  = null
      let oraclePage     = null
      let transcript     = ''
      let questions      = []
      let assessResult   = null

      // STEP A — Oracle session: login + enumerate + extract transcripts
      startStep('writing')
      db.prepare("UPDATE jobs SET status = 'writing', updated_at = datetime('now') WHERE id = ?").run(jobId)
      {
        const log = makeLogger('writing')
        log('Starting Oracle/assessment session…')
        try {
          const session = await track('oracleScraper', jobData.lms_url, () =>
            startOracleSession({
            lmsUrl:          jobData.lms_url,
            username:        jobData.lms_username,
            password:        jobData.lms_password,
            learningPathUrl: activeAssignUrl || jobData.lms_url,
            log,
          }))
          oracleBrowser = session.browser
          oraclePage    = session.page
          transcript    = session.transcript || ''
          questions     = session.quizQuestions || []

          // If no questions extracted yet, try the current page
          if (questions.length === 0) {
            questions = await extractAssessmentFromPage(oraclePage, log)
          }

          log(`Oracle session: ${questions.length} question(s) found, ${transcript.split(/\s+/).length} transcript words`)
          completeStep('writing', `${questions.length} questions, ${Math.round(transcript.length / 1000)}k transcript chars`)
        } catch (err) {
          log(`Oracle session error: ${err.message}`)
          completeStep('writing', `Error: ${err.message}`)
        }
      }

      // STEP B — Complete assessment
      startStep('submitting')
      db.prepare("UPDATE jobs SET status = 'submitting', updated_at = datetime('now') WHERE id = ?").run(jobId)
      let downloadUrl = null
      let lmsStatus   = null
      {
        const log = makeLogger('submitting')
        try {
          if (oraclePage) {
            assessResult = await track('assessmentAgent', `${questions.length} questions`, () =>
              completeAssessment({
              page:              oraclePage,
              questions,
              transcript,
              learningPathTitle: jobData.title,
              log,
            }))
            lmsStatus   = assessResult.raw || 'Completed'
            downloadUrl = `${PUBLIC_URL}/${assessResult.screenshotPath?.replace('./uploads/', 'uploads/')?.replace(/^\//, '') || ''}`
            db.prepare("UPDATE jobs SET submit_url = ?, lms_status = ?, download_url = ? WHERE id = ?")
              .run(downloadUrl, lmsStatus, downloadUrl, jobId)
            log(`Assessment result: ${lmsStatus}`)
          } else {
            log('No Oracle page available — assessment skipped')
          }
        } catch (err) {
          log(`Assessment error: ${err.message}`)
        } finally {
          if (oracleBrowser) await oracleBrowser.close().catch(() => {})
        }
        completeStep('submitting', lmsStatus || 'Done')
      }

      // STEP C — Notify
      startStep('notifying')
      {
        const log = makeLogger('notifying')
        const results = await notifyUser({
          userId:      jobData.student_id,
          channels,
          templateKey: 'test_complete',
          data:        { jobTitle: jobData.title, studentName: student.first_name, score: assessResult?.percentage ?? null },
          jobId,
          log,
        })
        completeStep('notifying', summariseDeliveries(results))
      }

      db.prepare(`
        UPDATE jobs SET status = 'completed', download_url = ?, lms_status = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(downloadUrl, lmsStatus, jobId)
      console.log(`[Pipeline] Job ${jobId} completed (assessment).`)
      return
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 1 — Discover unsubmitted assignments
    // ═══════════════════════════════════════════════════════════════════════
    if (jobData.lms_enabled && jobData.lms_url && !jobData.lms_assign_id) {
      startStep('discovering')
      const log = makeLogger('discovering')
      try {
        const unsubmitted = await track('lmsScraper', `discover ${jobData.lms_url}`, () =>
          discoverAssignments({
            lmsUrl: jobData.lms_url, lmsUsername: jobData.lms_username,
            lmsPassword: jobData.lms_password, log,
          }))
        if (unsubmitted.length === 0) {
          throw new Error('No unsubmitted assignments found on this LMS account. Nothing to process.')
        } else {
          const target = unsubmitted[0]
          activeAssignUrl = target.url
          log(`Targeting: "${target.title}" (due: ${target.dueDate || 'unknown'})`)
          log(`Assignment URL: ${activeAssignUrl}`)
          log(`Other unsubmitted: ${unsubmitted.slice(1).map(a => a.title).join(', ') || 'none'}`)
          db.prepare("UPDATE jobs SET lms_assign_id = ? WHERE id = ? AND (lms_assign_id IS NULL OR lms_assign_id = '')").run(activeAssignUrl, jobId)
          completeStep('discovering', `${unsubmitted.length} found. Targeting: "${target.title}" → ${activeAssignUrl}`)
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
        const result = await track('lmsScraper', `scrape ${activeAssignUrl}`, () =>
          scrapeAssignment({
            lmsUrl: jobData.lms_url, lmsUsername: jobData.lms_username,
            lmsPassword: jobData.lms_password, lmsAssignId: activeAssignUrl, log,
          }))
        briefText          = result.briefText || briefText
        additionalCtx      = result.rubric    || ''
        detectedWordCount  = result.wordCount  || null
        detectedCitation   = result.citationStyle || null
        detectedSubTypes   = result.submissionTypes || []
        // If scraper resolved a course URL to an actual assignment URL, update activeAssignUrl
        if (result.resolvedUrl && result.resolvedUrl !== activeAssignUrl) {
          log(`Updating assignment URL: ${activeAssignUrl} → ${result.resolvedUrl}`)
          activeAssignUrl = result.resolvedUrl
          db.prepare("UPDATE jobs SET lms_assign_id = ? WHERE id = ?").run(activeAssignUrl, jobId)
        }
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
    // STEP 3 — Deep Course Material Read (all PDFs, pages, prior assignments)
    // ═══════════════════════════════════════════════════════════════════════
    let courseContext = ''
    if (jobData.lms_enabled && jobData.lms_url) {
      startStep('course_reading')
      const log = makeLogger('course_reading')
      try {
        const result = await track('courseReader', jobData.lms_url, () =>
          readCourseContext({
          lmsUrl:          jobData.lms_url,
          lmsUsername:     jobData.lms_username,
          lmsPassword:     jobData.lms_password,
          targetAssignUrl: activeAssignUrl,
          log,
        }))
        courseContext = result.courseMarkdown || ''

        // If the target assignment brief is richer from the deep read, use it
        if (result.targetAssignment?.brief && result.targetAssignment.brief.length > briefText.length) {
          briefText = result.targetAssignment.brief
          log(`Using enriched brief from course reader (${briefText.length} chars)`)
        }
        if (result.targetAssignment?.wordCount && !detectedWordCount) {
          detectedWordCount = result.targetAssignment.wordCount
        }
        if (result.targetAssignment?.rubric && !additionalCtx) {
          additionalCtx = result.targetAssignment.rubric
        }

        completeStep('course_reading', `${result.allMaterials.length} materials read | ${result.mediaUrls.length} media URLs | ${courseContext.split(/\s+/).length} words of context`)
      } catch (err) {
        log(`Course reading error: ${err.message} — continuing with scraped brief`)
        skipStep('course_reading')
      }
    } else {
      skipStep('course_reading')
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 4 — Knowledge Graph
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
      analysis = await track('analysisAgent', jobData.title, () =>
        analyzeAssignment({
        title:         jobData.title,
        brief:         briefText,
        subject:       jobData.subject,
        academicLevel: jobData.academic_level,
        citationStyle: detectedCitation || jobData.citation_style || 'Harvard',
        wordCount:     detectedWordCount || 2000,
        // Spec §A: context precedes search. Course material read in step 3 must
        // shape the research plan, not just the final writing prompt. Previously
        // courseContext was computed here and first used at step 9.
        courseContext: courseContext,
        rubric:        additionalCtx,
        log,
      }))
      completeStep('analyzing', `${analysis.keywords?.length || 0} keywords | ${analysis.required_sources} sources needed | focus: ${analysis.region_focus?.join(', ')}`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 5 — Query Expansion
    // ═══════════════════════════════════════════════════════════════════════
    startStep('expanding_queries')
    let expandedQueries = {}
    {
      const log = makeLogger('expanding_queries')
      expandedQueries = await track('queryExpander', analysis.topic, async () => expandQueries(analysis))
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
    let architect        = null
    {
      const log = makeLogger('researching')

      // ── Primary: Scholarly Research Architect (PhD-level, verified) ──────
      architect = await track('researchArchitect', analysis.topic || jobData.title, () =>
        runResearchArchitect({
        researchTopic:       analysis.topic || jobData.title,
        researchQuestion:    analysis.research_question || '',
        courseOrModule:      jobData.subject || '',
        courseMaterial:      [additionalCtx, courseContext].filter(Boolean).join('\n\n---\n\n'),
        currentSection:      'Literature review',
        currentArgument:     briefText.slice(0, 1200),
        discipline:          jobData.subject || analysis.journal_domains?.[0] || '',
        geographicalContext: (analysis.region_focus || []).join(', ') || 'Not specified',
        populationOrUnit:    (analysis.dataset_types || []).join(', ') || 'Not specified',
        academicLevel:       jobData.academic_level,
        citationStyle:       detectedCitation || jobData.citation_style || 'APA 7',
        requiredSourceCount: analysis.required_sources,
        preferredStudyTypes: analysis.methodology_types || [],
        log,
      }))

      if (architect?.sources?.length) {
        rawSources       = architectSourcesToPapers(architect.sources)
        researchMarkdown = renderArchitectMarkdown(architect)
        completeStep('researching',
          `Architect: ${rawSources.length} verified peer-reviewed sources | ` +
          `framework: ${architect.search_strategy?.research_framework || 'n/a'} | ` +
          `${architect._meta?.max_steps} steps`)
      } else {
        // ── Fallback: legacy concurrent multi-source search ────────────────
        log('Architect unavailable or returned no eligible sources — falling back to multi-source search.')
        const { markdown, allPapers } = await track('webResearcher', briefText.slice(0, 120), () =>
          researchTopic({
          topic:           briefText.slice(0, 800),
          subject:         jobData.subject,
          academicLevel:   jobData.academic_level,
          citationStyle:   detectedCitation || jobData.citation_style || 'Harvard',
          sourceCount:     analysis.required_sources || 15,
          expandedQueries: expandedQueries.allQueries,
          log,
        }))
        researchMarkdown = markdown
        rawSources       = allPapers || []
        completeStep('researching',
          `Fallback: ${rawSources.length} sources across Perplexity + CrossRef + arXiv + DOAJ`)
      }
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 7 — Source Normalisation
    // ═══════════════════════════════════════════════════════════════════════
    startStep('normalizing')
    let normalizedSources = []
    {
      const log = makeLogger('normalizing')
      const before = rawSources.length
      // Spec §B: preprints are excluded. arXiv/SSRN are discovery aids only.
      normalizedSources = await track('sourceNormalizer', `${rawSources.length} raw`, async () =>
        normalizeSources(rawSources, { allowPreprints: false }))
      const withDoi = normalizedSources.filter(p => p.doi).length
      const dropped = before - normalizedSources.length
      log(`${normalizedSources.length} normalised (${withDoi} with DOIs); ${dropped} dropped as duplicate/preprint/uncitable`)
      completeStep('normalizing', `${normalizedSources.length} unique papers | ${withDoi} with DOIs | ${dropped} dropped`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 8 — Context Building
    // ═══════════════════════════════════════════════════════════════════════
    startStep('building_context')
    let writingContext = {}
    {
      const log = makeLogger('building_context')
      writingContext = await track('contextBuilder', `${normalizedSources.length} sources`, async () =>
        buildContext(normalizedSources, analysis, architect))
      log(`${writingContext.themes?.length} themes | ${writingContext.key_papers?.length} citable papers | ` +
          `${writingContext.contradictions?.length} disagreements | synthesis: ${writingContext.synthesis_available}`)
      completeStep('building_context',
        `Themes: ${writingContext.themes?.join(', ')} | ` +
        `${writingContext.contradictions?.length} evidenced disagreements | ` +
        `${writingContext.research_gaps?.length || 0} research gaps` +
        (writingContext.synthesis_available ? '' : ' | no synthesis (Architect did not run)'))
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

      const { content, wordCount: actual } = await track('assignmentWriter', `${wordCount} words`, () =>
        writeAssignment({
        title:             jobData.title,
        brief:             briefText,
        researchContext:   researchMarkdown,
        context:           writingContext,
        subject:           jobData.subject,
        academicLevel:     jobData.academic_level,
        paperType:         jobData.paper_type || 'Essay',
        citationStyle:     detectedCitation || jobData.citation_style || 'Harvard',
        wordCount,
        additionalContext: [additionalCtx, courseContext].filter(Boolean).join('\n\n---\n\n'),
        log,
      }))
      writtenContent   = content
      writtenPlainText = content.replace(/#{1,6}\s+/g, '').replace(/\*\*/g, '').replace(/\*/g, '')
      completeStep('writing', `${actual} words written`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 10 — Document Creation
    // ═══════════════════════════════════════════════════════════════════════
    startStep('creating_document')
    db.prepare("UPDATE jobs SET status = 'creating_document', updated_at = datetime('now') WHERE id = ?").run(jobId)
    let filePath = '', fileName = '', fileId = null
    {
      const log = makeLogger('creating_document')
      const result = await track('documentCreator', fileNameHintFor(jobData), () =>
        createDocument({
        content:       writtenContent,
        title:         jobData.title,
        studentName:   `${student.first_name} ${student.last_name || ''}`.trim(),
        subject:       jobData.subject,
        academicLevel: jobData.academic_level,
        citationStyle: detectedCitation || jobData.citation_style || 'Harvard',
        jobId, log,
      }))
      filePath = result.filePath
      fileName = result.fileName
      // Give the document an owner so it can be served through an ownership
      // check instead of by guessable filename.
      try {
        const reg = registerFile({
          ownerUserId:      jobData.student_id,
          filePath,
          originalFilename: result.fileName,
          jobId,
        })
        fileId = reg.id
        log(`Registered file ${fileId} for owner ${jobData.student_id}`)
      } catch (err) {
        log(`File registration failed: ${err.message} — download will be unavailable.`)
      }
      completeStep('creating_document', `${result.fileName} (${result.sizeKb} KB)`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 11 — Citation Verification
    // ═══════════════════════════════════════════════════════════════════════
    startStep('verifying_citations')
    db.prepare("UPDATE jobs SET status = 'verifying_citations', updated_at = datetime('now') WHERE id = ?").run(jobId)
    {
      const log = makeLogger('verifying_citations')
      const { verified, flagged } = await track('citationVerifier', `${writtenContent.length} chars`, () =>
        verifyCitations({
          content:       writtenContent,
          citationStyle: detectedCitation || jobData.citation_style || 'Harvard',
          log,
        }))
      completeStep('verifying_citations', `${verified} verified, ${flagged} flagged`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 12 — Delivery
    // ═══════════════════════════════════════════════════════════════════════
    startStep('submitting')
    db.prepare("UPDATE jobs SET status = 'submitting', updated_at = datetime('now') WHERE id = ?").run(jobId)
    const downloadUrl = fileId
      ? buildDownloadUrl(fileId, jobData.student_id, PUBLIC_URL)
      : `${PUBLIC_URL}/uploads/${fileName}`
    let submitUrl = null, lmsStatus = null
    {
      const log = makeLogger('submitting')
      db.prepare("UPDATE jobs SET download_url = ? WHERE id = ?").run(downloadUrl, jobId)
      log(`Download URL: ${downloadUrl}`)

      // ─── LMS SUBMISSION — DISABLED ────────────────────────────────────────
      // Preserved verbatim, not deleted. Uncomment the block below to restore
      // automatic upload of the generated document to the LMS.
      //
      // submitToLms() itself remains fully implemented in lmsScraper.js; only
      // this call site is inert, so the rest of the pipeline (discover, scrape,
      // course read, research, write, DOCX, citation check) is unaffected and
      // the document is still produced and downloadable.
      //
      // if (jobData.lms_enabled && (delivery.includes('lms') || activeAssignUrl)) {
      //   try {
      //     const result = await submitToLms({
      //       lmsUrl: jobData.lms_url, lmsUsername: jobData.lms_username,
      //       lmsPassword: jobData.lms_password,
      //       lmsAssignId: activeAssignUrl || jobData.lms_assign_id,
      //       filePath, fileName, textContent: writtenPlainText, log,
      //     })
      //     submitUrl = result.submitUrl
      //     lmsStatus = result.status
      //     db.prepare("UPDATE jobs SET submit_url = ?, lms_status = ? WHERE id = ?").run(submitUrl, lmsStatus, jobId)
      //     log(`LMS submitted: ${lmsStatus}`)
      //   } catch (err) {
      //     log(`LMS submission failed: ${err.message}. Document still available for download.`)
      //   }
      // }
      if (jobData.lms_enabled && (delivery.includes('lms') || activeAssignUrl)) {
        lmsStatus = 'submission_disabled'
        log('LMS submission is disabled in pipeline.js — document produced for download only.')
      }
      completeStep('submitting', `Download: ${downloadUrl}${lmsStatus ? ` | LMS: ${lmsStatus}` : ''}`)
    }

    // ═══════════════════════════════════════════════════════════════════════
    // STEP 13 — Notifications
    // ═══════════════════════════════════════════════════════════════════════
    startStep('notifying')
    {
      const log = makeLogger('notifying')
      const results = await track('notificationAgent', `job_complete → ${channels.join(',') || 'none'}`, () =>
        notifyUser({
        userId:      jobData.student_id,
        channels,
        templateKey: 'job_complete',
        data:        { jobTitle: jobData.title, studentName: student.first_name, lmsStatus },
        jobId,
        log,
      }))
      completeStep('notifying', summariseDeliveries(results))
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

    const s = db.prepare('SELECT id, first_name FROM users WHERE id = ?').get(jobData.student_id)
    if (s) {
      await notifyUser({
        userId:      s.id,
        channels:    ['email'],
        templateKey: 'job_failed',
        data:        { jobTitle: jobData.title, studentName: s.first_name, error: err.message },
        jobId,
        log:         console.log,
      }).catch(() => {})
    }
    throw err
  }
}

/** Short, non-sensitive label for the documentCreator telemetry row. */
function fileNameHintFor(jobData) {
  return String(jobData.title || 'document').slice(0, 80)
}

/** Summarise an agent's return value for agent_runs.output_summary. */
function summariseAgentOutput(out) {
  if (out == null) return null
  if (typeof out === 'string') return out.slice(0, 200)
  if (Array.isArray(out))      return `${out.length} item(s)`
  if (typeof out === 'object') {
    if (Array.isArray(out.sources))     return `${out.sources.length} sources`
    if (Array.isArray(out.allPapers))   return `${out.allPapers.length} papers`
    if (Array.isArray(out.assignments)) return `${out.assignments.length} assignments`
    if (out.wordCount != null)          return `${out.wordCount} words`
    if (out.fileName)                   return String(out.fileName).slice(0, 120)
    if (out.verified != null)           return `${out.verified} verified, ${out.flagged} flagged`
    return Object.keys(out).slice(0, 6).join(', ')
  }
  return String(out).slice(0, 200)
}

/** Compact per-channel outcome for the pipeline step note. */
function summariseDeliveries(results = []) {
  if (!results.length) return 'no channels selected'
  const counts = results.reduce((acc, r) => {
    const k = r.reason ? `${r.status}:${r.reason}` : r.status
    acc[k] = (acc[k] || 0) + 1
    return acc
  }, {})
  return Object.entries(counts).map(([k, n]) => `${n}× ${k}`).join(', ')
}

/**
 * Render the Architect's structured output as the research briefing the writing
 * agent consumes. Includes the appraisal and synthesis the old markdown lacked.
 */
function renderArchitectMarkdown(a) {
  const ci = a.context_interpretation || {}
  const ss = a.search_strategy || {}
  const es = a.evidence_synthesis || {}
  const L  = (arr) => (arr || []).map(x => `- ${x}`).join('\n') || '- (none identified)'

  const sources = (a.sources || []).map((s, i) => [
    `### ${i + 1}. ${s.title} (${s.year})`,
    `**Citation:** ${s.full_citation}`,
    `**Type:** ${s.publication_type} | **Design:** ${s.study_design} | ` +
      `**Evidence strength:** ${s.evidence_strength} | **Relevance:** ${s.contextual_relevance}`,
    s.doi ? `**DOI:** ${s.doi}` : '**DOI:** not available',
    `**Summary:** ${s.summary}`,
    `**Relevance to topic:** ${s.relevance_to_topic}`,
    `**Relevance to course material:** ${s.relevance_to_course_or_document}`,
    `**Use in:** ${s.recommended_use}`,
    `**Limitations:** ${(s.principal_limitations || []).join('; ') || 'none stated'}`,
    s.seminal_source_justification ? `**Seminal justification:** ${s.seminal_source_justification}` : null,
  ].filter(Boolean).join('\n')).join('\n\n')

  return [
    `## Research Question`,
    ci.primary_research_question || '(not stated)',
    ``,
    `**Supporting questions:**\n${L(ci.supporting_research_questions)}`,
    ``,
    `**Framework:** ${ss.research_framework || 'n/a'}`,
    `**Date policy:** ${ss.date_policy || 'n/a'}`,
    `**Search coverage:** ${ss.search_coverage || 'n/a'}`,
    ``,
    `## Verified Sources (${(a.sources || []).length})`,
    ``,
    sources || '(none)',
    ``,
    `## Evidence Synthesis`,
    ``,
    `**Overall consensus:** ${es.overall_consensus || 'n/a'}`,
    ``,
    `**Areas of disagreement:**\n${L(es.areas_of_disagreement)}`,
    ``,
    `**Reasons for disagreement:**\n${L(es.possible_reasons_for_disagreement)}`,
    ``,
    `**Strongest supported conclusions:**\n${L(es.strongest_supported_conclusions)}`,
    ``,
    `**Claims requiring caution:**\n${L(es.claims_requiring_caution)}`,
    ``,
    `**Research gaps:**\n${L(es.research_gaps)}`,
    ``,
    `**Implications for this work:** ${es.implications_for_the_current_work || 'n/a'}`,
  ].join('\n')
}

function getRate(academicLevel, deadline) {
  const hours  = (new Date(deadline).getTime() - Date.now()) / 3600000
  const key    = hours <= 4 ? '4h' : hours <= 8 ? '8h' : hours <= 24 ? '24h' : hours <= 48 ? '48h' : hours <= 72 ? '3d' : hours <= 120 ? '5d' : hours <= 168 ? '7d' : '14d'
  const table  = { '14d': { hs: 10, ug12: 15, ug34: 20, grad: 25, phd: 29 }, '7d': { hs: 16, ug12: 17, ug34: 21, grad: 27, phd: 31 }, '5d': { hs: 18, ug12: 19, ug34: 23, grad: 29, phd: 35 }, '3d': { hs: 20, ug12: 24, ug34: 28, grad: 33, phd: 37 }, '48h': { hs: 24, ug12: 26, ug34: 30, grad: 36, phd: 45 }, '24h': { hs: 27, ug12: 30, ug34: 32, grad: 39, phd: 50 }, '8h': { hs: 34, ug12: 39, ug34: 41, grad: 48, phd: 58 }, '4h': { hs: 39, ug12: 43, ug34: 51, grad: 61, phd: 73 } }
  const lmap   = { 'High School': 'hs', 'Undergraduate 1-2': 'ug12', 'Undergraduate 3-4': 'ug34', 'Graduate': 'grad', 'PhD': 'phd' }
  return table[key]?.[lmap[academicLevel] || 'ug34'] || 20
}
