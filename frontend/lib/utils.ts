import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style:    'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
  }).format(amount)
}

export function formatDate(date: string): string {
  return new Date(date).toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
  })
}

export function formatRelativeDate(date: string): string {
  if (!date) return '—'
  const now   = new Date()
  const d     = new Date(date)
  const diff  = d.getTime() - now.getTime()
  const days  = Math.ceil(diff / 86400000)
  const hours = Math.ceil(diff / 3600000)

  if (diff < 0)    return 'Expired'
  if (days === 0)  return `${hours}h`
  if (days === 1)  return 'Tomorrow'
  if (days < 7)    return `${days} days`
  if (days < 14)   return `1 week`
  return formatDate(date)
}

export function truncate(str: string, length: number): string {
  return str.length > length ? str.slice(0, length) + '…' : str
}
