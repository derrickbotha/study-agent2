/**
 * Scholarly Research Architect
 *
 * PhD-level research agent: interprets the supplied context, formulates a
 * research question under an appropriate framework, runs an iterative
 * multi-pass search, critically appraises each candidate, and returns a
 * verified, synthesised evidence set.
 *
 * Transport: Perplexity Agent API — POST https://api.perplexity.ai/v1/agent
 * (NOT /chat/completions; that endpoint has a different parameter set.)
 *
 * Replaces the analyse → expand → research → normalise → build-context chain
 * for the research phase. Falls back to the legacy multi-source researcher
 * when unavailable, so the pipeline degrades rather than fails.
 *
 * Behaviour is specified by prompts/scholarlyResearchArchitect.js.
 */

import axios from 'axios'
import {
  SCHOLARLY_RESEARCH_ARCHITECT_INSTRUCTIONS,
  ARCHITECT_VERSION,
} from './prompts/scholarlyResearchArchitect.js'

const AGENT_API = 'https://api.perplexity.ai/v1/agent'

// Agent API allows 1–100. 12 gives room for the eight search passes in
// spec §E plus verification round-trips, without unbounded cost.
const DEFAULT_MAX_STEPS = 12

// search_context_size is an enum: low (300 tok) | medium (1000) | high (4000).
// "large" is NOT a valid value — it is rejected by the API.
const DEPTH_BY_LEVEL = {
  'High School':       { sources: 5,  steps: 5,  context: 'low',    results: 15 },
  'Undergraduate 1-2': { sources: 8,  steps: 7,  context: 'low',    results: 25 },
  'Undergraduate 3-4': { sources: 12, steps: 9,  context: 'medium', results: 35 },
  'Undergraduate':     { sources: 12, steps: 9,  context: 'medium', results: 35 },
  'Graduate':          { sources: 16, steps: 12, context: 'high',   results: 50 },
  'Masters':           { sources: 16, steps: 12, context: 'high',   results: 50 },
  'PhD':               { sources: 20, steps: 16, context: 'high',   results: 50 },
  'Professional':      { sources: 12, steps: 9,  context: 'medium', results: 35 },
}

// Spec §M caps. The agent may return fewer when evidence is sparse.
const MIN_SOURCES = 5
const MAX_SOURCES = 20

const NULLABLE_STRING = { type: ['string', 'null'] }
const STRING_ARRAY    = { type: 'array', items: { type: 'string' } }

