/**
 * Citation Verifier Agent
 *
 * Scans the written content for citations and verifies:
 * 1. Bibliographic existence — resolved against CrossRef by DOI, else by title
 * 2. Retraction / withdrawal status (spec §C)
 * 3. Year agreement between the citation and the CrossRef record
 * 4. Year plausibility (1900–current+1)
 * 5. URL liveness, when the work could not be resolved bibliographically
 * 6. In-text citations all have a matching References entry
 *
 * Flags broken and hallucinated citations. Returns the content with a
 * verification note appended.
 */

import axios from 'axios'

/**
 * Verify all citations in content.
 *
 * @param {object} opts
 * @param {string} opts.content        - Full assignment text
 * @param {string} opts.citationStyle  - 'Harvard' | 'APA' | 'MLA' etc.
 * @param {function} opts.log
 * @returns {{ content: string, issues: object[], verified: number, flagged: number }}
 */
export async function verifyCitations({ content, citationStyle, log }) {
  log(`Running citation verification (${citationStyle} style)…`)

  const issues = []
  let verified = 0
  let flagged  = 0

  // ─── Extract references section ──────────────────────────────────
  const refSection = content.match(/##\s*References\s*([\s\S]+)$/i)?.[1] || ''
  const refLines   = refSection.split('\n').filter(l => l.trim().length > 20)

  log(`Found ${refLines.length} reference entries.`)

  let resolved  = 0   // found in CrossRef
  let retracted = 0

  for (const ref of refLines) {
    const result = await verifyReference(ref, citationStyle)
    if (result.verifiedRecord) resolved++
    if (result.issues.some(i => i.includes('RETRACTED'))) retracted++

    if (result.valid) {
      verified++
    } else {
      flagged++
      issues.push({ ref, issues: result.issues })
      log(`⚠ Flagged: ${ref.slice(0, 80)} — ${result.issues.join(', ')}`)
    }
  }

  log(`CrossRef resolved ${resolved}/${refLines.length} reference(s).`)
  if (retracted > 0) log(`RETRACTION WARNING: ${retracted} cited work(s) appear retracted or withdrawn.`)

  // ─── Check in-text citations ──────────────────────────────────────
  const inTextMatches = extractInTextCitations(content, citationStyle)
  log(`Found ${inTextMatches.length} in-text citations.`)

  // Cross-check in-text vs references
  for (const inText of inTextMatches) {
    const hasRef = refLines.some(r =>
      r.toLowerCase().includes(inText.author?.toLowerCase() || '') ||
      r.includes(inText.year || '')
    )
    if (!hasRef && inText.author) {
      issues.push({
        ref:    `In-text: ${inText.raw}`,
        issues: ['No matching entry in References section'],
      })
      flagged++
    }
  }

  log(`Verification complete: ${verified} valid, ${flagged} flagged.`)

  // ─── Append verification note to document ─────────────────────────
  const verNote = flagged > 0
    ? `\n\n---\n*Citation verification: ${verified} verified, ${flagged} flagged for review ` +
      `(${resolved}/${refLines.length} resolved in CrossRef` +
      `${retracted > 0 ? `, ${retracted} RETRACTED` : ''}).*`
    : `\n\n---\n*Citation verification: all ${verified} sources verified ` +
      `(${resolved}/${refLines.length} resolved in CrossRef).*`

  return {
    content:  content + verNote,
    issues,
    verified,
    flagged,
    resolved,
    retracted,
  }
}

/**
 * Verify a single reference line.
 *
 * Syntactic checks alone cannot detect a hallucinated citation — a fabricated
 * reference with a plausible year and a full stop passed the previous version.
 * This resolves the reference against CrossRef (by DOI when present, else by
 * title) and confirms the work actually exists, is not retracted, and that the
 * stated year matches the record.
 */
async function verifyReference(ref, citationStyle) {
  const issues = []

  // ─── Syntactic pre-checks ───────────────────────────────────────
  const yearMatch = ref.match(/\b(19|20)\d{2}\b/)
  let statedYear = null
  if (!yearMatch) {
    issues.push('No valid year found')
  } else {
    statedYear = parseInt(yearMatch[0], 10)
    if (statedYear > new Date().getFullYear() + 1) issues.push('Year in future')
    if (statedYear < 1900) issues.push('Year too old')
  }

  if (!ref.includes('.') && !ref.includes(':')) {
    issues.push('No title delimiter found')
  }

  // ─── Bibliographic existence check ──────────────────────────────
  const doi = extractDoi(ref)
  let record = null

  if (doi) {
    // Preprint registries (arXiv, bioRxiv/medRxiv, SSRN) register DOIs with
    // DataCite, not CrossRef, so a CrossRef miss says nothing about existence.
    // Report the actual objection: spec §B excludes preprints.
    const registry = preprintRegistry(doi)
    if (registry) {
      issues.push(`${registry} preprint — not an eligible peer-reviewed source; cite the published version`)
    } else {
      record = await crossRefByDoi(doi)
      if (!record) issues.push(`DOI does not resolve in CrossRef: ${doi}`)
    }
  } else {
    const title = guessTitle(ref)
    if (title) {
      record = await crossRefByTitle(title)
      if (!record) issues.push('Could not locate this work in CrossRef by title')
    } else {
      issues.push('No DOI and no extractable title — cannot verify existence')
    }
  }

  if (record) {
    // Spec §C: retracted or withdrawn work must not be cited.
    if (isRetracted(record)) {
      issues.push('RETRACTED or withdrawn according to CrossRef')
    }
    // Year agreement. ±1 absorbs the online-first vs issue-year gap (spec §C).
    // Books and chapters are exempt: a DOI minted for a modern reissue reports
    // the reissue year while the scholarly convention is to cite the original
    // (e.g. Cohen 1988, reissued by Routledge 2013). Flagging that is wrong.
    const recordYear = crossRefYear(record)
    const reissuable = /^(book|monograph|reference-book|edited-book|book-chapter|book-section|book-part)$/.test(record.type || '')
    if (statedYear && recordYear && Math.abs(statedYear - recordYear) > 1 && !reissuable) {
      issues.push(`Year mismatch: cited ${statedYear}, CrossRef has ${recordYear}`)
    }
  }

  // ─── URL liveness (only when no DOI was verifiable) ─────────────
  const urlMatch = ref.match(/https?:\/\/[^\s)]+/)
  if (urlMatch && !record) {
    const urlAlive = await checkUrl(urlMatch[0])
    if (!urlAlive) issues.push(`URL not reachable: ${urlMatch[0].slice(0, 60)}`)
  }

  return { valid: issues.length === 0, issues, verifiedRecord: !!record }
}

