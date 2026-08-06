/**
 * Web Researcher Agent v2
 *
 * Multi-source parallel academic research:
 * 1. Perplexity Sonar Pro   — primary AI-powered search
 * 2. CrossRef               — DOI metadata, journal articles
 * 3. arXiv                  — preprints (STEM/CS)
 * 4. DOAJ                   — open access journals
 *
 * All sources run concurrently via Promise.allSettled().
 * Sources are normalised to a standard Paper object.
 */

import axios from 'axios'
import * as cheerio from 'cheerio'

const PERPLEXITY_API  = 'https://api.perplexity.ai/chat/completions'
const CROSSREF_API    = 'https://api.crossref.org/works'
const ARXIV_API       = 'https://export.arxiv.org/api/query'
const DOAJ_API        = 'https://doaj.org/api/v4/search/articles'

// ─── Depth config by academic level ──────────────────────────────────────────
const DEPTH_CONFIG = {
  'High School':        { sourceCount: 5,  perplexity_count: 5 },
  'Undergraduate 1-2':  { sourceCount: 10, perplexity_count: 8 },
  'Undergraduate 3-4':  { sourceCount: 15, perplexity_count: 10 },
  'Graduate':           { sourceCount: 25, perplexity_count: 15 },
  'PhD':                { sourceCount: 40, perplexity_count: 20 },
}

// ─── Perplexity search ────────────────────────────────────────────────────────
async function searchPerplexity({ topic, subject, academicLevel, citationStyle, sourceCount, log }) {
  if (!process.env.PERPLEXITY_API_KEY) {
    log('PERPLEXITY_API_KEY not set — skipping Perplexity search.')
    return { markdown: '', sources: [] }
  }

  const config = DEPTH_CONFIG[academicLevel] || DEPTH_CONFIG['Undergraduate 3-4']
  const count  = Math.max(sourceCount, config.perplexity_count)

  const systemPrompt = `You are an expert academic research assistant specialising in ${subject}.
Find high-quality, peer-reviewed academic sources. Return results in structured markdown with ${citationStyle} citations.
Prioritise journals, conference papers, and reputable textbooks published after 2015.`

  const userPrompt = `Find ${count} high-quality academic sources for this ${academicLevel}-level ${subject} assignment:

TOPIC: ${topic}

For each source provide:
1. Brief summary (2-3 sentences) of key argument/findings
2. How it relates to the topic
3. Full ${citationStyle} citation

End with a complete References section.`

  const response = await axios.post(
    PERPLEXITY_API,
    {
      // The llama-3.1-sonar-* family was retired. Valid models are
      // sonar | sonar-pro | sonar-deep-research | sonar-reasoning-pro.
      // sonar-deep-research runs for minutes and would blow the timeout below.
      model: process.env.PERPLEXITY_MODEL || 'sonar-pro',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: userPrompt },
      ],
      max_tokens:  6000,
      temperature: 0.2,
      // Restrict retrieval to scholarly sources rather than merely asking for
      // them in prose. (This endpoint supports search_mode; /v1/agent does not.)
      search_mode: 'academic',
      web_search_options: { search_context_size: 'medium' },
    },
    {
      headers: {
        'Authorization': `Bearer ${process.env.PERPLEXITY_API_KEY}`,
        'Content-Type':  'application/json',
      },
      timeout: 60000,
    }
  )

  const content = response.data.choices?.[0]?.message?.content || ''

  // Prefer search_results (title, url, date, snippet) over the bare `citations`
  // URL array. Emitting placeholder titles like "Source 3" with no author and
  // no year produced fabricated bibliography entries ("Unknown Author (n.d.)"),
  // so records without a real title are no longer synthesised at all.
  const searchResults = response.data.search_results || []
  const citations     = response.data.citations || []

  const sources = searchResults
    .filter(r => r?.title && r.title.trim().length > 3)
    .map(r => ({
      title:         r.title.trim(),
      authors:       [],                       // unknown — never invent
      year:          parseYear(r.date) ?? parseYear(r.last_updated),
      journal:       '',
      doi:           null,
      url:           r.url || '',
      abstract:      (r.snippet || '').slice(0, 600),
      source_type:   'web',
      access_method: 'WEB_SOURCE',
      // No citation_apa: metadata is incomplete, so let the normaliser decide
      // rather than emitting a citation string that looks authoritative.
      citation_apa:  null,
      _unverified:   true,
      _source_agent: 'perplexity',
    }))

  if (searchResults.length === 0 && citations.length > 0) {
    log(`Perplexity returned ${citations.length} bare citation URL(s) and no search_results — ` +
        `skipping (insufficient metadata to cite).`)
  }

  log(`Perplexity: ${sources.length} source(s) with usable metadata.`)
  return { markdown: content, sources }
}