/** Strict JSON schema — every object closed, every property required. */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    context_interpretation: {
      type: 'object',
      additionalProperties: false,
      properties: {
        discipline:                   { type: 'string' },
        course_or_document_context:   { type: 'string' },
        current_section_or_argument:  { type: 'string' },
        primary_research_question:    { type: 'string' },
        supporting_research_questions: STRING_ARRAY,
        scope:                        { type: 'string' },
        assumptions:                  STRING_ARRAY,
      },
      required: [
        'discipline', 'course_or_document_context', 'current_section_or_argument',
        'primary_research_question', 'supporting_research_questions', 'scope', 'assumptions',
      ],
    },
    search_strategy: {
      type: 'object',
      additionalProperties: false,
      properties: {
        research_framework: { type: 'string' },
        core_concepts:      STRING_ARRAY,
        inclusion_criteria: STRING_ARRAY,
        exclusion_criteria: STRING_ARRAY,
        date_policy:        { type: 'string' },
        search_coverage:    { type: 'string' },
      },
      required: [
        'research_framework', 'core_concepts', 'inclusion_criteria',
        'exclusion_criteria', 'date_policy', 'search_coverage',
      ],
    },
    sources: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          full_citation:           { type: 'string' },
          title:                   { type: 'string' },
          authors:                 STRING_ARRAY,
          year:                    { type: 'integer' },
          journal_or_proceedings:  { type: 'string' },
          volume:                  NULLABLE_STRING,
          issue:                   NULLABLE_STRING,
          pages_or_article_number: NULLABLE_STRING,
          doi:                     NULLABLE_STRING,
          url:                     { type: 'string' },
          publication_type: {
            type: 'string',
            enum: [
              'systematic_review', 'meta_analysis', 'scoping_review',
              'empirical_journal_article', 'theoretical_article',
              'conceptual_article', 'methodological_article',
              'peer_reviewed_conference_paper', 'other_peer_reviewed_article',
            ],
          },
          peer_review_verification: { type: 'string' },
          study_design:             { type: 'string' },
          research_context:         { type: 'string' },
          sample_or_data:           NULLABLE_STRING,
          summary: {
            type: 'string',
            description: 'A substantive two-to-three-sentence summary of the key argument, methodology or findings.',
          },
          relevance_to_topic:                { type: 'string' },
          relevance_to_course_or_document:   { type: 'string' },
          recommended_use: {
            type: 'string',
            enum: [
              'problem_statement', 'concept_definition', 'theoretical_framework',
              'literature_review', 'methodology', 'findings_interpretation',
              'discussion', 'limitations', 'research_gap',
              'policy_or_practice_implications',
            ],
          },
          principal_limitations: STRING_ARRAY,
          evidence_strength:  { type: 'string', enum: ['high', 'moderate', 'low'] },
          contextual_relevance: {
            type: 'string',
            enum: ['direct', 'strongly_transferable', 'partially_transferable', 'indirect_but_conceptually_relevant'],
          },
          seminal_source_justification: NULLABLE_STRING,
        },
        required: [
          'full_citation', 'title', 'authors', 'year', 'journal_or_proceedings',
          'volume', 'issue', 'pages_or_article_number', 'doi', 'url',
          'publication_type', 'peer_review_verification', 'study_design',
          'research_context', 'sample_or_data', 'summary', 'relevance_to_topic',
          'relevance_to_course_or_document', 'recommended_use',
          'principal_limitations', 'evidence_strength', 'contextual_relevance',
          'seminal_source_justification',
        ],
      },
    },
    evidence_synthesis: {
      type: 'object',
      additionalProperties: false,
      properties: {
        overall_consensus:                { type: 'string' },
        areas_of_disagreement:            STRING_ARRAY,
        possible_reasons_for_disagreement: STRING_ARRAY,
        strongest_supported_conclusions:  STRING_ARRAY,
        claims_requiring_caution:         STRING_ARRAY,
        research_gaps:                    STRING_ARRAY,
        implications_for_the_current_work: { type: 'string' },
      },
      required: [
        'overall_consensus', 'areas_of_disagreement', 'possible_reasons_for_disagreement',
        'strongest_supported_conclusions', 'claims_requiring_caution',
        'research_gaps', 'implications_for_the_current_work',
      ],
    },
    quality_control: {
      type: 'object',
      additionalProperties: false,
      properties: {
        all_sources_peer_reviewed:     { type: 'boolean' },
        metadata_verified:             { type: 'boolean' },
        duplicate_versions_removed:    { type: 'boolean' },
        preprints_excluded:            { type: 'boolean' },
        retraction_check_completed:    { type: 'boolean' },
        contradictory_evidence_sought: { type: 'boolean' },
        search_limitations:            STRING_ARRAY,
      },
      required: [
        'all_sources_peer_reviewed', 'metadata_verified', 'duplicate_versions_removed',
        'preprints_excluded', 'retraction_check_completed',
        'contradictory_evidence_sought', 'search_limitations',
      ],
    },
  },
  required: [
    'context_interpretation', 'search_strategy', 'sources',
    'evidence_synthesis', 'quality_control',
  ],
}

/**
 * Run the Scholarly Research Architect.
 *
 * @param {object}   opts
 * @param {string}   opts.researchTopic
 * @param {string}   [opts.researchQuestion]
 * @param {string}   [opts.courseOrModule]
 * @param {string}   [opts.courseMaterial]   - Markdown from courseReader
 * @param {string}   [opts.currentSection]
 * @param {string}   [opts.currentArgument]
 * @param {string}   opts.discipline
 * @param {string}   [opts.geographicalContext]
 * @param {string}   [opts.populationOrUnit]
 * @param {string}   opts.academicLevel
 * @param {string}   [opts.citationStyle]
 * @param {number}   [opts.requiredSourceCount]
 * @param {string[]} [opts.preferredStudyTypes]
 * @param {string[]} [opts.excludedStudyTypes]
 * @param {string[]} [opts.specialRequirements]
 * @param {function} opts.log
 * @returns {Promise<object|null>} Structured research output, or null when unavailable.
 */
