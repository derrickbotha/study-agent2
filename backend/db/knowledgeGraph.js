/**
 * LMS Knowledge Graph
 *
 * Stores DOM maps and navigation structures for each LMS site.
 * Once a site is scraped and stored, subsequent jobs skip the
 * browser launch and use cached data instead.
 *
 * Key design:
 * - Keyed by SHA-256 of the base URL (host only)
 * - Stores: dom_map (selector→meaning), nav_links, course_data
 * - Invalidated manually or by scrape_count threshold
 */

import { createHash } from 'crypto'
import { getDb } from './database.js'

/**
 * Hash a URL to a stable cache key
 * @param {string} url
 * @returns {string}
 */
function hashUrl(url) {
  try {
    const { protocol, host } = new URL(url)
    return createHash('sha256').update(`${protocol}//${host}`).digest('hex')
  } catch {
    return createHash('sha256').update(url).digest('hex')
  }
}

/**
 * Check if we have cached knowledge for a given LMS URL.
 * Returns the cached record or null.
 * @param {string} baseUrl
 * @returns {{ dom_map: object, nav_links: object[], course_data: object } | null}
 */
export function getCachedKnowledge(baseUrl) {
  const db   = getDb()
  const hash = hashUrl(baseUrl)
  const row  = db.prepare('SELECT * FROM lms_knowledge WHERE url_hash = ?').get(hash)
  if (!row) return null

  return {
    id:          row.id,
    base_url:    row.base_url,
    dom_map:     JSON.parse(row.dom_map     || '{}'),
    nav_links:   JSON.parse(row.nav_links   || '[]'),
    course_data: JSON.parse(row.course_data || '{}'),
    last_scraped: row.last_scraped,
    scrape_count: row.scrape_count,
  }
}

/**
 * Save or update LMS knowledge for a base URL.
 * @param {string} baseUrl
 * @param {{ dom_map: object, nav_links: object[], course_data: object }} data
 */
export function saveKnowledge(baseUrl, { dom_map, nav_links, course_data }) {
  const db   = getDb()
  const hash = hashUrl(baseUrl)
  const id   = hash.slice(0, 16)

  const existing = db.prepare('SELECT id, scrape_count FROM lms_knowledge WHERE url_hash = ?').get(hash)

  if (existing) {
    db.prepare(`
      UPDATE lms_knowledge SET
        dom_map      = ?,
        nav_links    = ?,
        course_data  = ?,
        last_scraped = datetime('now'),
        scrape_count = scrape_count + 1
      WHERE url_hash = ?
    `).run(
      JSON.stringify(dom_map),
      JSON.stringify(nav_links),
      JSON.stringify(course_data),
      hash,
    )
  } else {
    db.prepare(`
      INSERT INTO lms_knowledge (id, url_hash, base_url, dom_map, nav_links, course_data)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      id, hash, baseUrl,
      JSON.stringify(dom_map),
      JSON.stringify(nav_links),
      JSON.stringify(course_data),
    )
  }
}

/**
 * Merge new nav_links into an existing knowledge record (incremental update).
 * @param {string} baseUrl
 * @param {object[]} newLinks
 */
export function mergeNavLinks(baseUrl, newLinks) {
  const db      = getDb()
  const hash    = hashUrl(baseUrl)
  const current = getCachedKnowledge(baseUrl)
  if (!current) return saveKnowledge(baseUrl, { dom_map: {}, nav_links: newLinks, course_data: {} })

  const existingUrls = new Set(current.nav_links.map(l => l.href))
  const merged = [...current.nav_links]
  for (const link of newLinks) {
    if (!existingUrls.has(link.href)) merged.push(link)
  }

  db.prepare('UPDATE lms_knowledge SET nav_links = ? WHERE url_hash = ?')
    .run(JSON.stringify(merged), hash)
}

/**
 * List all cached LMS sites.
 */
export function listCachedSites() {
  const db = getDb()
  return db.prepare(
    'SELECT id, base_url, last_scraped, scrape_count FROM lms_knowledge ORDER BY last_scraped DESC'
  ).all()
}
