'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Loader2, ArrowRight, Info, Eye, EyeOff,
  MonitorCheck, ExternalLink,
} from 'lucide-react'
import { createTest } from '@/lib/api'

const PLATFORM_PRESETS = [
  {
    label:       'Oracle MyLearn',
    platform_url: 'https://mylearn.oracle.com',
    placeholder:  'https://mylearn.oracle.com/ou/learning-path/…',
  },
  {
    label:       'Other Platform',
    platform_url: '',
    placeholder:  'https://platform.example.com/course/…',
  },
]

export default function NewTestPage() {
  const router = useRouter()

  useEffect(() => {
    if (!localStorage.getItem('auth_token')) router.push('/auth/login?redirect=/tests/new')
  }, [router])

  const [title,            setTitle]            = useState('')
  const [platformUrl,      setPlatformUrl]       = useState('https://mylearn.oracle.com')
  const [platformUsername, setPlatformUsername]  = useState('')
  const [platformPassword, setPlatformPassword]  = useState('')
  const [testUrl,          setTestUrl]           = useState('')
  const [instructions,     setInstructions]      = useState('')
  const [showPwd,          setShowPwd]           = useState(false)
  const [loading,          setLoading]           = useState(false)
  const [error,            setError]             = useState('')

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!title.trim())            { setError('Please enter a test title.'); return }
    if (!platformUrl.trim())      { setError('Platform URL is required.'); return }
    if (!platformUsername.trim()) { setError('Username / email is required.'); return }
    if (!platformPassword.trim()) { setError('Password is required.'); return }
    if (!testUrl.trim())          { setError('Test / learning path URL is required.'); return }

    setError(''); setLoading(true)
    try {
      const res = await createTest({
        title,
        platform_url:      platformUrl,
        platform_username: platformUsername,
        platform_password: platformPassword,
        test_url:          testUrl,
        instructions:      instructions || undefined,
      })
      router.push(`/tests/${res.data.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue test.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-ivory">
      <div className="max-w-3xl mx-auto px-8 py-12">

        {/* Header */}
        <div className="mb-10">
          <p className="text-[10px] tracking-widest uppercase text-gold mb-2">Online Tests</p>
          <h1 className="font-display text-4xl font-light text-charcoal">
            Run an online test
          </h1>
          <p className="text-warmgray text-sm mt-2">
            Provide your test platform credentials and the agent will log in,
            read the course content, and complete the assessment automatically.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-8">

          {error && (
            <div className="bg-rust/8 border border-rust/20 px-4 py-3 text-sm text-rust">
              {error}
            </div>
          )}

          {/* Platform selection */}
          <section className="border border-border p-6 space-y-5">
            <h2 className="font-display text-xl text-charcoal font-light">
              Platform
            </h2>

            {/* Quick-select presets */}
            <div className="grid grid-cols-2 gap-px bg-border">
              {PLATFORM_PRESETS.map(p => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => { if (p.platform_url) setPlatformUrl(p.platform_url) }}
                  className={`py-3 px-4 text-left transition-colors
                    ${platformUrl === p.platform_url && p.platform_url
                      ? 'bg-charcoal text-ivory'
                      : 'bg-ivory text-warmgray hover:bg-cream hover:text-charcoal'
                    }`}
                >
                  <div className="flex items-center gap-2">
                    <MonitorCheck size={13} className={platformUrl === p.platform_url && p.platform_url ? 'text-gold' : 'text-warmgray'} />
                    <span className="text-xs tracking-wide">{p.label}</span>
                  </div>
                </button>
              ))}
            </div>

            <div>
              <label className="label-luxury">Platform URL</label>
              <input
                className="input-luxury"
                value={platformUrl}
                onChange={e => setPlatformUrl(e.target.value)}
                placeholder="https://mylearn.oracle.com"
              />
            </div>
          </section>

          {/* Test details */}
          <section className="border border-border p-6 space-y-5">
            <h2 className="font-display text-xl text-charcoal font-light">
              Test Details
            </h2>

            <div>
              <label className="label-luxury">Test Title</label>
              <input
                className="input-luxury"
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder="e.g. AI for You — Training & Assessment"
              />
            </div>

            <div>
              <label className="label-luxury">Test / Learning Path URL</label>
              <input
                className="input-luxury"
                value={testUrl}
                onChange={e => setTestUrl(e.target.value)}
                placeholder="https://mylearn.oracle.com/ou/learning-path/ai-for-you-training-and-assessment/152600"
              />
              <p className="text-[11px] text-warmgray mt-1">
                Paste the full URL of the learning path or test you want completed.
              </p>
            </div>

            <div>
              <label className="label-luxury">
                Instructions{' '}
                <span className="text-warmgray normal-case tracking-normal text-xs font-normal">(optional)</span>
              </label>
              <textarea
                className="input-luxury min-h-[90px] resize-y"
                value={instructions}
                onChange={e => setInstructions(e.target.value)}
                placeholder="e.g. Complete all modules and the final assessment. Focus on the AI fundamentals section…"
              />
            </div>
          </section>

          {/* Credentials */}
          <section className="border border-border p-6 space-y-5">
            <div className="flex items-start gap-3 mb-2">
              <h2 className="font-display text-xl text-charcoal font-light">
                Credentials
              </h2>
            </div>

            <div className="bg-amber/8 border border-amber/20 px-4 py-3 flex gap-2">
              <Info size={14} className="text-amber mt-0.5 flex-shrink-0" />
              <p className="text-xs text-amber/90">
                Credentials are used only for this test session and never stored in plaintext logs.
                Use a dedicated app password if your platform supports it.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="label-luxury">Username / Email</label>
                <input
                  className="input-luxury"
                  value={platformUsername}
                  onChange={e => setPlatformUsername(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="off"
                />
              </div>
              <div>
                <label className="label-luxury">Password</label>
                <div className="relative">
                  <input
                    type={showPwd ? 'text' : 'password'}
                    className="input-luxury pr-10"
                    value={platformPassword}
                    onChange={e => setPlatformPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd(!showPwd)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-warmgray hover:text-charcoal transition-colors"
                  >
                    {showPwd ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Preview / submit */}
          <div className="flex items-center justify-between gap-6">
            <div className="text-xs text-warmgray space-y-1">
              {testUrl && (
                <a
                  href={testUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-gold/80 hover:text-gold transition-colors"
                >
                  <ExternalLink size={11} />
                  Preview test URL
                </a>
              )}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn-gold disabled:opacity-50"
            >
              {loading
                ? <><Loader2 size={14} className="animate-spin" /> Queuing…</>
                : <>Run Test <ArrowRight size={14} /></>
              }
            </button>
          </div>

        </form>
      </div>
    </div>
  )
}
