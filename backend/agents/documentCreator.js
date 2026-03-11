/**
 * Document Creator Agent
 *
 * Converts the AI-written markdown content into a properly formatted
 * Word DOCX file using the `docx` npm library.
 *
 * Output includes:
 * - Cover page (module, title, student name, date)
 * - Formatted body (headings, justified paragraphs, code blocks)
 * - References section
 */

import {
  Document, Packer, Paragraph, TextRun, HeadingLevel,
  AlignmentType, PageBreak, UnderlineType,
} from 'docx'
import { writeFileSync, mkdirSync } from 'fs'
import { join } from 'path'

const UPLOADS_DIR = process.env.UPLOADS_DIR || './uploads'

/**
 * Create a DOCX from markdown content.
 *
 * @param {object} opts
 * @param {string} opts.content        - Markdown text from writer agent
 * @param {string} opts.title          - Assignment title
 * @param {string} opts.studentName    - Full student name
 * @param {string} opts.subject        - Subject/module
 * @param {string} opts.academicLevel  - e.g. 'Graduate'
 * @param {string} opts.citationStyle  - e.g. 'Harvard'
 * @param {string} opts.jobId          - For filename generation
 * @param {function} opts.log
 * @returns {{ filePath: string, fileName: string, sizeKb: number }}
 */
export async function createDocument({
  content,
  title,
  studentName,
  subject,
  academicLevel,
  citationStyle,
  jobId,
  log,
}) {
  log('Building DOCX document…')
  mkdirSync(UPLOADS_DIR, { recursive: true })

  const fileName = `${sanitize(studentName)}_${sanitize(title).slice(0, 40)}_${jobId.slice(0, 8)}.docx`
  const filePath = join(UPLOADS_DIR, fileName)

  // ─── Parse markdown into docx children ───────────────────────────
  const children = []

  // Cover page
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing:   { before: 1400 },
      children:  [
        new TextRun({ text: subject.toUpperCase(), bold: true, size: 32, font: 'Calibri' }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing:   { before: 200 },
      children:  [
        new TextRun({ text: academicLevel + ' Level Assignment', size: 24, font: 'Calibri', color: '666666' }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing:   { before: 600 },
      children:  [
        new TextRun({ text: title, bold: true, size: 40, font: 'Calibri' }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing:   { before: 400 },
      children:  [
        new TextRun({ text: studentName, size: 24, font: 'Calibri' }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing:   { before: 200 },
      children:  [
        new TextRun({
          text: new Date().toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' }),
          size: 22, font: 'Calibri', color: '888888',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing:   { before: 200 },
      children:  [
        new TextRun({ text: `Citation style: ${citationStyle}`, size: 20, font: 'Calibri', color: 'AAAAAA' }),
      ],
    }),
    new Paragraph({ children: [new PageBreak()] }),
  )

  // ─── Parse and render markdown ────────────────────────────────────
  const lines = content.split('\n')

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) { children.push(new Paragraph({ text: '' })); continue }

    // H1
    if (trimmed.startsWith('# ')) {
      children.push(new Paragraph({
        text:    trimmed.replace(/^# /, ''),
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 400, after: 120 },
      }))
    }
    // H2
    else if (trimmed.startsWith('## ')) {
      children.push(new Paragraph({
        text:    trimmed.replace(/^## /, ''),
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 320, after: 80 },
      }))
    }
    // H3
    else if (trimmed.startsWith('### ')) {
      children.push(new Paragraph({
        text:    trimmed.replace(/^### /, ''),
        heading: HeadingLevel.HEADING_3,
        spacing: { before: 240, after: 60 },
      }))
    }
    // Bullet
    else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      children.push(new Paragraph({
        text:   trimmed.replace(/^[-*]\s/, ''),
        bullet: { level: 0 },
      }))
    }
    // Regular paragraph
    else {
      children.push(new Paragraph({
        alignment: AlignmentType.BOTH,
        spacing:   { before: 0, after: 160, line: 360, lineRule: 'auto' },
        children:  parseInlineMarkdown(trimmed),
      }))
    }
  }

  // ─── Build and save document ──────────────────────────────────────
  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: 'Calibri', size: 24 },
        },
      },
    },
    sections: [{ children }],
  })

  const buffer = await Packer.toBuffer(doc)
  writeFileSync(filePath, buffer)
  const sizeKb = Math.round(buffer.length / 1024)
  log(`DOCX created: ${fileName} (${sizeKb} KB)`)

  return { filePath, fileName, sizeKb }
}

/**
 * Parse inline markdown bold/italic into TextRun array.
 * @param {string} text
 * @returns {TextRun[]}
 */
function parseInlineMarkdown(text) {
  const runs = []
  // Split on **bold** and *italic* patterns
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g)
  for (const part of parts) {
    if (part.startsWith('**') && part.endsWith('**')) {
      runs.push(new TextRun({ text: part.slice(2, -2), bold: true }))
    } else if (part.startsWith('*') && part.endsWith('*')) {
      runs.push(new TextRun({ text: part.slice(1, -1), italics: true }))
    } else if (part) {
      runs.push(new TextRun({ text: part }))
    }
  }
  return runs.length ? runs : [new TextRun({ text })]
}

function sanitize(str) {
  return (str || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_')
}
