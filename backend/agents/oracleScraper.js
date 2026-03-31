/**
 * Oracle MyLearn LMS Agent v2
 *
 * Handles:
 *  1. Oracle SPA login — JS-based button discovery + Oracle IDCS SSO flow
 *  2. Learning-path enumeration — discovers all modules, videos, quizzes
 *  3. Video transcript extraction — CC panel, Transcript tab, VTT intercept
 *  4. Assessment metadata extraction — returns questions + options for assessmentAgent
 *
 * Key design decisions:
 *  - Uses page.locator() for text-based selectors (page.$() rejects :has-text())
 *  - JS evaluate() for Shadow DOM piercing (Oracle JET uses web components)
 *  - Network listener captures SSO redirect URL reliably
 *  - Retries with exponential back-off on context-destroyed errors
 */

import { chromium, firefox } from 'playwright'

const VIEWPORT    = { width: 1440, height: 900 }
const SPA_TIMEOUT = 60000
const NAV_TIMEOUT = 45000

// ─── Safe wrappers (handle context-destroyed during SPA navigation) ───────────
async function safeEval(page, fn, fallback = null) {
  for (let i = 0; i < 3; i++) {
    try { return await page.evaluate(fn) } catch { await page.waitForTimeout(1000 * (i + 1)) }
  }
  return fallback
}

async function safeLocator(page, selector, opts = {}) {
  for (let i = 0; i < 3; i++) {
    try {
      const loc = page.locator(selector).first()
      const count = await loc.count()
      if (count > 0) return loc
      return null
    } catch { await page.waitForTimeout(1000 * (i + 1)) }
  }
  return null
}

/** Log URL helper */
function tryGetUrl(page) { try { return page.url() } catch { return '(navigating)' } }

/** Find element by text content using JS (works with Shadow DOM) */
async function findByText(page, tagPattern, textPattern) {
  return page.evaluate(({ tagPattern, textPattern }) => {
    const re = new RegExp(textPattern, 'i')
    const candidates = document.querySelectorAll(tagPattern)
    for (const el of candidates) {
      const txt = el.textContent || el.innerText || el.value || el.getAttribute('aria-label') || ''
      if (re.test(txt.trim())) return { found: true, text: txt.trim().slice(0, 80) }
    }
    return { found: false }
  }, { tagPattern, textPattern })
}

/** Click element by text content using JS (works with Shadow DOM / Oracle JET) */
async function jsClickByText(page, tagPattern, textPattern) {
  return page.evaluate(({ tagPattern, textPattern }) => {
    const re = new RegExp(textPattern, 'i')
    const candidates = document.querySelectorAll(tagPattern)
    for (const el of candidates) {
      const txt = el.textContent || el.innerText || el.value || el.getAttribute('aria-label') || ''
      if (re.test(txt.trim())) {
        el.click()
        return { clicked: true, text: txt.trim().slice(0, 80) }
      }
    }
    return { clicked: false }
  }, { tagPattern, textPattern })
}

// ─── Deep page text (pierces Shadow DOM) ─────────────────────────────────────
async function getDeepPageText(page, maxChars = 500) {
  const raw = await safeEval(page, () => {
    function deepText(root) {
      let t = ''
      if (!root) return t
      if (root.shadowRoot) t += deepText(root.shadowRoot)
      for (const child of root.childNodes || []) {
        if (child.nodeType === 3) t += child.textContent + ' '
        else if (child.nodeType === 1) t += deepText(child)
      }
      return t
    }
    return deepText(document.body).replace(/\s{2,}/g, ' ').trim().slice(0, 5000)
  }, '')
  return (raw || '').slice(0, maxChars)
}

// ─── Wait for a visible input across multiple selectors ──────────────────────
async function waitForInput(page, selectors, maxAttempts = 12, intervalMs = 2500, log = null) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    for (const sel of selectors) {
      try {
        const loc = page.locator(sel).first()
        if (await loc.count() > 0 && await loc.isVisible().catch(() => false)) return loc
      } catch { /* try next */ }
    }
    await page.waitForTimeout(intervalMs)
    if (log) log(`Oracle: waiting for input (${attempt + 1}/${maxAttempts}) — ${tryGetUrl(page)}`)
    if (attempt % 3 === 0) {
      // Log current URL for debugging
      try { void page.url() } catch { /* context destroyed */ }
    }
  }
  return null
}

