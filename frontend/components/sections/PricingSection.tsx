'use client'

import { useState } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { Check, Minus } from 'lucide-react'

type Level  = 'hs' | 'ug' | 'grad' | 'phd'
type DKey   = '48h' | '24h' | '7d' | '14d'

const RATES: Record<DKey, Record<Level, number>> = {
  '14d': { hs: 10, ug: 18, grad: 25, phd: 30 },
  '7d':  { hs: 14, ug: 22, grad: 30, phd: 36 },
  '24h': { hs: 22, ug: 30, grad: 40, phd: 50 },
  '48h': { hs: 18, ug: 26, grad: 34, phd: 44 },
}

const LEVELS: { key: Level; label: string }[] = [
  { key: 'hs',   label: 'High School' },
  { key: 'ug',   label: 'Undergraduate' },
  { key: 'grad', label: 'Graduate' },
  { key: 'phd',  label: 'PhD / Doctoral' },
]

const DEADLINES: { key: DKey; label: string }[] = [
  { key: '24h', label: '24 Hours' },
  { key: '48h', label: '48 Hours' },
  { key: '7d',  label: '7 Days' },
  { key: '14d', label: '14 Days' },
]

const plans = [
  {
    name:  'Starter',
    tag:   'Per assignment',
    price: 'Pay as you go',
    note:  'No subscription required',
    features: [
      'LMS integration',
      'Perplexity research',
      'DeepSeek writing',
      'DOCX download',
      'Email delivery',
      false,
      false,
    ],
  },
  {
    name:  'Scholar',
    tag:   'Best value',
    price: '$29',
    note:  '/month · 4 assignments',
    highlight: true,
    features: [
      'LMS integration',
      'Perplexity research',
      'DeepSeek writing',
      'DOCX download',
      'Email delivery',
      'LMS auto-submit',
      'WhatsApp notifications',
    ],
  },
  {
    name:  'Research',
    tag:   'Power users',
    price: '$59',
    note:  '/month · unlimited',
    features: [
      'LMS integration',
      'Perplexity research',
      'DeepSeek writing',
      'DOCX download',
      'Email delivery',
      'LMS auto-submit',
      'WhatsApp notifications',
    ],
  },
]

const featureLabels = [
  'LMS integration', 'Perplexity research', 'DeepSeek writing',
  'DOCX download', 'Email delivery', 'LMS auto-submit', 'WhatsApp notifications',
]

