'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { motion }   from 'framer-motion'
import {
  Brain, Globe, Database, PenTool, FileText, CheckCircle,
  Bell, Monitor, ClipboardCheck, Filter, Layers, Search,
  BookOpen, RefreshCw, Loader2, AlertCircle, Activity,
  TrendingUp, Clock, Zap,
} from 'lucide-react'
import {
  getOrchestratorSummary, getOrchestratorAgents, getOrchestratorRuns,
  type OrchestratorSummary, type AgentRunSummary, type AgentHealth,
} from '@/lib/api'

const ICON_MAP: Record<string, React.ElementType> = {
  Brain, Globe, Database, PenTool, FileText, CheckCircle,
  Bell, Monitor, ClipboardCheck, Filter, Layers, Search, BookOpen,
}

const STATUS_CLS: Record<string, string> = {
  running:   'text-blue-600 bg-blue-50',
  completed: 'text-emerald-700 bg-emerald-50',
  failed:    'text-red-600 bg-red-50',
  pending:   'text-amber-600 bg-amber-50',
  skipped:   'text-stone-500 bg-stone-100',
}

const POLL_MS = 5000

export default function OrchestratorPage() {
  const router = useRouter()

  const [summary,    setSummary]    = useState<OrchestratorSummary | null>(null)
  const [agents,     setAgents]     = useState<AgentHealth[]>([])
  const [runs,       setRuns]       = useState<AgentRunSummary[]>([])
  const [runsTotal,  setRunsTotal]  = useState(0)
  const [page,       setPage]       = useState(1)
  const [filter,     setFilter]     = useState<{ agent: string; status: string }>({ agent: '', status: '' })
  const [loading,    setLoading]    = useState(true)
  const [error,      setError]      = useState('')
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const [s, a, r] = await Promise.all([
        getOrchestratorSummary(),
        getOrchestratorAgents(),
        getOrchestratorRuns({ page, agent_name: filter.agent || undefined, status: filter.status || undefined }),
      ])
      if (s.status === 'success') setSummary(s.data)
      if (a.status === 'success') setAgents(a.data)
      if (r.status === 'success') {
        setRuns(r.data.items)
        setRunsTotal(r.data.total)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load orchestrator data.')
    } finally {
      setLoading(false)
    }
  }, [page, filter])

  useEffect(() => {
    const token = localStorage.getItem('auth_token')
    if (!token) { router.push('/auth/login'); return }
    load()
  }, [load, router])

  // Poll every 5 s for live updates
  useEffect(() => {
    intervalRef.current = setInterval(() => load(true), POLL_MS)
    return () => { if (intervalRef.current) clearInterval(intervalRef.current) }
  }, [load])

  function fmsDuration(ms: number | null) {
    if (!ms) return '—'
    if (ms < 1000) return `${ms}ms`
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
    return `${(ms / 60000).toFixed(1)}m`
  }

  function timeAgo(iso: string) {
    const diff = Date.now() - new Date(iso).getTime()
    const s = Math.floor(diff / 1000)
    if (s < 60)  return `${s}s ago`
    if (s < 3600) return `${Math.floor(s / 60)}m ago`
    return `${Math.floor(s / 3600)}h ago`
  }

  return (
    <div className="min-h-screen bg-ivory px-6 py-10">
      {/* Header */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="mb-8">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-serif font-bold text-charcoal">Orchestrator Dashboard</h1>
            <p className="text-stone-500 text-sm mt-1">Real-time view of all agents, runs, and pipeline activity</p>
          </div>
          <button onClick={() => load()} className="flex items-center gap-2 px-4 py-2 bg-charcoal text-ivory rounded-lg text-sm hover:bg-stone-800 transition-colors">
            <RefreshCw className="w-4 h-4" />
            Refresh
          </button>
        </div>
      </motion.div>

      {error && (
        <div className="mb-6 flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          {error}
        </div>
      )}

      {loading && !summary ? (
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-stone-400" />
        </div>
      ) : (
        <>
          {/* ── Stats Row ── */}
          {summary && (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-8">
              {[
                { label: 'Total Runs',   value: summary.totals.total_runs,   icon: Activity,    cls: 'text-charcoal' },
                { label: 'Completed',    value: summary.totals.completed,    icon: CheckCircle, cls: 'text-emerald-600' },
                { label: 'Failed',       value: summary.totals.failed,       icon: AlertCircle, cls: 'text-red-500' },
                { label: 'Running Now',  value: summary.totals.running,      icon: Zap,         cls: 'text-blue-600' },
                { label: 'Avg Duration', value: fmsDuration(summary.totals.avg_duration_ms), icon: Clock, cls: 'text-stone-500' },
              ].map(stat => (
                <motion.div key={stat.label} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
                  className="bg-white border border-stone-100 rounded-xl p-4 shadow-sm">
                  <stat.icon className={`w-5 h-5 ${stat.cls} mb-2`} />
                  <div className={`text-2xl font-bold ${stat.cls}`}>{stat.value}</div>
                  <div className="text-xs text-stone-400 mt-0.5">{stat.label}</div>
                </motion.div>
              ))}
            </div>
          )}

          {/* ── Agent Health Grid ── */}
          <section className="mb-8">
            <h2 className="text-lg font-semibold text-charcoal mb-3 flex items-center gap-2">
              <TrendingUp className="w-5 h-5" /> Agent Registry
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {agents.map(agent => {
                const Icon = ICON_MAP[agent.icon as string] ?? Brain
                const health = agent.total_runs > 0 ? Math.round((agent.completed / agent.total_runs) * 100) : null
                return (
                  <motion.div key={agent.agent_name} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                    className="bg-white border border-stone-100 rounded-xl p-4 shadow-sm hover:shadow-md transition-shadow">
                    <div className="flex items-start justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <div className="p-2 bg-stone-50 rounded-lg">
                          <Icon className="w-4 h-4 text-charcoal" />
                        </div>
                        <div>
                          <div className="font-medium text-sm text-charcoal">{agent.agent_name}</div>
                          <div className="text-xs text-stone-400">{agent.category || '—'}</div>
                        </div>
                      </div>
                      {agent.running > 0 && (
                        <span className="px-2 py-0.5 bg-blue-50 text-blue-600 text-xs rounded-full flex items-center gap-1">
                          <span className="w-1.5 h-1.5 bg-blue-500 rounded-full animate-pulse" />
                          Running
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-stone-500 mb-3">{agent.description || '—'}</p>
                    <div className="flex items-center justify-between text-xs text-stone-400">
                      <span>{agent.total_runs ?? 0} runs</span>
                      {health !== null && (
                        <span className={health >= 90 ? 'text-emerald-600' : health >= 70 ? 'text-amber-600' : 'text-red-500'}>
                          {health}% success
                        </span>
                      )}
                      <span>{fmsDuration(agent.avg_duration_ms ?? null)} avg</span>
                    </div>
                    {/* Health bar */}
                    {health !== null && (
                      <div className="mt-2 h-1.5 bg-stone-100 rounded-full overflow-hidden">
                        <div className={`h-full rounded-full transition-all ${health >= 90 ? 'bg-emerald-500' : health >= 70 ? 'bg-amber-400' : 'bg-red-400'}`}
                          style={{ width: `${health}%` }} />
                      </div>
                    )}
                    {agent.last_run && (
                      <div className="text-xs text-stone-300 mt-1">Last: {timeAgo(agent.last_run)}</div>
                    )}
                  </motion.div>
                )
              })}
              {agents.length === 0 && (
                <div className="col-span-3 text-center text-stone-400 py-12 text-sm">
                  No agent runs recorded yet. Create a job to see agents appear here.
                </div>
              )}
            </div>
          </section>

          {/* ── Recent Activity & Jobs ── */}
          {summary && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
              <section className="bg-white border border-stone-100 rounded-xl p-5 shadow-sm">
                <h3 className="font-semibold text-charcoal mb-3 text-sm">Recent Jobs</h3>
                {summary.recentJobs.length === 0
                  ? <p className="text-stone-400 text-xs">No jobs yet.</p>
                  : summary.recentJobs.map(j => (
                    <a key={j.id} href={`/jobs/${j.id}`} className="flex items-center justify-between py-2 border-b border-stone-50 last:border-0 hover:opacity-70 transition-opacity">
                      <div>
                        <div className="text-sm font-medium text-charcoal truncate max-w-[200px]">{j.title}</div>
                        <div className="text-xs text-stone-400">{j.student_email}</div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_CLS[j.status] || 'bg-stone-100 text-stone-500'}`}>
                        {j.status}
                      </span>
                    </a>
                  ))
                }
              </section>
              <section className="bg-white border border-stone-100 rounded-xl p-5 shadow-sm">
                <h3 className="font-semibold text-charcoal mb-3 text-sm">Recent Tests</h3>
                {summary.recentTests.length === 0
                  ? <p className="text-stone-400 text-xs">No tests yet.</p>
                  : summary.recentTests.map(t => (
                    <a key={t.id} href={`/tests/${t.id}`} className="flex items-center justify-between py-2 border-b border-stone-50 last:border-0 hover:opacity-70 transition-opacity">
                      <div>
                        <div className="text-sm font-medium text-charcoal truncate max-w-[200px]">{t.title}</div>
                        <div className="text-xs text-stone-400">{t.student_email}</div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_CLS[t.status] || 'bg-stone-100 text-stone-500'}`}>
                        {t.status}
                      </span>
                    </a>
                  ))
                }
              </section>
            </div>
          )}

          {/* ── Run History Table ── */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-lg font-semibold text-charcoal flex items-center gap-2">
                <Activity className="w-5 h-5" /> Run History
                <span className="text-sm font-normal text-stone-400">({runsTotal} total)</span>
              </h2>
              <div className="flex items-center gap-2">
                <select value={filter.agent} onChange={e => { setFilter(f => ({ ...f, agent: e.target.value })); setPage(1) }}
                  className="text-xs border border-stone-200 rounded-lg px-2 py-1.5 bg-white text-charcoal">
                  <option value="">All Agents</option>
                  {agents.map(a => <option key={a.agent_name} value={a.agent_name}>{a.agent_name}</option>)}
                </select>
                <select value={filter.status} onChange={e => { setFilter(f => ({ ...f, status: e.target.value })); setPage(1) }}
                  className="text-xs border border-stone-200 rounded-lg px-2 py-1.5 bg-white text-charcoal">
                  <option value="">All Statuses</option>
                  {['running', 'completed', 'failed', 'pending', 'skipped'].map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            </div>

            <div className="bg-white border border-stone-100 rounded-xl shadow-sm overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-stone-50 border-b border-stone-100">
                  <tr>
                    <th className="text-left px-4 py-3 text-xs font-medium text-stone-500 uppercase tracking-wide">Agent</th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-stone-500 uppercase tracking-wide">Job Type</th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-stone-500 uppercase tracking-wide">Status</th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-stone-500 uppercase tracking-wide">Duration</th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-stone-500 uppercase tracking-wide">Started</th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-stone-500 uppercase tracking-wide">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-50">
                  {runs.length === 0 ? (
                    <tr><td colSpan={6} className="text-center py-10 text-stone-400 text-sm">No runs found.</td></tr>
                  ) : runs.map(r => (
                    <tr key={r.id} className="hover:bg-stone-50 transition-colors">
                      <td className="px-4 py-3 font-medium text-charcoal">{r.agent_name}</td>
                      <td className="px-4 py-3 text-stone-500 capitalize">{r.job_type}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_CLS[r.status] || 'bg-stone-100 text-stone-500'}`}>
                          {r.status === 'running' && <span className="inline-block w-1.5 h-1.5 bg-blue-500 rounded-full animate-pulse mr-1" />}
                          {r.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-stone-500 tabular-nums">{fmsDuration(r.duration_ms)}</td>
                      <td className="px-4 py-3 text-stone-400 text-xs">{timeAgo(r.started_at)}</td>
                      <td className="px-4 py-3 text-stone-500 text-xs max-w-[220px] truncate">
                        {r.status === 'failed' ? (
                          <span className="text-red-500">{r.error_msg || '—'}</span>
                        ) : (
                          r.output_summary || r.input_summary || '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Pagination */}
              {runsTotal > 20 && (
                <div className="flex items-center justify-between px-4 py-3 border-t border-stone-100 bg-stone-50">
                  <span className="text-xs text-stone-400">Page {page} of {Math.ceil(runsTotal / 20)}</span>
                  <div className="flex gap-2">
                    <button disabled={page === 1} onClick={() => setPage(p => p - 1)}
                      className="px-3 py-1 text-xs border border-stone-200 rounded-lg disabled:opacity-40 hover:bg-white transition-colors">
                      Previous
                    </button>
                    <button disabled={page >= Math.ceil(runsTotal / 20)} onClick={() => setPage(p => p + 1)}
                      className="px-3 py-1 text-xs border border-stone-200 rounded-lg disabled:opacity-40 hover:bg-white transition-colors">
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  )
}
