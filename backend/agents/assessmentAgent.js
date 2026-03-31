/**
 * Assessment Agent
 *
 * Uses Claude to answer multiple-choice quiz questions based on:
 *  - Video transcript context from the learning path
 *  - General knowledge about the subject
 *
 * Then clicks the correct answers on the Playwright page and submits.
 */

import Anthropic        from '@anthropic-ai/sdk'
import { execFileSync } from 'child_process'

// ─── Build prompt for Claude ──────────────────────────────────────────────────
function buildQuizPrompt(questions, transcript, learningPathTitle) {
  const questionBlock = questions.map((q, i) =>
    `Q${i + 1}: ${q.questionText}\n` +
    q.options.map((o, j) => `  ${String.fromCharCode(65 + j)}) ${o.text}`).join('\n')
  ).join('\n\n')

  const ctxBlock = transcript.slice(0, 6000)

  return `You are completing an online assessment quiz about: "${learningPathTitle}".

${ctxBlock ? `LEARNING CONTENT / TRANSCRIPT CONTEXT:
${ctxBlock}

` : ''}INSTRUCTIONS:
- Answer every question based on the transcript context above if available.
- If the transcript does not cover a question, use your training knowledge.
- Respond ONLY with a valid JSON array — no preamble, no explanation.
- Each element: { "index": <question index 0-based>, "answer": "<exact option text from the list above>" }
- If unsure, pick the most specific/technically accurate answer.

QUESTIONS:
${questionBlock}

Respond with JSON array only:`
}

// ─── Ask Claude via SDK or CLI ────────────────────────────────────────────────
async function askClaude(prompt, log) {
  // Strategy A: Anthropic SDK
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (apiKey) {
    try {
      const client = new Anthropic({ apiKey })
      const resp = await client.messages.create({
        model:      'claude-sonnet-4-6',
        max_tokens: 1024,
        messages:   [{ role: 'user', content: prompt }],
      })
      return resp.content[0]?.text || ''
    } catch (err) {
      log(`Claude SDK error: ${err.message} — trying CLI`)
    }
  }

  // Strategy B: claude CLI subprocess
  try {
    const env = { ...process.env }
    delete env.CLAUDECODE
    return execFileSync('claude', ['-p', '--model', 'claude-sonnet-4-6'], {
      input:     prompt,
      encoding:  'utf8',
      maxBuffer: 2 * 1024 * 1024,
      timeout:   60000,
      env,
    }).trim()
  } catch (err) {
    log(`Claude CLI error: ${err.message}`)
    return ''
  }
}

// ─── Parse Claude JSON response ───────────────────────────────────────────────
function parseAnswers(raw) {
  try {
    const match = raw.match(/\[[\s\S]*\]/)
    if (!match) return []
    return JSON.parse(match[0])
  } catch {
    return []
  }
}

// ─── Match answer text to option ─────────────────────────────────────────────
function matchOption(answerText, options) {
  if (!answerText) return null

  const norm = s => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim()
  const target = norm(answerText)

  // Exact match
  let match = options.find(o => norm(o.text) === target)
  if (match) return match

  // Substring match
  match = options.find(o => norm(o.text).includes(target) || target.includes(norm(o.text)))
  if (match) return match

  // First option as fallback
  return options[0] || null
}

// ─── Click answers on the page ────────────────────────────────────────────────
async function clickAnswers(page, questions, answers, log) {
  const results = []

  for (const a of answers) {
    const q = questions[a.index]
    if (!q) { log(`No question at index ${a.index}`); continue }

    const option = matchOption(a.answer, q.options)
    if (!option) { log(`No option match for Q${a.index + 1}: "${a.answer}"`); continue }

    // Try to find and click the radio/checkbox
    try {
      // Try by ID first
      let el = option.id ? await page.$(`#${CSS.escape(option.id)}`) : null

      // Try by value
      if (!el && option.value) {
        el = await page.$(`input[value="${option.value}"]`)
      }

      // Try by label text
      if (!el) {
        el = await page.locator(`label:has-text("${option.text.replace(/"/g, '\\"')}")`).first().elementHandle().catch(() => null)
      }

      if (el) {
        await el.scrollIntoViewIfNeeded().catch(() => {})
        await el.click({ force: true })
        // Human-like jitter
        await page.waitForTimeout(200 + Math.floor(Math.random() * 400))
        log(`Q${a.index + 1}: selected "${option.text.slice(0, 60)}"`)
        results.push({ index: a.index, selected: option.text, success: true })
      } else {
        log(`Q${a.index + 1}: could not find element for "${option.text.slice(0, 60)}"`)
        results.push({ index: a.index, selected: option.text, success: false })
      }
    } catch (err) {
      log(`Q${a.index + 1} click error: ${err.message}`)
      results.push({ index: a.index, error: err.message, success: false })
    }
  }

  return results
}