export async function runResearchArchitect(opts) {
  const { log } = opts

  if (!process.env.PERPLEXITY_API_KEY) {
    log('PERPLEXITY_API_KEY not set — Scholarly Research Architect unavailable.')
    return null
  }

  const depth = DEPTH_BY_LEVEL[opts.academicLevel] || DEPTH_BY_LEVEL['Undergraduate 3-4']
  const sourceCount = clamp(
    opts.requiredSourceCount || depth.sources,
    MIN_SOURCES,
    MAX_SOURCES,
  )

  // Course material is the single largest input; cap it so the request body
  // stays sane while preserving the opening (where briefs and aims live).
  const courseMaterial = (opts.courseMaterial || '').slice(0, 12_000)

  const researchContext = {
    research_topic:                 opts.researchTopic,
    research_question:              opts.researchQuestion || '',
    course_or_module:               opts.courseOrModule || '',
    course_material:                courseMaterial,
    current_section:                opts.currentSection || 'Literature review',
    current_argument:               opts.currentArgument || '',
    discipline:                     opts.discipline || '',
    geographical_context:           opts.geographicalContext || 'Not specified',
    population_or_unit_of_analysis: opts.populationOrUnit || 'Not specified',
    date_preference:                '2015-present, with earlier seminal exceptions',
    required_source_count:          sourceCount,
    citation_style:                 opts.citationStyle || 'APA 7',
    preferred_study_types:          opts.preferredStudyTypes || [],
    excluded_study_types:           opts.excludedStudyTypes || [],
    special_requirements:           opts.specialRequirements || [],
    academic_level:                 opts.academicLevel,
  }

  const body = {
    model: process.env.PERPLEXITY_AGENT_MODEL || 'openai/gpt-5',
    instructions: SCHOLARLY_RESEARCH_ARCHITECT_INSTRUCTIONS,
    input: JSON.stringify(researchContext, null, 2),
    max_steps: clamp(depth.steps, 1, 100) || DEFAULT_MAX_STEPS,
    max_output_tokens: 9000,
    language_preference: 'en',
    tools: [{
      type: 'web_search',
      max_results: depth.results,
      search_context_size: depth.context,
      // NOTE: deliberately no filters.search_after_date_filter. Spec §D requires
      // seminal pre-2015 work to remain reachable; a hard cutoff would block it.
      // The date preference is enforced in the instructions instead.
      filters: {
        search_domain_filter: ESSAY_MILL_DENYLIST,
      },
    }],
    // The Agent API nests the schema under `json_schema` (OpenAI-style). A flat
    // {type, name, strict, schema} is rejected with
    // `invalid request body: json: unknown field "name"` — verified by probing
    // the live endpoint, as the docs table lists the fields flat.
    response_format: {
      type: 'json_schema',
      json_schema: {
        name:   'phd_academic_research_output',
        strict: true,
        schema: OUTPUT_SCHEMA,
      },
    },
  }

  log(`Scholarly Research Architect v${ARCHITECT_VERSION} — ${opts.academicLevel}: ` +
      `${sourceCount} sources, max_steps=${body.max_steps}, context=${depth.context}`)

  let response
  try {
    response = await axios.post(AGENT_API, body, {
      headers: {
        'Authorization': `Bearer ${process.env.PERPLEXITY_API_KEY}`,
        'Content-Type':  'application/json',
      },
      // Multi-step agentic research is slow by design. This must stay well
      // under the BullMQ lockDuration (600s) or the job is re-queued as stalled.
      timeout: 420_000,
    })
  } catch (err) {
    const detail = err.response?.data ? JSON.stringify(err.response.data).slice(0, 400) : err.message
    log(`Research Architect request failed: ${detail}`)
    return null
  }

  const parsed = extractStructuredOutput(response.data)
  if (!parsed) {
    log('Research Architect returned no parseable structured output.')
    return null
  }

  // Defence in depth: the schema cannot enforce spec §B, so drop anything that
  // slipped through as a preprint or that lacks verifiable identity.
  const eligible = (parsed.sources || []).filter(s => isEligible(s, log))
  const dropped  = (parsed.sources || []).length - eligible.length
  if (dropped > 0) log(`Post-filter removed ${dropped} ineligible source(s).`)

  const qc = parsed.quality_control || {}
  log(`Architect complete: ${eligible.length} eligible sources | ` +
      `framework: ${parsed.search_strategy?.research_framework || 'n/a'} | ` +
      `peer-reviewed: ${qc.all_sources_peer_reviewed} | retraction-checked: ${qc.retraction_check_completed}`)

  const usage = response.data?.usage || {}
  if (usage.cost || usage.num_search_queries) {
    log(`Usage: ${usage.num_search_queries ?? '?'} searches, cost ${JSON.stringify(usage.cost ?? {})}`)
  }

  return {
    ...parsed,
    sources: eligible,
    _meta: {
      architect_version: ARCHITECT_VERSION,
      model:             body.model,
      max_steps:         body.max_steps,
      search_context:    depth.context,
      requested_sources: sourceCount,
      returned_sources:  eligible.length,
      dropped_sources:   dropped,
      usage,
    },
  }
}

/**
 * Convert Architect sources into the normalised Paper shape the rest of the
 * pipeline consumes, so downstream agents need no rewrite.
 */
