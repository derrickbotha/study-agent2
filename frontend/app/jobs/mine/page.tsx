'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { motion } from 'framer-motion'
import {
  PlusCircle, ArrowRight, Loader2, Clock,
  CheckCircle, AlertCircle, RefreshCw, Cpu,
} from 'lucide-react'
import { getMyJobs, type JobData } from '@/lib/api'
import { formatDate, formatCurrency, formatRelativeDate } from '@/lib/utils'

const STATUS_META: Record<string, {
  label: string; icon: React.ElementType; badge: string; spin?: boolean
}> = {
  queued:                { label: 'Queued',             icon: Clock,        badge: 'badge-pending' },
  lms_scraping:          { label: 'Scraping LMS',       icon: Cpu,          badge: 'badge-info', spin: true },
  researching:           { label: 'Researching',        icon: Cpu,          badge: 'badge-info', spin: true },
  writing:               { label: 'Writing',            icon: Cpu,          badge: 'badge-info', spin: true },
  creating_document:     { label: 'Creating Doc',       icon: Cpu,          badge: 'badge-info', spin: true },
  verifying_citations:   { label: 'Verifying',          icon: Cpu,          badge: 'badge-info', spin: true },
  submitting:            { label: 'Submitting',         icon: Cpu,          badge: 'badge-info', spin: true },
  completed:             { label: 'Completed',          icon: CheckCircle,  badge: 'badge-active' },
  submitted:             { label: 'Submitted',          icon: CheckCircle,  badge: 'badge-active' },
  failed:                { label: 'Failed',             icon: AlertCircle,  badge: 'badge-error' },
  open:                  { label: 'Open',               icon: Clock,        badge: 'badge-pending' },
  cancelled:             { label: 'Cancelled',          icon: AlertCircle,  badge: 'badge-neutral' },
}

export default function MyJobsPage() {
  const router = useRouter()
  const [jobs,    setJobs]    = useState<JobData[]>([])
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState('')

  async function load() {
    setLoading(true)
    try {
      const res = await getMyJobs()
      setJobs(res.data?.items ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load jobs.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!localStorage.getItem('auth_token')) { router.push('/auth/login'); return }
    load()
  }, [router])

  return (
    <div className="min-h-screen bg-ivory px-8 py-12">
      {/* Header */}
      <div className="flex items-start justify-between mb-10">
        <div>
          <p className="text-[10px] tracking-widest uppercase text-gold mb-2">My Submissions</p>
          <h1 className="font-display text-4xl font-light text-charcoal">All Jobs</h1>
        </div>
        <div className="flex gap-3">
          <button onClick={load}
                  className="btn-ghost border border-border px-4 py-2.5">
            <RefreshCw size={14} />
            Refresh
          </button>
          <Link href="/jobs/new" className="btn-primary">
            <PlusCircle size={14} />
            New Job
          </Link>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-24">
          <Loader2 size={20} className="animate-spin text-gold" />
        </div>
      ) : error ? (
        <div className="border border-rust/20 bg-rust/5 px-5 py-4 text-sm text-rust">
          {error}
        </div>
      ) : jobs.length === 0 ? (
        <div className="border border-border p-16 text-center">
          <PlusCircle size={32} className="text-border mx-auto mb-4" />
          <div className="font-display text-2xl text-warmgray mb-3">No jobs yet</div>
          <p className="text-sm text-warmgray mb-8 max-w-xs mx-auto">
            Post your first assignment and the agent pipeline will handle research, writing, and submission.
          </p>
          <Link href="/jobs/new" className="btn-primary">
            Post a Job <ArrowRight size={14} />
          </Link>
        </div>
      ) : (
        <div className="border border-border divide-y divide-border">
          {jobs.map((job, i) => {
            const meta = STATUS_META[job.status] ?? STATUS_META['open']
            const Icon = meta.icon
            return (
              <motion.div
                key={job.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: i * 0.04 }}
              >
                <Link
                  href={`/jobs/${job.id}`}
                  className="flex items-center gap-6 px-6 py-5 hover:bg-cream
                             transition-colors duration-200 group"
                >
                  {/* Status dot */}
                  <div className={`w-2 h-2 rounded-full flex-shrink-0
                                   ${meta.badge.includes('active')  ? 'bg-olive' :
                                     meta.badge.includes('info')    ? 'bg-slate animate-pulse' :
                                     meta.badge.includes('error')   ? 'bg-rust' :
                                     meta.badge.includes('pending') ? 'bg-amber' : 'bg-border'}`} />

                  {/* Title + meta */}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-charcoal tracking-wide group-hover:text-charcoal truncate">
                      {job.title}
                    </div>
                    <div className="text-xs text-warmgray mt-0.5 flex flex-wrap gap-3">
                      <span>{job.subject}</span>
                      <span>·</span>
                      <span>{job.academic_level}</span>
                      <span>·</span>
                      <span>Due {formatRelativeDate(job.deadline)}</span>
                      <span>·</span>
                      <span>{formatDate(job.created_at)}</span>
                    </div>
                  </div>

                  {/* Status badge */}
                  <span className={`badge ${meta.badge} text-[10px] flex-shrink-0`}>
                    <Icon size={10} className={meta.spin ? 'animate-spin' : ''} />
                    {meta.label}
                  </span>

                  {/* Price */}
                  <span className="text-sm font-medium text-charcoal flex-shrink-0">
                    {formatCurrency(job.proposed_price)}
                  </span>

                  <ArrowRight size={14} className="text-border group-hover:text-gold
                                                    transition-colors duration-200 flex-shrink-0" />
                </Link>
              </motion.div>
            )
          })}
        </div>
      )}
    </div>
  )
}
