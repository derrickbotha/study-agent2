'use client'

import { motion } from 'framer-motion'
import {
  Globe, Search, PenLine, FileText, ShieldCheck,
  Upload, MessageCircle, Database,
} from 'lucide-react'

const pipeline = [
  {
    icon:  Globe,
    name:  'LMS Scraper',
    tech:  'Playwright + DOM Map',
    desc:  'Logs into your LMS with your credentials, reads the assignment brief, due dates, and marking rubric. Stores a knowledge graph so your LMS is never scraped twice.',
    color: '#C4A882',
  },
  {
    icon:  Database,
    name:  'Knowledge Graph',
    tech:  'SQLite + JSON DOM cache',
    desc:  'Every LMS site is mapped once. Subsequent jobs re-use the stored DOM structure, skipping the browser launch entirely for known pages.',
    color: '#9B8E82',
  },
  {
    icon:  Search,
    name:  'Web Researcher',
    tech:  'Perplexity Sonar Pro',
    desc:  'Runs targeted searches across academic and web sources. Returns markdown-formatted citations with URLs, authors, and publication years.',
    color: '#7B9E8C',
  },
  {
    icon:  PenLine,
    name:  'Assignment Writer',
    tech:  'DeepSeek R1 Reasoner',
    desc:  'Chain-of-thought reasoning over the brief and research context. Produces a structured, referenced academic document that meets the word count and rubric.',
    color: '#8C9BAA',
  },
  {
    icon:  FileText,
    name:  'Document Creator',
    tech:  'python-docx / DOCX',
    desc:  'Converts the AI output into a properly formatted Word document with a cover page, headings, justified paragraphs, and a Harvard/APA reference list.',
    color: '#C4A882',
  },
  {
    icon:  ShieldCheck,
    name:  'Citation Verifier',
    tech:  'URL validation + cross-check',
    desc:  'Each cited source is validated: URL live check, author name format, year plausibility. Broken or hallucinated citations are flagged and replaced.',
    color: '#7B9E6C',
  },
  {
    icon:  Upload,
    name:  'Delivery Agent',
    tech:  'Playwright + email + file',
    desc:  'Submits the DOCX to your LMS via the Moodle repository API, bypassing YUI dialogs. Simultaneously creates a downloadable link in your account.',
    color: '#9B8E82',
  },
  {
    icon:  MessageCircle,
    name:  'Notification',
    tech:  'WhatsApp + SMS + iMessage',
    desc:  'Sends a progress message at each pipeline stage — start, writing, submission confirmed — via Twilio (WhatsApp/SMS) or AppleScript (iMessage).',
    color: '#C4A882',
  },
]

export function AgentPipelineSection() {
  return (
    <section id="pipeline" className="section-padding bg-ivory">
      <div className="container-custom">

        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-8 mb-16">
          <div>
            <p className="text-[10px] tracking-widest uppercase text-gold mb-4">Architecture</p>
            <h2 className="font-display text-5xl lg:text-6xl font-light text-charcoal leading-tight">
              Eight agents.
              <br />
              <span className="italic">One pipeline.</span>
            </h2>
          </div>
          <p className="text-warmgray max-w-sm leading-relaxed text-sm lg:text-right">
            Each stage is isolated, retryable, and logged. The system uses
            a hybrid scraper — HTTP first, Playwright only when the page requires it.
          </p>
        </div>

        {/* Pipeline grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-border">
          {pipeline.map((step, i) => {
            const Icon = step.icon
            return (
              <motion.div
                key={step.name}
                initial={{ opacity: 0 }}
                whileInView={{ opacity: 1 }}
                viewport={{ once: true }}
                transition={{ duration: 0.5, delay: i * 0.06 }}
                className="bg-ivory p-7 group hover:bg-cream transition-colors duration-300"
              >
                {/* Icon */}
                <div className="w-10 h-10 border border-border flex items-center justify-center
                                mb-5 group-hover:border-gold/40 transition-colors duration-300"
                     style={{ color: step.color }}>
                  <Icon size={18} />
                </div>
                {/* Step number */}
                <div className="text-[10px] tracking-widest uppercase text-border mb-2">
                  Step {String(i + 1).padStart(2, '0')}
                </div>
                {/* Name */}
                <h3 className="font-display text-xl text-charcoal mb-1 tracking-wide">
                  {step.name}
                </h3>
                {/* Tech */}
                <p className="text-[10px] tracking-wider uppercase text-gold/70 mb-3">
                  {step.tech}
                </p>
                {/* Desc */}
                <p className="text-sm text-warmgray leading-relaxed">
                  {step.desc}
                </p>
              </motion.div>
            )
          })}
        </div>

        {/* Flow diagram — simplified */}
        <div className="mt-12 p-8 bg-deep text-ivory/70 overflow-x-auto">
          <div className="text-[10px] tracking-widest uppercase text-gold/60 mb-4">
            Data Flow
          </div>
          <div className="flex items-center gap-2 text-xs font-mono whitespace-nowrap">
            {[
              'LMS Scrape', 'Knowledge Graph', 'Perplexity Search',
              'DeepSeek Write', 'DOCX Build', 'Citation Check', 'LMS Submit / Download', 'Notify',
            ].map((s, i, arr) => (
              <span key={s} className="flex items-center gap-2">
                <span className="px-3 py-1.5 border border-white/20 text-ivory/80 bg-white/5">
                  {s}
                </span>
                {i < arr.length - 1 && (
                  <span className="text-gold/40">→</span>
                )}
              </span>
            ))}
          </div>
        </div>

      </div>
    </section>
  )
}
