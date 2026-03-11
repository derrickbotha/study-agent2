'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { Menu, X, ChevronDown } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'

const navLinks = [
  { label: 'How It Works', href: '/#how-it-works' },
  { label: 'Pipeline',     href: '/#pipeline' },
  { label: 'Pricing',      href: '/#pricing' },
]

export function Navbar() {
  const pathname   = usePathname()
  const [scrolled, setScrolled]     = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => {
    const handler = () => setScrolled(window.scrollY > 8)
    window.addEventListener('scroll', handler, { passive: true })
    return () => window.removeEventListener('scroll', handler)
  }, [])

  useEffect(() => { setMobileOpen(false) }, [pathname])

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-500
        ${scrolled
          ? 'bg-ivory/95 backdrop-blur-sm border-b border-border shadow-sm'
          : 'bg-ivory/80 backdrop-blur-sm border-b border-border/40'
        }`}
    >
      <div className="container-custom flex items-center justify-between h-20">

        {/* Logo */}
        <Link href="/" className="flex items-center gap-3 group">
          <div className="w-8 h-8 border border-charcoal flex items-center justify-center
                          transition-colors group-hover:bg-charcoal">
            <span className="text-[10px] tracking-widest font-display text-charcoal
                             group-hover:text-ivory transition-colors">S</span>
          </div>
          <span className="font-display text-xl tracking-wide text-charcoal">
            Scholar<span className="text-gold">Agent</span>
          </span>
        </Link>

        {/* Desktop nav */}
        <nav className="hidden md:flex items-center gap-10">
          {navLinks.map(link => (
            <Link
              key={link.href}
              href={link.href}
              className="text-xs tracking-widest uppercase text-warmgray
                         hover:text-charcoal transition-colors duration-200"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        {/* Desktop CTAs */}
        <div className="hidden md:flex items-center gap-6">
          <Link
            href="/auth/login"
            className="text-xs tracking-widest uppercase text-warmgray
                       hover:text-charcoal transition-colors duration-200"
          >
            Sign In
          </Link>
          <Link href="/auth/register" className="btn-primary text-xs py-2.5 px-6">
            Get Started
          </Link>
        </div>

        {/* Hamburger */}
        <button
          onClick={() => setMobileOpen(!mobileOpen)}
          className="md:hidden p-2 text-charcoal"
          aria-label="Toggle menu"
        >
          {mobileOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      {/* Mobile menu */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25 }}
            className="md:hidden bg-ivory border-t border-border overflow-hidden"
          >
            <div className="container-custom py-6 flex flex-col gap-6">
              {navLinks.map(link => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="text-xs tracking-widest uppercase text-warmgray
                             hover:text-charcoal transition-colors"
                >
                  {link.label}
                </Link>
              ))}
              <div className="pt-4 border-t border-border flex flex-col gap-4">
                <Link href="/auth/login" className="btn-outline text-xs py-2.5">Sign In</Link>
                <Link href="/auth/register" className="btn-primary text-xs py-2.5">Get Started</Link>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  )
}
