'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  LayoutDashboard, PlusCircle, FileText, Wallet,
  Settings, LogOut, ChevronRight, User, Briefcase, MonitorCheck,
  Network, Bell,
} from 'lucide-react'

interface StoredUser {
  id: string
  role: 'student' | 'researcher' | 'admin'
  first_name: string
  last_name?: string
  email?: string
}

interface SidebarProps { user: StoredUser }

interface NavLink {
  label: string
  href: string
  icon: React.ElementType
}

const studentLinks: NavLink[] = [
  { label: 'Dashboard',    href: '/dashboard',  icon: LayoutDashboard },
  { label: 'New Job',      href: '/jobs/new',   icon: PlusCircle },
  { label: 'My Jobs',      href: '/jobs/mine',  icon: FileText },
  { label: 'Online Tests', href: '/tests/mine', icon: MonitorCheck },
  { label: 'Wallet',       href: '/wallet',     icon: Wallet },
  { label: 'Notifications', href: '/settings/notifications', icon: Bell },
]

const researcherLinks: NavLink[] = [
  { label: 'Dashboard',   href: '/dashboard',  icon: LayoutDashboard },
  { label: 'Browse Jobs', href: '/jobs/mine',  icon: Briefcase },
  { label: 'Wallet',      href: '/wallet',     icon: Wallet },
  { label: 'Notifications', href: '/settings/notifications', icon: Bell },
]

const adminLinks: NavLink[] = [
  { label: 'Dashboard',    href: '/dashboard',    icon: LayoutDashboard },
  { label: 'New Job',      href: '/jobs/new',     icon: PlusCircle },
  { label: 'My Jobs',      href: '/jobs/mine',    icon: FileText },
  { label: 'Online Tests', href: '/tests/mine',   icon: MonitorCheck },
  { label: 'Orchestrator', href: '/orchestrator', icon: Network },
  { label: 'Wallet',       href: '/wallet',       icon: Wallet },
  { label: 'Notifications', href: '/settings/notifications', icon: Bell },
]

function getLinks(role: string): NavLink[] {
  if (role === 'admin')      return adminLinks
  if (role === 'researcher') return researcherLinks
  return studentLinks
}

export function Sidebar({ user }: SidebarProps) {
  const pathname = usePathname()
  const router   = useRouter()
  const links    = getLinks(user.role)

  const initials = [user.first_name?.[0], user.last_name?.[0]]
    .filter(Boolean).join('').toUpperCase() || '?'

  function handleSignOut() {
    localStorage.removeItem('auth_token')
    localStorage.removeItem('refresh_token')
    localStorage.removeItem('user')
    router.push('/')
  }

  return (
    <aside className="fixed left-0 top-0 bottom-0 w-64 bg-deep text-ivory/80
                       flex flex-col border-r border-white/5 z-40">

      {/* Logo */}
      <div className="h-20 flex items-center px-6 border-b border-white/10">
        <Link href="/" className="flex items-center gap-3">
          <div className="w-7 h-7 border border-gold/60 flex items-center justify-center">
            <span className="text-[9px] tracking-widest font-display text-gold">S</span>
          </div>
          <span className="font-display text-lg tracking-wide text-ivory/90">
            Scholar<span className="text-gold">Agent</span>
          </span>
        </Link>
      </div>

      {/* Role tag */}
      <div className="px-6 py-4 border-b border-white/5">
        <span className="text-[10px] tracking-widest uppercase text-gold/70">
          {user.role === 'admin' ? 'Admin' : user.role === 'researcher' ? 'Researcher' : 'Student'} Portal
        </span>
      </div>

      {/* Nav links */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {links.map(link => {
          const Icon    = link.icon
          const active  = pathname === link.href ||
                          (link.href !== '/dashboard' && pathname.startsWith(link.href))
          return (
            <Link
              key={link.href}
              href={link.href}
              className={`flex items-center justify-between gap-3 px-3 py-2.5 text-sm
                          transition-all duration-200
                          ${active
                            ? 'text-ivory bg-white/10 border-l-2 border-gold'
                            : 'text-ivory/50 hover:text-ivory/80 hover:bg-white/5 border-l-2 border-transparent'
                          }`}
            >
              <span className="flex items-center gap-3">
                <Icon size={16} />
                <span className="tracking-wide">{link.label}</span>
              </span>
              {active && <ChevronRight size={12} className="text-gold" />}
            </Link>
          )
        })}
      </nav>

      {/* Bottom section */}
      <div className="px-3 pb-4 border-t border-white/10 pt-4 space-y-1">
        <Link
          href="/account"
          className="flex items-center gap-3 px-3 py-2.5 text-sm text-ivory/50
                     hover:text-ivory/80 hover:bg-white/5 transition-all duration-200"
        >
          <Settings size={16} />
          <span className="tracking-wide">Account</span>
        </Link>
        <button
          onClick={handleSignOut}
          className="w-full flex items-center gap-3 px-3 py-2.5 text-sm text-ivory/40
                     hover:text-rust/80 hover:bg-white/5 transition-all duration-200"
        >
          <LogOut size={16} />
          <span className="tracking-wide">Sign Out</span>
        </button>
      </div>

      {/* User card */}
      <div className="px-4 pb-5">
        <div className="flex items-center gap-3 p-3 bg-white/5 border border-white/10">
          <div className="w-8 h-8 bg-gold/20 border border-gold/30 flex items-center
                          justify-center text-gold text-xs font-display font-medium">
            {initials}
          </div>
          <div className="min-w-0">
            <p className="text-xs text-ivory/80 truncate tracking-wide">
              {user.first_name} {user.last_name}
            </p>
            <p className="text-[10px] text-ivory/30 truncate">{user.email}</p>
          </div>
        </div>
      </div>
    </aside>
  )
}