export function PricingSection() {
  const [level,    setLevel]    = useState<Level>('ug')
  const [deadline, setDeadline] = useState<DKey>('7d')
  const [pages,    setPages]    = useState(5)

  const rate  = RATES[deadline][level]
  const total = rate * pages

  return (
    <section id="pricing" className="section-padding bg-sand">
      <div className="container-custom">

        {/* Header */}
        <div className="max-w-xl mb-16">
          <p className="text-[10px] tracking-widest uppercase text-gold mb-4">Pricing</p>
          <h2 className="font-display text-5xl lg:text-6xl font-light text-charcoal leading-tight mb-5">
            Transparent
            <br />
            <span className="italic">pricing.</span>
          </h2>
          <p className="text-warmgray leading-relaxed">
            Calculate your cost instantly. No hidden fees — the agent price you see
            is the price you pay.
          </p>
        </div>

        {/* Calculator */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-border mb-20">

          {/* Controls */}
          <div className="bg-ivory p-8 space-y-7">
            <div>
              <label className="label-luxury">Academic Level</label>
              <div className="grid grid-cols-2 gap-px bg-border">
                {LEVELS.map(l => (
                  <button
                    key={l.key}
                    onClick={() => setLevel(l.key)}
                    className={`px-4 py-3 text-xs tracking-wider uppercase transition-colors
                                ${level === l.key
                                  ? 'bg-charcoal text-ivory'
                                  : 'bg-ivory text-warmgray hover:bg-cream'}`}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="label-luxury">Deadline</label>
              <div className="grid grid-cols-4 gap-px bg-border">
                {DEADLINES.map(d => (
                  <button
                    key={d.key}
                    onClick={() => setDeadline(d.key)}
                    className={`px-3 py-3 text-xs tracking-wider uppercase transition-colors
                                ${deadline === d.key
                                  ? 'bg-charcoal text-ivory'
                                  : 'bg-ivory text-warmgray hover:bg-cream'}`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="label-luxury">Pages</label>
              <div className="flex items-center gap-4">
                <button
                  onClick={() => setPages(p => Math.max(1, p - 1))}
                  className="w-10 h-10 border border-border text-warmgray hover:border-charcoal
                             hover:text-charcoal transition-colors text-xl leading-none"
                >
                  −
                </button>
                <span className="font-display text-3xl text-charcoal w-16 text-center">
                  {pages}
                </span>
                <button
                  onClick={() => setPages(p => Math.min(40, p + 1))}
                  className="w-10 h-10 border border-border text-warmgray hover:border-charcoal
                             hover:text-charcoal transition-colors text-xl leading-none"
                >
                  +
                </button>
                <span className="text-xs text-warmgray">
                  ≈ {pages * 275} words
                </span>
              </div>
            </div>
          </div>

          {/* Result */}
          <div className="bg-charcoal p-8 flex flex-col justify-between">
            <div>
              <p className="text-[10px] tracking-widest uppercase text-gold/60 mb-6">
                Estimated Total
              </p>
              <AnimatePresence mode="wait">
                <motion.div
                  key={total}
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 1.05 }}
                  transition={{ duration: 0.25 }}
                  className="font-display text-6xl text-ivory font-light mb-2"
                >
                  ${total.toFixed(0)}
                </motion.div>
              </AnimatePresence>
              <p className="text-sm text-ivory/40 mb-8">
                ${rate}/page × {pages} pages
              </p>
              <div className="space-y-3 text-sm text-ivory/60">
                <div className="flex justify-between border-b border-white/10 pb-3">
                  <span>Level</span>
                  <span className="text-ivory/80">{LEVELS.find(l => l.key === level)?.label}</span>
                </div>
                <div className="flex justify-between border-b border-white/10 pb-3">
                  <span>Deadline</span>
                  <span className="text-ivory/80">{DEADLINES.find(d => d.key === deadline)?.label}</span>
                </div>
                <div className="flex justify-between border-b border-white/10 pb-3">
                  <span>Pages</span>
                  <span className="text-ivory/80">{pages}</span>
                </div>
                <div className="flex justify-between font-medium">
                  <span className="text-ivory">Total</span>
                  <span className="text-gold">${total.toFixed(2)}</span>
                </div>
              </div>
            </div>
            <Link
              href={`/auth/register?level=${level}&pages=${pages}&deadline=${deadline}`}
              className="btn-gold mt-8 w-full justify-center"
            >
              Start This Order
            </Link>
          </div>
        </div>

        {/* Plans */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-px bg-border">
          {plans.map((plan, i) => (
            <motion.div
              key={plan.name}
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.6, delay: i * 0.1 }}
              className={`p-8 flex flex-col
                          ${plan.highlight ? 'bg-charcoal text-ivory' : 'bg-ivory'}`}
            >
              <div className="mb-8">
                <p className={`text-[10px] tracking-widest uppercase mb-2
                               ${plan.highlight ? 'text-gold' : 'text-gold'}`}>
                  {plan.tag}
                </p>
                <h3 className={`font-display text-2xl mb-1
                                ${plan.highlight ? 'text-ivory' : 'text-charcoal'}`}>
                  {plan.name}
                </h3>
                <div className={`text-3xl font-display font-light mt-4
                                 ${plan.highlight ? 'text-ivory' : 'text-charcoal'}`}>
                  {plan.price}
                </div>
                <p className={`text-sm mt-1
                               ${plan.highlight ? 'text-ivory/50' : 'text-warmgray'}`}>
                  {plan.note}
                </p>
              </div>

              <ul className="space-y-3 flex-1 mb-8">
                {featureLabels.map((feat, fi) => {
                  const included = plan.features[fi]
                  return (
                    <li key={feat} className="flex items-center gap-3">
                      {included
                        ? <Check size={13} className={plan.highlight ? 'text-gold' : 'text-olive'} />
                        : <Minus size={13} className="text-warmgray/30" />
                      }
                      <span className={`text-sm
                                        ${included
                                          ? plan.highlight ? 'text-ivory/80' : 'text-charcoal'
                                          : 'text-warmgray/40'}`}>
                        {feat}
                      </span>
                    </li>
                  )
                })}
              </ul>

              <Link
                href="/auth/register"
                className={plan.highlight ? 'btn-gold justify-center' : 'btn-outline justify-center'}
              >
                Get Started
              </Link>
            </motion.div>
          ))}
        </div>

      </div>
    </section>
  )
}