// ─── Oracle login flow ────────────────────────────────────────────────────────
async function loginOracle(page, username, password, log, context = null) {
  // ── Proven flow (requires Firefox — Chromium gets Akamai 403 on profile.oracle.com) ──
  // 1. Navigate directly to Oracle IDCS sign-in: profile.oracle.com/myprofile/account/secure/update-account.jspx
  //    → redirects to signon.oracle.com/signin (IDCS form)
  // 2. Enter username in #idcs-signin-basic-signin-form-username → click Next
  // 3. Wait for password field (IDCS two-step) → enter password → click Sign In
  // 4. Oracle redirects back to mylearn.oracle.com

  const ORACLE_SIGNIN_URL = `https://profile.oracle.com/myprofile/account/secure/update-account.jspx?nexturl=${encodeURIComponent('https://mylearn.oracle.com/ou/home')}&pid=default`

  log('Oracle: navigating to Oracle IDCS sign-in…')
  try {
    await page.goto(ORACLE_SIGNIN_URL, { waitUntil: 'domcontentloaded', timeout: SPA_TIMEOUT })
  } catch { /* ignore navigation timeout — IDCS may take time */ }

  // Wait for IDCS to load — it redirects through profile.oracle.com → signon.oracle.com
  log('Oracle: waiting for IDCS to load…')
  await page.waitForTimeout(8000)
  log(`Oracle: sign-in page loaded → ${tryGetUrl(page)}`)

  // ── Step 2: Wait for username/email input ──
  const ssoPage = page   // single-page flow (no popup)

  // Oracle IDCS sign-in form: signon.oracle.com/signin
  // Primary selector: #idcs-signin-basic-signin-form-username
  const EMAIL_SELECTORS = [
    '#idcs-signin-basic-signin-form-username', // Oracle IDCS (signon.oracle.com)
    'input[name="j_username"]',                // Oracle ADF / Oracle Platform Security
    '#j_username',
    'input[name="ssousername"]',               // Oracle legacy SSO
    '#ssousername',
    'input[type="email"]',
    'input[name="email"]',
    '#email',
    'input[name="username"]',
    '#username',
    'input[autocomplete="username"]',
    'input[autocomplete="email"]',
    'input[placeholder*="email" i]',
    'input[placeholder*="user" i]',
  ]

  log('Oracle: waiting for SSO email input…')
  let emailLoc = await waitForInput(ssoPage, EMAIL_SELECTORS, 20, 3000, log)

  if (!emailLoc) {
    // Save debug screenshot and page dump
    await ssoPage.screenshot({ path: './uploads/oracle_login_debug.png', fullPage: false }).catch(() => {})
    const pageText = await getDeepPageText(ssoPage, 600)
    const curUrl = tryGetUrl(ssoPage)
    throw new Error(`Oracle login: email input not found after 14 attempts. URL: ${curUrl} | Page text: ${pageText}`)
  }

  log(`Oracle: email input found at ${tryGetUrl(ssoPage)}`)

  // ── Step 3: Enter email ──
  await emailLoc.fill(username).catch(async () => {
    await ssoPage.waitForTimeout(1000)
    await emailLoc.fill(username)
  })
  log('Oracle: email entered')

  // Submit email step — prefer keyboard Enter (works regardless of shadow DOM / JS framework),
  // fall back to JS click on the Next button
  await ssoPage.keyboard.press('Enter')
  log('Oracle: submitted email via Enter')

  // Also try JS click on the Next button as a belt-and-suspenders approach
  await ssoPage.waitForTimeout(500)
  const r1 = await jsClickByText(ssoPage, 'button, input[type="submit"]', '^next$|^continue$')
  if (r1?.clicked) log(`Oracle: also JS-clicked "${r1.text}" for extra certainty`)

  await ssoPage.waitForTimeout(4000)

  // ── Step 4: Wait for password field ──
  const PASS_SELECTORS = [
    '#idcs-signin-basic-signin-form-password',  // Oracle IDCS (signon.oracle.com)
    'input[name="j_password"]',                 // Oracle ADF / Oracle Platform Security
    '#j_password',
    'input[type="password"]',
    'input[name="password"]',
    '#password',
    'input[name="Passwd"]',
    '#Passwd',
    'input[autocomplete="current-password"]',
  ]

  log('Oracle: waiting for password input…')
  let passLoc = await waitForInput(ssoPage, PASS_SELECTORS, 8, 2000, log)

  if (!passLoc) {
    const errText = await safeEval(ssoPage, () => {
      const selectors = ['[class*="error"]', '.alert', '[role="alert"]', '[class*="invalid"]', '#error', '.errortext']
      for (const sel of selectors) {
        const el = document.querySelector(sel)
        if (el?.innerText?.trim().length > 5) return el.innerText.trim()
      }
      return ''
    }, '')
    if (errText) throw new Error(`Oracle login error after email step: ${errText.slice(0, 200)}`)
    throw new Error(`Oracle login: password field not found. URL: ${tryGetUrl(ssoPage)}`)
  }

  await passLoc.fill(password).catch(async () => {
    await ssoPage.waitForTimeout(1000)
    await passLoc.fill(password)
  })
  log('Oracle: password entered')

  // Submit password — prefer keyboard Enter (avoids shadow-DOM and wrong-element issues),
  // then also try clicking the Sign In button specifically (NOT "next" which may still be in DOM)
  await ssoPage.keyboard.press('Enter')
  log('Oracle: submitted password via Enter')

  // Belt-and-suspenders: also JS-click Sign In button (by exact text, excluding "Next")
  await ssoPage.waitForTimeout(500)
  const r2 = await jsClickByText(ssoPage, 'button, input[type="submit"]', '^sign.?in$|^log.?in$')
  if (r2?.clicked) log(`Oracle: also JS-clicked "${r2.text}"`)
  else {
    // Broad fallback — skip "next" to avoid clicking hidden Next button
    const r3 = await jsClickByText(ssoPage, 'button, input[type="submit"]', 'sign.?in|log.?in|submit')
    if (r3?.clicked) log(`Oracle: broad JS-clicked "${r3.text}"`)
  }

  // ── Step 5: Wait for redirect back to mylearn.oracle.com ──
  log('Oracle: waiting for post-login redirect to mylearn.oracle.com…')
  try {
    await ssoPage.waitForURL(
      url => url.hostname.includes('mylearn.oracle.com'),
      { timeout: 90000 }
    )
    log(`Oracle: redirected → ${tryGetUrl(ssoPage)}`)
  } catch {
    await ssoPage.waitForTimeout(5000)
    const curUrl = tryGetUrl(ssoPage)
    log(`Oracle: post-login URL: ${curUrl}`)

    // ── MFA / passcode challenge detection (must check BEFORE generic error) ──
    // Oracle IDCS may require a one-time passcode (OTP) after password entry.
    // "Resend Passcode" is a strong indicator of an MFA screen — not an error.
    const pageBodyText = await safeEval(ssoPage, () => document.body?.innerText || '', '')
    const isMfaScreen = /resend\s*passcode|verification\s*code|one.?time.?password|enter.*code|authenticat/i.test(pageBodyText)

    if (isMfaScreen) {
      await ssoPage.screenshot({ path: './uploads/oracle_mfa_required.png', fullPage: false }).catch(() => {})
      log('Oracle: MFA/OTP challenge detected — screenshot saved to oracle_mfa_required.png')
      // Attempt to read the passcode from environment (set by user if known)
      const mfaCode = process.env.ORACLE_MFA_CODE || ''
      if (mfaCode) {
        log(`Oracle: trying MFA code from ORACLE_MFA_CODE env var…`)
        const mfaInput = await waitForInput(ssoPage, [
          'input[type="tel"]', 'input[type="number"]', 'input[type="text"][maxlength="6"]',
          'input[name*="code" i]', 'input[name*="otp" i]', 'input[placeholder*="code" i]',
        ], 5, 2000, log)
        if (mfaInput) {
          await mfaInput.fill(mfaCode)
          await ssoPage.keyboard.press('Enter')
          await ssoPage.waitForTimeout(5000)
          log(`Oracle: MFA code submitted — checking for redirect…`)
          try {
            await ssoPage.waitForURL(u => u.hostname.includes('mylearn.oracle.com'), { timeout: 30000 })
            log(`Oracle: MFA succeeded → ${tryGetUrl(ssoPage)}`)
            return  // exit the catch block — login is complete
          } catch {
            log('Oracle: MFA redirect did not occur within 30s')
          }
        }
      }
      throw new Error(
        'Oracle account has MFA (Multi-Factor Authentication) enabled. ' +
        'To automate this account: (1) disable MFA in Oracle account settings, OR ' +
        '(2) set ORACLE_MFA_CODE env var with the current OTP before starting the worker. ' +
        'Screenshot saved: oracle_mfa_required.png'
      )
    }

    // Check for genuine credential error messages (exclude MFA-related text)
    const errText = await safeEval(ssoPage, () => {
      const selectors = [
        '[class*="error"]:not([class*="errortext"])', '.alert:not(.alert-info)',
        '[role="alert"]', '#error', '.errortext',
        '.oj-message-body', '.oj-messages-inline-container',
      ]
      for (const sel of selectors) {
        const el = document.querySelector(sel)
        const t = el?.innerText?.trim()
        // Exclude MFA prompts from error detection
        if (t && t.length > 5 && t.length < 300 &&
            !/resend|passcode|verification|one.?time|otp/i.test(t)) return t
      }
      return ''
    }, '')

    if (errText) {
      log(`Oracle: IDCS error detected: ${errText}`)
      await ssoPage.screenshot({ path: './uploads/oracle_login_fail.png', fullPage: false }).catch(() => {})
      throw new Error(`Oracle login failed: ${errText.slice(0, 200)}`)
    }

    if (curUrl.includes('signon.oracle.com') || curUrl.includes('idcs')) {
      // Still on sign-in page — take screenshot and force-navigate to mylearn
      await ssoPage.screenshot({ path: './uploads/oracle_login_stuck.png', fullPage: false }).catch(() => {})
      log('Oracle: login may have succeeded but redirect is slow — navigating to mylearn directly')
      try {
        await ssoPage.goto('https://mylearn.oracle.com/ou/home', { waitUntil: 'domcontentloaded', timeout: 30000 })
        await ssoPage.waitForTimeout(3000)
        log(`Oracle: force-navigated → ${tryGetUrl(ssoPage)}`)
      } catch { /* ignore */ }
    }
  }

  // If login happened in popup, navigate the MAIN page to the authenticated URL
  if (ssoPage !== page) {
    const authenticatedUrl = tryGetUrl(ssoPage)
    log(`Oracle: SSO popup complete (${authenticatedUrl}) — syncing main page`)
    try {
      await page.goto(authenticatedUrl.includes('mylearn.oracle.com') ? authenticatedUrl : 'https://mylearn.oracle.com/ou/home', {
        waitUntil: 'domcontentloaded',
        timeout: SPA_TIMEOUT,
      })
      await page.waitForTimeout(3000)
    } catch { /* ignore */ }
    try { await ssoPage.close() } catch { /* ignore */ }
  }

  await page.waitForTimeout(2000)
  log(`Oracle login complete → ${tryGetUrl(page)}`)
}

