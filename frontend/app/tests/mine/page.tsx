'use client'

import { useEffect, useState, useCallback } from 'react'
import { useRouter }       from 'next/navigation'
import Link                from 'next/link'
import { motion }          from 'framer-motion'
import {
  Loader2, PlusCircle, MonitorCheck, Trophy,
  AlertCircle, Clock, CheckCircle, RefreshCw,
} from 'lucide-react'
import { getMyTests, type TestData } from '@/lib/api'
import { formatRelativeDate }        from '@/lib/utils'

function statusIcon(status: string) {
  if (status === 'completed') return <CheckCircle size={13} className="text-olive" />
  if (status === 'running')   return <Loader2     size={13} className="text-gold animate-spin" />
  if (status === 'failed')    return <AlertCircle size={13} className="text-rust" />
  return <Clock size={13} className="text-warmgray" />
}

function statusBadge(status: string) {
  const map: Record<string, string> = {
    queued:    'badge-pending',
    running:   'badge-info',
    completed: 'badge-active',
    failed:    'badge-error',
  }
  return map[status] ?? 'badge-pending'
}

function scoreLabel(test: TestData) {
  if (!test.result) return null
  const r = test.result
  if (r.percentage != null) return `${r.percentage}%`
  if (r.raw)                return r.raw
  return null
}

export default function MyTestsPage() {
  const router = useRouter()
  const [tests,   setTests]   = useState<TestData[]>([])
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState('')

  const load = useCallback(async () => {
    try {
      const res = await getMyTests()
      setTests(res.data.items)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tests.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!localStorage.getItem('auth_token')) { router.push('/auth/login'); return }
    load()
  }, [load, router])

  // Refresh while any test is running
  useEffect(() => {
    const hasRunning = tests.some(t => t.status === 'queued' || t.status === 'running')
    if (!hasRunning) return
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [tests, load])

  return (
    <div className="min-h-screen bg-ivory px-8 py-12">
      <div className="max-w-4xl">

        {/* Header */}
        <div className="flex items-center justify-between mb-10">
          <div>
            <p className="text-[10px] tracking-widest uppercase text-gold mb-2">Online Tests</p>
            <h1 className="font-display text-4xl font-light text-charcoal">My Tests</h1>
          </div>
          <div className="flex items-center gap-3">
            <button onClick={load} className="btn-ghost border border-border px-3 py-2">
              <RefreshCw size={13} />
            </button>
            <Link href="/tests/new" className="btn-primary text-xs">
              <PlusCircle size={13} />
              New Test
            </Link>
          </div>
        </div>

        {error && (
          <div className="border border-rust/20 bg-rust/5 px-4 py-3 text-sm text-rust mb-6">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 size={20} className="animate-spin text-gold" />
          </div>
        ) : tests.length === 0 ? (
          <div className="border border-border p-16 text-center">
            <MonitorCheck size={32} className="text-border mx-auto mb-4" />
            <p className="font-display text-xl text-charcoal font-light mb-2">No tests yet</p>
            <p className="text-sm text-warmgray mb-6">
              Run your first online test — Oracle MyLearn and other platforms supported.
            </p>
            <Link href="/tests/new" className="btn-primary text-xs">
              <PlusCircle size={13} />
              Run a Test
            </Link>
          </div>
        ) : (
          <div className="space-y-px border border-border divide-y divide-border">
            {tests.map((test, i) => {
              const score = scoreLabel(test)
              return (
                <motion.div
                  key={test.id}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.04 }}
                >
                  <Link
                    href={`/tests/${test.id}`}
                    className="flex items-center gap-4 px-5 py-4 bg-ivory
                               hover:bg-cream transition-colors group"
                  >
                    {/* Icon */}
                    <div className="w-9 h-9 border border-border flex items-center justify-center
                                    flex-shrink-0 group-hover:border-gold/40 transition-colors">
                      {statusIcon(test.status)}
                    </div>

                    {/* Main info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className={`badge ${statusBadge(test.status)} text-[9px]`}>
                          {test.status}
                        </span>
                        {score && (
                          <span className="flex items-center gap-1 text-[10px] text-olive">
                            <Trophy size={10} />
                            {score}
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-charcoal tracking-wide truncate">{test.title}</p>
                      <p className="text-[11px] text-warmgray truncate mt-0.5">{test.platform_url}</p>
                    </div>

                    {/* Date */}
                    <div className="text-right flex-shrink-0">
                      <p className="text-[11px] text-warmgray">
                        {formatRelativeDate(test.created_at)}
                      </p>
                      {test.status === 'running' && (
                        <p className="text-[10px] text-gold/70 mt-0.5 animate-pulse">running…</p>
                      )}
                    </div>
                  </Link>
                </motion.div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
