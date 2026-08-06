/**
 * Assignment Writer Agent v2
 *
 * Context-aware academic essay generator using DeepSeek R1.
 * Incorporates: themes, arguments, contradictions, methodologies,
 * tone control, academic level expectations, citation style formats.
 * Based on Writing Agent v2.5 specification.
 */

import axios           from 'axios'
import Anthropic        from '@anthropic-ai/sdk'
import { execFileSync } from 'child_process'

const DEEPSEEK_API = 'https://api.deepseek.com/chat/completions'

// ─── Tone descriptions ────────────────────────────────────────────────────────
const TONE_PROMPTS = {
  human_academic: 'natural, varied-sentence academic prose — avoid bullet points in body paragraphs',
  professional:   'formal professional register suitable for industry or policy reports',
  technical:      'precise and technical with domain-specific terminology and quantitative rigour',
  simplified:     'clear, accessible language for a general educated readership',
}

// ─── Citation style format descriptions ──────────────────────────────────────
const CITATION_STYLE_FORMATS = {
  'Harvard': 'Harvard (Author, Year) in-text; References list at end',
  'APA':     'APA 7th edition (Author, Year, p. X); References section',
  'MLA':     'MLA 9th edition (Author Page); Works Cited list',
  'Chicago': 'Chicago footnotes; Bibliography',
  'Vancouver':'Vancouver numbered [1]; Reference list',
}

// ─── Level expectations ───────────────────────────────────────────────────────
const LEVEL_EXPECTATIONS = {
  'High School':        'Clear argument, basic evidence, 5+ sources, accessible language',
  'Undergraduate 1-2':  'Analytical paragraphs, 10+ sources, topic sentences, engagement with literature',
  'Undergraduate 3-4':  'Critical analysis, 15+ sources, competing perspectives, structured argument',
  'Graduate':           'Theoretically grounded, 25+ sources, identifies research gaps, contradictions addressed, original synthesis',
  'PhD':                'Original contribution, 50+ sources, epistemological positioning, rigorous methodology critique',
}

