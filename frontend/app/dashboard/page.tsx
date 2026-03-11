'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { motion } from 'framer-motion'
import {
  PlusCircle, FileText, Wallet, ArrowRight,
  Clock, CheckCircle, AlertCircle, Loader2,
} from 'lucide-react'
import { getMyJobs, getWallet, type JobData } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'

const STATUS_META: Record<string, { label: string; icon: React.ElementType; cls: string }> = {
  queued:      { label: 'Queued',    icon: Clock,         cls: 'badge-pending' },
  running:     { label: 'Running',   icon: Loader2,       cls: 'badge-info' },
  completed:   { label: 'Done',      icon: CheckCircle,   cls: 'badge-active' },
  failed:      { label: 'Failed',    icon: AlertCircle,   cls: 'badge-error' },
  submitted:   { label: 'Submitted', icon: CheckCircle,   cls: 'badge-active' },
  open:        { label: 'Open',      icon: Clock,         cls: 'badge-pending' },
}

export default function DashboardPage() {
  const router = useRouter()
  const [user,    setUser]    = useState<{ first_name: string; role: string } | null>(null)
  const [jobs,    setJobs]    = useState<JobData[]>([])
  const [balance, setBalance] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem('auth_token')
    const raw   = localStorage.getItem('user')
    if (!token || !raw) { router.push('/auth/login?redirect=/dashboard'); return }
    try { setUser(JSON.parse(raw)) } catch { router.push('/auth/login'); return }

    Promise.allSettled([getMyJobs(), getWallet()]).then(([jobsRes, walletRes]) => {
      if (jobsRes.status === 'fulfilled' && jobsRes.value.data)
        setJobs(jobsRes.value.data.items.slice(0, 5))
      if (walletRes.status === 'fulfilled' && walletRes.value.data)
        setBalance(walletRes.value.data.balance)
      setLoading(false)
    })
  }, [router])

  if (!user) return null

  const quickLinks = [
    { icon: PlusCircle, label: 'New Job',    href: '/jobs/new',  sub: 'Post to the agent' },
    { icon: FileText,   label: 'My Jobs',    href: '/jobs/mine', sub: 'View all submissions' },
    { icon: Wallet,     label: 'Wallet',     href: '/wallet',    sub: formatCurrency(balance ?? 0) },
    { icon: ArrowRight, label: 'Account',    href: '/account',   sub: 'Settings & profile' },
  ]

  return (
    <div className="min-h-screen bg-ivory px-8 py-12">
      {/* Header */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
        className="mb-12"
      >
        <p className="text-[10px] tracking-widest uppercase text-gold mb-2">
          {user.role === 'researcher' ? 'Researcher' : 'Student'} Dashboard
        </p>
        <h1 className="font-display text-4xl font-light text-charcoal">
          Good morning, {user.first_name}.
        </h1>
      </motion.div>

      {/* Quick links */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-border mb-12">
        {quickLinks.map((q, i) => {
          const Icon = q.icon
          return (
            <motion.div
              key={q.href}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: i * 0.08 }}
            >
              <Link
                href={q.href}
                className="flex flex-col gap-3 p-7 bg-ivory hover:bg-cream
                           transition-colors duration-200 group h-full"
              >
                <Icon size={18} className="text-warmgray group-hover:text-gold
                                            transition-colors duration-200" />
                <div>
                  <div className="text-sm font-medium text-charcoal tracking-wide">
                    {q.label}
                  </div>
                  <div className="text-xs text-warmgray mt-0.5">{q.sub}</div>
                </div>
                <ArrowRight size={12} className="text-border group-hover:text-gold mt-auto
                                                  transition-colors duration-200" />
              </Link>
            </motion.div>
          )
        })}
      </div>

      {/* Recent jobs */}
      <div>
        <div className="flex items-center justify-between mb-6">
          <h2 className="font-display text-xl text-charcoal font-light tracking-wide">
            Recent Jobs
          </h2>
          <Link href="/jobs/mine"
                className="text-xs tracking-widest uppercase text-warmgray hover:text-charcoal
                           transition-colors flex items-center gap-1.5">
            View all <ArrowRight size={12} />
          </Link>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={20} className="animate-spin text-gold" />
          </div>
        ) : jobs.length === 0 ? (
          <div className="border border-border p-12 text-center">
            <div className="font-display text-xl text-warmgray mb-3">No jobs yet</div>
            <p className="text-sm text-warmgray mb-6">
              Post your first assignment and the agent will handle the rest.
            </p>
            <Link href="/jobs/new" className="btn-primary">
              Post a Job <ArrowRight size={14} />
            </Link>
          </div>
        ) : (
          <div className="border border-border divide-y divide-border">
            {jobs.map(job => {
              const meta = STATUS_META[job.status] ?? STATUS_META['open']
              const Icon = meta.icon
              return (
                <Link
                  key={job.id}
                  href={`/jobs/${job.id}`}
                  className="flex items-center justify-between px-6 py-5
                             hover:bg-cream transition-colors duration-200"
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-charcoal tracking-wide truncate">
                      {job.title}
                    </div>
                    <div className="text-xs text-warmgray mt-0.5">
                      {job.subject} · {formatDate(job.created_at)}
                    </div>
                  </div>
                  <div className="flex items-center gap-4 ml-4">
                    <span className={`badge ${meta.cls} text-[10px]`}>
                      <Icon size={10} className={meta.cls.includes('info') ? 'animate-spin' : ''} />
                      {meta.label}
                    </span>
                    <span className="text-sm font-medium text-charcoal">
                      {formatCurrency(job.proposed_price)}
                    </span>
                    <ArrowRight size={14} className="text-border" />
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