// ─── CrossRef helpers ─────────────────────────────────────────────

const CROSSREF = 'https://api.crossref.org/works'
const MAILTO   = process.env.CROSSREF_MAILTO || 'support@scholaragent.local'

/** Map a DOI prefix to its preprint registry, or null for regular publishers. */
function preprintRegistry(doi) {
  if (/^10\.48550\//.test(doi)) return 'arXiv'
  if (/^10\.1101\//.test(doi))  return 'bioRxiv/medRxiv'
  if (/^10\.2139\//.test(doi))  return 'SSRN'
  if (/^10\.31234\//.test(doi)) return 'PsyArXiv'
  if (/^10\.20944\//.test(doi)) return 'Preprints.org'
  return null
}

function extractDoi(ref) {
  const m = ref.match(/\b(10\.\d{4,}(?:\.\d+)*\/[^\s)>,;]+)/)
  return m ? m[1].replace(/[.,;]$/, '') : null
}

/** Best-effort title extraction: the segment after "(Year)." up to the next stop. */
function guessTitle(ref) {
  const afterYear = ref.split(/\((?:19|20)\d{2}[a-z]?\)\.?\s*/)[1]
  const candidate = (afterYear || '').split(/\.\s|\?\s|\*/)[0]
  const cleaned   = candidate.replace(/[*_"]/g, '').trim()
  return cleaned.length >= 15 ? cleaned.slice(0, 200) : null
}

async function crossRefByDoi(doi) {
  try {
    const res = await axios.get(`${CROSSREF}/${encodeURIComponent(doi)}`, {
      timeout: 8000,
      params:  { mailto: MAILTO },
      headers: { 'User-Agent': `ScholarAgent (mailto:${MAILTO})` },
    })
    return res.data?.message || null
  } catch { return null }
}

async function crossRefByTitle(title) {
  try {
    const res = await axios.get(CROSSREF, {
      timeout: 8000,
      params:  { 'query.bibliographic': title, rows: 3, select: 'DOI,title,issued,type,update-to,subtype', mailto: MAILTO },
      headers: { 'User-Agent': `ScholarAgent (mailto:${MAILTO})` },
    })
    const items = res.data?.message?.items || []
    const want  = normalizeForMatch(title)
    // Require a close title match — CrossRef always returns *something*.
    return items.find(it => {
      const got = normalizeForMatch((it.title || [])[0] || '')
      return got && (got.includes(want.slice(0, 40)) || want.includes(got.slice(0, 40)))
    }) || null
  } catch { return null }
}

function normalizeForMatch(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim()
}

function isRetracted(record) {
  if (record.type === 'retraction') return true
  if (/retract|withdraw/i.test(record.subtype || '')) return true
  const updates = record['update-to'] || []
  return updates.some(u => /retract|withdraw/i.test(u.type || u.label || ''))
}

function crossRefYear(record) {
  return record.issued?.['date-parts']?.[0]?.[0]
      ?? record['published-print']?.['date-parts']?.[0]?.[0]
      ?? record['published-online']?.['date-parts']?.[0]?.[0]
      ?? null
}

/**
 * Extract in-text citations based on style.
 * Harvard: (Author, Year) or Author (Year)
 * APA: (Author, Year) or Author et al. (Year)
 */
function extractInTextCitations(content, style) {
  const citations = []
  let regex

  if (style === 'Harvard' || style === 'APA') {
    regex = /\(([A-Z][a-z]+(?:\s+et\s+al\.)?),?\s*((?:19|20)\d{2}[a-z]?)\)/g
  } else if (style === 'MLA') {
    regex = /\(([A-Z][a-z]+)\s+(\d+)\)/g
  } else {
    regex = /\(([A-Z][a-z]+)[,\s]+((?:19|20)\d{2})\)/g
  }

  let m
  while ((m = regex.exec(content)) !== null) {
    citations.push({ raw: m[0], author: m[1], year: m[2] })
  }
  return citations
}

/**
 * Check if a URL is reachable (HEAD request, 5s timeout).
 */
async function checkUrl(url) {
  try {
    const res = await axios.head(url, {
      timeout: 5000,
      maxRedirects: 3,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    })
    return res.status < 400
  } catch {
    return false
  }
}
