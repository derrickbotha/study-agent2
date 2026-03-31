/**
 * Course Reader Agent
 *
 * Deep-reads ALL materials from an LMS course:
 *   - Moodle pages (HTML → markdown)
 *   - PDF / DOCX file resources (text extraction)
 *   - Assignment briefs (all weeks, including past ones)
 *   - Audio / video detection (URLs noted, optionally transcribed)
 *   - External URLs noted
 *
 * Returns structured markdown context ready for the writing agent.
 */

import { chromium }            from 'playwright'
import { htmlToMarkdown, detectMediaUrls } from './htmlToMarkdown.js'
import axios                   from 'axios'
import { createRequire }       from 'module'

// pdf-parse v2 is CJS — use createRequire; named export is PDFParse (class-based API)
const require      = createRequire(import.meta.url)
const { PDFParse } = require('pdf-parse')

const TIMEOUT   = 30000
const VIEWPORT  = { width: 1440, height: 900 }
const MAX_PAGES = 40   // safety cap on number of resources to read

// ─── Login (shared with lmsScraper pattern) ──────────────────────────────────
async function login(page, lmsUrl, username, password, log) {
  await page.goto(`${lmsUrl}/login/index.php`, { waitUntil: 'domcontentloaded', timeout: 20000 })
  const userEl = await page.$('#username, input[name="username"]')
  const passEl = await page.$('#password, input[name="password"]')
  if (!userEl || !passEl) throw new Error('Login form not found.')
  await userEl.fill(username)
  await passEl.fill(password)
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {}),
    page.click('#loginbtn, button[type="submit"], input[type="submit"]').catch(() => page.keyboard.press('Enter')),
  ])
  await page.waitForTimeout(2000)
  if (page.url().includes('/login')) throw new Error('Login failed.')
  log('Course reader logged in.')
}