// ─── Navigate to learning path and enumerate modules ─────────────────────────
async function enumerateLearningPath(page, pathUrl, log) {
  log(`Oracle: navigating to learning path → ${pathUrl}`)

  try {
    await page.goto(pathUrl, { waitUntil: 'domcontentloaded', timeout: SPA_TIMEOUT })
  } catch { /* ignore SPA navigation timeouts */ }

  // Wait for Oracle JET SPA to render — poll for any substantial content
  for (let i = 0; i < 14; i++) {
    await page.waitForTimeout(3000)
    const hasList = await safeEval(page, () => {
      const bodyText = document.body?.innerText || ''
      return !!(
        document.querySelector('.oj-listview, .oj-collapsible, oj-list-view, oj-collapsible') ||
        document.querySelector('[role="list"], [role="listitem"]') ||
        document.querySelector('[class*="module"], [class*="section"], [class*="course-item"]') ||
        document.querySelector('[class*="learning-path"], [class*="learningpath"]') ||
        document.querySelectorAll('li a[href*="/ou/"]').length > 0 ||
        document.querySelectorAll('a[href*="/ou/learning-path"]').length > 0 ||
        // Learning path usually has substantial text content
        (bodyText.length > 2000 && !bodyText.includes('Please wait') && !bodyText.includes('Loading'))
      )
    }, false)
    if (hasList) break
    log(`Oracle: waiting for learning path render (${i + 1}/14)…`)
  }

  // Save debug screenshot
  await page.screenshot({ path: './uploads/oracle_lp_loaded.png', fullPage: false }).catch(() => {})

  // Extract all course items via JS (pierces shadow DOM with deep traversal)
  const modules = await safeEval(page, () => {
    const items = []
    const seen  = new Set()

    // ── Strategy 1: Named Oracle JET / Oracle MyLearn selectors ──────────────
    const nodeSelectors = [
      'oj-list-item', 'oj-collapsible',             // Oracle JET custom elements
      '.oj-listview-item', '.oj-collapsible-header', // Oracle JET CSS classes
      '[role="listitem"]',
      '.course-item', '[class*="course-item"]',
      '[class*="module-item"]', '[class*="section-item"]',
      '[class*="activity-item"]', '[class*="lesson-item"]',
      'li[class*="course"]', 'li[class*="module"]', 'li[class*="lesson"]',
      '[data-type="module"]', '[data-type="activity"]',
    ]

    let nodes = []
    for (const sel of nodeSelectors) {
      const found = document.querySelectorAll(sel)
      if (found.length >= 3) { nodes = Array.from(found); break }
    }

    // ── Strategy 2: Links pointing to Oracle MyLearn content ────────────────
    if (nodes.length === 0) {
      const links = document.querySelectorAll('a[href*="/ou/"], a[href*="mylearn.oracle.com"]')
      nodes = Array.from(links).map(a => a.closest('li, [class*="item"], [role="listitem"]') || a).filter(Boolean)
    }

    // ── Strategy 3: All li elements inside the main content area ────────────
    if (nodes.length === 0) {
      const container = document.querySelector('main, article, [role="main"], #content, .oj-flex')
      if (container) {
        nodes = Array.from(container.querySelectorAll('li, [class*="item"]')).filter(el => {
          const t = el.innerText?.trim()
          return t && t.length > 5 && t.length < 500
        })
      }
    }

    // ── Strategy 4: All headings/links with Oracle path structure ────────────
    if (nodes.length === 0) {
      const anchors = document.querySelectorAll('a')
      for (const a of anchors) {
        const href = a.href || ''
        const text = a.innerText?.trim()
        if ((href.includes('/ou/') || href.includes('mylearn')) && text && text.length > 3) {
          nodes.push(a)
        }
      }
    }

    for (const node of nodes) {
      const anchor  = node.tagName === 'A' ? node : node.querySelector('a')
      const titleEl = node.querySelector('[class*="title"], h2, h3, h4, strong, .name, span') || anchor || node
      const raw     = (titleEl?.innerText || titleEl?.textContent || node.innerText || node.textContent || '')
      const title   = raw.split('\n')[0]?.trim().replace(/\s{2,}/g,' ').slice(0, 200)
      if (!title || title.length < 3 || seen.has(title)) continue
      seen.add(title)

      const url  = anchor?.href || null
      const text = node.innerText?.toLowerCase() || ''
      const cls  = node.className?.toLowerCase() || ''

      let type = 'content'
      if (/quiz|assess|exam|test/i.test(text + cls))         type = 'quiz'
      else if (/video|play|watch|media/i.test(text + cls))   type = 'video'
      else if (/activity|module|lesson|course/i.test(cls))   type = 'activity'

      const status = /complete|done|finish|check/i.test(text) ? 'completed' : 'pending'
      items.push({ title, url, type, status })
    }
    return items
  }, [])

  log(`Oracle: found ${modules.length} modules in learning path`)

  // If nothing found — grab full page text and dump URL/title for debugging
  if (modules.length === 0) {
    const { pageText, pageTitle, pageUrl } = await safeEval(page, () => ({
      pageText:  document.body?.innerText || '',
      pageTitle: document.title || '',
      pageUrl:   window.location.href,
    }), { pageText: '', pageTitle: '', pageUrl: '' })

    log(`Oracle: 0 modules found on "${pageTitle}" (${pageUrl}) — using full page text (${pageText.split(/\s+/).length} words)`)

    // Return multiple pseudo-modules if the page has enough content
    const text = pageText.trim()
    if (text.length < 200) {
      log('Oracle: page appears empty — may not be logged in or page failed to load')
      return [{ title: 'Learning Path (empty)', type: 'content', text: `URL: ${pageUrl}\n${text}` }]
    }
    return [{ title: 'Learning Path Content', type: 'content', text: text.slice(0, 15000) }]
  }

  return modules
}

