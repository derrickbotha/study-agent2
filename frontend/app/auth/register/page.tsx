'use client'

import { Suspense, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { motion } from 'framer-motion'
import { Eye, EyeOff, Loader2, GraduationCap, BookOpen } from 'lucide-react'
import { register } from '@/lib/api'

type Role = 'student' | 'researcher'

interface FormData {
  first_name:       string
  last_name:        string
  email:            string
  password:         string
  confirm_password: string
}

function RegisterForm() {
  const router       = useRouter()
  const searchParams = useSearchParams()

  const [role,        setRole]        = useState<Role>('student')
  const [showPwd,     setShowPwd]     = useState(false)
  const [showCfm,     setShowCfm]     = useState(false)
  const [loading,     setLoading]     = useState(false)
  const [error,       setError]       = useState('')
  const [form,        setForm]        = useState<FormData>({
    first_name: '', last_name: '', email: '', password: '', confirm_password: '',
  })

  const update = (f: keyof FormData, v: string) =>
    setForm(prev => ({ ...prev, [f]: v }))

  function validate(): string | null {
    if (!form.first_name.trim()) return 'First name is required.'
    if (!form.email.includes('@')) return 'Enter a valid email address.'
    if (form.password.length < 10) return 'Password must be at least 10 characters.'
    if (form.password !== form.confirm_password) return 'Passwords do not match.'
    return null
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const err = validate()
    if (err) { setError(err); return }
    setError('')
    setLoading(true)
    try {
      await register({
        first_name: form.first_name,
        last_name:  form.last_name,
        email:      form.email,
        password:   form.password,
        role,
      })
      const plan     = searchParams.get('plan')     || ''
      const level    = searchParams.get('level')    || ''
      const pages    = searchParams.get('pages')    || ''
      const deadline = searchParams.get('deadline') || ''
      const qs = new URLSearchParams({
        registered: 'true',
        ...(plan     && { plan }),
        ...(level    && { level }),
        ...(pages    && { pages }),
        ...(deadline && { deadline }),
      }).toString()
      router.push(`/auth/login?${qs}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.')
    } finally {
      setLoading(false)
    }
  }

  const ic = (has?: boolean) =>
    `input-luxury ${has ? 'border-rust/50 bg-rust/5' : ''}`

  return (
    <div className="min-h-screen bg-ivory flex items-center justify-center px-4 py-16">
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.7 }}
        className="w-full max-w-md"
      >
        {/* Brand */}
        <div className="text-center mb-10">
          <Link href="/" className="inline-flex items-center gap-2 mb-8">
            <div className="w-7 h-7 border border-charcoal flex items-center justify-center">
              <span className="text-[9px] tracking-widest font-display">S</span>
            </div>
            <span className="font-display text-xl tracking-wide">
              Scholar<span className="text-gold">Agent</span>
            </span>
          </Link>
          <h1 className="font-display text-3xl text-charcoal font-light">Create your account</h1>
          <p className="text-sm text-warmgray mt-2">Free to join — pay only for jobs</p>
        </div>

        {/* Role toggle */}
        <div className="grid grid-cols-2 gap-px bg-border mb-6">
          {([['student', 'I am a Student', GraduationCap], ['researcher', 'I am a Researcher', BookOpen]] as const).map(([r, label, Icon]) => (
            <button
              key={r}
              type="button"
              onClick={() => setRole(r)}
              className={`flex items-center justify-center gap-2 px-4 py-3.5
                          text-xs tracking-widest uppercase transition-colors
                          ${role === r ? 'bg-charcoal text-ivory' : 'bg-ivory text-warmgray hover:bg-cream'}`}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="bg-rust/8 border border-rust/20 px-4 py-3 text-sm text-rust">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label-luxury">First Name</label>
              <input className={ic()} value={form.first_name}
                     onChange={e => update('first_name', e.target.value)} placeholder="Jane" />
            </div>
            <div>
              <label className="label-luxury">Last Name</label>
              <input className={ic()} value={form.last_name}
                     onChange={e => update('last_name', e.target.value)} placeholder="Doe" />
            </div>
          </div>

          <div>
            <label className="label-luxury">Email Address</label>
            <input type="email" className={ic()} value={form.email}
                   onChange={e => update('email', e.target.value)}
                   placeholder="you@university.edu" autoComplete="email" />
          </div>

          <div>
            <label className="label-luxury">Password</label>
            <div className="relative">
              <input type={showPwd ? 'text' : 'password'}
                     className={ic()} value={form.password}
                     onChange={e => update('password', e.target.value)}
                     placeholder="Minimum 10 characters" />
              <button type="button" onClick={() => setShowPwd(!showPwd)}
                      className="absolute right-4 top-1/2 -translate-y-1/2 text-warmgray hover:text-charcoal">
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div>
            <label className="label-luxury">Confirm Password</label>
            <div className="relative">
              <input type={showCfm ? 'text' : 'password'}
                     className={ic(form.confirm_password.length > 0 && form.confirm_password !== form.password)}
                     value={form.confirm_password}
                     onChange={e => update('confirm_password', e.target.value)}
                     placeholder="Repeat password" />
              <button type="button" onClick={() => setShowCfm(!showCfm)}
                      className="absolute right-4 top-1/2 -translate-y-1/2 text-warmgray hover:text-charcoal">
                {showCfm ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="btn-primary w-full justify-center mt-2 disabled:opacity-50"
          >
            {loading
              ? <><Loader2 size={14} className="animate-spin" /> Creating account…</>
              : 'Create Account'
            }
          </button>
        </form>

        <p className="text-center text-sm text-warmgray mt-8">
          Already have an account?{' '}
          <Link href="/auth/login"
                className="text-charcoal underline underline-offset-4 hover:text-gold transition-colors">
            Sign in
          </Link>
        </p>
      </motion.div>
    </div>
  )
}

export default function RegisterPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-ivory flex items-center justify-center">
        <Loader2 size={24} className="animate-spin text-gold" />
      </div>
    }>
      <RegisterForm />
    </Suspense>
  )
}
