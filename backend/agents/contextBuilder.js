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
export function buildContext(sources, analysis) {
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

  // ── Detect contradictions ─────────────────────────────────────────────────
  const positiveKw = ['effective', 'improves', 'superior', 'significant', 'positive', 'benefit']
  const negativeKw = ['ineffective', 'bias', 'risk', 'limitation', 'challenge', 'fails', 'problem']

  const posPapers = keyPapers.filter(p =>
    positiveKw.some(w => (p.abstract || '').toLowerCase().includes(w))).map(p => p.title)
  const negPapers = keyPapers.filter(p =>
    negativeKw.some(w => (p.abstract || '').toLowerCase().includes(w))).map(p => p.title)

  const contradictions = []
  for (let i = 0; i < Math.min(2, posPapers.length); i++) {
    for (let j = 0; j < Math.min(2, negPapers.length); j++) {
      if (posPapers[i] !== negPapers[j]) {
        contradictions.push(`${posPapers[i]} (positive findings) vs ${negPapers[j]} (critical/cautionary findings)`)
      }
    }
  }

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
      citation_apa:  p.citation_apa || formatApa(p),
      access_method: p.access_method || 'WEB_SOURCE',
    }
  })

  return {
    themes,
    key_papers:      formattedSources,
    arguments:       arguments_,
    contradictions:  contradictions.slice(0, 4),
    methodologies:   [...methodologiesFound].slice(0, 8),
    formatted_sources: formattedSources,
    source_count:    sources.length,
    topic:           analysis.topic,
    region_focus:    analysis.region_focus || [],
    required_sources: analysis.required_sources || 15,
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
