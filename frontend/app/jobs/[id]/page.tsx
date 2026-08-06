'use client'

import { useEffect, useState, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Loader2, Download, RefreshCw, ArrowLeft,
  Globe, Search, PenLine, FileText, ShieldCheck,
  Upload, MessageCircle, Database, CheckCircle,
  AlertCircle, Clock, ChevronDown, ChevronUp,
  ExternalLink,
} from 'lucide-react'
import Link from 'next/link'
import { getJob, getJobPipeline, type JobData } from '@/lib/api'
import { formatDate, formatCurrency, formatRelativeDate } from '@/lib/utils'

// ─── Types ────────────────────────────────────────────────────────
type StepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped'

interface PipelineStep {
  key:        string
  label:      string
  tech:       string
  status:     StepStatus
  started_at: string | null
  ended_at:   string | null
  note:       string | null
  duration_s: number | null
}

interface PipelineData {
  status:       string
  steps:        PipelineStep[]
  download_url: string | null
  submit_url:   string | null
  lms_status:   string | null
  error:        string | null
}

// Rewrite backend-absolute upload URLs to use the Next.js proxy
function proxyUploadUrl(url: string | null): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    if (parsed.pathname.startsWith('/uploads/')) return parsed.pathname
  } catch {}
  return url
}

// ─── Step icon map ─────────────────────────────────────────────────
const STEP_ICONS: Record<string, React.ElementType> = {
  lms_scraping:        Globe,
  knowledge_graph:     Database,
  researching:         Search,
  writing:             PenLine,
  creating_document:   FileText,
  verifying_citations: ShieldCheck,
  submitting:          Upload,
  notifying:           MessageCircle,
}

const JOB_STATUS_META: Record<string, { label: string; badge: string }> = {
  queued:              { label: 'Queued',    badge: 'badge-pending' },
  lms_scraping:        { label: 'Scraping',  badge: 'badge-info' },
  researching:         { label: 'Research',  badge: 'badge-info' },
  writing:             { label: 'Writing',   badge: 'badge-info' },
  creating_document:   { label: 'Creating',  badge: 'badge-info' },
  verifying_citations: { label: 'Verifying', badge: 'badge-info' },
  submitting:          { label: 'Submitting',badge: 'badge-info' },
  completed:           { label: 'Completed', badge: 'badge-active' },
  submitted:           { label: 'Submitted', badge: 'badge-active' },
  failed:              { label: 'Failed',    badge: 'badge-error' },
  open:                { label: 'Open',      badge: 'badge-pending' },
}