// ─── Extract video transcript from Oracle page ───────────────────────────────
async function extractTranscript(page, videoUrl, log) {
  if (videoUrl) {
    try {
      await page.goto(videoUrl, { waitUntil: 'domcontentloaded', timeout: SPA_TIMEOUT })
      await page.waitForTimeout(4000)
    } catch { /* ignore */ }
  }

  // Strategy 1: Transcript tab (click it, wait, read)
  const transcriptTabResult = await jsClickByText(page, '[role="tab"], button, a', 'transcript').catch(() => ({ clicked: false }))
  if (transcriptTabResult.clicked) {
    await page.waitForTimeout(2000)
    const transcriptText = await safeEval(page, () => {
      const panel = document.querySelector(
        '[role="tabpanel"] .transcript, .transcript-content, [class*="transcript"], [aria-label*="transcript" i]'
      )
      return panel?.innerText || ''
    }, '')
    if (transcriptText.length > 50) {
      log(`Oracle: transcript tab → ${transcriptText.split(/\s+/).length} words`)
      return transcriptText
    }
  }

  // Strategy 2: CC button click
  const ccResult = await jsClickByText(page,
    '[aria-label], button',
    'caption|closed.?caption|\\bcc\\b'
  ).catch(() => ({ clicked: false }))
  if (ccResult.clicked) await page.waitForTimeout(1000)

  // Strategy 3: Intercept VTT/SRT responses
  const captionLines = []
  const captionHandler = async (resp) => {
    const url2  = resp.url()
    const ctype = resp.headers()['content-type'] || ''
    if (url2.includes('.vtt') || url2.includes('.srt') || ctype.includes('text/vtt') || ctype.includes('plain')) {
      try {
        const body = await resp.text()
        if (body.includes('-->')) {
          for (const line of body.split('\n')) {
            const t = line.trim()
            if (t && !t.includes('-->') && !/^\d+$/.test(t) && !t.startsWith('WEBVTT') && !/^\d{2}:\d{2}/.test(t)) {
              captionLines.push(t)
            }
          }
        }
      } catch { /* skip */ }
    }
  }
  page.on('response', captionHandler)

  // Try to play video to trigger caption track loading
  await safeEval(page, () => {
    const v = document.querySelector('video')
    if (v) { v.currentTime = 0; v.play().catch(() => {}) }
  })
  await page.waitForTimeout(4000)
  // Seek to end to get all cues
  await safeEval(page, () => {
    const v = document.querySelector('video')
    if (v?.duration) v.currentTime = v.duration
  })
  await page.waitForTimeout(2000)

  page.off('response', captionHandler)

  if (captionLines.length > 10) {
    const transcript = captionLines.join(' ').replace(/\s{2,}/g, ' ').trim()
    log(`Oracle: VTT intercept → ${transcript.split(/\s+/).length} words`)
    return transcript
  }

  // Strategy 4: Caption overlay text from DOM
  const captionOverlay = await safeEval(page, () => {
    const overlays = document.querySelectorAll('[class*="caption"], [class*="subtitle"], [data-type="caption"], .vjs-text-track-display')
    return Array.from(overlays).map(el => el.innerText).filter(t => t.length > 2).join(' ')
  }, '')
  if (captionOverlay.length > 50) {
    log(`Oracle: caption overlay → ${captionOverlay.split(/\s+/).length} words`)
    return captionOverlay
  }

  // Strategy 5: Page text fallback (remove nav chrome)
  const pageText = await safeEval(page, () => {
    for (const sel of ['nav', 'header', 'footer', '.breadcrumb', '.sidebar', '[class*="nav"]']) {
      document.querySelectorAll(sel).forEach(el => { try { el.remove() } catch { /**/ } })
    }
    return document.body?.innerText || ''
  }, '')

  if (pageText.length > 100) {
    log(`Oracle: page text fallback → ${pageText.split(/\s+/).length} words`)
    return pageText.slice(0, 15000)
  }

  log('Oracle: no transcript found for this module')
  return ''
}

