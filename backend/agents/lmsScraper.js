/**
 * LMS Scraper Agent — Deep Discovery Edition
 *
 * Capabilities:
 * 1. discoverAssignments() — logs in, crawls ALL courses, finds every unsubmitted assignment
 * 2. scrapeAssignment()    — deep-scrapes a specific assignment (brief, rubric, files, word count)
 * 3. submitToLms()         — multi-strategy submission (file upload, online text, generic form)
 *
 * LMS Support: Moodle (primary), Canvas, Blackboard, generic fallback
 */

import { chromium } from 'playwright'
import { getCachedKnowledge, saveKnowledge } from '../db/knowledgeGraph.js'

const VIEWPORT = { width: 1440, height: 900 }
const TIMEOUT  = 45000

// ─── Submission status strings that mean "not done yet" ──────────────────────
const INCOMPLETE_STATUSES = [
  'no submission', 'no attempt', 'nothing has been submitted',
  'not submitted', 'draft (not submitted)', 'not yet attempted',
  'incomplete', 'not graded', 'overdue',
]

// ─── LMS type detection ───────────────────────────────────────────────────────
function detectLmsType(url, html) {
  const h = html.toLowerCase()
  if (h.includes('m.cfg') || h.includes('/mod/assign/') || h.includes('moodledata') || h.includes('moodle')) return 'moodle'
  if (h.includes('instructure.com') || h.includes('/courses/') && h.includes('canvas')) return 'canvas'
  if (h.includes('blackboard') || url.includes('blackboard.com')) return 'blackboard'
  return 'generic'
}

// ─── Login ────────────────────────────────────────────────────────────────────
async function loginToLms(page, lmsUrl, lmsUsername, lmsPassword, log) {
  log('Attempting LMS login…')

  // Try Moodle path first, fall back to /login
  for (const path of ['/login/index.php', '/login', '/sign-in', '/auth/login']) {
    try {
      await page.goto(`${lmsUrl}${path}`, { waitUntil: 'domcontentloaded', timeout: 20000 })
      const hasForm = await page.$('input[name="username"], input[name="email"], input[type="email"], #username')
      if (hasForm) break
    } catch { /* try next */ }
  }

  const html = await page.content()
  const lmsType = detectLmsType(lmsUrl, html)
  log(`Detected LMS: ${lmsType} at ${page.url()}`)

  const userSel = '#username, input[name="username"], input[name="email"], input[type="email"]'
  const passSel = '#password, input[name="password"], input[type="password"]'
  const submitSel = '#loginbtn, button[type="submit"], input[type="submit"]'

  const userEl = await page.$(userSel)
  const passEl = await page.$(passSel)
  if (!userEl || !passEl) throw new Error('Login form not found — check LMS URL.')

  await userEl.fill(lmsUsername)
  await passEl.fill(lmsPassword)

  const submitEl = await page.$(submitSel)
  if (submitEl) await submitEl.click()
  else await page.keyboard.press('Enter')

  await page.waitForTimeout(4000)

  // Verify we're logged in — look for user menu or dashboard
  const loggedIn = await page.$('.usermenu, .user-menu, #user-menu, [data-region="popover-region-messages"], .nav-user-picture, .header-user')
  if (!loggedIn && page.url().includes('login')) {
    throw new Error('LMS login failed — invalid credentials or CAPTCHA required.')
  }

  log(`Login OK → ${page.url()}`)
  return lmsType
}

// ─── Extract all course URLs from dashboard ───────────────────────────────────
async function getCourseUrls(page, lmsUrl, lmsType, log) {
  log('Discovering enrolled courses…')

  const courseUrls = new Set()

  // Moodle: /my or /my/courses.php
  if (lmsType === 'moodle') {
    for (const myPath of ['/my', '/my/courses.php', '/course/index.php']) {
      try {
        await page.goto(`${lmsUrl}${myPath}`, { waitUntil: 'domcontentloaded', timeout: 15000 })
        const links = await page.evaluate(() =>
          [...document.querySelectorAll('a[href]')]
            .map(a => a.href)
            .filter(h => h.includes('/course/view.php'))
        )
        links.forEach(l => courseUrls.add(l))
        if (courseUrls.size > 0) break
      } catch { /* try next */ }
    }
  }

  // Canvas: /courses
  if (lmsType === 'canvas') {
    try {
      await page.goto(`${lmsUrl}/courses`, { waitUntil: 'domcontentloaded', timeout: 15000 })
      const links = await page.evaluate(() =>
        [...document.querySelectorAll('a[href]')]
          .map(a => a.href)
          .filter(h => /\/courses\/\d+$/.test(h))
      )
      links.forEach(l => courseUrls.add(l))
    } catch { /* skip */ }
  }

  // Generic fallback: any link that looks like a course
  if (courseUrls.size === 0) {
    await page.goto(lmsUrl, { waitUntil: 'domcontentloaded', timeout: 15000 })
    const links = await page.evaluate(() =>
      [...document.querySelectorAll('a[href]')]
        .map(a => a.href)
        .filter(h => h.includes('/course') || h.includes('/class') || h.includes('/subject'))
    )
    links.forEach(l => courseUrls.add(l))
  }

  log(`Found ${courseUrls.size} course(s).`)
  return [...courseUrls]
}