// ─── Build comprehensive writing prompt ───────────────────────────────────────
function buildWritingPrompt({
  title, brief, subject, academicLevel, paperType, citationStyle,
  wordCount, additionalContext, context,
}) {
  const {
    themes        = [],
    arguments: args = [],
    contradictions = [],
    methodologies  = [],
    formatted_sources = [],
    region_focus   = [],
  } = context || {}

  const toneDesc  = TONE_PROMPTS.human_academic
  const citeDesc  = CITATION_STYLE_FORMATS[citationStyle] || CITATION_STYLE_FORMATS.Harvard
  const levelDesc = LEVEL_EXPECTATIONS[academicLevel] || LEVEL_EXPECTATIONS['Undergraduate 3-4']
  const regionStr = region_focus.filter(r => r.toLowerCase() !== 'global').join(', ')

  // Sources block (top 20)
  const sourcesBlock = formatted_sources.slice(0, 20).map(s =>
    `• [${s.citation_key || '?'}] ${(s.title || '').slice(0, 80)} ` +
    `(${s.year || 'n.d.'}) — ${(s.journal || '').slice(0, 40)} — ` +
    `DOI: ${s.doi || 'N/A'} — ` +
    `Abstract: ${(s.abstract || '').slice(0, 150)}`
  ).join('\n') || 'Use your knowledge to provide credible academic sources.'

  // References block
  const referencesBlock = formatted_sources.slice(0, 20)
    .filter(s => s.citation_apa || s.title)
    .map(s => s.citation_apa || s.title)
    .join('\n') || '(Generate proper references in the required citation style)'

  const argsBlock = args.slice(0, 8).map(a => `- ${a}`).join('\n') || 'Use your reasoning to identify key arguments'
  const contBlock = contradictions.slice(0, 4).map(c => `- ${c}`).join('\n') || 'None identified — note any debates in the literature'

  const intro_words = Math.floor(wordCount * 0.10)
  const litrev_words = Math.floor(wordCount * 0.25)
  const analysis_words = Math.floor(wordCount * 0.35)
  const eval_words = Math.floor(wordCount * 0.15)
  const concl_words = Math.floor(wordCount * 0.10)

  return `ROLE: Expert Academic Writer — ${academicLevel} Level ${paperType}

ASSIGNMENT TITLE: ${title}
SUBJECT: ${subject}
${additionalContext ? `SPECIFIC FOCUS/RUBRIC: ${additionalContext.slice(0, 800)}` : ''}
${regionStr ? `REGIONAL SCOPE: ${regionStr}` : ''}
TARGET WORD COUNT: ${wordCount} words (±5%)
ACADEMIC LEVEL EXPECTATIONS: ${levelDesc}
CITATION STYLE: ${citeDesc}
PROSE TONE: ${toneDesc}

RESEARCH THEMES IDENTIFIED:
${themes.slice(0, 6).map(t => `• ${t}`).join('\n') || '• ' + subject}

METHODOLOGIES IN LITERATURE:
${methodologies.slice(0, 6).map(m => `• ${m}`).join('\n') || '• literature review'}

KEY ARGUMENTS FROM LITERATURE:
${argsBlock}

CONTRADICTIONS / DEBATES IN LITERATURE:
${contBlock}

AVAILABLE RESEARCH SOURCES (use these for all citations):
${sourcesBlock}

REFERENCE LIST (use exactly for the References section):
${referencesBlock}

ASSIGNMENT BRIEF:
${brief.slice(0, 3000)}

═══════════════════════════════════════════════════════════════
TASK: Write a complete ${wordCount}-word academic ${paperType.toLowerCase()}.

REQUIRED STRUCTURE:
## Introduction (${intro_words} words)
- Define the topic and its significance
- State the thesis / research question clearly
- Outline the essay structure
- Include at least 2 in-text citations

## Literature Review (${litrev_words} words)
- Critically synthesise the identified themes
- Compare and contrast key authors and perspectives
- ${contBlock ? `Address contradictions and debates: ${contradictions[0] || ''}` : 'Identify gaps in existing research'}
- Minimum 5 in-text citations from the sources list

## Analysis / Discussion (${analysis_words} words)
- Apply the literature to the specific topic: ${title}
${regionStr ? `- Include ${regionStr}-specific examples and case studies` : ''}
- Engage with methodologies: ${methodologies.slice(0, 3).join(', ') || 'appropriate methods'}
- Minimum 5 in-text citations

## Critical Evaluation (${eval_words} words)
- Assess strengths and limitations of the evidence
- Note research gaps and future directions
- Maintain a balanced, evidence-based argument

## Conclusion (${concl_words} words)
- Synthesise key findings without introducing new material
- Restate thesis in light of the evidence
- Recommend implications for practice / policy
- NO new citations in conclusion

## References
- FULL reference list in ${citationStyle} format
- Include every source cited in the essay
- Alphabetical order (or numbered for Vancouver/Chicago footnotes)

═══════════════════════════════════════════════════════════════
WRITING RULES:
1. Every factual claim must have an in-text citation
2. Use (Author, Year) format throughout — never footnote numbers unless Chicago/Vancouver
3. Vary sentence length: mix short (8–12 words), medium (20–25 words), long (30+ words)
4. NO first person (I, we, our) unless quoting
5. NO bullet points in body paragraphs — prose only
6. NO AI-typical openers ("In today's world", "It is important to note", "In conclusion, it is clear")
7. Use academic connectors: "Moreover,", "Conversely,", "Building on this,", "A notable exception is..."
8. Write ONLY the essay — no preamble, no meta-commentary, no explanations about what you're about to do`
}

// ─── DeepSeek API call ────────────────────────────────────────────────────────
//
// `deepseek-reasoner` emits internal reasoning BEFORE any answer, and both count
// against max_tokens. The old budget — max(wordCount*2, 2000) capped at 8192 —
// gave an 800-word essay only 2000 tokens; reasoning consumed all 2000
// (`finish_reason: "length"`, `reasoning_tokens: 2000`) and content came back
// EMPTY. Worse, the empty string was returned rather than thrown, so the catch
// below never fired, the Claude fallback never engaged, and the pipeline
// happily produced a 0-character essay reported as "1 words written".
const SYSTEM_PROMPT =
  'You are an expert academic writer. Write the requested essay exactly as specified. ' +
  'Return ONLY the essay content in clean markdown. No preamble, no meta-commentary.'

async function postDeepSeek(model, prompt, maxTokens) {
  const response = await axios.post(
    DEEPSEEK_API,
    {
      model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user',   content: prompt },
      ],
      max_tokens:  maxTokens,
      temperature: 0.65,
      stream:      false,
    },
    {
      headers: {
        'Authorization': `Bearer ${process.env.DEEPSEEK_API_KEY}`,
        'Content-Type':  'application/json',
      },
      timeout: 300000,
    }
  )
  const choice = response.data.choices?.[0]
  return {
    content:        choice?.message?.content || '',
    finishReason:   choice?.finish_reason,
    reasoningTokens: response.data.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
  }
}

