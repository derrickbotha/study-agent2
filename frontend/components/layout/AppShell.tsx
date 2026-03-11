'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Navbar } from './Navbar'
import { Sidebar } from './Sidebar'
import { Footer } from './Footer'

interface StoredUser {
  id: string
  role: 'student' | 'researcher'
  first_name: string
  last_name?: string
  email?: string
}

const PUBLIC_PATHS = ['/', '/auth/login', '/auth/register']

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.includes(pathname) || pathname.startsWith('/blog')
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [user, setUser]       = useState<StoredUser | null>(null)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    const token = localStorage.getItem('auth_token')
    const raw   = localStorage.getItem('user')
    if (token && raw) {
      try { setUser(JSON.parse(raw)) } catch { /* ignore */ }
    } else {
      setUser(null)
    }
    setMounted(true)
  }, [pathname])

  // Pre-mount SSR guard — avoids hydration mismatch
  if (!mounted) {
    return (
      <>
        <Navbar />
        <div className="pt-20">{children}</div>
        <Footer />
      </>
    )
  }

  // Authenticated app shell — sidebar layout
  if (user && !isPublicPath(pathname)) {
    return (
      <div className="flex min-h-screen bg-ivory">
        <Sidebar user={user} />
        <main className="flex-1 ml-64 min-h-screen">{children}</main>
      </div>
    )
  }

  // Public shell — navbar + footer
  const showFooter = pathname === '/' || pathname === '/auth/login' || pathname === '/auth/register'
  return (
    <>
      <Navbar />
      <div className="pt-20">{children}</div>
      {showFooter && <Footer />}
    </>
  )
}
