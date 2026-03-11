'use client'

import Link from 'next/link'
import { motion } from 'framer-motion'
import { ArrowRight } from 'lucide-react'

export function FinalCTA() {
  return (
    <section className="section-padding bg-ivory border-t border-border">
      <div className="container-custom">
        <div className="max-w-2xl">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.8 }}
          >
            <div className="w-10 h-px bg-gold mb-8" />
            <h2 className="font-display text-5xl lg:text-6xl font-light text-charcoal
                           leading-tight mb-6">
              Your assignment,
              <br />
              <span className="italic text-gold">delivered tonight.</span>
            </h2>
            <p className="text-warmgray leading-relaxed mb-10 max-w-md">
              Join students who skip the library at midnight. Post your job,
              go to sleep, and wake up to a submitted assignment and a WhatsApp confirmation.
            </p>
            <div className="flex flex-wrap gap-4 items-center mb-10">
              <Link href="/auth/register" className="btn-primary">
                Post Your First Job
                <ArrowRight size={14} />
              </Link>
              <Link href="/#pricing" className="btn-ghost">
                View pricing
                <ArrowRight size={14} />
              </Link>
            </div>
            <div className="flex flex-wrap gap-6">
              {[
                'No subscription required',
                'LMS auto-submit',
                'WhatsApp updates',
              ].map(t => (
                <span key={t} className="flex items-center gap-2 text-xs text-warmgray">
                  <span className="w-1 h-1 rounded-full bg-gold" />
                  {t}
                </span>
              ))}
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  )
}