async function callDeepSeek(prompt, wordCount, log = () => {}) {
  // ~1.4 tokens per word of prose, plus generous headroom for the reasoning
  // pass. Floor of 8000 so short essays still leave room to think.
  const maxTokens = Math.min(Math.max(Math.round(wordCount * 1.4) + 6000, 8000), 32000)

  // deepseek-chat first. Measured behaviour: deepseek-reasoner returns EMPTY
  // content for this prompt even with an 8000-token budget and
  // finish_reason="stop", after spending ~3.5k tokens reasoning. Leading with
  // the reasoner burned that on every single write before the retry rescued it.
  let r = await postDeepSeek('deepseek-chat', prompt, maxTokens)

  if (!r.content.trim()) {
    log(`deepseek-chat returned no content (finish_reason=${r.finishReason}) — trying deepseek-reasoner…`)
    r = await postDeepSeek('deepseek-reasoner', prompt, maxTokens)
    if (!r.content.trim()) {
      log(`deepseek-reasoner also empty (finish_reason=${r.finishReason}, ` +
          `reasoning_tokens=${r.reasoningTokens}/${maxTokens})`)
    }
  }

  // Empty must throw, not return '', so the Claude fallback actually engages.
  if (!r.content.trim()) {
    throw new Error(`DeepSeek returned empty content (finish_reason=${r.finishReason})`)
  }
  return r.content
}

// ═══════════════════════════════════════════════════════════════════════════════
// PUBLIC: writeAssignment
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Write a complete academic assignment using DeepSeek R1.
 *
 * @param {object} opts
 * @param {string} opts.title
 * @param {string} opts.brief
 * @param {string} opts.researchContext  - Markdown from basic research (legacy)
 * @param {object} [opts.context]        - Rich context from contextBuilder (preferred)
 * @param {string} opts.subject
 * @param {string} opts.academicLevel
 * @param {string} opts.paperType
 * @param {string} opts.citationStyle
 * @param {number} opts.wordCount
 * @param {string} opts.additionalContext
 * @param {function} opts.log
 */
