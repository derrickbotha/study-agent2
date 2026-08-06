'use client'

import { useEffect, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import {
  Loader2, Mail, Phone, CheckCircle, AlertCircle, Bell,
  ShieldCheck, Trash2, Plus, Download, MonitorSmartphone, LogOut,
} from 'lucide-react'
import {
  getContacts, addContact, deleteContact, startVerification, checkVerification,
  getNotificationPreferences, updateNotificationPreferences,
  getConsent, setConsent, exportMyData, getSessions, logoutAll,
  type ContactsData, type UserContact, type NotificationPreferences,
  type ConsentData, type SessionInfo,
} from '@/lib/api'

type Tab = 'contacts' | 'preferences' | 'privacy' | 'sessions'

const TABS = [
  { id: 'contacts',    label: 'Contacts',    icon: Mail },
  { id: 'preferences', label: 'Notifications', icon: Bell },
  { id: 'privacy',     label: 'Privacy',     icon: ShieldCheck },
  { id: 'sessions',    label: 'Sessions',    icon: MonitorSmartphone },
] as const

const PREF_GROUPS: { title: string; note?: string; keys: [string, string][] }[] = [
  { title: 'Email', keys: [
    ['email_transactional',    'Job updates and receipts'],
    ['email_research_updates', 'Research progress'],
    ['email_marketing',        'Product news'],
  ]},
  { title: 'SMS', note: 'Security messages are always sent and cannot be disabled.', keys: [
    ['sms_transactional', 'Job updates'],
    ['sms_security',      'Security alerts'],
  ]},
  { title: 'WhatsApp', keys: [
    ['whatsapp_transactional',    'Job updates'],
    ['whatsapp_research_updates', 'Research progress'],
  ]},
]

const CONSENT_LABELS: Record<string, string> = {
  product_analytics:  'Product analytics — how you use the app, to improve it',
  marketing_email:    'Marketing email — occasional product news',
  profile_enrichment: 'Profile enrichment — institution, course and study history',
  service_operation:  'Service operation — required to deliver the service',
}

function Alert({ type, msg }: { type: 'success' | 'error'; msg: string }) {
  return (
    <div className={`flex items-center gap-2 px-4 py-3 text-sm border mb-4
      ${type === 'success' ? 'bg-olive/5 border-olive/20 text-olive' : 'bg-rust/5 border-rust/20 text-rust'}`}>
      {type === 'success' ? <CheckCircle size={14} /> : <AlertCircle size={14} />}
      {msg}
    </div>
  )
}

function Toggle({ on, onClick, disabled }: { on: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={on}
      className={`relative w-10 h-5 rounded-full transition-colors shrink-0
        ${on ? 'bg-olive' : 'bg-stone-300'} ${disabled ? 'opacity-40 cursor-not-allowed' : ''}`}>
      <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full transition-transform
        ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
    </button>
  )
}

export default function NotificationSettingsPage() {
  const router = useRouter()
  const [tab,      setTab]      = useState<Tab>('contacts')
  const [data,     setData]     = useState<ContactsData | null>(null)
  const [prefs,    setPrefs]    = useState<NotificationPreferences | null>(null)
  const [consent,  setConsentState] = useState<ConsentData | null>(null)
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [current,  setCurrent]  = useState<string | null>(null)
  const [loading,  setLoading]  = useState(true)
  const [busy,     setBusy]     = useState(false)
  const [alert,    setAlert]    = useState<{ type: 'success' | 'error'; msg: string } | null>(null)

  const [newType,  setNewType]  = useState<'email' | 'phone'>('phone')
  const [newValue, setNewValue] = useState('')
  const [verifying, setVerifying] = useState<string | null>(null)
  const [code,     setCode]     = useState('')

  const flash = useCallback((type: 'success' | 'error', msg: string) => {
    setAlert({ type, msg })
    setTimeout(() => setAlert(null), 5000)
  }, [])

  const load = useCallback(async () => {
    try {
      const [c, p, cs, s] = await Promise.all([
        getContacts(), getNotificationPreferences(), getConsent(), getSessions(),
      ])
      setData(c.data); setPrefs(p.data); setConsentState(cs.data)
      setSessions(s.data.sessions); setCurrent(s.data.current)
    } catch (e) {
      flash('error', e instanceof Error ? e.message : 'Failed to load settings.')
    } finally { setLoading(false) }
  }, [flash])

  useEffect(() => {
    if (!localStorage.getItem('auth_token')) { router.push('/auth/login'); return }
    load()
  }, [load, router])

  async function handleAdd() {
    if (!newValue.trim()) return
    setBusy(true)
    try {
      const res = await addContact({ contact_type: newType, value: newValue, make_primary: true })
      setNewValue('')
      await load()
      flash('success', res.data.alreadyExists ? 'That contact is already on your account.' : 'Contact added — verify it to receive messages.')
    } catch (e) { flash('error', e instanceof Error ? e.message : 'Could not add contact.') }
    finally { setBusy(false) }
  }

  async function handleStartVerify(c: UserContact) {
    setBusy(true)
    try {
      const res = await startVerification(c.id)
      setVerifying(c.id); setCode('')
      flash('success', `Code sent by ${res.data.channel}. It expires in ${res.data.expires_in_minutes} minutes.`)
    } catch (e) { flash('error', e instanceof Error ? e.message : 'Could not send code.') }
    finally { setBusy(false) }
  }

  async function handleCheck(contactId: string) {
    setBusy(true)
    try {
      await checkVerification(contactId, code)
      setVerifying(null); setCode('')
      await load()
      flash('success', 'Contact verified.')
    } catch (e) { flash('error', e instanceof Error ? e.message : 'Verification failed.') }
    finally { setBusy(false) }
  }

  async function togglePref(key: string, value: boolean) {
    setPrefs(p => (p ? { ...p, [key]: value ? 1 : 0 } : p))   // optimistic
    try { const r = await updateNotificationPreferences({ [key]: value }); setPrefs(r.data) }
    catch (e) { flash('error', e instanceof Error ? e.message : 'Could not save.'); load() }
  }

  async function toggleConsent(purpose: string, granted: boolean) {
    try {
      const r = await setConsent(purpose, granted)
      setConsentState(c => (c ? { ...c, state: r.data.state } : c))
      flash('success', granted ? 'Consent recorded.' : 'Consent withdrawn.')
    } catch (e) { flash('error', e instanceof Error ? e.message : 'Could not save consent.') }
  }

  async function handleExport() {
    try {
      const res = await exportMyData()
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' })
      const url  = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = 'scholaragent-data-export.json'; a.click()
      URL.revokeObjectURL(url)
      flash('success', 'Your data export has downloaded.')
    } catch (e) { flash('error', e instanceof Error ? e.message : 'Export failed.') }
  }

  if (loading) {
    return <div className="flex items-center justify-center py-32"><Loader2 className="animate-spin text-stone-400" /></div>
  }

  const unverified = data?.contacts.filter(c => !c.is_verified).length ?? 0

  return (
    <div className="max-w-3xl mx-auto px-6 py-10">
      <h1 className="text-2xl font-light text-charcoal mb-1">Notification settings</h1>
      <p className="text-sm text-stone-500 mb-6">
        We only message contacts you have verified. Nothing is sent to an unverified address.
      </p>

      {alert && <Alert type={alert.type} msg={alert.msg} />}

      {unverified > 0 && (
        <div className="flex items-center gap-2 px-4 py-3 text-sm border bg-amber-50 border-amber-200 text-amber-800 mb-4">
          <AlertCircle size={14} />
          {unverified} contact{unverified > 1 ? 's are' : ' is'} unverified and will not receive messages.
        </div>
      )}

      <div className="flex gap-1 border-b border-stone-200 mb-6">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} onClick={() => setTab(id)}
            className={`flex items-center gap-2 px-4 py-2.5 text-sm border-b-2 -mb-px transition-colors
              ${tab === id ? 'border-charcoal text-charcoal' : 'border-transparent text-stone-400 hover:text-stone-600'}`}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {/* ── Contacts ── */}
      {tab === 'contacts' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-3">
          {data?.contacts.length === 0 && (
            <p className="text-sm text-stone-400 py-6">No contacts yet. Add one below.</p>
          )}

          {data?.contacts.map(c => (
            <div key={c.id} className="border border-stone-200 rounded-lg p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {c.contact_type === 'email' ? <Mail size={15} className="text-stone-400 shrink-0" />
                                              : <Phone size={15} className="text-stone-400 shrink-0" />}
                  <div className="min-w-0">
                    <div className="text-sm text-charcoal truncate">{c.normalized_value}</div>
                    <div className="text-xs text-stone-400">
                      {c.is_primary ? 'Primary · ' : ''}
                      {c.is_verified
                        ? <span className="text-olive">Verified</span>
                        : <span className="text-amber-600">Unverified</span>}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!c.is_verified && (
                    <button onClick={() => handleStartVerify(c)} disabled={busy}
                      className="text-xs px-3 py-1.5 border border-charcoal text-charcoal hover:bg-charcoal hover:text-white transition-colors disabled:opacity-40">
                      Send code
                    </button>
                  )}
                  {!(c.is_primary && c.contact_type === 'email') && (
                    <button onClick={async () => { await deleteContact(c.id); load() }}
                      className="text-stone-300 hover:text-rust transition-colors" aria-label="Delete contact">
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>

              {verifying === c.id && (
                <div className="flex items-center gap-2 mt-3 pt-3 border-t border-stone-100">
                  <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6-digit code" inputMode="numeric"
                    className="px-3 py-1.5 border border-stone-200 text-sm tracking-[0.3em] w-36 focus:outline-none focus:border-charcoal" />
                  <button onClick={() => handleCheck(c.id)} disabled={busy || code.length !== 6}
                    className="text-xs px-3 py-1.5 bg-charcoal text-white disabled:opacity-40">Verify</button>
                  <button onClick={() => setVerifying(null)} className="text-xs text-stone-400 hover:text-stone-600">Cancel</button>
                </div>
              )}
            </div>
          ))}

          <div className="flex items-center gap-2 pt-2">
            <select value={newType} onChange={e => setNewType(e.target.value as 'email' | 'phone')}
              className="px-3 py-2 border border-stone-200 text-sm focus:outline-none focus:border-charcoal">
              <option value="phone">Phone</option>
              <option value="email">Email</option>
            </select>
            <input value={newValue} onChange={e => setNewValue(e.target.value)}
              placeholder={newType === 'phone' ? '0712 345 678' : 'you@example.com'}
              className="flex-1 px-3 py-2 border border-stone-200 text-sm focus:outline-none focus:border-charcoal" />
            <button onClick={handleAdd} disabled={busy || !newValue.trim()}
              className="flex items-center gap-1.5 px-4 py-2 bg-charcoal text-white text-sm disabled:opacity-40">
              <Plus size={14} /> Add
            </button>
          </div>
          <p className="text-xs text-stone-400">
            Phone numbers are stored in international format, so a local number is converted automatically.
          </p>
        </motion.div>
      )}

      {/* ── Preferences ── */}
      {tab === 'preferences' && prefs && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
          {PREF_GROUPS.map(group => (
            <div key={group.title}>
              <h3 className="text-sm font-medium text-charcoal mb-1">{group.title}</h3>
              {group.note && <p className="text-xs text-stone-400 mb-2">{group.note}</p>}
              <div className="border border-stone-200 rounded-lg divide-y divide-stone-100">
                {group.keys.map(([key, label]) => {
                  const locked = key === 'sms_security'
                  const on = !!(prefs as unknown as Record<string, number>)[key]
                  return (
                    <div key={key} className="flex items-center justify-between px-4 py-3">
                      <span className="text-sm text-stone-600">{label}</span>
                      <Toggle on={on} disabled={locked} onClick={() => togglePref(key, !on)} />
                    </div>
                  )
                })}
              </div>
            </div>
          ))}

          <div>
            <h3 className="text-sm font-medium text-charcoal mb-2">Quiet hours</h3>
            <div className="border border-stone-200 rounded-lg px-4 py-3 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm text-stone-600">Pause non-urgent messages</span>
                <Toggle on={!!prefs.quiet_hours_enabled}
                  onClick={() => togglePref('quiet_hours_enabled', !prefs.quiet_hours_enabled)} />
              </div>
              {!!prefs.quiet_hours_enabled && (
                <div className="flex items-center gap-2 text-sm">
                  <input type="time" value={prefs.quiet_hours_start ?? '22:00'}
                    onChange={e => togglePref('quiet_hours_start', e.target.value as unknown as boolean)}
                    className="px-2 py-1 border border-stone-200" />
                  <span className="text-stone-400">to</span>
                  <input type="time" value={prefs.quiet_hours_end ?? '07:00'}
                    onChange={e => togglePref('quiet_hours_end', e.target.value as unknown as boolean)}
                    className="px-2 py-1 border border-stone-200" />
                  <span className="text-xs text-stone-400 ml-2">{prefs.timezone}</span>
                </div>
              )}
              <p className="text-xs text-stone-400">
                Job updates and security alerts are always delivered.
              </p>
            </div>
          </div>
        </motion.div>
      )}

      {/* ── Privacy ── */}
      {tab === 'privacy' && consent && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
          <div>
            <h3 className="text-sm font-medium text-charcoal mb-2">What we may collect</h3>
            <div className="border border-stone-200 rounded-lg divide-y divide-stone-100">
              {consent.purposes.map(p => (
                <div key={p} className="flex items-center justify-between px-4 py-3 gap-4">
                  <span className="text-sm text-stone-600">{CONSENT_LABELS[p] ?? p}</span>
                  <Toggle on={!!consent.state[p]} onClick={() => toggleConsent(p, !consent.state[p])} />
                </div>
              ))}
            </div>
            <p className="text-xs text-stone-400 mt-2">
              Analytics are only recorded while consent is granted. Withdrawing stops collection immediately.
            </p>
          </div>

          <div>
            <h3 className="text-sm font-medium text-charcoal mb-2">Your data</h3>
            <button onClick={handleExport}
              className="flex items-center gap-2 px-4 py-2 border border-stone-300 text-sm text-charcoal hover:bg-stone-50">
              <Download size={14} /> Download everything we hold
            </button>
          </div>
        </motion.div>
      )}

      {/* ── Sessions ── */}
      {tab === 'sessions' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-3">
          <div className="border border-stone-200 rounded-lg divide-y divide-stone-100">
            {sessions.filter(s => !s.revoked_at).map(s => (
              <div key={s.id} className="flex items-center justify-between px-4 py-3">
                <div className="min-w-0">
                  <div className="text-sm text-charcoal truncate">
                    {s.user_agent?.slice(0, 60) || 'Unknown device'}
                    {s.id === current && <span className="ml-2 text-xs text-olive">This device</span>}
                  </div>
                  <div className="text-xs text-stone-400">
                    {s.ip_address ?? 'no IP'} · started {new Date(s.created_at + 'Z').toLocaleString()}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <button onClick={async () => { await logoutAll(); localStorage.clear(); router.push('/auth/login') }}
            className="flex items-center gap-2 px-4 py-2 border border-rust/40 text-sm text-rust hover:bg-rust/5">
            <LogOut size={14} /> Sign out of all devices
          </button>
        </motion.div>
      )}
    </div>
  )
}
