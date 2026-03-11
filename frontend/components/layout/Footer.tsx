import Link from 'next/link'

const columns = [
  {
    heading: 'Product',
    links: [
      { label: 'How It Works', href: '/#how-it-works' },
      { label: 'Agent Pipeline', href: '/#pipeline' },
      { label: 'Pricing', href: '/#pricing' },
    ],
  },
  {
    heading: 'Support',
    links: [
      { label: 'Documentation', href: '/docs' },
      { label: 'Status', href: '/status' },
      { label: 'Contact', href: '/contact' },
    ],
  },
  {
    heading: 'Legal',
    links: [
      { label: 'Privacy Policy', href: '/privacy' },
      { label: 'Terms of Service', href: '/terms' },
      { label: 'Academic Policy', href: '/academic-policy' },
    ],
  },
]

export function Footer() {
  return (
    <footer className="bg-deep text-ivory/60 border-t border-white/10">
      <div className="container-custom py-16">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-12">

          {/* Brand */}
          <div>
            <div className="flex items-center gap-3 mb-5">
              <div className="w-7 h-7 border border-gold/50 flex items-center justify-center">
                <span className="text-[9px] tracking-widest font-display text-gold">S</span>
              </div>
              <span className="font-display text-lg text-ivory/80">
                Scholar<span className="text-gold">Agent</span>
              </span>
            </div>
            <p className="text-sm leading-relaxed text-ivory/40 max-w-[200px]">
              Autonomous academic research and writing, from brief to submission.
            </p>
          </div>

          {/* Link columns */}
          {columns.map(col => (
            <div key={col.heading}>
              <h4 className="text-[10px] tracking-widest uppercase text-gold/60 mb-5">
                {col.heading}
              </h4>
              <ul className="space-y-3">
                {col.links.map(l => (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      className="text-sm text-ivory/40 hover:text-ivory/70
                                 transition-colors duration-200 tracking-wide"
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom bar */}
      <div className="border-t border-white/5">
        <div className="container-custom py-5 flex flex-col sm:flex-row items-center
                        justify-between gap-3">
          <p className="text-[11px] text-ivory/25 tracking-wider">
            © 2025 ScholarAgent. All rights reserved.
          </p>
          <p className="text-[11px] text-ivory/20 tracking-widest uppercase">
            Autonomous Academic Excellence
          </p>
        </div>
      </div>
    </footer>
  )
}
