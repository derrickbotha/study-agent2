'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { login, getMe } from '@/lib/api'

export default function LoginPage() {
  const router = useRouter()

  const [email,        setEmail]        = useState('')
  const [password,     setPassword]     = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading,      setLoading]      = useState(false)
  const [error,        setError]        = useState('')

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (!email.includes('@')) { setError('Enter a valid email.'); return }
    if (!password)             { setError('Password is required.'); return }

    setLoading(true)
    console.log('[login] submitting:', JSON.stringify({ email, password }))
    try {
      const res = await login({ email, password })
      if (res.status !== 'success' || !res.data) throw new Error(res.message || 'Login failed.')

      localStorage.setItem('auth_token',    res.data.access_token)
      localStorage.setItem('refresh_token', res.data.refresh_token)

      const me = await getMe()
      if (me.data) localStorage.setItem('user', JSON.stringify(me.data))

      router.push('/dashboard')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed. Try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-ivory flex items-center justify-center px-4">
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
          <h1 className="font-display text-3xl text-charcoal font-light">Welcome back</h1>
          <p className="text-sm text-warmgray mt-2">Sign in to your account</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {error && (
            <div className="bg-rust/8 border border-rust/20 px-4 py-3 text-sm text-rust">
              {error}
            </div>
          )}

          <div>
            <label className="label-luxury">Email Address</label>
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@university.edu"
              className="input-luxury"
              autoComplete="email"
            />
          </div>

          <div>
            <label className="label-luxury">Password</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••••"
                className="input-luxury pr-12"
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-warmgray
                           hover:text-charcoal transition-colors"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div className="flex justify-end">
            <Link href="/auth/forgot-password"
                  className="text-xs text-warmgray hover:text-charcoal transition-colors tracking-wide">
              Forgot password?
            </Link>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="btn-primary w-full justify-center mt-2 disabled:opacity-50"
          >
            {loading
              ? <><Loader2 size={14} className="animate-spin" /> Signing in…</>
              : 'Sign In'
            }
          </button>
        </form>

        <p className="text-center text-sm text-warmgray mt-8">
          No account?{' '}
          <Link href="/auth/register"
                className="text-charcoal underline underline-offset-4 hover:text-gold
                           transition-colors tracking-wide">
            Create one free
          </Link>
        </p>
      </motion.div>
    </div>
  )
}