// ─── Submit the quiz ──────────────────────────────────────────────────────────
async function submitQuiz(page, log) {
  const submitSelectors = [
    'button:has-text("Submit")',
    'button:has-text("Finish")',
    'button:has-text("Submit Quiz")',
    'button:has-text("Finish Attempt")',
    'input[value*="Submit"]',
    'button[type="submit"]:not([disabled])',
  ]

  for (const sel of submitSelectors) {
    try {
      const btn = page.locator(sel).first()
      if (await btn.count() > 0) {
        await btn.scrollIntoViewIfNeeded()
        await btn.click({ force: true })
        log('Quiz: submit clicked')
        await page.waitForTimeout(3000)

        // Handle confirmation dialog
        const confirmBtn = page.locator('button:has-text("Submit all and finish"), button:has-text("Confirm"), button:has-text("OK")').first()
        if (await confirmBtn.count() > 0) {
          await confirmBtn.click({ force: true })
          await page.waitForTimeout(3000)
          log('Quiz: confirmation clicked')
        }
        return true
      }
    } catch { /* try next */ }
  }

  log('Quiz: no submit button found')
  return false
}

// ─── Extract score from results page ─────────────────────────────────────────
async function extractScore(page, log) {
  await page.waitForTimeout(2000)

  const scoreText = await page.evaluate(() => {
    const body = document.body?.innerText || ''
    // Oracle JET score patterns
    const scoreEl = document.querySelector('.score, .grade, [class*="score"], [class*="result"], [data-score]')
    if (scoreEl) return scoreEl.innerText.trim()

    // Match "8/10", "80%", "Score: 8 out of 10"
    const m = body.match(/(\d+)\s*\/\s*(\d+)/) || body.match(/score[:\s]+(\d+)[^\d]*(\d+)/i) || body.match(/(\d+)\s*%/)
    return m ? m[0] : null
  }).catch(() => null)

  if (scoreText) {
    log(`Quiz score: ${scoreText}`)
    // Parse: "8/10" → { score: 8, total: 10, percentage: 80 }
    const slashMatch = scoreText.match(/(\d+)\s*\/\s*(\d+)/)
    if (slashMatch) {
      const score = parseInt(slashMatch[1])
      const total = parseInt(slashMatch[2])
      return { score, total, percentage: Math.round((score / total) * 100), raw: scoreText }
    }
    const pctMatch = scoreText.match(/(\d+)\s*%/)
    if (pctMatch) {
      return { score: null, total: null, percentage: parseInt(pctMatch[1]), raw: scoreText }
    }
  }

  // No score found — check if page has positive completion indicators
  const completed = await page.evaluate(() => {
    const body = document.body?.innerText || ''
    return /pass|complete|congratulations|well done|correct/i.test(body)
  }).catch(() => false)

  return { score: null, total: null, percentage: null, raw: completed ? 'Completed' : 'Unknown' }
}

// ═══════════════════════════════════════════════════════════════════════════════
// PUBLIC: completeAssessment
// ═══════════════════════════════════════════════════════════════════════════════
/**
 * Complete a multiple-choice quiz using Claude to select answers.
 *
 * @param {object} opts
 * @param {object} opts.page              - Playwright page (already on quiz page)
 * @param {Array}  opts.questions         - From oracleScraper.extractQuizQuestions
 * @param {string} opts.transcript        - Video/course transcript context
 * @param {string} opts.learningPathTitle - Title for prompt context
 * @param {function} opts.log
 * @returns {{ score, total, percentage, raw, screenshotPath, results }}
 */
export async function completeAssessment({ page, questions, transcript, learningPathTitle, log }) {
  if (!questions || questions.length === 0) {
    log('Assessment: no questions found — taking screenshot as evidence')
    const screenshotPath = `./uploads/oracle_${Date.now()}.png`
    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {})
    return { score: null, total: null, percentage: null, raw: 'No questions detected', screenshotPath }
  }

  log(`Assessment: answering ${questions.length} question(s) using Claude…`)

  const prompt = buildQuizPrompt(questions, transcript, learningPathTitle)
  const rawResponse = await askClaude(prompt, log)

  const answers = parseAnswers(rawResponse)
  log(`Assessment: Claude returned ${answers.length} answer(s)`)

  if (answers.length === 0) {
    log('Assessment: Claude returned no parseable answers — will attempt heuristic selection')
    // Heuristic: pick the longest option text for each question (often the most specific)
    for (const q of questions) {
      if (q.options.length > 0) {
        const best = q.options.reduce((a, b) => (b.text.length > a.text.length ? b : a))
        answers.push({ index: q.index, answer: best.text })
      }
    }
  }

  const clickResults = await clickAnswers(page, questions, answers, log)
  const submitted = await submitQuiz(page, log)

  // Screenshot as evidence
  const screenshotPath = `./uploads/oracle_${Date.now()}.png`
  await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {})
  log(`Assessment: screenshot saved to ${screenshotPath}`)

  const scoreData = await extractScore(page, log)
  const successCount = clickResults.filter(r => r.success).length

  log(`Assessment complete: ${successCount}/${questions.length} answers clicked, score=${scoreData.raw}`)

  return {
    ...scoreData,
    screenshotPath,
    results: clickResults,
    submitted,
    answersGiven: answers.length,
  }
}
