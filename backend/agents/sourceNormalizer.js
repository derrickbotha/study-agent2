/**
 * Source Normalizer
 * Standardizes all papers from different agents into a uniform Paper object.
 * Extracts DOIs, cleans authors, standardises year to int.
 */

const DOI_PATTERN = /\b(10\.\d{4,}(?:\.\d+)*\/\S+)\b/

/**
 * Normalize an array of raw paper objects.
 * @param {object[]} papers
 * @returns {object[]} Normalized papers
 */
export function normalizeSources(papers, { allowPreprints = false } = {}) {
  // Deduplicate by title, preferring the better-attested version.
  const byTitle = new Map()

  for (const raw of papers) {
    try {
      const paper = normalizeSingle(raw)

      // Spec §C: a record with no usable title cannot be cited.
      if (!paper.title || paper.title === 'Untitled') continue

      const key      = normalizeTitleKey(paper.title)
      const existing = byTitle.get(key)
      if (!existing || preferOver(paper, existing)) byTitle.set(key, paper)
    } catch { /* skip malformed */ }
  }

  let out = Array.from(byTitle.values())

  // Spec §B: preprints and repository versions are excluded by default.
  // arXiv/SSRN are used to *discover* a published version, not to cite.
  if (!allowPreprints) out = out.filter(p => p.source_type !== 'preprint')

  return out
}

/** Strip punctuation and collapse whitespace so near-identical titles collide. */
function normalizeTitleKey(title) {
  return title.toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 90)
}

/**
 * Prefer the peer-reviewed version over the preprint, then the record with the
 * richer verified metadata. Previously this only replaced when the incumbent
 * lacked a year, so an arXiv preprint could shadow the published article.
 */
function preferOver(candidate, incumbent) {
  const score = p =>
    (p.source_type === 'preprint' ? 0 : 4) +
    (p.doi        ? 3 : 0) +
    (p.year       ? 2 : 0) +
    (p.authors?.length ? 2 : 0) +
    (p.journal    ? 1 : 0) +
    (p._unverified ? -2 : 0)
  return score(candidate) > score(incumbent)
}

function normalizeSingle(raw) {
  // Title
  let title = (Array.isArray(raw.title) ? raw.title[0] : raw.title) || 'Untitled'
  title = title.trim().replace(/\s+/g, ' ')

  // Authors
  let authors = raw.authors || raw.author || []
  if (typeof authors === 'string') {
    authors = authors.split(/[,;]/).map(a => a.trim()).filter(Boolean)
  }
  authors = authors.map(a => String(a).trim()).filter(Boolean).slice(0, 20)

  // Year
  let year = raw.year
  if (year) { try { year = parseInt(String(year).slice(0, 4)) } catch { year = null } }

  // Journal
  const journal = (raw.journal || raw.source || raw.container_title || '').trim()

  // DOI extraction
  const doi = extractDoi(raw)

  // URL
  let url = raw.url || raw.link
  if (doi && !url) url = `https://doi.org/${doi}`

  // Abstract
  let abstract = (raw.abstract || '').trim().slice(0, 600)
  abstract = abstract.replace(/<[^>]+>/g, '').replace(/&\w+;/g, ' ').trim()

  // Source type — detect repository/preprint hosts from URL, journal or DOI
  let source_type = raw.source_type || 'journal'
  const provenance = `${url || ''} ${journal} ${doi || ''}`
  if (PREPRINT_HOSTS.test(provenance)) source_type = 'preprint'

  // APA citation. Spec §J: do not manufacture a citation for a record whose
  // author and year are unknown — "Unknown Author (n.d.). Source 1." is a
  // fabricated reference. Leave it null and flag the record instead.
  const citable = authors.length > 0 && !!year
  const citation_apa = raw.citation_apa
    || (citable ? formatApa(authors, year, title, journal, doi) : null)

  return {
    title, authors, year, journal, doi, url, abstract,
    source_type,
    citation_apa,
    citation_count: raw.citation_count || raw['is-referenced-by-count'] || 0,
    access_method: raw.access_method || 'WEB_SOURCE',
    // True when core metadata is missing — downstream must not cite these.
    _unverified: raw._unverified === true || !citable,
    _appraisal:  raw._appraisal || null,
    _source_agent: raw._source_agent || 'unknown',
  }
}

const PREPRINT_HOSTS = /arxiv\.org|arxiv|biorxiv|medrxiv|ssrn|preprints?\.org|osf\.io|hal\.science|10\.48550|10\.1101|10\.2139/i

function extractDoi(raw) {
  // Direct field
  let doi = raw.doi
  if (doi) {
    doi = String(doi).trim()
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '')
    const m = doi.match(DOI_PATTERN)
    return m ? m[1] : (doi.startsWith('10.') ? doi : null)
  }

  // From URL
  for (const field of ['url', 'link']) {
    const url = raw[field] || ''
    if (url.includes('doi.org/')) {
      const part = url.split('doi.org/')[1]?.split(/[?#]/)[0]
      if (part && DOI_PATTERN.test(part)) return part
    }
  }

  // Regex in text fields
  for (const field of ['abstract', 'title']) {
    const text = raw[field] || ''
    const m = String(text).match(DOI_PATTERN)
    if (m) return m[1]
  }

  return null
}

function formatApa(authors, year, title, journal, doi) {
  const authorStr = !authors.length ? 'Unknown Author' :
    authors.length === 1 ? authors[0] :
    authors.length <= 6 ? authors.slice(0, -1).join(', ') + `, & ${authors[authors.length - 1]}` :
    authors.slice(0, 6).join(', ') + ', et al.'
  const yr = year ? `(${year})` : '(n.d.)'
  let citation = `${authorStr} ${yr}. ${title}.`
  if (journal) citation += ` *${journal}*.`
  if (doi)     citation += ` https://doi.org/${doi}`
  return citation
}
