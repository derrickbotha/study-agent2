'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { useParams, useRouter }   from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Loader2, ArrowLeft, RefreshCw, CheckCircle,
  AlertCircle, MonitorCheck, Trophy, ExternalLink,
  Terminal,
} from 'lucide-react'
import Link from 'next/link'
import { getTestProgress, type TestProgress } from '@/lib/api'
import { formatDate } from '@/lib/utils'

const STATUS_META: Record<string, { label: string; badge: string }> = {
  queued:    { label: 'Queued',     badge: 'badge-pending' },
  running:   { label: 'Running',    badge: 'badge-info'    },
  completed: { label: 'Completed',  badge: 'badge-active'  },
  failed:    { label: 'Failed',     badge: 'badge-error'   },
}

function ScoreCard({ result }: { result: NonNullable<TestProgress['result']> }) {
  const pct  = result.percentage
  const raw  = result.raw

  return (
    <div className="bg-charcoal text-ivory p-6">
      <p className="text-[10px] tracking-widest uppercase text-gold/60 mb-4">Result</p>

      {pct != null ? (
        <>
          <div className="font-display text-5xl font-light mb-1 text-gold">{pct}%</div>
          {result.score != null && result.total != null && (
            <p className="text-xs text-ivory/50 mb-4">{result.score} / {result.total} correct</p>
          )}
          <div className="h-1 bg-white/10 mb-4">
            <motion.div
              className={`h-full ${pct >= 70 ? 'bg-olive' : pct >= 50 ? 'bg-gold' : 'bg-rust'}`}
              initial={{ width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={{ duration: 0.8, ease: 'easeOut' }}
            />
          </div>
        </>
      ) : (
        <div className="font-display text-2xl font-light mb-4 text-ivory/80">
          {raw || 'Completed'}
        </div>
      )}

      <div className="space-y-2 text-xs text-ivory/50 border-t border-white/10 pt-4">
        {result.answersGiven > 0 && (
          <div className="flex justify-between">
            <span>Answers given</span>
            <span className="text-ivory/80">{result.answersGiven}</span>
          </div>
        )}
        {result.modules > 0 && (
          <div className="flex justify-between">
            <span>Modules read</span>
            <span className="text-ivory/80">{result.modules}</span>
          </div>
        )}
        {result.transcriptWords > 0 && (
          <div className="flex justify-between">
            <span>Transcript words</span>
            <span className="text-ivory/80">{result.transcriptWords.toLocaleString()}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span>Submitted</span>
          <span className={result.submitted ? 'text-olive' : 'text-warmgray'}>
            {result.submitted ? 'Yes' : 'No'}
          </span>
        </div>
      </div>

      {result.screenshotPath && (
        <a
          href={`/${result.screenshotPath.replace('./uploads/', 'uploads/')}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4 flex items-center gap-2 text-xs text-gold/70 hover:text-gold transition-colors"
        >
          <ExternalLink size={11} />
          View screenshot evidence
        </a>
      )}
    </div>
  )
}

export default function TestDetailPage() {
  const params = useParams()
  const router = useRouter()
  const id     = params.id as string

  const [progress, setProgress]   = useState<TestProgress | null>(null)
  const [loading,  setLoading]    = useState(true)
  const [error,    setError]      = useState('')
  const logRef                    = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    try {
      const res = await getTestProgress(id)
      setProgress(res.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load test.')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    if (!localStorage.getItem('auth_token')) { router.push('/auth/login'); return }
    load()
  }, [load, router])

  // Auto-scroll log to bottom
  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight
    }
  }, [progress?.log_lines.length])

  // Poll while running
  useEffect(() => {
    if (!progress || progress.status === 'completed' || progress.status === 'failed') return
    const t = setInterval(load, 3000)
    return () => clearInterval(t)
  }, [progress, load])

  if (loading) return (
    <div className="min-h-screen bg-ivory flex items-center justify-center">
      <Loader2 size={20} className="animate-spin text-gold" />
    </div>
  )

  if (error || !progress) return (
    <div className="min-h-screen bg-ivory px-8 py-12">
      <div className="border border-rust/20 bg-rust/5 px-5 py-4 text-sm text-rust max-w-xl">
        {error || 'Test not found.'}
      </div>
    </div>
  )

  const meta    = STATUS_META[progress.status] ?? STATUS_META['queued']
  const isDone  = progress.status === 'completed'
  const isFail  = progress.status === 'failed'
  const running = progress.status === 'queued' || progress.status === 'running'

  // Derive a rough progress % from log lines (0→100 over expected ~20 log entries)
  const approxPct = isDone ? 100 : Math.min(90, Math.round((progress.log_lines.length / 25) * 100))

  return (
    <div className="min-h-screen bg-ivory px-8 py-12">
      <div className="max-w-4xl">

        <Link href="/tests/mine" className="btn-ghost mb-8 inline-flex">
          <ArrowLeft size={14} /> Back to Tests
        </Link>

        {/* Header */}
        <div className="flex items-start justify-between gap-6 mb-8">
          <div>
            <span className={`badge ${meta.badge} text-[10px] mb-3`}>{meta.label}</span>
            <h1 className="font-display text-3xl text-charcoal font-light leading-tight">
              Online Test Session
            </h1>
            <div className="text-xs text-warmgray mt-2 flex items-center gap-2">
              <MonitorCheck size={12} />
              Oracle MyLearn — AI for You
            </div>
          </div>
          {running && (
            <button onClick={load} className="btn-ghost border border-border px-3 py-2">
              <RefreshCw size={13} />
            </button>
          )}
        </div>

        {/* Progress bar */}
        {running && (
          <div className="mb-8">
            <div className="flex justify-between text-xs text-warmgray mb-2">
              <span>Running test pipeline…</span>
              <span>~{approxPct}%</span>
            </div>
            <div className="h-px bg-border overflow-hidden">
              <motion.div
                className="h-full bg-gold progress-running"
                initial={{ width: 0 }}
                animate={{ width: `${approxPct}%` }}
                transition={{ duration: 0.6 }}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_260px] gap-8">

          {/* Live log */}
          <div>
            <div className="flex items-center gap-2 mb-3">
              <Terminal size={14} className="text-warmgray" />
              <h2 className="font-display text-xl text-charcoal font-light">Live Log</h2>
              {running && (
                <span className="text-[10px] uppercase tracking-widest text-gold animate-pulse ml-2">
                  live
                </span>
              )}
            </div>

            <div
              ref={logRef}
              className="border border-border bg-deep text-ivory/80 font-mono text-[11px]
                         leading-relaxed p-4 h-[460px] overflow-y-auto space-y-0.5"
            >
              {progress.log_lines.length === 0 ? (
                <span className="text-ivory/30">Waiting for agent to start…</span>
              ) : (
                progress.log_lines.map((line, i) => {
                  const isError = /error|fail|exception/i.test(line)
                  const isGood  = /complete|success|ready|score|result/i.test(line)
                  const isStep  = line.includes('Step ')
                  return (
                    <div
                      key={i}
                      className={
                        isError ? 'text-rust/90' :
                        isGood  ? 'text-olive/90' :
                        isStep  ? 'text-gold/80 font-medium' :
                        'text-ivory/60'
                      }
                    >
                      {line.replace(/^\[\d{4}-\d{2}-\d{2}T[\d:.Z]+\] /, '')}
                    </div>
                  )
                })
              )}
              {running && (
                <div className="flex items-center gap-1.5 text-gold/60 pt-1">
                  <Loader2 size={10} className="animate-spin" />
                  <span>processing…</span>
                </div>
              )}
            </div>

            {/* Error */}
            {isFail && progress.error && (
              <div className="mt-4 border border-rust/20 bg-rust/5 px-4 py-3 text-sm text-rust">
                <div className="flex items-center gap-2 font-medium mb-1">
                  <AlertCircle size={14} /> Pipeline error
                </div>
                {progress.error}
              </div>
            )}

            {/* Success banner */}
            {isDone && progress.result && (
              <div className="mt-4 border border-olive/20 bg-olive/5 px-4 py-3">
                <div className="flex items-center gap-2 text-sm text-olive font-medium">
                  <CheckCircle size={14} />
                  Test completed successfully
                  {progress.result.percentage != null && (
                    <span className="font-display text-lg ml-auto">{progress.result.percentage}%</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right sidebar */}
          <div className="space-y-4">
            {isDone && progress.result ? (
              <ScoreCard result={progress.result} />
            ) : (
              <div className="bg-charcoal text-ivory p-6">
                <p className="text-[10px] tracking-widest uppercase text-gold/60 mb-4">Status</p>
                <div className="flex items-center gap-2">
                  {running
                    ? <Loader2 size={18} className="text-gold animate-spin" />
                    : isFail
                      ? <AlertCircle size={18} className="text-rust" />
                      : <MonitorCheck size={18} className="text-ivory/40" />
                  }
                  <span className="font-display text-lg">{meta.label}</span>
                </div>
                {running && (
                  <p className="text-xs text-ivory/40 mt-3">
                    The agent is logging in and working through the test. This usually takes 3–8 minutes.
                  </p>
                )}
              </div>
            )}

            {/* Steps legend */}
            <div className="border border-border p-4 space-y-3">
              <p className="text-[10px] tracking-widest uppercase text-warmgray">What the agent does</p>
              {[
                { n: '01', label: 'Login via Oracle IDCS SSO' },
                { n: '02', label: 'Enumerate learning path modules' },
                { n: '03', label: 'Extract transcripts & content' },
                { n: '04', label: 'Extract quiz questions' },
                { n: '05', label: 'Claude answers questions' },
                { n: '06', label: 'Submit & capture result' },
              ].map(s => (
                <div key={s.n} className="flex items-center gap-3 text-xs text-warmgray">
                  <span className="text-[10px] font-mono text-gold/60 w-5 flex-shrink-0">{s.n}</span>
                  {s.label}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