export function architectSourcesToPapers(sources = []) {
  return sources.map(s => ({
    title:          s.title,
    authors:        s.authors || [],
    year:           s.year ?? null,
    journal:        s.journal_or_proceedings || '',
    doi:            s.doi || null,
    url:            s.url || (s.doi ? `https://doi.org/${s.doi}` : ''),
    abstract:       s.summary || '',
    source_type:    'journal',
    citation_apa:   s.full_citation,
    citation_count: 0,
    access_method:  'ARCHITECT_VERIFIED',
    _source_agent:  'researchArchitect',
    // Appraisal metadata — spec §G. Carried through for the writer.
    _appraisal: {
      publication_type:     s.publication_type,
      study_design:         s.study_design,
      evidence_strength:    s.evidence_strength,
      contextual_relevance: s.contextual_relevance,
      recommended_use:      s.recommended_use,
      limitations:          s.principal_limitations || [],
      relevance_to_topic:   s.relevance_to_topic,
      relevance_to_course:  s.relevance_to_course_or_document,
      seminal_justification: s.seminal_source_justification,
      peer_review_verification: s.peer_review_verification,
    },
  }))
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Domain denylist. Allowlist and denylist cannot be mixed in one request, and
// an allowlist caps recall at 20 publishers — too narrow for cross-disciplinary
// work. Excluding essay mills and forums keeps recall while removing the worst
// offenders. Max 20 entries.
const ESSAY_MILL_DENYLIST = [
  '-chegg.com', '-coursehero.com', '-studocu.com', '-scribd.com',
  '-quizlet.com', '-bartleby.com', '-gradesaver.com', '-sparknotes.com',
  '-ukessays.com', '-studymoose.com', '-ivypanda.com', '-gradesfixer.com',
  '-reddit.com', '-quora.com', '-medium.com', '-wikipedia.org',
  '-researchgate.net', '-academia.edu', '-slideshare.net', '-scholar.google.com',
]

const PREPRINT_HOSTS = /arxiv\.org|biorxiv\.org|medrxiv\.org|ssrn\.com|preprints\.org|osf\.io|hal\.science|papers\.ssrn/i

function isEligible(s, log) {
  if (!s || typeof s !== 'object') return false

  // Spec §C: exclude when core identity cannot be established.
  if (!s.title || !s.year || !Array.isArray(s.authors) || s.authors.length === 0) {
    log(`Dropped (unverifiable metadata): ${String(s.title || 'untitled').slice(0, 70)}`)
    return false
  }

  // Spec §B: no preprints, no repository versions.
  if (PREPRINT_HOSTS.test(s.url || '') || PREPRINT_HOSTS.test(s.journal_or_proceedings || '')) {
    log(`Dropped (preprint/repository): ${s.title.slice(0, 70)}`)
    return false
  }

  // Spec §J: a fabricated DOI is worse than a null one. Reject malformed.
  if (s.doi && !/^10\.\d{4,}\//.test(String(s.doi).replace(/^https?:\/\/(dx\.)?doi\.org\//, ''))) {
    log(`Dropped (malformed DOI "${s.doi}"): ${s.title.slice(0, 70)}`)
    return false
  }

  const year = Number(s.year)
  if (!Number.isFinite(year) || year < 1800 || year > new Date().getFullYear() + 1) {
    log(`Dropped (implausible year ${s.year}): ${s.title.slice(0, 70)}`)
    return false
  }

  return true
}

/**
 * The Agent API may surface the structured result in several shapes depending
 * on how the run terminated. Try each, in order of preference.
 */
function extractStructuredOutput(data) {
  if (!data) return null

  const candidates = [
    data.output_parsed,
    data.parsed,
    data.output_text,
    data.output?.parsed,
    data.output?.text,
    data.choices?.[0]?.message?.content,
    typeof data.output === 'string' ? data.output : null,
  ]

  // Some responses return output as an array of items; take the last text part.
  if (Array.isArray(data.output)) {
    for (let i = data.output.length - 1; i >= 0; i--) {
      const item = data.output[i]
      if (item?.parsed) candidates.push(item.parsed)
      if (typeof item?.text === 'string') candidates.push(item.text)
      if (Array.isArray(item?.content)) {
        for (const c of item.content) {
          if (c?.parsed) candidates.push(c.parsed)
          if (typeof c?.text === 'string') candidates.push(c.text)
        }
      }
    }
  }

  for (const c of candidates) {
    if (!c) continue
    if (typeof c === 'object' && c.sources) return c
    if (typeof c === 'string') {
      const obj = tryParseJson(c)
      if (obj?.sources) return obj
    }
  }
  return null
}

function tryParseJson(text) {
  const cleaned = text.replace(/```json/gi, '').replace(/```/g, '').trim()
  try { return JSON.parse(cleaned) } catch { /* fall through */ }
  // Salvage the outermost object if the model wrapped it in prose.
  const start = cleaned.indexOf('{')
  const end   = cleaned.lastIndexOf('}')
  if (start !== -1 && end > start) {
    try { return JSON.parse(cleaned.slice(start, end + 1)) } catch { /* give up */ }
  }
  return null
}

function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, Number(n) || lo)) }
