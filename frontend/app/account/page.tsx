'use client'

import { useEffect, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { Loader2, User, Mail, MapPin, Shield, BookOpen, CheckCircle, AlertCircle } from 'lucide-react'
import { getAccount, updateProfile, updateContact, changePassword, type AccountData } from '@/lib/api'

type Tab = 'profile' | 'contact' | 'security'

const TABS = [
  { id: 'profile',  label: 'Profile',   icon: User },
  { id: 'contact',  label: 'Contact',   icon: Mail },
  { id: 'security', label: 'Security',  icon: Shield },
] as const

function Alert({ type, msg }: { type: 'success' | 'error'; msg: string }) {
  return (
    <div className={`flex items-center gap-2 px-4 py-3 text-sm border mb-4
                      ${type === 'success'
                        ? 'bg-olive/5 border-olive/20 text-olive'
                        : 'bg-rust/5 border-rust/20 text-rust'}`}>
      {type === 'success' ? <CheckCircle size={14} /> : <AlertCircle size={14} />}
      {msg}
    </div>
  )
}

export default function AccountPage() {
  const router  = useRouter()
  const [tab,     setTab]     = useState<Tab>('profile')
  const [account, setAccount] = useState<AccountData | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving,  setSaving]  = useState(false)
  const [alert,   setAlert]   = useState<{ type: 'success' | 'error'; msg: string } | null>(null)

  // Profile fields
  const [firstName,   setFirstName]   = useState('')
  const [lastName,    setLastName]    = useState('')
  const [phone,       setPhone]       = useState('')
  // Contact
  const [email,       setEmail]       = useState('')
  // Security
  const [curPwd,      setCurPwd]      = useState('')
  const [newPwd,      setNewPwd]      = useState('')
  const [cfmPwd,      setCfmPwd]      = useState('')

  const flash = useCallback((type: 'success' | 'error', msg: string) => {
    setAlert({ type, msg })
    setTimeout(() => setAlert(null), 4000)
  }, [])

  const load = useCallback(async () => {
    try {
      const res = await getAccount()
      if (res.data) {
        const p = res.data.profile
        setAccount(res.data)
        setFirstName(p.first_name || '')
        setLastName(p.last_name  || '')
        setPhone(p.phone         || '')
        setEmail(p.email         || '')
      }
    } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    if (!localStorage.getItem('auth_token')) { router.push('/auth/login'); return }
    load()
  }, [load, router])

  async function save(fn: () => Promise<unknown>) {
    setSaving(true)
    try {
      await fn()
      await load()
      flash('success', 'Changes saved.')
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Save failed.')
    } finally { setSaving(false) }
  }

  if (loading) return (
    <div className="min-h-screen bg-ivory flex items-center justify-center">
      <Loader2 size={20} className="animate-spin text-gold" />
    </div>
  )

  return (
    <div className="min-h-screen bg-ivory px-8 py-12">
      <div className="max-w-2xl">
        <div className="mb-10">
          <p className="text-[10px] tracking-widest uppercase text-gold mb-2">Settings</p>
          <h1 className="font-display text-4xl font-light text-charcoal">Account</h1>
        </div>

        {/* Tab bar */}
        <div className="flex gap-px bg-border mb-8">
          {TABS.map(t => {
            const Icon = t.icon
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-2 px-5 py-3 text-xs tracking-widest uppercase
                            transition-colors flex-1 justify-center
                            ${tab === t.id ? 'bg-charcoal text-ivory' : 'bg-ivory text-warmgray hover:bg-cream'}`}
              >
                <Icon size={13} />
                {t.label}
              </button>
            )
          })}
        </div>

        {alert && <Alert {...alert} />}

        {/* Profile tab */}
        {tab === 'profile' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="label-luxury">First Name</label>
                <input className="input-luxury" value={firstName}
                       onChange={e => setFirstName(e.target.value)} />
              </div>
              <div>
                <label className="label-luxury">Last Name</label>
                <input className="input-luxury" value={lastName}
                       onChange={e => setLastName(e.target.value)} />
              </div>
            </div>
            <div>
              <label className="label-luxury">Phone</label>
              <input className="input-luxury" value={phone} placeholder="+44 7700 900000"
                     onChange={e => setPhone(e.target.value)} />
            </div>
            <button
              onClick={() => save(() => updateProfile({ first_name: firstName, last_name: lastName, phone }))}
              disabled={saving}
              className="btn-primary disabled:opacity-50"
            >
              {saving ? <><Loader2 size={14} className="animate-spin" /> Saving…</> : 'Save Profile'}
            </button>
          </motion.div>
        )}

        {/* Contact tab */}
        {tab === 'contact' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
            <div>
              <label className="label-luxury">Email Address</label>
              <input type="email" className="input-luxury" value={email}
                     onChange={e => setEmail(e.target.value)} />
            </div>
            <button
              onClick={() => save(() => updateContact({ email }))}
              disabled={saving}
              className="btn-primary disabled:opacity-50"
            >
              {saving ? <><Loader2 size={14} className="animate-spin" /> Saving…</> : 'Update Email'}
            </button>
          </motion.div>
        )}

        {/* Security tab */}
        {tab === 'security' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
            <div>
              <label className="label-luxury">Current Password</label>
              <input type="password" className="input-luxury" value={curPwd}
                     onChange={e => setCurPwd(e.target.value)} placeholder="••••••••••" />
            </div>
            <div>
              <label className="label-luxury">New Password</label>
              <input type="password" className="input-luxury" value={newPwd}
                     onChange={e => setNewPwd(e.target.value)} placeholder="Minimum 10 characters" />
            </div>
            <div>
              <label className="label-luxury">Confirm New Password</label>
              <input type="password" className="input-luxury" value={cfmPwd}
                     onChange={e => setCfmPwd(e.target.value)} placeholder="Repeat new password" />
            </div>
            <button
              onClick={() => {
                if (newPwd !== cfmPwd) { flash('error', 'Passwords do not match.'); return }
                save(() => changePassword({ current_password: curPwd, new_password: newPwd }))
              }}
              disabled={saving}
              className="btn-primary disabled:opacity-50"
            >
              {saving ? <><Loader2 size={14} className="animate-spin" /> Saving…</> : 'Change Password'}
            </button>
          </motion.div>
        )}
      </div>
    </div>
  )
}
