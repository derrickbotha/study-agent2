/**
 * Query Expansion Engine
 * Generates multiple search query variations to maximise research coverage.
 * Produces keyword, OA, boolean, and subject-specific query sets.
 */

/**
 * Expand a single topic into multiple targeted search queries.
 * @param {object} analysis - Output from analyzeAssignment()
 * @returns {object} { keywordQueries, oaQueries, booleanQueries, allQueries }
 */
export function expandQueries(analysis) {
  const {
    topic, keywords = [], region_focus = [], methodology_types = [],
    sub_topics = [], time_range = '2018-2024', journal_domains = [],
  } = analysis

  const startYear = time_range.split('-')[0] || '2018'

  // ── Keyword queries ──────────────────────────────────────────────────────
  const keywordQueries = [topic]

  // Pair keywords
  for (let i = 0; i < Math.min(keywords.length, 6); i += 2) {
    keywordQueries.push(keywords.slice(i, i + 2).join(' '))
  }

  // Sub-topic queries
  keywordQueries.push(...sub_topics.slice(0, 3))

  // Region-scoped queries
  for (const region of region_focus.slice(0, 2)) {
    if (region.toLowerCase() !== 'global') {
      keywordQueries.push(`${topic} ${region}`)
    }
  }

  // Methodology-scoped queries
  for (const method of methodology_types.slice(0, 2)) {
    keywordQueries.push(`${topic} ${method}`)
  }

  // ── OA-optimised queries ─────────────────────────────────────────────────
  // No `site:arxiv.org`: spec §B excludes preprints, and actively seeking them
  // produced records the normaliser then had to discard. Repository search is
  // the Architect's job (to locate the *published* version), not this one's.
  const oaQueries = [
    `${topic} systematic review`,
    `${topic} peer reviewed journal article`,
    `${topic} open access ${startYear}`,
    ...keywords.slice(0, 3).map(k => `${k} peer reviewed research ${startYear}`),
  ]

  // ── Boolean queries (Scopus format) ─────────────────────────────────────
  const kwOr = keywords.slice(0, 5).map(k => `"${k}"`).join(' OR ')
  const booleanQueries = [
    `TITLE-ABS-KEY(${kwOr}) AND PUBYEAR > ${startYear}`,
    `TITLE-ABS-KEY("${topic}") AND DOCTYPE(ar)`,
  ]
  if (region_focus[0]?.toLowerCase() !== 'global') {
    booleanQueries.push(`TITLE-ABS-KEY(${kwOr}) AND AFFILCOUNTRY("${region_focus[0]}")`)
  }

  // Deduplicate
  const allQueries = [...new Set([...keywordQueries, ...oaQueries])]

  return { keywordQueries, oaQueries, booleanQueries, allQueries }
}
