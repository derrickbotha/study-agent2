'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Loader2, ArrowRight, ChevronDown, Info,
  Globe, MessageSquare, Bell, Mail, Download,
} from 'lucide-react'
import { createJob } from '@/lib/api'
import {
  DEADLINE_LABELS, DEADLINE_KEYS, type DeadlineKey,
  calculateSuggestedPrice, deadlineKeyToIso, getPerPageRateByKey,
} from '@/lib/pricing'
import { formatCurrency } from '@/lib/utils'

const SUBJECTS = [
  'Computer Science', 'Economics', 'Medicine', 'Law', 'Engineering',
  'Physics', 'Literature', 'Psychology', 'History', 'Business',
  'Mathematics', 'Biology', 'Chemistry', 'Sociology', 'Political Science',
  'Data Science', 'Environmental Science', 'Nursing', 'Education', 'Other',
]

const LEVELS = [
  'High School', 'Undergraduate 1-2', 'Undergraduate 3-4',
  'Graduate', 'PhD', 'Professional',
]

const PAPER_TYPES = [
  'Essay', 'Research Paper', 'Thesis', 'Dissertation',
  'Coursework', 'Assignment', 'Case Study', 'Literature Review', 'Lab Report',
]

const CITATION_STYLES = ['Harvard', 'APA', 'MLA', 'Chicago', 'Vancouver', 'IEEE']

const DELIVERY_OPTIONS = [
  { key: 'download',   icon: Download,      label: 'Download',        sub: 'DOCX in your account' },
  { key: 'email',      icon: Mail,          label: 'Email',           sub: 'Sent to your email' },
  { key: 'lms',        icon: Globe,         label: 'LMS Submit',      sub: 'Auto-submitted for you' },
  { key: 'whatsapp',   icon: MessageSquare, label: 'WhatsApp',        sub: 'Completion alert' },
]