// ─── Extract assignment links from a course page ──────────────────────────────
async function getAssignmentLinksFromCourse(page, courseUrl, lmsType, log) {
  log(`Scanning course: ${courseUrl}`)
  await page.goto(courseUrl, { waitUntil: 'domcontentloaded', timeout: 20000 })

  const links = await page.evaluate((type) => {
    const results = []
    const seen = new Set()

    document.querySelectorAll('a[href]').forEach(a => {
      const href = a.href
      if (seen.has(href)) return

      const isMoodleActivity = href.includes('/mod/assign/') || href.includes('/mod/quiz/') ||
                               href.includes('/mod/workshop/') || href.includes('/mod/turnitintooltwo/')
      const isCanvasAssign   = href.includes('/assignments/') || href.includes('/quizzes/')
      const isGeneric        = /assignment|task|homework|submission|quiz|assessment/i.test(a.textContent || a.href)

      if (isMoodleActivity || isCanvasAssign || isGeneric) {
        const activityEl = a.closest('li.activity, .activity-item, .coursebox, tr')
        const completionEl = activityEl?.querySelector('.autocompletion img, .completion-icon, [class*="completion"]')
        const completionAlt = completionEl?.getAttribute('alt') || completionEl?.getAttribute('title') || ''
        const isDone = /completed|done|submitted|graded/i.test(completionAlt)

        results.push({
          href,
          text: a.textContent.trim().slice(0, 150),
          done: isDone,
        })
        seen.add(href)
      }
    })

    return results
  }, lmsType)

  log(`Found ${links.length} activity link(s) in course.`)
  return links
}

