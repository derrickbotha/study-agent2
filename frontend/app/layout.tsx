import type { Metadata } from 'next'
import { Cormorant_Garamond, Inter } from 'next/font/google'
import './globals.css'
import { AppShell } from '@/components/layout/AppShell'

const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-cormorant',
  display: 'swap',
})

const inter = Inter({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600'],
  variable: '--font-inter',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'ScholarAgent — Autonomous Academic Research',
  description:
    'Your assignments, researched and written by an autonomous AI agent. ' +
    'Connect your LMS, set your requirements, receive polished work.',
  keywords: 'ai assignment writer, autonomous research agent, academic ai, lms integration, research assistant',
  openGraph: {
    title: 'ScholarAgent — Autonomous Academic Research',
    description: 'AI agent that reads your LMS, researches, writes, and submits your assignments.',
    type: 'website',
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${cormorant.variable} ${inter.variable}`}>
      <body className="font-sans antialiased bg-ivory text-charcoal">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  )
}
