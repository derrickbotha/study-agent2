/**
 * HTML → clean Markdown converter
 *
 * Uses @mozilla/readability to extract article content, then
 * turndown to convert to markdown. Also strips Moodle UI noise.
 */

import TurndownService from 'turndown'
import { JSDOM }       from 'jsdom'
import { Readability } from '@mozilla/readability'

const td = new TurndownService({
  headingStyle:  'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
})

// Don't convert image tags to markdown — they clutter academic text
td.remove(['img', 'script', 'style', 'nav', 'header', 'footer',
           'iframe', 'noscript', 'button', 'form', '.skiplinks',
           '.navbar', '.breadcrumb', '[role="navigation"]'])

// Patterns that indicate LMS UI noise (not content)
const UI_NOISE = [
  /🎧\s*Click play/i,
  /click here to listen/i,
  /listen to the podcast/i,
  /play podcast/i,
  /Your submission/i,
  /Add submission/i,
  /Edit submission/i,
  /Submission status/i,
  /Grading status/i,
  /No submission/i,
  /Last modified/i,
  /File submissions/i,
  /Online text submissions/i,
  /Notification settings/i,
  /^You are logged in as/im,
  /^Dashboard\s*›/im,
  /Skip to main content/i,
]

/**
 * Convert raw HTML string to clean markdown.
 * @param {string} html   Raw HTML
 * @param {string} [url]  Base URL for resolving relative links
 * @returns {string}      Clean markdown text
 */
export function htmlToMarkdown(html, url = '') {
  try {
    const dom     = new JSDOM(html, { url: url || 'https://example.com' })
    const reader  = new Readability(dom.window.document, { charThreshold: 50 })
    const article = reader.parse()

    // If Readability extracted a clean article body, convert that
    const bodyHtml = article?.content || html
    let md = td.turndown(bodyHtml)

    // Strip LMS UI noise lines
    md = md.split('\n').filter(line => {
      return !UI_NOISE.some(re => re.test(line.trim()))
    }).join('\n')

    // Collapse excessive blank lines
    md = md.replace(/\n{3,}/g, '\n\n').trim()

    return md
  } catch {
    // Fallback: strip all HTML tags and return plain text
    return html
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim()
  }
}

/**
 * Extract clean plain text from HTML (for brief/context fields).
 * @param {string} html
 * @returns {string}
 */
export function htmlToText(html) {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Detect audio/video URLs in HTML or markdown.
 * Returns list of {type, url, label} objects.
 */
export function detectMediaUrls(html) {
  const media = []
  const src = html || ''

  // YouTube
  for (const m of src.matchAll(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/g)) {
    media.push({ type: 'youtube', url: `https://www.youtube.com/watch?v=${m[1]}`, id: m[1] })
  }
  // Direct audio/video files
  for (const m of src.matchAll(/https?:\/\/[^\s"'<>]+\.(?:mp3|mp4|wav|ogg|m4a|webm|aac)(?:\?[^\s"'<>]*)?/gi)) {
    media.push({ type: 'audio', url: m[0] })
  }
  // Soundcloud, Spotify, other podcast embeds
  for (const m of src.matchAll(/https?:\/\/(?:soundcloud\.com|open\.spotify\.com|anchor\.fm|podcasts\.apple\.com)[^\s"'<>]*/gi)) {
    media.push({ type: 'podcast', url: m[0] })
  }
  // Moodle media player — pluginfile.php
  for (const m of src.matchAll(/https?:\/\/[^\s"'<>]+pluginfile\.php[^\s"'<>]+\.(?:mp3|mp4|wav|ogg|m4a|webm)/gi)) {
    media.push({ type: 'audio', url: m[0] })
  }

  // Deduplicate
  const seen = new Set()
  return media.filter(m => {
    if (seen.has(m.url)) return false
    seen.add(m.url)
    return true
  })
}
