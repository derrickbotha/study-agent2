/**
 * Assignment Analysis Agent
 * Uses DeepSeek to extract a structured research plan from the brief:
 * keywords, methodology_types, region_focus, required_sources,
 * sub_topics, argument_angles, time_range, journal_domains.
 */

import axios from 'axios'

const DEEPSEEK_API = 'https://api.deepseek.com/chat/completions'

const SOURCE_REQUIREMENTS = {
  'High School':        { min: 5,  words_per_source: 200 },
  'Undergraduate 1-2':  { min: 10, words_per_source: 150 },
  'Undergraduate 3-4':  { min: 15, words_per_source: 150 },
  'Graduate':           { min: 25, words_per_source: 120 },
  'PhD':                { min: 50, words_per_source: 100 },
}

/**
 * Analyze an assignment brief to extract a structured research plan.
 * @param {object} opts
 * @param {string} opts.title
 * @param {string} opts.brief
 * @param {string} opts.subject
 * @param {string} opts.academicLevel
 * @param {string} opts.citationStyle
 * @param {number} opts.wordCount
 * @param {function} opts.log
 * @returns {Promise<object>} Structured analysis
 */
export async function analyzeAssignment({
  title, brief, subject, academicLevel, citationStyle, wordCount,
  courseContext = '', rubric = '', log,
}) {
  log(`Analyzing assignment brief with DeepSeek (${wordCount} words target)…`)

  const req = SOURCE_REQUIREMENTS[academicLevel] || SOURCE_REQUIREMENTS['Undergraduate 3-4']
  const minSources = Math.max(req.min, Math.floor(wordCount / req.words_per_source))

  // Spec §A: interpret the supplied course material before planning the search.
  const materialBlock = courseContext
    ? `\n\nCOURSE MATERIAL (interpret this — do not merely echo its wording):\n${courseContext.slice(0, 6000)}`
    : ''
  const rubricBlock = rubric
    ? `\n\nMARKING RUBRIC:\n${rubric.slice(0, 2000)}`
    : ''
  if (courseContext) log(`Including ${Math.round(courseContext.length / 1000)}k chars of course material in the analysis.`)

  const currentYear = new Date().getFullYear()

  const prompt = `You are an academic research analyst. Analyze the following assignment and extract a complete structured research plan.

Interpret what evidential function the sources must perform — do not simply extract keywords that appear in the text.

TITLE: ${title}
SUBJECT: ${subject}
BRIEF: ${brief.slice(0, 2000)}${materialBlock}${rubricBlock}
WORD COUNT TARGET: ${wordCount}
ACADEMIC LEVEL: ${academicLevel}
CITATION STYLE: ${citationStyle}

Return ONLY valid JSON (no markdown, no explanation) with this exact structure:
{
  "topic": "<concise topic statement>",
  "research_question": "<the single primary research question this work must answer>",
  "supporting_questions": ["<question1>", "<question2>", "<question3>"],
  "keywords": ["<keyword1>", "<keyword2>", "<keyword3>", "<keyword4>", "<keyword5>", "<keyword6>", "<keyword7>", "<keyword8>"],
  "required_sources": ${minSources},
  "methodology_types": ["<e.g. systematic review>", "<regression>", "<case study>"],
  "region_focus": ["<region or country, or 'Global' if not specified>"],
  "sub_topics": ["<sub-topic1>", "<sub-topic2>", "<sub-topic3>"],
  "argument_angles": ["<angle1>", "<angle2>", "<angle3>"],
  "dataset_types": ["<e.g. survey data>", "<longitudinal>"],
  "journal_domains": ["<domain1>", "<domain2>"],
  "course_alignment": "<which ideas or claims in the course material the literature must engage with, or 'none supplied'>",
  "time_range": "2015-${currentYear}"
}`

  try {
    const response = await axios.post(
      DEEPSEEK_API,
      {
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 800,
        temperature: 0.2,
      },
      {
        headers: {
          'Authorization': `Bearer ${process.env.DEEPSEEK_API_KEY}`,
          'Content-Type': 'application/json',
        },
        timeout: 30000,
      }
    )

    let content = response.data.choices?.[0]?.message?.content || ''
    // Strip markdown fences if present
    content = content.replace(/```json/g, '').replace(/```/g, '').trim()

    const analysis = JSON.parse(content)
    log(`Analysis complete: ${analysis.keywords?.length} keywords, ${analysis.required_sources} sources required, focus: ${analysis.region_focus?.join(', ')}`)
    return { ...analysis, academicLevel, citationStyle, wordCount }

  } catch (err) {
    log(`Analysis agent error: ${err.message} — using heuristic fallback`)
    return heuristicAnalysis({ title, brief, subject, academicLevel, citationStyle, wordCount, minSources })
  }
}

function heuristicAnalysis({ title, brief, subject, academicLevel, citationStyle, wordCount, minSources }) {
  const words = (title + ' ' + brief + ' ' + subject).toLowerCase().split(/\s+/)
  const keywords = [...new Set(words.filter(w => w.length > 4))].slice(0, 8)

  return {
    topic: title,
    research_question: `What does the peer-reviewed literature establish regarding ${title}?`,
    supporting_questions: [],
    keywords,
    required_sources: minSources,
    methodology_types: ['literature review'],
    region_focus: ['Global'],
    sub_topics: [subject],
    argument_angles: [`Critical analysis of ${title}`],
    dataset_types: ['secondary data'],
    journal_domains: [subject, 'multidisciplinary'],
    course_alignment: 'none supplied',
    // Was hardcoded '2018-2024', which silently went stale.
    time_range: `2015-${new Date().getFullYear()}`,
    academicLevel,
    citationStyle,
    wordCount,
  }
}