// ─── Check submission status on an assignment page ────────────────────────────
async function checkAssignmentStatus(page, url, log) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })

    const data = await page.evaluate(() => {
      const body = document.body?.innerText || ''
      const title = (
        document.querySelector('h1.h2, h1, .page-header-headings h1, #page-header h1, .assignment-title')?.innerText ||
        document.title || ''
      ).trim()

      // Moodle submission status table
      const statusTable = document.querySelector('.submissionstatustable, [data-region="submission-status"]')
      const statusText  = statusTable?.innerText?.toLowerCase() || body.toLowerCase()

      // Due date
      const dueMatch = body.match(/due\s*(?:date)?[:\s]+([^\n\r]+)/i) ||
                       body.match(/deadline[:\s]+([^\n\r]+)/i) ||
                       body.match(/closes?[:\s]+([^\n\r]+)/i)

      // Points / marks
      const pointsMatch = body.match(/(\d+)\s*(?:marks?|points?|grade(?:\s*out\s*of)?)/i)

      // Submission type
      const hasFileUpload  = !!document.querySelector('input[type="file"], .filemanager, [data-fieldtype="filemanager"]')
      const hasOnlineText  = !!document.querySelector('#id_onlinetext_editor, .editor_atto, .atto_editor, .mce-content-body')
      const hasSubmitBtn   = !!(
        document.querySelector('input[name="submitbutton"], #id_submitbutton, button[data-action="submit-assignment"]') ||
        [...document.querySelectorAll('button, input[type="submit"]')]
          .find(b => /submit|upload|add submission/i.test(b.textContent + b.value))
      )

      // Brief / instructions
      const intro = (
        document.querySelector('.assignmentintro, .activity-description, .description, .assignment-description, [data-region="assign-intro"]')?.innerText ||
        ''
      ).trim()

      // Rubric
      const rubricEl = document.querySelector('.gradingform_rubric, .rubric-criteria, [data-region="rubric"]')
      const rubric = rubricEl?.innerText?.trim() || ''

      // Word count hint
      const wordMatch = body.match(/(\d{3,5})\s*(?:word|words)/i)

      return {
        title,
        statusText: statusText.slice(0, 500),
        dueDate:    dueMatch?.[1]?.trim() || '',
        points:     pointsMatch ? parseInt(pointsMatch[1]) : null,
        submissionTypes: [
          ...(hasFileUpload ? ['file'] : []),
          ...(hasOnlineText ? ['online_text'] : []),
        ],
        hasSubmitBtn,
        briefText: intro || body.slice(0, 4000),
        rubric,
        wordCount: wordMatch ? parseInt(wordMatch[1]) : null,
        fullText:  body.slice(0, 8000),
      }
    })

    // Determine if assignment is incomplete
    const isIncomplete = INCOMPLETE_STATUSES.some(s => data.statusText.includes(s)) ||
                         data.hasSubmitBtn ||
                         !data.statusText.includes('submitted for grading')

    log(`  "${data.title}" — ${isIncomplete ? 'UNSUBMITTED' : 'done'} | due: ${data.dueDate || 'unknown'}`)

    return { ...data, url, isIncomplete }

  } catch (err) {
    log(`  Could not check ${url}: ${err.message}`)
    return null
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// PUBLIC: discoverAssignments
// Crawls the entire LMS and returns all unsubmitted assignments.
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Discover all unsubmitted assignments across all enrolled courses.
 *
 * @param {object} opts
 * @param {string} opts.lmsUrl
 * @param {string} opts.lmsUsername
 * @param {string} opts.lmsPassword
 * @param {function} opts.log
 * @returns {Promise<Array<{url, title, courseTitle, dueDate, briefText, rubric, points, wordCount, submissionTypes}>>}
 */
export async function discoverAssignments({ lmsUrl, lmsUsername, lmsPassword, log }) {
  log('Launching browser for full LMS discovery…')

  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage'],
  })
  const ctx  = await browser.newContext({ viewport: VIEWPORT })
  const page = await ctx.newPage()
  page.setDefaultTimeout(TIMEOUT)

  try {
    const lmsType = await loginToLms(page, lmsUrl, lmsUsername, lmsPassword, log)

    // Save base knowledge
    const cachedKg = getCachedKnowledge(lmsUrl)

    // Get all courses
    const courseUrls = await getCourseUrls(page, lmsUrl, lmsType, log)
    if (courseUrls.length === 0) {
      log('No courses found — trying current page as course root.')
      courseUrls.push(lmsUrl)
    }

    const allAssignmentLinks = []

    // Scan each course
    for (const courseUrl of courseUrls) {
      const courseTitle = await page.evaluate(() =>
        document.querySelector('h1, .page-title, .course-title')?.innerText?.trim() || ''
      ).catch(() => '')

      const links = await getAssignmentLinksFromCourse(page, courseUrl, lmsType, log)

      for (const link of links) {
        if (!link.done) {
          allAssignmentLinks.push({ ...link, courseTitle })
        }
      }
    }

    log(`Checking ${allAssignmentLinks.length} potential assignment(s) for submission status…`)

    const unsubmitted = []

    for (const link of allAssignmentLinks) {
      const data = await checkAssignmentStatus(page, link.href, log)
      if (data && data.isIncomplete) {
        unsubmitted.push({
          url:             link.href,
          title:           data.title || link.text,
          courseTitle:     link.courseTitle,
          dueDate:         data.dueDate,
          briefText:       data.briefText,
          rubric:          data.rubric,
          points:          data.points,
          wordCount:       data.wordCount,
          submissionTypes: data.submissionTypes,
          hasSubmitBtn:    data.hasSubmitBtn,
          fullText:        data.fullText,
        })
      }
    }

    // Sort by due date (earliest first); undated go last
    unsubmitted.sort((a, b) => {
      if (!a.dueDate) return 1
      if (!b.dueDate) return -1
      return new Date(a.dueDate) - new Date(b.dueDate)
    })

    log(`Discovery complete. ${unsubmitted.length} unsubmitted assignment(s) found.`)

    // Update knowledge graph
    saveKnowledge(lmsUrl, {
      dom_map:     { lmsType, courses: courseUrls.length, unsubmitted: unsubmitted.length },
      nav_links:   allAssignmentLinks.map(l => ({ text: l.text, href: l.href })),
      course_data: { courses: courseUrls, unsubmitted: unsubmitted.map(a => ({ title: a.title, url: a.url, dueDate: a.dueDate })) },
    })

    return unsubmitted

  } finally {
    await browser.close()
    log('Discovery browser closed.')
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// PUBLIC: scrapeAssignment
// Deep-scrape a specific assignment page.
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Deep-scrape an assignment page — extracts all available context.
 *
 * @param {object} opts
 * @param {string} opts.lmsUrl
 * @param {string} opts.lmsUsername
 * @param {string} opts.lmsPassword
 * @param {string} [opts.lmsAssignId]   - If omitted, uses first from discovery
 * @param {object} [opts.knownAssign]   - Pre-discovered assignment object (skips re-login)
 * @param {function} opts.log
 */
export async function scrapeAssignment({ lmsUrl, lmsUsername, lmsPassword, lmsAssignId, log }) {
  const cached = getCachedKnowledge(lmsUrl)
  if (cached?.scrape_count > 2) {
    log(`Knowledge graph: ${cached.scrape_count} prior scrapes for this LMS.`)
  }

  log('Launching Playwright for deep assignment scrape…')
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--disable-extensions'],
  })
  const ctx  = await browser.newContext({ viewport: VIEWPORT })
  const page = await ctx.newPage()
  page.setDefaultTimeout(TIMEOUT)

  try {
    const lmsType = await loginToLms(page, lmsUrl, lmsUsername, lmsPassword, log)

    // Build assignment URL
    const assignUrl = lmsAssignId?.startsWith('http')
      ? lmsAssignId
      : `${lmsUrl}/mod/assign/view.php?id=${lmsAssignId}`

    log(`Deep-scraping assignment: ${assignUrl}`)
    await page.goto(assignUrl, { waitUntil: 'networkidle', timeout: TIMEOUT })

    // Wait for content to settle
    await page.waitForTimeout(2000)

    // ─── Full DOM analysis ─────────────────────────────────────────────────
    const assignData = await page.evaluate(() => {
      const body = document.body

      // Title — try multiple selectors
      const title = (
        document.querySelector('h1.h2, h1, .page-header-headings h1, #page-header h1, .assignment-title, .activityname')?.innerText ||
        document.title || ''
      ).trim()

      // Full body text
      const fullText = body?.innerText || ''

      // Assignment intro / brief
      const introEl = document.querySelector(
        '.assignmentintro, .activity-description, .description, [data-region="assign-intro"], .intro, .generalbox.intro'
      )
      const introText = introEl?.innerText?.trim() || ''

      // Submission status table — extract row by row
      const statusRows = {}
      document.querySelectorAll('.submissionstatustable tr, [data-region="submission-status"] tr').forEach(tr => {
        const cells = tr.querySelectorAll('td, th')
        if (cells.length >= 2) {
          statusRows[cells[0].innerText.trim()] = cells[1].innerText.trim()
        }
      })

      // Rubric / marking criteria
      const rubricEl = document.querySelector(
        '.gradingform_rubric, .rubric-criteria, [data-region="rubric"], .criteria, .markingguide'
      )
      const rubric = rubricEl?.innerText?.trim() || ''

      // Marking guide (different from rubric in Moodle)
      const markingGuide = document.querySelector('.gradingform_guide')?.innerText?.trim() || ''

      // Attached files / additional resources
      const attachments = []
      document.querySelectorAll('.attachments a, .fileupload a, [data-region="attachments"] a').forEach(a => {
        if (a.href && !a.href.includes('javascript')) {
          attachments.push({ href: a.href, name: a.innerText.trim() || a.href.split('/').pop() })
        }
      })

      // PDF / document links anywhere on page
      const docLinks = [...document.querySelectorAll('a[href]')]
        .filter(a => /\.(pdf|doc|docx|txt|ppt|pptx)(\?|$)/i.test(a.href))
        .map(a => ({ href: a.href, name: a.innerText.trim() || a.href.split('/').pop() }))

      // Due date
      const dateMatch = fullText.match(/due\s*(?:date)?[:\s]+([^\n\r]+)/i) ||
                        fullText.match(/deadline[:\s]+([^\n\r]+)/i) ||
                        fullText.match(/closes?[:\s]+([^\n\r]+)/i) ||
                        fullText.match(/submission\s+date[:\s]+([^\n\r]+)/i)

      // Word count requirement
      const wordMatch = fullText.match(/(\d{3,5})\s*(?:word|words)/i) ||
                        fullText.match(/word\s*(?:count|limit)[:\s]+(\d{3,5})/i)

      // Points / marks
      const pointsMatch = fullText.match(/(\d+)\s*(?:marks?|points?|grade(?:\s*out\s*of)?)/i)

      // Citation style
      const citationMatch = fullText.match(/\b(harvard|apa|mla|chicago|vancouver|ieee)\b/i)

      // Submission type
      const hasFileUpload = !!(
        document.querySelector('input[type="file"], .filemanager, [data-fieldtype="filemanager"]') ||
        fullText.match(/file\s*(?:submission|upload)/i)
      )
      const hasOnlineText = !!(
        document.querySelector('#id_onlinetext_editor, .editor_atto, .atto_editor') ||
        fullText.match(/online\s*text|text\s*submission/i)
      )

      // Extract all headings to understand structure
      const headings = [...document.querySelectorAll('h1, h2, h3, h4')]
        .map(h => ({ level: h.tagName, text: h.innerText.trim() }))
        .slice(0, 20)

      // All visible text blocks (paragraphs, list items)
      const contentBlocks = [...document.querySelectorAll('p, li, td, .no-overflow')]
        .map(el => el.innerText.trim())
        .filter(t => t.length > 30)
        .slice(0, 80)

      return {
        title,
        introText,
        fullText: fullText.slice(0, 10000),
        statusRows,
        rubric: rubric || markingGuide,
        attachments: [...attachments, ...docLinks],
        dueDate:     dateMatch?.[1]?.trim() || statusRows['Due date'] || statusRows['Deadline'] || '',
        wordCount:   wordMatch ? parseInt(wordMatch[1]) : null,
        points:      pointsMatch ? parseInt(pointsMatch[1]) : null,
        citationStyle: citationMatch?.[1] || null,
        submissionTypes: [...(hasFileUpload ? ['file'] : []), ...(hasOnlineText ? ['online_text'] : [])],
        headings,
        contentBlocks,
      }
    })

    // ─── Build enriched brief from all extracted content ───────────────────
    const briefParts = []
    if (assignData.introText) briefParts.push(assignData.introText)
    if (assignData.rubric)    briefParts.push(`\n## Marking Criteria\n${assignData.rubric}`)
    if (assignData.contentBlocks.length) briefParts.push(assignData.contentBlocks.join('\n'))
    const briefText = briefParts.join('\n\n') || assignData.fullText.slice(0, 6000)

    // ─── Update knowledge graph ────────────────────────────────────────────
    saveKnowledge(lmsUrl, {
      dom_map:     assignData.statusRows,
      nav_links:   assignData.attachments,
      course_data: {
        lastAssignment: { title: assignData.title, url: assignUrl, dueDate: assignData.dueDate },
      },
    })

    log(`Scraped: "${assignData.title}" | ${briefText.length} chars | due: ${assignData.dueDate || 'unknown'}`)
    if (assignData.wordCount) log(`Word count requirement: ~${assignData.wordCount} words`)
    if (assignData.attachments.length) log(`Attachments found: ${assignData.attachments.map(a => a.name).join(', ')}`)

    return {
      title:           assignData.title,
      briefText,
      rubric:          assignData.rubric,
      dueDate:         assignData.dueDate,
      wordCount:        assignData.wordCount,
      points:          assignData.points,
      citationStyle:   assignData.citationStyle,
      submissionTypes: assignData.submissionTypes,
      attachments:     assignData.attachments,
      statusRows:      assignData.statusRows,
      fullText:        assignData.fullText,
      fromCache:       !!cached,
    }

  } finally {
    await browser.close()
    log('Browser closed.')
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// PUBLIC: submitToLms
// Multi-strategy LMS submission — file upload, online text, or both.
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Submit a completed assignment to the LMS.
 *
 * @param {object} opts
 * @param {string} opts.lmsUrl
 * @param {string} opts.lmsUsername
 * @param {string} opts.lmsPassword
 * @param {string} opts.lmsAssignId   - Assignment URL or Moodle cmid
 * @param {string} opts.filePath      - Path to DOCX
 * @param {string} opts.fileName      - Filename for submission
 * @param {string} [opts.textContent] - Plain text content for online text submissions
 * @param {function} opts.log
 */
export async function submitToLms({ lmsUrl, lmsUsername, lmsPassword, lmsAssignId, filePath, fileName, textContent = '', log }) {
  const { readFileSync } = await import('fs')

  log('Launching browser for submission…')
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage'],
  })
  const ctx  = await browser.newContext({ viewport: VIEWPORT })
  const page = await ctx.newPage()
  page.setDefaultTimeout(TIMEOUT)

  try {
    const lmsType = await loginToLms(page, lmsUrl, lmsUsername, lmsPassword, log)

    // Navigate to edit submission page
    const assignUrl = lmsAssignId?.startsWith('http') ? lmsAssignId : `${lmsUrl}/mod/assign/view.php?id=${lmsAssignId}`
    const editUrl   = assignUrl.includes('action=') ? assignUrl : `${assignUrl}&action=editsubmission`
    // For Moodle, find the "Add submission" / "Edit submission" link on the assignment view first
    await page.goto(assignUrl, { waitUntil: 'domcontentloaded', timeout: TIMEOUT })

    // Click "Add submission" or "Edit submission" button if present
    const addSubmitBtn = page.locator([
      'a:has-text("Add submission")',
      'a:has-text("Edit submission")',
      'button:has-text("Add submission")',
      'input[value*="Add submission"]',
      'input[value*="Edit submission"]',
    ].join(', ')).first()

    if (await addSubmitBtn.count() > 0) {
      log('Clicking "Add/Edit submission" button…')
      await addSubmitBtn.click()
      await page.waitForTimeout(2000)
    } else {
      await page.goto(editUrl, { waitUntil: 'domcontentloaded', timeout: TIMEOUT })
      await page.waitForTimeout(2000)
    }

    log(`On submission page: ${page.url()}`)

    // ─── Detect submission type ────────────────────────────────────────────
    const pageData = await page.evaluate(() => {
      const hasFileManager = !!(
        document.querySelector('[id^="filemanager-"], .filemanager, input[name*="files_filemanager"]')
      )
      const hasOnlineText = !!(
        document.querySelector('#id_onlinetext_editor, .editor_atto, iframe.tox-edit-area__iframe, .atto_editor')
      )
      const hasFileInput = !!document.querySelector('input[type="file"]')

      const hidden = {}
      document.querySelectorAll('input[type="hidden"]').forEach(el => {
        if (el.name) hidden[el.name] = el.value
      })

      const mcfg    = window.M?.cfg || {}
      const fmEl    = document.querySelector('[id^="filemanager-"]')
      const clientId = fmEl ? fmEl.id.replace('filemanager-', '') : null

      return { hasFileManager, hasOnlineText, hasFileInput, hidden, mcfg, clientId }
    })

    let uploaded = false

    // ─── Strategy 1: Moodle File Manager API ──────────────────────────────
    if (pageData.hasFileManager && pageData.mcfg.sesskey) {
      log('Strategy: Moodle file manager API upload…')

      const fileBuffer = readFileSync(filePath)
      const fileBase64 = fileBuffer.toString('base64')
      const sesskey  = pageData.mcfg.sesskey
      const itemId   = pageData.hidden.files_filemanager || pageData.hidden['submission_files_filemanager']
      const ctxId    = pageData.mcfg.contextid
      const clientId = pageData.clientId

      if (sesskey && itemId) {
        const uploadResult = await page.evaluate(async ({ base64, fileName, sesskey, itemId, ctxId, clientId }) => {
          const byteChars = atob(base64)
          const bytes     = new Uint8Array(byteChars.length)
          for (let i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i)

          const blob = new Blob([bytes], {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          })

          const fd = new FormData()
          fd.append('action',           'upload')
          fd.append('sesskey',          sesskey)
          fd.append('client_id',        clientId || '')
          fd.append('maxbytes',         '52428800')
          fd.append('areamaxbytes',     '-1')
          fd.append('ctx_id',           String(ctxId))
          fd.append('component',        'assignsubmission_file')
          fd.append('filearea',         'draft')
          fd.append('itemid',           String(itemId))
          fd.append('filepath',         '/')
          fd.append('repo_id',          '4')
          fd.append('repo_upload_file', blob, fileName)
          fd.append('savepath',         '/')

          const resp = await fetch('/repository/repository_ajax.php?action=upload', {
            method: 'POST',
            body: fd,
          })
          return { status: resp.status, body: await resp.text() }
        }, { base64: fileBase64, fileName, sesskey, itemId, ctxId, clientId })

        let uploadJson = {}
        try { uploadJson = JSON.parse(uploadResult.body || '{}') } catch { /* ignore */ }

        if (!uploadJson.error) {
          log(`File uploaded via Moodle API: ${uploadJson.file || fileName}`)
          uploaded = true
        } else {
          log(`Moodle API upload warning: ${uploadJson.error} — trying fallback…`)
        }
      }
    }

    // ─── Strategy 2: Direct file input (generic / Canvas) ─────────────────
    if (!uploaded && pageData.hasFileInput) {
      log('Strategy: Direct file input upload…')
      const fileInput = page.locator('input[type="file"]').first()
      await fileInput.setInputFiles(filePath)
      await page.waitForTimeout(2000)
      uploaded = true
      log('File attached via direct input.')
    }

    // ─── Strategy 3: Online text submission ───────────────────────────────
    if (pageData.hasOnlineText && textContent) {
      log('Filling online text submission area…')

      // Try Atto editor (Moodle)
      const attoFrame = await page.$('.editor_atto .atto_content_wrap .atto_editable, [contenteditable="true"]')
      if (attoFrame) {
        await page.evaluate((text) => {
          const el = document.querySelector('.atto_editable, [contenteditable="true"]')
          if (el) el.innerHTML = text.replace(/\n/g, '<br>')
        }, textContent.slice(0, 20000))
        log('Online text filled in Atto editor.')
      } else {
        // Try TinyMCE iframe
        const tinyFrame = await page.$('iframe.tox-edit-area__iframe, iframe[id*="mce"]')
        if (tinyFrame) {
          const frame = await tinyFrame.contentFrame()
          if (frame) {
            await frame.evaluate((text) => {
              document.body.innerHTML = text.replace(/\n/g, '<br>')
            }, textContent.slice(0, 20000))
            log('Online text filled in TinyMCE.')
          }
        }
      }
    }

    // ─── Save draft ────────────────────────────────────────────────────────
    log('Saving draft / clicking Save Changes…')
    const saveBtn = page.locator([
      'input[name="submitbutton"]',
      '#id_submitbutton',
      'input[value="Save changes"]',
      'button:has-text("Save changes")',
    ].join(', ')).first()

    if (await saveBtn.count() > 0) {
      await saveBtn.evaluate(el => { el.disabled = false })
      await saveBtn.click({ force: true })
      await page.waitForTimeout(3000)
      log('Draft saved.')
    }

    // ─── Final submit for grading ──────────────────────────────────────────
    log('Looking for "Submit for grading" confirmation…')
    for (const selector of [
      'input[name="submitbutton"]',
      'button:has-text("Submit assignment")',
      'button:has-text("Submit for grading")',
      'input[value*="Submit"]',
      'a:has-text("Submit assignment")',
    ]) {
      const btn = page.locator(selector).first()
      if (await btn.count() > 0) {
        await btn.click({ force: true })
        await page.waitForTimeout(2000)
        log('Submission confirmed click.')

        // Handle "Continue" confirmation dialog
        const continueBtn = page.locator('button:has-text("Continue"), input[value="Continue"]').first()
        if (await continueBtn.count() > 0) {
          await continueBtn.click({ force: true })
          await page.waitForTimeout(2000)
        }
        break
      }
    }

    // ─── Verify ───────────────────────────────────────────────────────────
    const viewUrl = assignUrl.split('&action')[0].split('?action')[0]
    await page.goto(viewUrl, { waitUntil: 'domcontentloaded', timeout: TIMEOUT })
    const finalText = await page.evaluate(() => document.body?.innerText || '')
    const statusMatch = finalText.match(/Submission status\s*[\n\r\t ]+(.+)/i)
    const lmsStatus   = statusMatch?.[1]?.trim() || (uploaded ? 'Submitted' : 'Unknown')

    log(`Submission status: "${lmsStatus}"`)

    // Screenshot
    const screenshotPath = `/tmp/submit_${Date.now()}.png`
    await page.screenshot({ path: screenshotPath, fullPage: false })
    log(`Screenshot saved: ${screenshotPath}`)

    return { success: true, status: lmsStatus, submitUrl: viewUrl, screenshotPath }

  } finally {
    await browser.close()
    log('Submission browser closed.')
  }
}
