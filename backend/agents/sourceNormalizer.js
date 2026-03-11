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
export function normalizeSources(papers) {
  const seen = new Set()
  const normalized = []

  for (const raw of papers) {
    try {
      const paper = normalizeSingle(raw)
      const key   = paper.title.toLowerCase().slice(0, 80)
      if (seen.has(key)) continue
      seen.add(key)
      normalized.push(paper)
    } catch { /* skip malformed */ }
  }

  return normalized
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

  // Source type
  let source_type = raw.source_type || 'journal'
  if ((url || '').includes('arxiv')) source_type = 'preprint'

  // APA citation
  const citation_apa = raw.citation_apa || formatApa(authors, year, title, journal, doi)

  return {
    title, authors, year, journal, doi, url, abstract,
    source_type,
    citation_apa,
    citation_count: raw.citation_count || raw['is-referenced-by-count'] || 0,
    access_method: raw.access_method || 'WEB_SOURCE',
    _source_agent: raw._source_agent || 'unknown',
  }
}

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