export async function writeAssignment({
  title, brief, researchContext = '', context = null,
  subject, academicLevel, paperType, citationStyle,
  wordCount = 2000, additionalContext = '', log,
}) {
  log(`DeepSeek R1 writing "${title}" — ${wordCount} words | ${academicLevel} | ${citationStyle}`)

  // If no rich context, build minimal context from legacy markdown
  const effectiveContext = context || {
    themes: [],
    arguments: [],
    contradictions: [],
    methodologies: [],
    formatted_sources: [],
    region_focus: [],
  }

  // Append legacy research markdown to the brief if no rich sources
  const effectiveBrief = effectiveContext.formatted_sources?.length
    ? brief
    : `${brief}\n\nRESEARCH CONTEXT:\n${researchContext.slice(0, 3000)}`

  const prompt = buildWritingPrompt({
    title, brief: effectiveBrief, subject, academicLevel, paperType,
    citationStyle, wordCount, additionalContext, context: effectiveContext,
  })

  try {
    const content = await callDeepSeek(prompt, wordCount, log)
    const actualWords = content.split(/\s+/).length
    const outline     = (content.match(/^#{1,3}\s+(.+)$/gm) || []).map(h => h.replace(/^#+\s+/, ''))

    log(`Written: ${actualWords} words, ${outline.length} sections`)
    return { content, outline, wordCount: actualWords }

  } catch (err) {
    log(`DeepSeek error: ${err.message} — using Claude fallback…`)
    return claudeFallback({ title, brief, subject, academicLevel, paperType, citationStyle, wordCount, context: effectiveContext, log })
  }
}

// ─── Claude fallback — tries SDK first, then CLI subprocess ──────────────────
async function claudeFallback({ title, brief, subject, academicLevel, paperType, citationStyle, wordCount, context, log }) {
  const fullPrompt = buildClaudePrompt({ title, brief, subject, academicLevel, paperType, citationStyle, wordCount, context })

  // Strategy A: Anthropic SDK (if ANTHROPIC_API_KEY is set in .env)
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (apiKey) {
    try {
      log(`Claude SDK writing "${title}" — ${wordCount} words…`)
      const client = new Anthropic({ apiKey })
      const response = await client.messages.create({
        model:      'claude-sonnet-4-6',
        max_tokens: Math.min(8192, Math.ceil(wordCount * 2.5)),
        messages:   [{ role: 'user', content: fullPrompt }],
      })
      const content     = response.content[0]?.text || ''
      const actualWords = content.split(/\s+/).length
      const outline     = (content.match(/^#{1,3}\s+(.+)$/gm) || []).map(h => h.replace(/^#+\s+/, ''))
      log(`Claude SDK written: ${actualWords} words, ${outline.length} sections`)
      return { content, outline, wordCount: actualWords }
    } catch (err) {
      log(`Claude SDK error: ${err.message} — trying CLI…`)
    }
  }

  // Strategy B: claude CLI subprocess (uses Claude Code's active session key)
  try {
    log(`Claude CLI writing "${title}" — ${wordCount} words…`)
    // Unset CLAUDECODE so the CLI doesn't refuse to run inside a session
    const env = { ...process.env, CLAUDECODE: undefined }
    delete env.CLAUDECODE

    const content = execFileSync('claude', ['-p', '--model', 'claude-sonnet-4-6'], {
      input:      fullPrompt,
      encoding:   'utf8',
      maxBuffer:  12 * 1024 * 1024,
      timeout:    5 * 60 * 1000,  // 5 min
      env,
    }).trim()

    const actualWords = content.split(/\s+/).length
    const outline     = (content.match(/^#{1,3}\s+(.+)$/gm) || []).map(h => h.replace(/^#+\s+/, ''))
    log(`Claude CLI written: ${actualWords} words, ${outline.length} sections`)
    return { content, outline, wordCount: actualWords }
  } catch (err) {
    log(`Claude CLI error: ${err.message}`)
    // Reaching here means every writer failed. Make that loud: a stub silently
    // becoming "the essay" is how a 0-word document reached the DOCX step.
    log('ALL WRITERS FAILED — no DeepSeek, no Anthropic SDK, no claude CLI.')
    const stub = `# ${title}\n\n*Writing requires a valid DEEPSEEK_API_KEY or ANTHROPIC_API_KEY in backend/.env*\n`
    return { content: stub, outline: [], wordCount: stub.split(/\s+/).length }
  }
}

function buildClaudePrompt({ title, brief, subject, academicLevel, paperType, citationStyle, wordCount, context }) {
  const themes       = context?.themes?.slice(0, 6).join(', ') || ''
  const arguments_   = context?.arguments?.slice(0, 6).join('\n- ') || ''
  const contradictions = context?.contradictions?.slice(0, 3).join('\n- ') || ''
  const sources      = (context?.formatted_sources || []).slice(0, 20)

  const refsBlock = sources.length > 0
    ? sources.map(s => s.citation_apa || `${s.authors?.[0] || 'Unknown'} (${s.year || 'n.d.'}). ${s.title}. ${s.journal || ''}`).join('\n')
    : ''

  const sourcesBlock = sources.length > 0
    ? sources.map(s => `- **${s.citation_key || ''}** ${s.title} (${s.year || ''}) — ${s.journal || ''} — ${s.abstract?.slice(0, 150) || ''}`).join('\n')
    : ''

  return `You are an expert academic writer. Write a COMPLETE, FULL-LENGTH ${paperType} for a ${academicLevel} student.

## Assignment
**Title:** ${title}
**Subject:** ${subject}
**Citation Style:** ${citationStyle}
**Target Word Count:** ${wordCount} words (±5%) — write the ENTIRE essay, not a summary

## Assignment Brief
${brief.slice(0, 5000)}

${themes ? `## Research Themes\n${themes}` : ''}
${arguments_ ? `## Key Arguments from Literature\n- ${arguments_}` : ''}
${contradictions ? `## Debates / Contradictions\n- ${contradictions}` : ''}
${sourcesBlock ? `## Available Research Sources\n${sourcesBlock}` : ''}
${refsBlock ? `## Reference List (use these)\n${refsBlock}` : ''}

## Writing Requirements
- Write EXACTLY ~${wordCount} words of body content (not counting headings)
- Structure: Introduction (10%), Literature Review (25%), Analysis (35%), Critical Evaluation (15%), Conclusion (10%), References
- Use ${citationStyle} in-text citations on EVERY factual claim: e.g. (Smith, 2021)
- References section at the end must list REAL academic sources with full ${citationStyle} formatting
- Academic prose only — NO bullet points in body paragraphs
- NO first-person ("I", "we") — use third person throughout
- NO AI-typical openers ("In today's world", "In this essay I will")
- Each paragraph must start with a topic sentence and end with a citation

Return ONLY the essay in markdown. No preamble. No meta-commentary.`
}