// ─── Extract enrolled course IDs via AJAX ────────────────────────────────────
async function getEnrolledCourses(page, lmsUrl, log) {
  await page.goto(`${lmsUrl}/my`, { waitUntil: 'domcontentloaded', timeout: 15000 })
  const sesskey = await page.evaluate(() => window.M?.cfg?.sesskey || '')
  if (sesskey) {
    const courses = await page.evaluate(async (sk) => {
      const r = await fetch(`/lib/ajax/service.php?sesskey=${sk}&info=core_course_get_enrolled_courses_by_timeline_classification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([{ index: 0, methodname: 'core_course_get_enrolled_courses_by_timeline_classification', args: { offset: 0, limit: 50, classification: 'all', sort: 'shortname' } }]),
      })
      const j = await r.json()
      return j?.[0]?.data?.courses || []
    }, sesskey)
    if (courses.length > 0) {
      log(`Found ${courses.length} enrolled course(s) via AJAX.`)
      return courses.map(c => ({ id: c.id, name: c.fullname || c.shortname, url: `${lmsUrl}/course/view.php?id=${c.id}` }))
    }
  }
  // DOM fallback
  const links = await page.evaluate(() =>
    [...document.querySelectorAll('a[href]')]
      .map(a => ({ href: a.href, text: a.innerText.trim() }))
      .filter(l => l.href.includes('/course/view.php') && /[?&]id=\d+/.test(l.href))
  )
  return links.map(l => {
    const id = new URL(l.href).searchParams.get('id')
    return { id: parseInt(id), name: l.text, url: `${lmsUrl}/course/view.php?id=${id}` }
  })
}

// ─── Get all activity links from a course ────────────────────────────────────
async function getCourseActivities(page, courseUrl, log) {
  await page.goto(courseUrl, { waitUntil: 'domcontentloaded', timeout: 20000 })
  // Wait for dynamic content
  await page.waitForTimeout(2000)

  const activities = await page.evaluate(() => {
    const items = []
    document.querySelectorAll('a[href]').forEach(a => {
      const href = a.href
      const text = a.innerText.trim() || a.title || ''
      if (!href || !text) return
      // Detect type from URL pattern
      let type = null
      if (href.includes('/mod/assign/'))     type = 'assignment'
      else if (href.includes('/mod/resource/')) type = 'resource'
      else if (href.includes('/mod/page/'))    type = 'page'
      else if (href.includes('/mod/url/'))     type = 'url'
      else if (href.includes('/mod/forum/'))   type = 'forum'
      else if (href.includes('/mod/quiz/'))    type = 'quiz'
      else if (href.includes('/mod/label/'))   type = 'label'
      if (type) items.push({ type, href, text: text.slice(0, 200) })
    })
    // Deduplicate by href
    const seen = new Set()
    return items.filter(i => { if (seen.has(i.href)) return false; seen.add(i.href); return true })
  })

  log(`Course activities: ${activities.length} items (${activities.filter(a => a.type === 'assignment').length} assignments, ${activities.filter(a => a.type === 'resource').length} resources, ${activities.filter(a => a.type === 'page').length} pages)`)
  return activities
}

// ─── Read a Moodle page resource ─────────────────────────────────────────────
async function readMoodlePage(page, url, label, log) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
    const { html, pageUrl } = await page.evaluate(() => ({
      html:    document.querySelector('.generalbox, #region-main, main, .course-content')?.innerHTML || document.body.innerHTML,
      pageUrl: window.location.href,
    }))
    const mediaUrls = detectMediaUrls(html)
    const md = htmlToMarkdown(html, pageUrl)
    return { type: 'page', label, url, content: md, mediaUrls }
  } catch (err) {
    log(`Could not read page "${label}": ${err.message}`)
    return null
  }
}

// ─── Read a Moodle assignment brief ──────────────────────────────────────────
async function readAssignmentBrief(page, url, log) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForTimeout(1500)

    const data = await page.evaluate(() => {
      const title = document.querySelector('h1.h2, h1, .page-header-headings h1, .activityname')?.innerText?.trim() || document.title
      const introEl = document.querySelector('.assignmentintro, .activity-description, [data-region="assign-intro"], .generalbox.intro')
      const rubricEl = document.querySelector('.gradingform_rubric, .gradingform_guide, .rubric-criteria, [data-region="rubric"]')
      const statusRows = {}
      document.querySelectorAll('.submissionstatustable tr').forEach(tr => {
        const cells = tr.querySelectorAll('td, th')
        if (cells.length >= 2) statusRows[cells[0].innerText.trim()] = cells[1].innerText.trim()
      })
      // Attachments
      const attachments = [...document.querySelectorAll('.attachments a, [data-region="attachments"] a, .fileupload a')]
        .map(a => ({ href: a.href, name: a.innerText.trim() || a.href.split('/').pop() }))
        .filter(a => a.href && !a.href.includes('javascript'))
      // All PDF/DOC links on page
      const docLinks = [...document.querySelectorAll('a[href]')]
        .filter(a => /\.(pdf|doc|docx|txt|ppt|pptx)(\?|$)/i.test(a.href))
        .map(a => ({ href: a.href, name: a.innerText.trim() || a.href.split('/').pop() }))
      const wordMatch = document.body.innerText.match(/(\d{3,5})\s*(?:word|words)/i)
      const dueMatch  = document.body.innerText.match(/due\s*(?:date)?[:\s]+([^\n\r]+)/i)
      const html      = document.querySelector('.assignmentintro, .activity-description, [data-region="assign-intro"], .generalbox, #region-main')?.innerHTML || ''
      return { title, html, rubric: rubricEl?.innerText?.trim() || '', statusRows, attachments: [...attachments, ...docLinks], wordCount: wordMatch ? parseInt(wordMatch[1]) : null, dueDate: dueMatch?.[1]?.trim() || '' }
    })

    const brief    = htmlToMarkdown(data.html, url)
    const mediaUrls = detectMediaUrls(data.html)
    return {
      type: 'assignment', label: data.title, url,
      brief, rubric: data.rubric, statusRows: data.statusRows,
      wordCount: data.wordCount, dueDate: data.dueDate,
      attachments: data.attachments, mediaUrls,
    }
  } catch (err) {
    log(`Could not read assignment "${url}": ${err.message}`)
    return null
  }
}

// ─── Download and extract PDF text ───────────────────────────────────────────
async function readPdf(url, label, lmsCookies, log) {
  try {
    // Download PDF with browser cookies (authenticated)
    const resp = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 30000,
      headers: {
        Cookie: lmsCookies,
        'User-Agent': 'Mozilla/5.0 (compatible; ScholarAgent)',
      },
      maxContentLength: 20 * 1024 * 1024, // 20MB cap
    })

    const contentType = resp.headers['content-type'] || ''

    // Handle DOCX — extract text via simple XML parsing
    if (contentType.includes('wordprocessingml') || contentType.includes('msword') || /\.docx?$/i.test(url)) {
      try {
        const { default: AdmZip } = await import('adm-zip').catch(() => ({ default: null }))
        if (AdmZip) {
          const zip   = new AdmZip(Buffer.from(resp.data))
          const entry = zip.getEntry('word/document.xml')
          if (entry) {
            const xml  = entry.getData().toString('utf8')
            const text = xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
            log(`Read DOCX "${label}": ${text.split(/\s+/).length} words`)
            return { type: 'pdf', label, url, content: text.slice(0, 20000) }
          }
        }
      } catch { /* skip */ }
      log(`"${label}" is a DOCX but could not extract text`)
      return null
    }

    if (!contentType.includes('pdf')) {
      log(`"${label}" is not a PDF (${contentType}), skipping text extraction`)
      return null
    }

    // Extract text using pdf-parse v2 class API
    const parser = new PDFParse({ data: Buffer.from(resp.data) })
    const data   = await parser.getText()
    await parser.destroy()

    const text = data.text?.trim() || ''
    if (text.length < 50) return null

    // Convert to markdown (it's already plain text, just clean it up)
    const md = text
      .replace(/\f/g, '\n\n---\n\n')   // page breaks → horizontal rules
      .replace(/\n{4,}/g, '\n\n')
      .trim()

    log(`Read PDF "${label}": ${md.split(/\s+/).length} words`)
    return { type: 'pdf', label, url, content: md }
  } catch (err) {
    log(`Could not read PDF "${label}": ${err.message}`)
    return null
  }
}

// ─── Get browser cookies as a string ─────────────────────────────────────────
async function getCookies(page, lmsUrl) {
  const cookies = await page.context().cookies(lmsUrl)
  return cookies.map(c => `${c.name}=${c.value}`).join('; ')
}

// ═══════════════════════════════════════════════════════════════════════════════
// PUBLIC: readCourseContext
//
// Deep-reads all materials from the student's enrolled courses.
// Returns a structured markdown context string for the writing agent.
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * @param {object} opts
 * @param {string} opts.lmsUrl
 * @param {string} opts.lmsUsername
 * @param {string} opts.lmsPassword
 * @param {string} [opts.targetAssignUrl]  - The specific assignment being written
 * @param {function} opts.log
 * @returns {Promise<{
 *   targetAssignment: object|null,
 *   courseMarkdown: string,
 *   allMaterials: array,
 *   mediaUrls: array
 * }>}
 */
export async function readCourseContext({ lmsUrl, lmsUsername, lmsPassword, targetAssignUrl, log }) {
  log('Launching browser for deep course read…')
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage'],
  })
  const ctx  = await browser.newContext({ viewport: VIEWPORT })
  const page = await ctx.newPage()
  page.setDefaultTimeout(TIMEOUT)

  // Handle file download events — don't navigate away
  page.on('download', download => download.cancel())

  try {
    await login(page, lmsUrl, lmsUsername, lmsPassword, log)

    const courses = await getEnrolledCourses(page, lmsUrl, log)
    if (courses.length === 0) {
      log('No enrolled courses found.')
      return { targetAssignment: null, courseMarkdown: '', allMaterials: [], mediaUrls: [] }
    }

    const allMaterials  = []
    const allMediaUrls  = []
    let   targetAssignment = null
    let   readCount     = 0

    for (const course of courses) {
      log(`Reading course: ${course.name}`)
      const activities = await getCourseActivities(page, course.url, log)
      const cookies    = await getCookies(page, lmsUrl)

      for (const act of activities) {
        if (readCount >= MAX_PAGES) { log(`Reached MAX_PAGES (${MAX_PAGES}) limit.`); break }

        if (act.type === 'assignment') {
          const brief = await readAssignmentBrief(page, act.href, log)
          if (!brief) continue
          if (act.href === targetAssignUrl || brief.url === targetAssignUrl) {
            targetAssignment = brief
            log(`TARGET assignment found: "${brief.label}"`)
          }
          allMaterials.push({ ...brief, courseId: course.id, courseName: course.name })
          allMediaUrls.push(...(brief.mediaUrls || []))

          // Read attached PDFs for this assignment
          for (const att of (brief.attachments || [])) {
            if (/\.(pdf|doc|docx)(\?|$)/i.test(att.href)) {
              const pdfContent = await readPdf(att.href, att.name, cookies, log)
              if (pdfContent) allMaterials.push({ ...pdfContent, courseId: course.id, courseName: course.name, parentAssignment: brief.label })
            }
          }
          readCount++

        } else if (act.type === 'page') {
          const pageContent = await readMoodlePage(page, act.href, act.text, log)
          if (!pageContent) continue
          allMaterials.push({ ...pageContent, courseId: course.id, courseName: course.name })
          allMediaUrls.push(...(pageContent.mediaUrls || []))
          readCount++

        } else if (act.type === 'resource') {
          // Try to read as a page first; if it triggers a download, try PDF extraction
          try {
            // Check if it's a PDF via a HEAD request (without navigating)
            const headResp = await axios.head(act.href, {
              timeout: 10000,
              headers: { Cookie: await getCookies(page, lmsUrl) },
              maxRedirects: 5,
            }).catch(() => null)
            const ct = headResp?.headers?.['content-type'] || ''
            if (ct.includes('pdf')) {
              const pdfContent = await readPdf(act.href, act.text, await getCookies(page, lmsUrl), log)
              if (pdfContent) allMaterials.push({ ...pdfContent, courseId: course.id, courseName: course.name })
              readCount++
            } else if (ct.includes('html') || !ct) {
              const pageContent = await readMoodlePage(page, act.href, act.text, log)
              if (pageContent) {
                allMaterials.push({ ...pageContent, courseId: course.id, courseName: course.name })
                allMediaUrls.push(...(pageContent.mediaUrls || []))
                readCount++
              }
            }
          } catch { /* skip */ }
        }
      }
      if (readCount >= MAX_PAGES) break
    }

    log(`Course read complete. ${allMaterials.length} materials, ${allMediaUrls.length} media URLs.`)

    // ─── Build structured markdown context ───────────────────────────────
    const sections = []

    if (targetAssignment) {
      sections.push(`# TARGET ASSIGNMENT: ${targetAssignment.label}`)
      if (targetAssignment.dueDate) sections.push(`**Due:** ${targetAssignment.dueDate}`)
      if (targetAssignment.wordCount) sections.push(`**Word count requirement:** ${targetAssignment.wordCount} words`)
      sections.push('\n## Assignment Brief\n' + targetAssignment.brief)
      if (targetAssignment.rubric) sections.push('\n## Marking Guide / Rubric\n' + targetAssignment.rubric)
    }

    // Other assignments (context about what students have already done)
    const otherAssignments = allMaterials.filter(m => m.type === 'assignment' && m.url !== targetAssignUrl)
    if (otherAssignments.length > 0) {
      sections.push('\n---\n# PREVIOUS / OTHER ASSIGNMENTS IN COURSE\n')
      for (const a of otherAssignments) {
        sections.push(`## ${a.label}`)
        if (a.dueDate) sections.push(`*Due: ${a.dueDate}*`)
        if (a.brief) sections.push(a.brief.slice(0, 2000))
      }
    }

    // Course pages (lecture notes, readings)
    const pages = allMaterials.filter(m => m.type === 'page')
    if (pages.length > 0) {
      sections.push('\n---\n# COURSE MATERIALS / LECTURE NOTES\n')
      for (const p of pages) {
        sections.push(`## ${p.label}`)
        sections.push(p.content.slice(0, 3000))
      }
    }

    // PDFs
    const pdfs = allMaterials.filter(m => m.type === 'pdf')
    if (pdfs.length > 0) {
      sections.push('\n---\n# READING MATERIALS (PDFs)\n')
      for (const p of pdfs) {
        sections.push(`## ${p.label}`)
        sections.push(p.content.slice(0, 4000))
      }
    }

    // Media / audio / video
    if (allMediaUrls.length > 0) {
      sections.push('\n---\n# AUDIO / VIDEO CONTENT (URLs for transcription)\n')
      for (const m of allMediaUrls) {
        sections.push(`- **[${m.type}]** ${m.url}`)
      }
    }

    const courseMarkdown = sections.join('\n\n')
    log(`Course context built: ${courseMarkdown.split(/\s+/).length} words`)

    return { targetAssignment, courseMarkdown, allMaterials, mediaUrls: allMediaUrls }

  } finally {
    await browser.close()
    log('Course reader browser closed.')
  }
}
