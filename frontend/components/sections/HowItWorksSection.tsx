'use client'

import { motion } from 'framer-motion'
import { ClipboardList, Cpu, FileDown, CheckCircle } from 'lucide-react'

const steps = [
  {
    num:   '01',
    icon:  ClipboardList,
    title: 'Post Your Job',
    body:  'Enter your assignment topic, paste the brief, and optionally provide your LMS credentials. Set your deadline, academic level, and citation style.',
  },
  {
    num:   '02',
    icon:  Cpu,
    title: 'Agent Runs',
    body:  'The pipeline scrapes your LMS, researches live sources via Perplexity, writes a full draft with DeepSeek R1, verifies citations, and formats the document.',
  },
  {
    num:   '03',
    icon:  FileDown,
    title: 'Receive Your Work',
    body:  'Download a polished DOCX from your account, receive it via email, or have the agent submit it directly to your LMS — your choice.',
  },
  {
    num:   '04',
    icon:  CheckCircle,
    title: 'Confirmed & Notified',
    body:  'Get a WhatsApp or SMS message confirming submission, with a screenshot of the "Submitted for grading" status and a full pipeline log.',
  },
]

export function HowItWorksSection() {
  return (
    <section id="how-it-works" className="section-padding bg-sand">
      <div className="container-custom">

        {/* Header */}
        <div className="max-w-xl mb-16">
          <p className="text-[10px] tracking-widest uppercase text-gold mb-4">Process</p>
          <h2 className="font-display text-5xl lg:text-6xl font-light text-charcoal
                         leading-tight mb-5">
            From brief
            <br />
            <span className="italic">to submitted.</span>
          </h2>
          <p className="text-warmgray leading-relaxed">
            Four steps. Fully automated. You are notified at each stage.
          </p>
        </div>

        {/* Steps grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-px bg-border">
          {steps.map((step, i) => {
            const Icon = step.icon
            return (
              <motion.div
                key={step.num}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.7, delay: i * 0.12 }}
                className="bg-ivory p-8 flex flex-col"
              >
                <div className="flex items-start justify-between mb-8">
                  <span className="font-display text-5xl text-border font-light select-none">
                    {step.num}
                  </span>
                  <div className="w-10 h-10 border border-border flex items-center
                                  justify-center text-gold">
                    <Icon size={18} />
                  </div>
                </div>
                <h3 className="font-display text-xl text-charcoal mb-3 tracking-wide">
                  {step.title}
                </h3>
                <p className="text-sm text-warmgray leading-relaxed flex-1">
                  {step.body}
                </p>
              </motion.div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
