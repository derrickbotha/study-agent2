/**
 * Online Test Pipeline
 *
 * Runs a standalone online test session entirely separate from the
 * university LMS essay pipeline. Steps:
 *  1. Oracle session — login (IDCS SSO + Akamai bypass), enumerate
 *     learning path, extract transcripts and quiz questions.
 *  2. Assessment — Claude answers questions; agent clicks + submits.
 *  3. Result stored in `online_tests` table with screenshot evidence.
 */

import { mkdirSync } from 'fs'
import { getDb }     from '../db/database.js'
import { startOracleSession, extractAssessmentFromPage } from './oracleScraper.js'
import { completeAssessment } from './assessmentAgent.js'

export async function runTestPipeline(testData) {
  const db     = getDb()
  const testId = testData.id

  mkdirSync('./uploads', { recursive: true })

  // ─── Incremental logger — writes every line to DB immediately ───
  const logs = []
  function log(msg) {
    const line = `[${new Date().toISOString()}] ${msg}`
    logs.push(line)
    console.log(`[Test:${testId}] ${msg}`)
    db.prepare(
      "UPDATE online_tests SET log_output = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(JSON.stringify(logs), testId)
  }

  function setStatus(status) {
    db.prepare(
      "UPDATE online_tests SET status = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(status, testId)
  }

  setStatus('running')
  log(`Test pipeline started: "${testData.title}"`)
  log(`Platform: ${testData.platform_url}`)
  log(`Test URL: ${testData.test_url}`)
  if (testData.instructions) log(`Instructions: ${testData.instructions}`)

  let browser = null

  try {
    // ═══════════════════════════════════════════════════════════════
    // STEP 1 — Oracle session: login + enumerate + extract content
    // ═══════════════════════════════════════════════════════════════
    log('─── Step 1/2: Oracle session (login → enumerate → extract) ───')

    const session = await startOracleSession({
      lmsUrl:          testData.platform_url,
      username:        testData.platform_username,
      password:        testData.platform_password,
      learningPathUrl: testData.test_url,
      log,
    })

    browser = session.browser
    const { page, modules, transcript } = session
    let questions = session.quizQuestions || []

    // If the session didn't extract questions yet, try the current page
    if (questions.length === 0) {
      log('No questions found in session — re-extracting from current page…')
      questions = await extractAssessmentFromPage(page, log)
    }

    const transcriptWords = transcript.split(/\s+/).filter(Boolean).length
    log(`Session ready: ${modules.length} module(s) | ${transcriptWords} transcript words | ${questions.length} question(s)`)

    // Log module list
    if (modules.length > 0) {
      log(`Modules found: ${modules.map(m => m.title).join(', ')}`)
    }

    // ═══════════════════════════════════════════════════════════════
    // STEP 2 — Complete assessment using Claude
    // ═══════════════════════════════════════════════════════════════
    log('─── Step 2/2: Completing assessment with Claude ───')

    const result = await completeAssessment({
      page,
      questions,
      transcript,
      learningPathTitle: testData.title || testData.test_url,
      log,
    })

    // ─── Persist result ────────────────────────────────────────────
    const resultJson = JSON.stringify({
      score:          result.score,
      total:          result.total,
      percentage:     result.percentage,
      raw:            result.raw,
      screenshotPath: result.screenshotPath,
      submitted:      result.submitted,
      answersGiven:   result.answersGiven,
      modules:        modules.length,
      transcriptWords,
    })

    db.prepare(`
      UPDATE online_tests SET
        status     = 'completed',
        result     = ?,
        log_output = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `).run(resultJson, JSON.stringify(logs), testId)

    const scoreLabel = result.percentage != null
      ? `${result.percentage}%`
      : (result.raw || 'unknown')
    log(`Test pipeline complete. Result: ${scoreLabel}`)

  } catch (err) {
    log(`Pipeline error: ${err.message}`)
    db.prepare(`
      UPDATE online_tests SET
        status    = 'failed',
        error_msg = ?,
        log_output = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `).run(err.message, JSON.stringify(logs), testId)
    throw err
  } finally {
    if (browser) {
      await browser.close().catch(() => {})
    }
  }
}
