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
export async function analyzeAssignment({ title, brief, subject, academicLevel, citationStyle, wordCount, log }) {
  log(`Analyzing assignment brief with DeepSeek (${wordCount} words target)…`)

  const req = SOURCE_REQUIREMENTS[academicLevel] || SOURCE_REQUIREMENTS['Undergraduate 3-4']
  const minSources = Math.max(req.min, Math.floor(wordCount / req.words_per_source))

  const prompt = `You are an academic research analyst. Analyze the following assignment brief and extract a complete structured research plan.

TITLE: ${title}
SUBJECT: ${subject}
BRIEF: ${brief.slice(0, 2000)}
WORD COUNT TARGET: ${wordCount}
ACADEMIC LEVEL: ${academicLevel}
CITATION STYLE: ${citationStyle}

Return ONLY valid JSON (no markdown, no explanation) with this exact structure:
{
  "topic": "<concise topic statement>",
  "keywords": ["<keyword1>", "<keyword2>", "<keyword3>", "<keyword4>", "<keyword5>", "<keyword6>", "<keyword7>", "<keyword8>"],
  "required_sources": ${minSources},
  "methodology_types": ["<e.g. systematic review>", "<regression>", "<case study>"],
  "region_focus": ["<region or country, or 'Global' if not specified>"],
  "sub_topics": ["<sub-topic1>", "<sub-topic2>", "<sub-topic3>"],
  "argument_angles": ["<angle1>", "<angle2>", "<angle3>"],
  "dataset_types": ["<e.g. survey data>", "<longitudinal>"],
  "journal_domains": ["<domain1>", "<domain2>"],
  "time_range": "2018-2024"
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
    keywords,
    required_sources: minSources,
    methodology_types: ['literature review'],
    region_focus: ['Global'],
    sub_topics: [subject],
    argument_angles: [`Critical analysis of ${title}`],
    dataset_types: ['secondary data'],
    journal_domains: [subject, 'multidisciplinary'],
    time_range: '2018-2024',
    academicLevel,
    citationStyle,
    wordCount,
  }
}
