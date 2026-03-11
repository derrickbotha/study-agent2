'use client'

import { useState, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

const testimonials = [
  {
    quote: "The agent submitted my 3,000-word literature review an hour before the deadline. I watched the LMS update in real time via WhatsApp. Extraordinary.",
    name:  'Derrick B.',
    role:  'MSc Data Science, UEL',
    init:  'DB',
  },
  {
    quote: "I was sceptical about the citation verifier but every reference checked out — proper Harvard format, live URLs. My supervisor was impressed.",
    name:  'Priya S.',
    role:  'PhD Candidate, LSE',
    init:  'PS',
  },
  {
    quote: "Set my Moodle credentials once. The knowledge graph remembered the site and every job since has been 30 seconds to start, not 3 minutes.",
    name:  'Carlos M.',
    role:  'Undergraduate, University of Barcelona',
    init:  'CM',
  },
  {
    quote: "The DeepSeek reasoner produced genuinely analytical work — not generic filler. My mark went up after using this for my economics assignment.",
    name:  'Aisha N.',
    role:  'Graduate, University of Cape Town',
    init:  'AN',
  },
]

export function TestimonialsSection() {
  const [current,   setCurrent]   = useState(0)
  const [direction, setDirection] = useState(1)

  const goTo = useCallback((idx: number) => {
    setDirection(idx > current ? 1 : -1)
    setCurrent(idx)
  }, [current])

  useEffect(() => {
    const t = setInterval(() => goTo((current + 1) % testimonials.length), 7000)
    return () => clearInterval(t)
  }, [current, goTo])

  const variants = {
    enter:  (dir: number) => ({ x: dir > 0 ? 48 : -48, opacity: 0 }),
    center: { x: 0, opacity: 1 },
    exit:   (dir: number) => ({ x: dir > 0 ? -48 : 48, opacity: 0 }),
  }

  return (
    <section className="section-padding bg-charcoal overflow-hidden">
      <div className="container-custom">
        <div className="max-w-3xl mx-auto text-center">

          {/* Decorative quote */}
          <div className="font-display text-[140px] text-gold/8 leading-none select-none
                          -mb-12 mt-[-20px]">
            "
          </div>

          <p className="text-[10px] tracking-widest uppercase text-gold/60 mb-10">
            Student Reviews
          </p>

          <div className="relative min-h-[180px] flex items-center justify-center mb-10">
            <AnimatePresence mode="wait" custom={direction}>
              <motion.blockquote
                key={current}
                custom={direction}
                variants={variants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                className="absolute font-display text-2xl lg:text-3xl font-light
                           text-ivory/90 leading-relaxed text-center px-4"
              >
                {testimonials[current].quote}
              </motion.blockquote>
            </AnimatePresence>
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={current + '-author'}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.4 }}
              className="flex flex-col items-center gap-2 mb-10"
            >
              <div className="w-9 h-9 border border-gold/40 flex items-center justify-center
                              font-display text-gold text-sm">
                {testimonials[current].init}
              </div>
              <div className="text-sm text-ivory/80 tracking-wide">
                {testimonials[current].name}
              </div>
              <div className="text-[11px] tracking-wider uppercase text-gold/50">
                {testimonials[current].role}
              </div>
            </motion.div>
          </AnimatePresence>

          {/* Dots */}
          <div className="flex items-center justify-center gap-2">
            {testimonials.map((_, i) => (
              <button
                key={i}
                onClick={() => goTo(i)}
                className={`transition-all duration-300 h-px
                            ${i === current ? 'w-8 bg-gold' : 'w-2 bg-white/20'}`}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
