'use client'

import Link from 'next/link'
import { motion } from 'framer-motion'
import { ArrowRight, Zap } from 'lucide-react'

const stagger = {
  animate: { transition: { staggerChildren: 0.14 } },
}
const fadeUp = {
  initial:  { opacity: 0, y: 28 },
  animate:  { opacity: 1, y: 0, transition: { duration: 0.9, ease: [0.22, 1, 0.36, 1] } },
}

export function HeroSection() {
  return (
    <section className="relative min-h-screen bg-ivory flex items-center overflow-hidden">

      {/* Subtle background texture */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-0 right-0 w-[600px] h-[600px]
                        bg-gradient-to-bl from-sand/60 to-transparent" />
        <div className="absolute bottom-0 left-0 w-[400px] h-[400px]
                        bg-gradient-to-tr from-sand/40 to-transparent" />
        {/* Thin vertical rule */}
        <div className="absolute left-[50%] top-0 bottom-0 w-px bg-border/50 hidden xl:block" />
      </div>

      <div className="container-custom w-full pt-24 pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-24 items-center">

          {/* Left — Copy */}
          <motion.div
            variants={stagger}
            initial="initial"
            animate="animate"
            className="relative"
          >
            {/* Status pill */}
            <motion.div variants={fadeUp} className="mb-8">
              <span className="inline-flex items-center gap-2 px-4 py-2 border border-border
                               text-[10px] tracking-widest uppercase text-warmgray bg-cream">
                <span className="w-1.5 h-1.5 rounded-full bg-olive animate-pulse" />
                Agent Online — Processing Assignments Now
              </span>
            </motion.div>

            {/* Headline */}
            <motion.h1
              variants={fadeUp}
              className="font-display font-light text-6xl lg:text-7xl xl:text-8xl
                         text-charcoal leading-[0.95] tracking-tight mb-8"
            >
              Academic
              <br />
              <span className="italic text-gold">Research,</span>
              <br />
              Automated.
            </motion.h1>

            {/* Sub */}
            <motion.p
              variants={fadeUp}
              className="text-base lg:text-lg text-warmgray leading-relaxed
                         max-w-[420px] mb-10"
            >
              Connect your LMS. Set your requirements. The agent reads your assignment,
              researches with Perplexity, writes with DeepSeek, and submits — all while
              you sleep.
            </motion.p>

            {/* CTAs */}
            <motion.div variants={fadeUp} className="flex flex-wrap gap-4 mb-14">
              <Link href="/auth/register" className="btn-primary">
                Start Your First Job
                <ArrowRight size={14} />
              </Link>
              <Link href="/#how-it-works" className="btn-outline">
                See How It Works
              </Link>
            </motion.div>

            {/* Metrics row */}
            <motion.div
              variants={fadeUp}
              className="flex items-center gap-8 pt-8 border-t border-border"
            >
              {[
                { value: '< 4h',  label: 'Avg. delivery' },
                { value: '99.1%', label: 'On-time rate' },
                { value: '8',     label: 'AI pipeline steps' },
              ].map(m => (
                <div key={m.label}>
                  <div className="font-display text-2xl text-charcoal font-medium">
                    {m.value}
                  </div>
                  <div className="text-[11px] tracking-wider uppercase text-warmgray mt-0.5">
                    {m.label}
                  </div>
                </div>
              ))}
            </motion.div>
          </motion.div>

          {/* Right — Pipeline visualisation */}
          <motion.div
            initial={{ opacity: 0, x: 32 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 1, delay: 0.4, ease: [0.22, 1, 0.36, 1] }}
            className="hidden lg:block"
          >
            <PipelinePreview />
          </motion.div>

        </div>
      </div>

      {/* Bottom scroll cue */}
      <div className="absolute bottom-8 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
        <div className="w-px h-12 bg-gradient-to-b from-border to-transparent" />
        <span className="text-[9px] tracking-widest uppercase text-warmgray/50">Scroll</span>
      </div>
    </section>
  )
}

function PipelinePreview() {
  const steps = [
    { label: 'LMS Connect',        sub: 'Login + DOM scrape',           delay: 0.5 },
    { label: 'Context Research',   sub: 'Perplexity Sonar search',      delay: 0.65 },
    { label: 'AI Writing',         sub: 'DeepSeek R1 reasoning',        delay: 0.8 },
    { label: 'Document Creation',  sub: 'DOCX generation',              delay: 0.95 },
    { label: 'Citation Verify',    sub: 'Harvard / APA / MLA check',    delay: 1.1 },
    { label: 'Delivery',           sub: 'Upload + notify',              delay: 1.25 },
  ]
  return (
    <div className="relative">
      {/* Header card */}
      <motion.div
        initial={{ opacity: 0, y: -16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.7, delay: 0.4 }}
        className="bg-charcoal text-ivory p-6 mb-px"
      >
        <div className="flex items-center justify-between mb-4">
          <span className="text-[10px] tracking-widest uppercase text-gold/70">
            Agent Pipeline
          </span>
          <span className="flex items-center gap-1.5 text-[10px] text-olive">
            <span className="w-1.5 h-1.5 rounded-full bg-olive animate-pulse" />
            Running
          </span>
        </div>
        <div className="font-display text-2xl font-light">
          DS 7001 — Assignment 3
        </div>
        <div className="text-xs text-ivory/40 mt-1 tracking-wide">
          Graduate · 2,500 words · Due in 18h
        </div>
      </motion.div>

      {/* Steps */}
      {steps.map((step, i) => (
        <motion.div
          key={step.label}
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.6, delay: step.delay }}
          className={`flex items-center gap-4 px-5 py-4 border-b border-border bg-cream
                      ${i === 0 ? 'border-l-2 border-l-gold' : ''}`}
        >
          <div className={`w-6 h-6 flex items-center justify-center text-[10px] border
                           ${i === 0
                             ? 'bg-gold text-charcoal border-gold'
                             : i < 3
                               ? 'bg-olive/10 text-olive border-olive/30'
                               : 'bg-sand text-warmgray border-border'
                           }`}>
            {i < 3 ? '✓' : i === 0 ? '↻' : String(i + 1)}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm text-charcoal tracking-wide">{step.label}</div>
            <div className="text-[11px] text-warmgray mt-0.5">{step.sub}</div>
          </div>
          {i === 0 && (
            <div className="text-[10px] tracking-wider text-gold uppercase">Active</div>
          )}
          {i > 0 && i < 3 && (
            <div className="text-[10px] tracking-wider text-olive uppercase">Done</div>
          )}
        </motion.div>
      ))}

      {/* Decorative corner mark */}
      <div className="absolute -bottom-3 -right-3 w-6 h-6 border-b border-r border-gold/30" />
      <div className="absolute -top-3 -left-3 w-6 h-6 border-t border-l border-gold/30" />
    </div>
  )
}