/** Pull a 4-digit year out of an ISO or MM/DD/YYYY date string. */
function parseYear(date) {
  if (!date) return null
  const m = String(date).match(/\b(19|20)\d{2}\b/)
  return m ? parseInt(m[0], 10) : null
}

// ─── CrossRef search ──────────────────────────────────────────────────────────
async function searchCrossRef(queries, log) {
  const papers = []
  for (const query of queries.slice(0, 3)) {
    try {
      const resp = await axios.get(CROSSREF_API, {
        params: {
          query,
          rows:   10,
          select: 'DOI,title,author,published-print,published-online,issued,container-title,abstract,URL,is-referenced-by-count',
          filter: 'type:journal-article',
          sort:   'relevance',
          mailto: 'agent@scholarassistant.ai',
        },
        timeout: 20000,
      })

      const items = resp.data?.message?.items || []
      for (const item of items) {
        const authors = (item.author || []).map(a => {
          const family = a.family || ''
          const given  = a.given  || ''
          return family ? (given ? `${family}, ${given[0]}.` : family) : ''
        }).filter(Boolean)

        const yearData = item['published-print'] || item['published-online'] || item['issued'] || {}
        const year     = yearData['date-parts']?.[0]?.[0] || null

        papers.push({
          title:         (item.title || ['Untitled'])[0],
          authors,
          year,
          journal:       (item['container-title'] || [''])[0],
          doi:           item.DOI || null,
          url:           item.URL || null,
          abstract:      (item.abstract || '').replace(/<[^>]+>/g, '').slice(0, 500),
          source_type:   'journal',
          access_method: 'OPEN_ACCESS',
          citation_count: item['is-referenced-by-count'] || 0,
          _source_agent: 'crossref',
        })
      }
    } catch (err) {
      log(`CrossRef search warning (${query.slice(0, 30)}): ${err.message}`)
    }
    await new Promise(r => setTimeout(r, 300)) // polite delay
  }
  return papers
}

// ─── arXiv search ─────────────────────────────────────────────────────────────
async function searchArxiv(queries, log) {
  const papers = []
  for (const query of queries.slice(0, 2)) {
    try {
      const resp = await axios.get(ARXIV_API, {
        params: {
          search_query: `all:${query}`,
          max_results:  6,
          sortBy:       'relevance',
          sortOrder:    'descending',
        },
        timeout: 20000,
      })

      // Parse Atom XML
      const $ = cheerio.load(resp.data, { xmlMode: true })
      $('entry').each((_, el) => {
        const title    = $('title', el).first().text().trim().replace(/\s+/g, ' ')
        const abstract = $('summary', el).first().text().trim().slice(0, 400)
        const id       = $('id', el).first().text().trim()
        const year     = parseInt($('published', el).first().text().trim().slice(0, 4)) || null

        const authors = []
        $('author name', el).each((_, a) => {
          const name = $(a).text().trim()
          const parts = name.split(' ')
          if (parts.length > 1) authors.push(`${parts[parts.length - 1]}, ${parts[0][0]}.`)
          else if (name) authors.push(name)
        })

        // Check for DOI link
        let doi = null
        $('link', el).each((_, l) => {
          const href = $(l).attr('href') || ''
          if (href.includes('doi.org/')) doi = href.split('doi.org/')[1]
        })

        if (title) papers.push({
          title, authors, year, abstract, doi, url: id,
          journal:       'arXiv Preprint',
          source_type:   'preprint',
          access_method: 'OPEN_ACCESS',
          _source_agent: 'arxiv',
        })
      })
    } catch (err) {
      log(`arXiv search warning (${query.slice(0, 30)}): ${err.message}`)
    }
  }
  return papers
}

// ─── DOAJ search ──────────────────────────────────────────────────────────────
async function searchDOAJ(queries, log) {
  const papers = []
  for (const query of queries.slice(0, 2)) {
    try {
      // DOAJ v4: query goes in the URL path, not as a param
      const resp = await axios.get(`${DOAJ_API}/${encodeURIComponent(query)}`, {
        params: { pageSize: 6 },
        timeout: 20000,
      })

      const results = resp.data?.results || []
      for (const r of results) {
        const bib = r.bibjson || {}
        const authors = (bib.author || []).map(a => a.name).filter(Boolean)

        let doi = null
        for (const ident of (bib.identifier || [])) {
          if (ident.type === 'doi') doi = ident.id
        }
        let url = null
        for (const lnk of (bib.link || [])) {
          if (lnk.type === 'fulltext') url = lnk.url
        }

        // Try bib.year first, then parse from DOI path (e.g. doi contains volume/year info),
        // then fall back to created_date field
        let year = bib.year ? parseInt(bib.year) : null
        if (!year) {
          // Some DOAJ records have year in 'created_date' field of parent object
          const created = r.created_date || r.last_updated || ''
          const yearMatch = created.match(/^(\d{4})/)
          if (yearMatch) year = parseInt(yearMatch[1])
        }
        if (!year && doi) {
          // Try to extract year from ISSN-based DOI patterns (less reliable but better than nothing)
          const doiYearMatch = doi.match(/\.(20\d{2}|19\d{2})\./)
          if (doiYearMatch) year = parseInt(doiYearMatch[1])
        }
        papers.push({
          title:         bib.title || 'Untitled',
          authors,
          year,
          journal:       bib.journal?.title || '',
          doi,
          url,
          abstract:      (bib.abstract || '').slice(0, 400),
          source_type:   'journal',
          access_method: 'OPEN_ACCESS',
          _source_agent: 'doaj',
        })
      }
    } catch (err) {
      log(`DOAJ search warning (${query.slice(0, 30)}): ${err.message}`)
    }
  }
  return papers
}