// ─── Pipeline step component ───────────────────────────────────────
function PipelineStepRow({ step }: { step: PipelineStep }) {
  const [open, setOpen] = useState(false)
  const Icon = STEP_ICONS[step.key] ?? FileText

  const cls =
    step.status === 'completed' ? 'pipeline-step done' :
    step.status === 'running'   ? 'pipeline-step active' :
    step.status === 'failed'    ? 'pipeline-step failed' :
    'pipeline-step'

  const iconCls =
    step.status === 'completed' ? 'text-olive' :
    step.status === 'running'   ? 'text-gold' :
    step.status === 'failed'    ? 'text-rust' :
    'text-border'

  const statusIcon =
    step.status === 'completed' ? <CheckCircle size={14} className="text-olive" /> :
    step.status === 'running'   ? <Loader2 size={14} className="text-gold animate-spin" /> :
    step.status === 'failed'    ? <AlertCircle size={14} className="text-rust" /> :
    <Clock size={14} className="text-border" />

  return (
    <div className={cls}>
      <div className={`w-9 h-9 border flex items-center justify-center flex-shrink-0 ${iconCls}
                       ${step.status === 'completed' ? 'border-olive/30' :
                         step.status === 'running'   ? 'border-gold/40' :
                         step.status === 'failed'    ? 'border-rust/30' : 'border-border'}`}>
        <Icon size={15} />
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm text-charcoal tracking-wide">{step.label}</div>
            <div className="text-[11px] text-warmgray">{step.tech}</div>
          </div>
          <div className="flex items-center gap-3 flex-shrink-0">
            {step.duration_s !== null && step.status === 'completed' && (
              <span className="text-[10px] text-warmgray">{step.duration_s}s</span>
            )}
            {statusIcon}
            {step.note && (
              <button onClick={() => setOpen(!open)}
                      className="text-warmgray hover:text-charcoal transition-colors">
                {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            )}
          </div>
        </div>
        <AnimatePresence>
          {open && step.note && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="mt-3 text-xs text-warmgray bg-sand px-3 py-2 font-mono
                              whitespace-pre-wrap border-l-2 border-gold/30">
                {step.note}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

// ─── Main page ─────────────────────────────────────────────────────
export default function JobDetailPage() {
  const params = useParams()
  const router = useRouter()
  const id     = params.id as string

  const [job,      setJob]      = useState<JobData | null>(null)
  const [pipeline, setPipeline] = useState<PipelineData | null>(null)
  const [loading,  setLoading]  = useState(true)
  const [error,    setError]    = useState('')

  const load = useCallback(async () => {
    try {
      const [jobRes, pipeRes] = await Promise.allSettled([
        getJob(id),
        getJobPipeline(id),
      ])
      if (jobRes.status === 'fulfilled' && jobRes.value.data)
        setJob(jobRes.value.data)
      if (pipeRes.status === 'fulfilled' && pipeRes.value.data)
        setPipeline(pipeRes.value.data as PipelineData)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load job.')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    if (!localStorage.getItem('auth_token')) { router.push('/auth/login'); return }
    load()
  }, [load, router])

  // Auto-refresh while job is running
  useEffect(() => {
    const running = ['queued','lms_scraping','researching','writing',
                     'creating_document','verifying_citations','submitting']
    if (!job || !running.includes(job.status)) return
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [job, load])

  if (loading) return (
    <div className="min-h-screen bg-ivory flex items-center justify-center">
      <Loader2 size={20} className="animate-spin text-gold" />
    </div>
  )

  if (error || !job) return (
    <div className="min-h-screen bg-ivory px-8 py-12">
      <div className="border border-rust/20 bg-rust/5 px-5 py-4 text-sm text-rust max-w-xl">
        {error || 'Job not found.'}
      </div>
    </div>
  )

  const meta    = JOB_STATUS_META[job.status] ?? JOB_STATUS_META['open']
  const isDone  = job.status === 'completed' || job.status === 'submitted'
  const isFail  = job.status === 'failed'
  const running = ['queued','lms_scraping','researching','writing',
                   'creating_document','verifying_citations','submitting'].includes(job.status)

  const completedSteps = pipeline?.steps.filter(s => s.status === 'completed').length ?? 0
  const totalSteps     = pipeline?.steps.length ?? 8
  const progress       = Math.round((completedSteps / totalSteps) * 100)

  return (
    <div className="min-h-screen bg-ivory px-8 py-12">
      <div className="max-w-4xl">

        {/* Back */}
        <Link href="/jobs/mine"
              className="btn-ghost mb-8 inline-flex">
          <ArrowLeft size={14} /> Back to Jobs
        </Link>

        {/* Header */}
        <div className="flex items-start justify-between gap-6 mb-8">
          <div>
            <span className={`badge ${meta.badge} text-[10px] mb-3`}>{meta.label}</span>
            <h1 className="font-display text-3xl text-charcoal font-light leading-tight">
              {job.title}
            </h1>
            <div className="text-xs text-warmgray mt-2 flex flex-wrap gap-3">
              <span>{job.subject}</span>
              <span>·</span>
              <span>{job.academic_level}</span>
              <span>·</span>
              <span>Due {formatRelativeDate(job.deadline)}</span>
              <span>·</span>
              <span>Posted {formatDate(job.created_at)}</span>
            </div>
          </div>
          <div className="flex gap-3 flex-shrink-0">
            {running && (
              <button onClick={load} className="btn-ghost border border-border px-3 py-2">
                <RefreshCw size={13} />
              </button>
            )}
            {isDone && pipeline?.download_url && (
              <a href={proxyUploadUrl(pipeline.download_url) ?? '#'}
                 className="btn-primary text-xs py-2.5 px-5"
                 download>
                <Download size={13} />
                Download DOCX
              </a>
            )}
          </div>
        </div>

        {/* Progress bar */}
        {running && (
          <div className="mb-8">
            <div className="flex justify-between text-xs text-warmgray mb-2">
              <span>Pipeline progress</span>
              <span>{progress}%</span>
            </div>
            <div className="h-px bg-border overflow-hidden">
              <motion.div
                className="h-full bg-gold progress-running"
                initial={{ width: 0 }}
                animate={{ width: `${progress}%` }}
                transition={{ duration: 0.5 }}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-8">

          {/* Pipeline */}
          <div>
            <h2 className="font-display text-xl text-charcoal font-light mb-4">
              Agent Pipeline
            </h2>

            {pipeline ? (
              <div className="border border-border divide-y divide-border">
                {pipeline.steps.map(step => (
                  <PipelineStepRow key={step.key} step={step} />
                ))}
              </div>
            ) : (
              /* Placeholder pipeline when no data yet */
              <div className="border border-border divide-y divide-border">
                {[
                  { key: 'lms_scraping',        label: 'LMS Connect & Scrape',    tech: 'Playwright + DOM Map' },
                  { key: 'knowledge_graph',      label: 'Knowledge Graph Cache',   tech: 'SQLite + JSON' },
                  { key: 'researching',          label: 'Web Research',            tech: 'Perplexity Sonar Pro' },
                  { key: 'writing',              label: 'Assignment Writing',      tech: 'DeepSeek R1 Reasoner' },
                  { key: 'creating_document',    label: 'Document Creation',       tech: 'python-docx / DOCX' },
                  { key: 'verifying_citations',  label: 'Citation Verification',   tech: 'URL + format check' },
                  { key: 'submitting',           label: 'Delivery',                tech: 'LMS / Download / Email' },
                  { key: 'notifying',            label: 'Notifications',           tech: 'WhatsApp + SMS' },
                ].map((s, i) => (
                  <PipelineStepRow
                    key={s.key}
                    step={{
                      ...s,
                      status:     i === 0 && running ? 'running' : 'pending',
                      started_at: null,
                      ended_at:   null,
                      note:       null,
                      duration_s: null,
                    }}
                  />
                ))}
              </div>
            )}

            {/* Error */}
            {(isFail || pipeline?.error) && (
              <div className="mt-4 border border-rust/20 bg-rust/5 px-4 py-3 text-sm text-rust">
                <strong>Pipeline error:</strong>{' '}
                {pipeline?.error ?? 'The agent encountered an unexpected error.'}
              </div>
            )}

            {/* Success */}
            {isDone && (
              <div className="mt-4 border border-olive/20 bg-olive/5 px-4 py-4">
                <div className="flex items-center gap-2 text-sm text-olive font-medium mb-2">
                  <CheckCircle size={15} />
                  Assignment completed successfully
                </div>
                {pipeline?.lms_status && (
                  <p className="text-xs text-warmgray">
                    LMS status: <span className="text-charcoal">{pipeline.lms_status}</span>
                  </p>
                )}
                {pipeline?.submit_url && (
                  <a href={pipeline.submit_url} target="_blank" rel="noopener noreferrer"
                     className="btn-ghost mt-2 text-xs">
                    View on LMS <ExternalLink size={11} />
                  </a>
                )}
              </div>
            )}
          </div>

          {/* Right sidebar */}
          <div className="space-y-4">

            {/* Price card */}
            <div className="bg-charcoal text-ivory p-6">
              <p className="text-[10px] tracking-widest uppercase text-gold/60 mb-4">
                Order Value
              </p>
              <div className="font-display text-4xl font-light mb-4">
                {formatCurrency(job.proposed_price)}
              </div>
              <div className="space-y-2 text-xs text-ivory/60">
                <div className="flex justify-between">
                  <span>Subject</span>
                  <span className="text-ivory/80">{job.subject}</span>
                </div>
                <div className="flex justify-between">
                  <span>Level</span>
                  <span className="text-ivory/80">{job.academic_level}</span>
                </div>
                <div className="flex justify-between">
                  <span>Deadline</span>
                  <span className="text-ivory/80">{formatRelativeDate(job.deadline)}</span>
                </div>
              </div>
            </div>

            {/* Download CTA */}
            {isDone && pipeline?.download_url && (
              <a
                href={proxyUploadUrl(pipeline.download_url) ?? '#'}
                download
                className="flex items-center justify-center gap-2 w-full
                           border border-olive/30 bg-olive/5 text-olive
                           px-4 py-4 text-xs tracking-widest uppercase
                           hover:bg-olive/10 transition-colors"
              >
                <Download size={14} />
                Download DOCX
              </a>
            )}

            {/* Job description */}
            <div className="border border-border p-5">
              <h3 className="text-xs tracking-widest uppercase text-warmgray mb-3">Brief</h3>
              <p className="text-sm text-charcoal leading-relaxed whitespace-pre-wrap">
                {job.description}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