export default function NewJobPage() {
  const router = useRouter()

  // Auth guard
  useEffect(() => {
    if (!localStorage.getItem('auth_token')) router.push('/auth/login?redirect=/jobs/new')
  }, [router])

  // Form state
  const [title,         setTitle]         = useState('')
  const [description,   setDescription]   = useState('')
  const [subject,       setSubject]        = useState('Computer Science')
  const [academicLevel, setAcademicLevel]  = useState('Undergraduate 3-4')
  const [deadlineKey,   setDeadlineKey]    = useState<DeadlineKey>('7d')
  const [pages,         setPages]          = useState(5)
  const [paperType,     setPaperType]      = useState('Essay')
  const [citationStyle, setCitationStyle]  = useState('Harvard')
  const [customPrice,   setCustomPrice]    = useState('')

  // LMS integration
  const [lmsEnabled,  setLmsEnabled]  = useState(false)
  const [lmsUrl,      setLmsUrl]      = useState('')
  const [lmsUser,     setLmsUser]     = useState('')
  const [lmsPassword, setLmsPassword] = useState('')
  const [lmsAssignId, setLmsAssignId] = useState('')
  const [showLmsPwd,  setShowLmsPwd]  = useState(false)

  // Additional context
  const [context,     setContext]     = useState('')

  // Delivery
  const [delivery,    setDelivery]    = useState<Set<string>>(new Set(['download']))
  const [notifyPhone, setNotifyPhone] = useState('')

  // Submission
  const [loading,     setLoading]     = useState(false)
  const [error,       setError]       = useState('')

  // Pricing
  const suggested     = calculateSuggestedPrice(academicLevel, pages, deadlineKeyToIso(deadlineKey))
  const rate          = getPerPageRateByKey(academicLevel, deadlineKey)
  const customNum     = customPrice ? parseFloat(customPrice) : null
  const discountRate  = suggested < 50 ? 0.099 : 0.065
  const minPrice      = Math.max(1, suggested * (1 - discountRate))
  const belowFloor    = customNum !== null && customNum < minPrice
  const finalPrice    = customNum !== null && !belowFloor ? customNum : suggested

  function toggleDelivery(key: string) {
    setDelivery(prev => {
      const next = new Set(prev)
      if (next.has(key)) {
        if (next.size === 1) return prev   // always keep at least one
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!title.trim())       { setError('Please enter a job title.'); return }
    if (!description.trim()) { setError('Please describe the assignment.'); return }
    if (belowFloor)          { setError(`Minimum price is ${formatCurrency(minPrice)}.`); return }
    setError(''); setLoading(true)

    try {
      const payload = {
        title,
        description: description +
          (context ? `\n\n--- Additional Context ---\n${context}` : '') +
          (lmsEnabled ? `\n\n--- LMS Config ---\nURL: ${lmsUrl}\nAssign ID: ${lmsAssignId}` : ''),
        subject,
        academic_level: academicLevel,
        proposed_price: finalPrice,
        deadline: deadlineKeyToIso(deadlineKey),
        paper_type: paperType,
        citation_style: citationStyle,
        delivery_options: Array.from(delivery),
        lms_enabled:   lmsEnabled,
        lms_url:       lmsEnabled ? lmsUrl       : undefined,
        lms_username:  lmsEnabled ? lmsUser      : undefined,
        lms_password:  lmsEnabled ? lmsPassword  : undefined,
        lms_assign_id: lmsEnabled ? lmsAssignId  : undefined,
        notify_phone:  notifyPhone || undefined,
      }
      await createJob(payload as Parameters<typeof createJob>[0])
      router.push('/jobs/mine')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post job.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-ivory">
      <div className="max-w-5xl mx-auto px-8 py-12">

        {/* Header */}
        <div className="mb-10">
          <p className="text-[10px] tracking-widest uppercase text-gold mb-2">New Assignment</p>
          <h1 className="font-display text-4xl font-light text-charcoal">
            Post a job to the agent
          </h1>
          <p className="text-warmgray text-sm mt-2">
            Fill in your assignment details — the pipeline will handle the rest.
          </p>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-8">

            {/* ── Left column ── */}
            <div className="space-y-8">

              {error && (
                <div className="bg-rust/8 border border-rust/20 px-4 py-3 text-sm text-rust">
                  {error}
                </div>
              )}

              {/* Assignment details */}
              <section className="border border-border p-6 space-y-5">
                <h2 className="font-display text-xl text-charcoal font-light mb-2">
                  Assignment Details
                </h2>

                <div>
                  <label className="label-luxury">Assignment Title</label>
                  <input className="input-luxury" value={title}
                         onChange={e => setTitle(e.target.value)}
                         placeholder="e.g. Week 3 Formative Assessment — R Programming" />
                </div>

                <div>
                  <label className="label-luxury">Brief / Instructions</label>
                  <textarea
                    className="input-luxury min-h-[140px] resize-y"
                    value={description}
                    onChange={e => setDescription(e.target.value)}
                    placeholder="Paste the full assignment prompt here. Include any rubric or marking criteria…"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="label-luxury">Subject</label>
                    <select className="input-luxury" value={subject}
                            onChange={e => setSubject(e.target.value)}>
                      {SUBJECTS.map(s => <option key={s}>{s}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label-luxury">Paper Type</label>
                    <select className="input-luxury" value={paperType}
                            onChange={e => setPaperType(e.target.value)}>
                      {PAPER_TYPES.map(p => <option key={p}>{p}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label-luxury">Citation Style</label>
                    <select className="input-luxury" value={citationStyle}
                            onChange={e => setCitationStyle(e.target.value)}>
                      {CITATION_STYLES.map(c => <option key={c}>{c}</option>)}
                    </select>
                  </div>
                </div>
              </section>

              {/* Order config */}
              <section className="border border-border p-6 space-y-5">
                <h2 className="font-display text-xl text-charcoal font-light mb-2">
                  Order Configuration
                </h2>

                <div>
                  <label className="label-luxury">Academic Level</label>
                  <div className="grid grid-cols-3 gap-px bg-border">
                    {LEVELS.map(l => (
                      <button key={l} type="button" onClick={() => { setAcademicLevel(l); setCustomPrice('') }}
                              className={`py-2.5 px-3 text-xs tracking-wide uppercase transition-colors
                                          ${academicLevel === l ? 'bg-charcoal text-ivory' : 'bg-ivory text-warmgray hover:bg-cream'}`}>
                        {l}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="label-luxury">
                    Pages <span className="text-warmgray normal-case tracking-normal">
                      ({pages * 275} words)
                    </span>
                  </label>
                  <div className="flex items-center gap-4">
                    <button type="button" onClick={() => { setPages(p => Math.max(1, p - 1)); setCustomPrice('') }}
                            className="w-10 h-10 border border-border text-warmgray hover:border-charcoal
                                       hover:text-charcoal transition-colors text-xl">−</button>
                    <span className="font-display text-3xl text-charcoal w-12 text-center">{pages}</span>
                    <button type="button" onClick={() => { setPages(p => Math.min(40, p + 1)); setCustomPrice('') }}
                            className="w-10 h-10 border border-border text-warmgray hover:border-charcoal
                                       hover:text-charcoal transition-colors text-xl">+</button>
                  </div>
                </div>

                <div>
                  <label className="label-luxury">Deadline</label>
                  <div className="grid grid-cols-4 gap-px bg-border">
                    {DEADLINE_KEYS.slice().reverse().map(k => (
                      <button key={k} type="button" onClick={() => { setDeadlineKey(k); setCustomPrice('') }}
                              className={`py-2.5 px-3 text-xs tracking-wide uppercase transition-colors
                                          ${deadlineKey === k ? 'bg-charcoal text-ivory' : 'bg-ivory text-warmgray hover:bg-cream'}`}>
                        {DEADLINE_LABELS[k]}
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              {/* Additional context */}
              <section className="border border-border p-6">
                <h2 className="font-display text-xl text-charcoal font-light mb-2">
                  Additional Context{' '}
                  <span className="text-sm font-sans text-warmgray font-normal">(optional)</span>
                </h2>
                <p className="text-xs text-warmgray mb-4">
                  Provide any extra background — lecture notes, reading list, professor preferences.
                  This is fed directly into the DeepSeek context window.
                </p>
                <textarea
                  className="input-luxury min-h-[100px] resize-y"
                  value={context}
                  onChange={e => setContext(e.target.value)}
                  placeholder="e.g. We covered Nyquist theorem in week 2. Prof. prefers real-world examples. Use at least 6 peer-reviewed sources…"
                />
              </section>

              {/* LMS integration */}
              <section className="border border-border p-6">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="font-display text-xl text-charcoal font-light">
                      LMS Integration
                    </h2>
                    <p className="text-xs text-warmgray mt-1">
                      Agent auto-submits directly to your Moodle / Canvas
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLmsEnabled(!lmsEnabled)}
                    className={`relative w-11 h-6 transition-colors duration-200
                                ${lmsEnabled ? 'bg-charcoal' : 'bg-border'}`}
                  >
                    <span className={`absolute top-1 w-4 h-4 bg-ivory transition-transform duration-200
                                      ${lmsEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
                  </button>
                </div>

                <AnimatePresence>
                  {lmsEnabled && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="space-y-4 overflow-hidden"
                    >
                      <div className="bg-amber/8 border border-amber/20 px-4 py-3 flex gap-2">
                        <Info size={14} className="text-amber mt-0.5 flex-shrink-0" />
                        <p className="text-xs text-amber/90">
                          Credentials are encrypted in transit and never stored in plaintext.
                          Use a dedicated app password if your LMS supports it.
                        </p>
                      </div>

                      <div>
                        <label className="label-luxury">LMS URL</label>
                        <input className="input-luxury" value={lmsUrl} onChange={e => setLmsUrl(e.target.value)}
                               placeholder="https://moodle.youruni.edu" />
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label className="label-luxury">Username</label>
                          <input className="input-luxury" value={lmsUser} onChange={e => setLmsUser(e.target.value)}
                                 placeholder="student_id" autoComplete="off" />
                        </div>
                        <div>
                          <label className="label-luxury">Password</label>
                          <div className="relative">
                            <input
                              type={showLmsPwd ? 'text' : 'password'}
                              className="input-luxury pr-10"
                              value={lmsPassword}
                              onChange={e => setLmsPassword(e.target.value)}
                              placeholder="••••••••"
                              autoComplete="new-password"
                            />
                            <button type="button" onClick={() => setShowLmsPwd(!showLmsPwd)}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-warmgray text-xs">
                              {showLmsPwd ? 'hide' : 'show'}
                            </button>
                          </div>
                        </div>
                      </div>
                      <div>
                        <label className="label-luxury">Assignment ID or URL</label>
                        <input className="input-luxury" value={lmsAssignId} onChange={e => setLmsAssignId(e.target.value)}
                               placeholder="https://…/mod/assign/view.php?id=680893 or just 680893" />
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </section>

              {/* Delivery & notifications */}
              <section className="border border-border p-6">
                <h2 className="font-display text-xl text-charcoal font-light mb-4">
                  Delivery & Notifications
                </h2>
                <div className="grid grid-cols-2 gap-px bg-border mb-5">
                  {DELIVERY_OPTIONS.map(opt => {
                    const Icon    = opt.icon
                    const active  = delivery.has(opt.key)
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => toggleDelivery(opt.key)}
                        className={`flex items-start gap-3 p-4 text-left transition-colors
                                    ${active ? 'bg-charcoal text-ivory' : 'bg-ivory text-charcoal hover:bg-cream'}`}
                      >
                        <Icon size={15} className={active ? 'text-gold mt-0.5' : 'text-warmgray mt-0.5'} />
                        <div>
                          <div className="text-xs tracking-wide font-medium">{opt.label}</div>
                          <div className={`text-[11px] mt-0.5 ${active ? 'text-ivory/50' : 'text-warmgray'}`}>
                            {opt.sub}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
                {(delivery.has('whatsapp')) && (
                  <div>
                    <label className="label-luxury">Phone Number (WhatsApp / SMS)</label>
                    <input
                      className="input-luxury"
                      value={notifyPhone}
                      onChange={e => setNotifyPhone(e.target.value)}
                      placeholder="+44 7700 900000"
                    />
                  </div>
                )}
              </section>
            </div>

            {/* ── Right column — Price card ── */}
            <div className="lg:sticky lg:top-8 space-y-4 self-start">
              <div className="bg-charcoal text-ivory p-7">
                <p className="text-[10px] tracking-widest uppercase text-gold/60 mb-5">
                  Order Summary
                </p>

                <AnimatePresence mode="wait">
                  <motion.div
                    key={finalPrice}
                    initial={{ opacity: 0, scale: 0.92 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className="font-display text-5xl font-light mb-1"
                  >
                    {formatCurrency(finalPrice)}
                  </motion.div>
                </AnimatePresence>
                <p className="text-xs text-ivory/40 mb-6">
                  {formatCurrency(rate)}/page × {pages} pages
                </p>

                <div className="space-y-3 text-xs text-ivory/60 border-t border-white/10 pt-4 mb-5">
                  {[
                    ['Level',    academicLevel],
                    ['Deadline', DEADLINE_LABELS[deadlineKey]],
                    ['Pages',    String(pages)],
                    ['Type',     paperType],
                    ['Citation', citationStyle],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between">
                      <span>{k}</span>
                      <span className="text-ivory/80">{v}</span>
                    </div>
                  ))}
                  <div className="flex justify-between pt-3 border-t border-white/10 text-sm">
                    <span className="text-ivory">Total</span>
                    <span className="text-gold font-medium">{formatCurrency(finalPrice)}</span>
                  </div>
                </div>

                {/* Custom price override */}
                <div className="mb-5">
                  <label className="label-luxury text-ivory/40">
                    Custom Price Override
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-ivory/30">$</span>
                    <input
                      type="number"
                      className="input-luxury bg-white/5 border-white/10 text-ivory
                                 placeholder:text-ivory/20 pl-7"
                      value={customPrice}
                      onChange={e => setCustomPrice(e.target.value)}
                      placeholder={String(suggested.toFixed(2))}
                      min={minPrice.toFixed(2)}
                      step="0.01"
                    />
                  </div>
                  {belowFloor && (
                    <p className="text-[11px] text-rust/80 mt-1">
                      Min: {formatCurrency(minPrice)}
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading || belowFloor}
                  className="btn-gold w-full justify-center disabled:opacity-50"
                >
                  {loading
                    ? <><Loader2 size={14} className="animate-spin" /> Posting…</>
                    : <>Post to Agent <ArrowRight size={14} /></>
                  }
                </button>

                <p className="text-[10px] text-ivory/30 text-center mt-4 leading-relaxed">
                  No charge until you approve the delivered work
                </p>
              </div>

              {/* LMS status indicator */}
              {lmsEnabled && lmsUrl && (
                <div className="border border-olive/30 bg-olive/5 px-4 py-3">
                  <div className="flex items-center gap-2 text-xs text-olive">
                    <Globe size={12} />
                    LMS auto-submit enabled
                  </div>
                  <p className="text-[11px] text-warmgray mt-1 truncate">{lmsUrl}</p>
                </div>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
