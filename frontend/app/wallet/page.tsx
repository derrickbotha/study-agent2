'use client'

import { useEffect, useState, useCallback, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import {
  ArrowDownLeft, ArrowUpRight, TrendingDown, TrendingUp,
  Loader2, RefreshCw, CreditCard,
} from 'lucide-react'
import {
  getWallet, getWalletTransactions, depositToWallet,
  type WalletData, type WalletTransaction,
} from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'

const TX_META: Record<string, { icon: React.ElementType; cls: string; label: string }> = {
  deposit:     { icon: ArrowDownLeft, cls: 'text-olive',    label: 'Deposit' },
  escrow_lock: { icon: TrendingDown,  cls: 'text-amber',    label: 'Escrow' },
  release:     { icon: TrendingUp,    cls: 'text-slate',    label: 'Release' },
  refund:      { icon: ArrowDownLeft, cls: 'text-slate',    label: 'Refund' },
  payout:      { icon: ArrowUpRight,  cls: 'text-rust',     label: 'Payout' },
}

const QUICK_AMOUNTS = [25, 50, 100, 250]

export default function WalletPage() {
  const router = useRouter()

  const [wallet,       setWallet]       = useState<WalletData | null>(null)
  const [transactions, setTransactions] = useState<WalletTransaction[]>([])
  const [loading,      setLoading]      = useState(true)
  const [depositAmt,   setDepositAmt]   = useState('')
  const [depositing,   setDepositing]   = useState(false)
  const [msg,          setMsg]          = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const [w, t] = await Promise.allSettled([
        getWallet(), getWalletTransactions()
      ])
      if (w.status === 'fulfilled' && w.value.data) setWallet(w.value.data)
      if (t.status === 'fulfilled' && t.value.data) setTransactions((t.value.data as any).items ?? [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!localStorage.getItem('auth_token')) { router.push('/auth/login'); return }
    load()
  }, [load, router])

  async function handleDeposit(e: FormEvent) {
    e.preventDefault()
    const amount = parseFloat(depositAmt)
    if (!amount || amount < 5) { setMsg({ type: 'error', text: 'Minimum deposit is $5.' }); return }
    setDepositing(true)
    try {
      const res = await depositToWallet({ amount })
      if (res.data) setWallet(res.data)
      setMsg({ type: 'success', text: `$${amount.toFixed(2)} added to your wallet.` })
      setDepositAmt('')
      await load()
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof Error ? err.message : 'Deposit failed.' })
    } finally {
      setDepositing(false)
    }
  }

  return (
    <div className="min-h-screen bg-ivory px-8 py-12">
      {/* Header */}
      <div className="flex items-start justify-between mb-10">
        <div>
          <p className="text-[10px] tracking-widest uppercase text-gold mb-2">Payments</p>
          <h1 className="font-display text-4xl font-light text-charcoal">Wallet</h1>
        </div>
        <button onClick={load} className="btn-ghost border border-border px-4 py-2.5">
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-24">
          <Loader2 size={20} className="animate-spin text-gold" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-8">

          {/* Left — balance + history */}
          <div>
            {/* Balance card */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-charcoal text-ivory p-8 mb-8"
            >
              <p className="text-[10px] tracking-widest uppercase text-gold/60 mb-4">
                Available Balance
              </p>
              <div className="font-display text-6xl font-light mb-2">
                {formatCurrency(wallet?.balance ?? 0)}
              </div>
              <p className="text-xs text-ivory/40">
                Funds are held in escrow during active jobs.
              </p>
            </motion.div>

            {/* Transaction history */}
            <h2 className="font-display text-xl text-charcoal font-light mb-4">
              Transaction History
            </h2>
            {transactions.length === 0 ? (
              <div className="border border-border p-10 text-center">
                <CreditCard size={24} className="text-border mx-auto mb-3" />
                <p className="text-sm text-warmgray">No transactions yet</p>
              </div>
            ) : (
              <div className="border border-border divide-y divide-border">
                {transactions.map(tx => {
                  const m = TX_META[tx.transaction_type] ?? TX_META['deposit']
                  const Icon = m.icon
                  const isCredit = ['deposit','release','refund'].includes(tx.transaction_type)
                  return (
                    <div key={tx.id} className="flex items-center justify-between px-5 py-4">
                      <div className="flex items-center gap-4">
                        <div className={`w-8 h-8 border flex items-center justify-center ${m.cls}
                                         border-current/30 bg-current/5`}>
                          <Icon size={14} />
                        </div>
                        <div>
                          <div className="text-sm text-charcoal tracking-wide">{m.label}</div>
                          <div className="text-xs text-warmgray mt-0.5">{formatDate(tx.created_at)}</div>
                        </div>
                      </div>
                      <span className={`text-sm font-medium ${isCredit ? 'text-olive' : 'text-rust'}`}>
                        {isCredit ? '+' : '−'}{formatCurrency(Math.abs(tx.amount))}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Right — deposit form */}
          <div className="space-y-4">
            <div className="border border-border p-6">
              <h2 className="font-display text-xl text-charcoal font-light mb-5">
                Add Funds
              </h2>

              {msg && (
                <div className={`px-4 py-3 text-sm mb-4 border
                                  ${msg.type === 'success'
                                    ? 'bg-olive/5 border-olive/20 text-olive'
                                    : 'bg-rust/5 border-rust/20 text-rust'}`}>
                  {msg.text}
                </div>
              )}

              <form onSubmit={handleDeposit} className="space-y-4">
                {/* Quick amounts */}
                <div>
                  <label className="label-luxury">Quick Add</label>
                  <div className="grid grid-cols-4 gap-px bg-border">
                    {QUICK_AMOUNTS.map(a => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => setDepositAmt(String(a))}
                        className={`py-2.5 text-xs tracking-wider transition-colors
                                    ${depositAmt === String(a)
                                      ? 'bg-charcoal text-ivory'
                                      : 'bg-ivory text-warmgray hover:bg-cream'}`}
                      >
                        ${a}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="label-luxury">Custom Amount ($)</label>
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-warmgray text-sm">$</span>
                    <input
                      type="number"
                      min="5"
                      step="0.01"
                      className="input-luxury pl-8"
                      value={depositAmt}
                      onChange={e => setDepositAmt(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={depositing || !depositAmt}
                  className="btn-primary w-full justify-center disabled:opacity-50"
                >
                  {depositing
                    ? <><Loader2 size={14} className="animate-spin" /> Processing…</>
                    : 'Add Funds'
                  }
                </button>
              </form>

              <p className="text-[11px] text-warmgray mt-4 text-center leading-relaxed">
                Funds are available immediately for job payments.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