// ─── APA citation formatter ───────────────────────────────────────────────────
function formatApa(paper) {
  const authors = paper.authors || []
  const authorStr = !authors.length ? 'Unknown Author' :
    authors.length === 1 ? authors[0] :
    authors.length <= 6 ? authors.slice(0, -1).join(', ') + `, & ${authors[authors.length - 1]}` :
    authors.slice(0, 6).join(', ') + ', et al.'
  const yr = paper.year ? `(${paper.year})` : '(n.d.)'
  let citation = `${authorStr} ${yr}. ${paper.title}.`
  if (paper.journal) citation += ` *${paper.journal}*.`
  if (paper.doi)     citation += ` https://doi.org/${paper.doi}`
  return citation
}

// ═══════════════════════════════════════════════════════════════════════════════
// PUBLIC: researchTopic
// Multi-source parallel search with deduplication.
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Run multi-source academic research in parallel.
 *
 * @param {object} opts
 * @param {string} opts.topic
 * @param {string} opts.subject
 * @param {string} opts.academicLevel
 * @param {string} opts.citationStyle
 * @param {number} opts.sourceCount
 * @param {string[]} [opts.expandedQueries]  - From query expander
 * @param {function} opts.log
 * @returns {{ markdown: string, sources: object[], allPapers: object[] }}
 */
export async function researchTopic({ topic, subject, academicLevel, citationStyle = 'Harvard', sourceCount = 10, expandedQueries, log }) {
  log(`Running multi-source research: Perplexity + CrossRef + arXiv + DOAJ`)

  const queries = expandedQueries || [topic, `${subject} ${topic}`, `${topic} research`]

  // Run all sources in parallel
  const [perplexityResult, crossrefPapers, arxivPapers, doajPapers] = await Promise.allSettled([
    searchPerplexity({ topic, subject, academicLevel, citationStyle, sourceCount, log }),
    searchCrossRef(queries, log),
    searchArxiv(queries, log),
    searchDOAJ(queries.slice(0, 2), log),
  ]).then(results => results.map(r => r.status === 'fulfilled' ? r.value : (r.reason && log(`Source error: ${r.reason.message}`), [])))

  // Merge all paper sources
  const perplexity = perplexityResult || { markdown: '', sources: [] }
  const allRaw = [
    ...(perplexity.sources || []),
    ...(crossrefPapers || []),
    ...(arxivPapers || []),
    ...(doajPapers || []),
  ]

  // Add APA citations
  allRaw.forEach(p => { if (!p.citation_apa) p.citation_apa = formatApa(p) })

  // Deduplicate by DOI then by title
  const seen = new Set()
  const allPapers = []
  for (const p of allRaw) {
    const key = p.doi || p.title?.toLowerCase().slice(0, 60)
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    allPapers.push(p)
  }

  log(`Research complete: ${allPapers.length} unique sources (Perplexity: ${perplexity.sources?.length || 0}, CrossRef: ${crossrefPapers?.length || 0}, arXiv: ${arxivPapers?.length || 0}, DOAJ: ${doajPapers?.length || 0})`)

  return {
    markdown:   perplexity.markdown || allPapers.slice(0, 5).map(p => `- ${p.title} (${p.year || 'n.d.'})`).join('\n'),
    sources:    allPapers,
    allPapers,
  }
}

// Keep scrapeUrl export for backward compatibility
export async function scrapeUrl(url) {
  try {
    const response = await axios.get(url, {
      timeout: 10000,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ScholarAgentBot/2.0)' },
    })
    const $ = cheerio.load(response.data)
    $('script, style, nav, footer, header').remove()
    return { success: true, title: $('title').text().trim(), text: $('body').text().replace(/\s+/g, ' ').trim().slice(0, 5000) }
  } catch (err) {
    return { success: false, title: '', text: '', error: err.message }
  }
}
