/**
 * Context Builder
 * Scores and ranks sources, groups by theme, extracts arguments and
 * contradictions, and compiles the writing context packet for DeepSeek.
 */

/**
 * Build structured writing context from normalised sources + analysis.
 * @param {object[]} sources - Normalised paper objects
 * @param {object} analysis  - Output from analyzeAssignment()
 * @returns {object} Context packet for the writing agent
 */
export function buildContext(sources, analysis, architect = null) {
  if (!sources?.length) return emptyContext(analysis)

  const keywords = (analysis.keywords || []).map(k => k.toLowerCase())
  const subTopics = (analysis.sub_topics || []).map(s => s.toLowerCase())

  // ── Score papers by relevance ────────────────────────────────────────────
  function scorePaper(paper) {
    let score = 0
    const title    = (paper.title || '').toLowerCase()
    const abstract = (paper.abstract || '').toLowerCase()
    const topicLow = (analysis.topic || '').toLowerCase()

    if (title.includes(topicLow.slice(0, 20))) score += 10
    if (paper.doi)                              score += 5
    if (paper.year >= 2020)                     score += 3
    if (paper.source_type === 'journal')        score += 3
    if (paper.citation_count > 10)              score += 2
    for (const kw of keywords.slice(0, 4)) {
      if (abstract.includes(kw)) score += 2
    }
    return score
  }

  const ranked    = [...sources].sort((a, b) => scorePaper(b) - scorePaper(a))
  const keyPapers = ranked.slice(0, 20)

  // ── Theme grouping ────────────────────────────────────────────────────────
  const themes = keywords.filter(kw =>
    sources.some(p => (p.title + ' ' + p.abstract).toLowerCase().includes(kw))
  ).slice(0, 6)

  // ── Extract arguments from abstracts ─────────────────────────────────────
  const arguments_ = keyPapers.slice(0, 10).map(p => {
    const abstract = p.abstract || ''
    const sentences = abstract.replace(/[!?]/g, '.').split('. ')
    const core = sentences.slice(0, 2).join('. ').trim()
    return core ? `${p.title} (${p.year || 'n.d.'}): ${core}` : null
  }).filter(Boolean)

  // ── Disagreements ─────────────────────────────────────────────────────────
  // These come from the Research Architect's evidence synthesis, which reads
  // the literature. The previous implementation bagged words like "effective"
  // vs "risk" in abstracts and cross-produced the titles into strings such as
  // "X (positive findings) vs Y (critical/cautionary findings)". A single paper
  // routinely contains both words, so the pairings were arbitrary and the
  // "contradictions" were not contradictions. Asserting a disagreement that was
  // never established is worse than reporting none, so there is no heuristic
  // fallback: absent real synthesis, this stays empty.
  const contradictions = architect?.evidence_synthesis?.areas_of_disagreement || []

  // ── Extract methodologies ────────────────────────────────────────────────
  const methodKw = [
    'regression', 'meta-analysis', 'systematic review', 'qualitative',
    'quantitative', 'survey', 'case study', 'experiment', 'simulation',
    'machine learning', 'deep learning', 'interview', 'longitudinal',
  ]
  const methodologiesFound = new Set(analysis.methodology_types || [])
  for (const paper of keyPapers) {
    const text = (paper.abstract || '').toLowerCase()
    for (const m of methodKw) {
      if (text.includes(m)) methodologiesFound.add(m.charAt(0).toUpperCase() + m.slice(1))
    }
  }

  // ── Format sources for writing prompt ────────────────────────────────────
  const formattedSources = keyPapers.map(p => {
    const authors = p.authors || []
    const firstAuthor = (authors[0] || 'Unknown').split(',')[0]
    const authorStr = authors.length > 2 ? `${firstAuthor} et al.` :
                      authors.length === 2 ? `${firstAuthor} & ${authors[1].split(',')[0]}` :
                      firstAuthor

    return {
      citation_key:  `${firstAuthor.split(' ').pop()}${p.year || 'nd'}`,
      title:         p.title || 'Untitled',
      authors:       authors,
      year:          p.year || 'n.d.',
      journal:       p.journal || '',
      doi:           p.doi || '',
      abstract:      (p.abstract || '').slice(0, 300),
      // Only fall back to a generated citation when authors and year are known.
      // Otherwise leave it null rather than emit "Unknown Author (n.d.)".
      citation_apa:  p.citation_apa || (p.authors?.length && p.year ? formatApa(p) : null),
      access_method: p.access_method || 'WEB_SOURCE',
      unverified:    p._unverified === true,
      appraisal:     p._appraisal || null,
    }
  })
    // A source that cannot be cited must not reach the writer as if it could.
    .filter(s => s.citation_apa !== null)

  const synthesis = architect?.evidence_synthesis || null

  return {
    themes,
    key_papers:      formattedSources,
    arguments:       arguments_,
    contradictions:  contradictions.slice(0, 6),
    methodologies:   [...methodologiesFound].slice(0, 8),
    formatted_sources: formattedSources,
    source_count:    sources.length,
    topic:           analysis.topic,
    region_focus:    analysis.region_focus || [],
    required_sources: analysis.required_sources || 15,

    // ── Research Architect output (spec §H) ────────────────────────────────
    // Null when the Architect did not run; the writer must then avoid making
    // synthesis claims it cannot support.
    research_question:    architect?.context_interpretation?.primary_research_question || null,
    research_framework:   architect?.search_strategy?.research_framework || null,
    consensus:            synthesis?.overall_consensus || null,
    disagreement_reasons: synthesis?.possible_reasons_for_disagreement || [],
    supported_conclusions: synthesis?.strongest_supported_conclusions || [],
    claims_requiring_caution: synthesis?.claims_requiring_caution || [],
    research_gaps:        synthesis?.research_gaps || [],
    implications:         synthesis?.implications_for_the_current_work || null,
    quality_control:      architect?.quality_control || null,
    synthesis_available:  !!synthesis,
  }
}

function emptyContext(analysis) {
  return {
    themes: analysis.sub_topics || [analysis.topic || ''],
    key_papers: [], arguments: [], contradictions: [],
    methodologies: analysis.methodology_types || [],
    formatted_sources: [], source_count: 0,
    topic: analysis.topic || '', region_focus: analysis.region_focus || [],
    required_sources: analysis.required_sources || 15,
    research_question: null, research_framework: null,
    consensus: null, disagreement_reasons: [], supported_conclusions: [],
    claims_requiring_caution: [], research_gaps: [], implications: null,
    quality_control: null, synthesis_available: false,
  }
}

function formatApa(p) {
  const authors = p.authors || []
  const authorStr = authors.length === 0 ? 'Unknown Author' :
    authors.length === 1 ? authors[0] :
    authors.length <= 6 ? authors.slice(0, -1).join(', ') + `, & ${authors[authors.length - 1]}` :
    authors.slice(0, 6).join(', ') + ', et al.'
  const yr = p.year ? `(${p.year})` : '(n.d.)'
  let citation = `${authorStr} ${yr}. ${p.title}.`
  if (p.journal) citation += ` *${p.journal}*.`
  if (p.doi)     citation += ` https://doi.org/${p.doi}`
  return citation
}