// ─── Extract quiz questions from Oracle assessment page ───────────────────────
async function extractQuizQuestions(page, quizUrl, log) {
  if (quizUrl) {
    try {
      await page.goto(quizUrl, { waitUntil: 'domcontentloaded', timeout: SPA_TIMEOUT })
    } catch { /* ignore */ }
  }
  await page.waitForTimeout(5000)

  // Check if quiz is in an iframe
  const quizFrame = page.frames().find(f =>
    f.url().includes('quiz') || f.url().includes('assess') || f.url().includes('test')
  )
  const ctx = quizFrame || page

  const questions = await ctx.evaluate(() => {
    const qItems = []

    // Strategy A: Oracle JET question components
    const questionNodes = document.querySelectorAll([
      '[class*="question"]',
      '.quiz-question',
      '[data-type="question"]',
      '[role="group"]:has(input[type="radio"])',
      'li:has(input[type="radio"])',
      'fieldset:has(input[type="radio"])',
      '[class*="item"]:has(input[type="radio"])',
    ].join(', '))

    questionNodes.forEach((node, index) => {
      const questionText = (
        node.querySelector('[class*="question-text"], p, h3, h4, legend, .stem, [class*="prompt"]')?.innerText ||
        node.innerText?.split('\n')?.[0]
      )?.trim() || `Question ${index + 1}`

      const options = []
      node.querySelectorAll('input[type="radio"], input[type="checkbox"]').forEach(input => {
        const labelEl = (
          (input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`)) ||
          input.closest('label') ||
          input.parentElement
        )
        const text = labelEl?.innerText?.trim() || input.value || ''
        if (text && text !== questionText) {
          options.push({ id: input.id || '', text: text.slice(0, 300), value: input.value })
        }
      })

      if (options.length > 0) {
        qItems.push({ index, questionText: questionText.slice(0, 500), options })
      }
    })

    if (qItems.length > 0) return qItems

    // Strategy B: Group by radio name attribute
    const groups = {}
    document.querySelectorAll('input[type="radio"]').forEach(input => {
      const name = input.name || `group_${Object.keys(groups).length}`
      if (!groups[name]) groups[name] = { name, inputs: [] }
      const labelEl = (
        (input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`)) ||
        input.closest('label') ||
        input.parentElement
      )
      const text = labelEl?.innerText?.trim() || input.value || ''
      if (text) groups[name].inputs.push({ id: input.id || '', text: text.slice(0, 300), value: input.value })
    })

    Object.values(groups).forEach((g, i) => {
      if (g.inputs.length > 0) {
        // Try to find question text before the first radio
        const firstInput = document.querySelector(`input[name="${g.name}"]`)
        let qText = `Question ${i + 1}`
        if (firstInput) {
          let prev = firstInput.parentElement
          for (let j = 0; j < 4; j++) {
            const candidate = prev?.querySelector('p, legend, h3, h4, [class*="stem"], [class*="question-text"]')
            if (candidate?.innerText?.trim()) { qText = candidate.innerText.trim().slice(0, 500); break }
            if (prev?.previousElementSibling) prev = prev.previousElementSibling
            else break
          }
        }
        qItems.push({ index: i, questionText: qText, options: g.inputs })
      }
    })

    return qItems
  }).catch(() => [])

  log(`Oracle: extracted ${questions.length} quiz question(s)`)
  return questions
}

// ─── Main session runner ───────────────────────────────────────────────────────
/**
 * Opens Oracle browser, logs in, enumerates learning path,
 * extracts transcripts + quiz questions.
 *
 * @param {object} opts
 * @param {string} opts.lmsUrl
 * @param {string} opts.username
 * @param {string} opts.password
 * @param {string} opts.learningPathUrl
 * @param {function} opts.log
 * @returns {{ browser, page, context, modules, transcript, quizQuestions }}
 */
export async function startOracleSession({ lmsUrl, username, password, learningPathUrl, log }) {
  // Firefox bypasses Akamai bot-detection on profile.oracle.com (different TLS + JS fingerprint)
  // Fall back to Chromium if Firefox unavailable
  let browser, usingFirefox = false
  try {
    browser = await firefox.launch({ headless: true })
    usingFirefox = true
    log('Oracle: using Firefox (Akamai bypass)')
  } catch {
    log('Oracle: Firefox unavailable — falling back to Chromium')
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled'],
    })
  }

  const context = await browser.newContext({
    viewport: VIEWPORT,
    userAgent: usingFirefox
      ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:123.0) Gecko/20100101 Firefox/123.0'
      : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    javaScriptEnabled: true,
  })

  if (!usingFirefox) {
    // Remove webdriver flag for Chromium
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined })
    })
  }

  const page = await context.newPage()

  try {
    await loginOracle(page, username, password, log, context)

    const modules = await enumerateLearningPath(page, learningPathUrl, log)

    // Extract transcripts from video/content modules
    const transcriptParts = []
    for (const mod of modules) {
      if (mod.type === 'video' || mod.type === 'content' || mod.type === 'activity') {
        if (mod.text) {
          // Already has text from enumerate (no-list fallback)
          transcriptParts.push(`## ${mod.title}\n\n${mod.text}`)
          continue
        }
        if (mod.url) {
          const t = await extractTranscript(page, mod.url, log)
          if (t) {
            transcriptParts.push(`## ${mod.title}\n\n${t}`)
            mod.transcript = t
          }
        }
      }
    }

    // Navigate to quiz module
    const quizModule = modules.find(m => m.type === 'quiz') || { url: learningPathUrl }
    const quizQuestions = await extractQuizQuestions(page, quizModule.url || learningPathUrl, log)

    const transcript = transcriptParts.join('\n\n---\n\n')
    log(`Oracle session ready: ${modules.length} modules, ${transcript.split(/\s+/).length} transcript words, ${quizQuestions.length} questions`)

    return { browser, page, context, modules, transcript, quizQuestions }
    // Caller must call browser.close() after consuming the session
  } catch (err) {
    // Save debug screenshot before closing
    await page?.screenshot({ path: './uploads/oracle_error.png', fullPage: false }).catch(() => {})
    await browser?.close().catch(() => {})
    throw err
  }
}

/**
 * Re-extract quiz questions from the currently active page.
 */
export async function extractAssessmentFromPage(page, log) {
  return extractQuizQuestions(page, null, log)
}
