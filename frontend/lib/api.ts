const BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1'

// ─── Core types ────────────────────────────────────────────────────

export interface BackendResponse<T> {
  status:   'success' | 'error'
  data:     T
  message?: string
}

export interface TokenData {
  access_token:  string
  refresh_token: string
  token_type:    string
}

export interface UserData {
  id:          string
  email:       string
  first_name:  string
  last_name:   string
  role:        string
  is_verified: boolean
  created_at:  string
}

export interface JobCreatePayload {
  title:            string
  description:      string
  subject:          string
  academic_level:   string
  proposed_price:   number
  deadline:         string
  paper_type?:      string
  citation_style?:  string
  delivery_options?: string[]
  lms_enabled?:     boolean
  lms_url?:         string
  lms_username?:    string
  lms_password?:    string
  lms_assign_id?:   string
  notify_phone?:    string
}

export interface JobData {
  id:             string
  title:          string
  description:    string
  subject:        string
  academic_level: string
  proposed_price: number
  status:         string
  deadline:       string
  student_id:     string
  created_at:     string
  download_url?:  string
}

export interface JobListData {
  items:     JobData[]
  total:     number
  page:      number
  page_size: number
}

export interface WalletData {
  user_id: string
  balance: number
}

export interface WalletTransaction {
  id:               string
  amount:           number
  transaction_type: string
  created_at:       string
}

export interface WalletDepositPayload {
  amount: number
}

export interface RegisterPayload {
  email:      string
  password:   string
  first_name: string
  last_name?: string
  role:       string
  phone?:     string
}

export interface LoginPayload {
  email:    string
  password: string
}

export interface AccountProfile {
  id:            string
  email:         string
  first_name:    string
  last_name:     string
  role:          string
  phone?:        string
  is_verified:   boolean
  status:        string
  created_at:    string
}

export interface AccountData {
  profile:             AccountProfile
  student_profile?:    unknown
  researcher_profile?: unknown
}

// ─── HTTP client ───────────────────────────────────────────────────

async function apiClient<T>(
  path: string,
  options: RequestInit = {},
): Promise<BackendResponse<T>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> ?? {}),
  }

  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('auth_token')
    if (token) headers['Authorization'] = `Bearer ${token}`
  }

  const res = await fetch(`${BASE}${path}`, { ...options, headers })

  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      const body = await res.json()
      msg = body.message || body.detail || msg
    } catch { /* ignore */ }
    throw new Error(msg)
  }

  return res.json()
}

// ─── Auth ──────────────────────────────────────────────────────────

export function register(p: RegisterPayload) {
  return apiClient<UserData>('/auth/register', {
    method: 'POST', body: JSON.stringify(p),
  })
}

export function login(p: LoginPayload) {
  return apiClient<TokenData>('/auth/login', {
    method: 'POST', body: JSON.stringify(p),
  })
}

export function getMe() {
  return apiClient<UserData>('/auth/me')
}

export function refreshToken(token: string) {
  return apiClient<TokenData>('/auth/refresh', {
    method: 'POST', body: JSON.stringify({ refresh_token: token }),
  })
}

// ─── Jobs ──────────────────────────────────────────────────────────

export function getJobs(filters?: Record<string, unknown>) {
  const qs = filters ? '?' + new URLSearchParams(
    Object.fromEntries(
      Object.entries(filters)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)])
    )
  ).toString() : ''
  return apiClient<JobListData>(`/jobs${qs}`)
}

export function getMyJobs() {
  return apiClient<JobListData>('/jobs/mine')
}

export function getJob(id: string) {
  return apiClient<JobData>(`/jobs/${id}`)
}

export function createJob(p: JobCreatePayload) {
  return apiClient<JobData>('/jobs', { method: 'POST', body: JSON.stringify(p) })
}

export function cancelJob(id: string) {
  return apiClient<JobData>(`/jobs/${id}/cancel`, { method: 'POST' })
}

// ─── Pipeline ─────────────────────────────────────────────────────

export function getJobPipeline(jobId: string) {
  return apiClient<unknown>(`/jobs/${jobId}/pipeline`)
}

// ─── Wallet ───────────────────────────────────────────────────────

export function getWallet() {
  return apiClient<WalletData>('/wallet')
}

export function depositToWallet(p: WalletDepositPayload) {
  return apiClient<WalletData>('/wallet/deposit', {
    method: 'POST', body: JSON.stringify(p),
  })
}

export function getWalletTransactions(page = 1) {
  return apiClient<{ items: WalletTransaction[]; total: number; page: number; page_size: number }>(
    `/wallet/transactions?page=${page}`
  )
}

// ─── Account ──────────────────────────────────────────────────────

export function getAccount() {
  return apiClient<AccountData>('/account')
}

export function updateProfile(p: Partial<{ first_name: string; last_name: string; phone: string }>) {
  return apiClient<AccountProfile>('/account/profile', {
    method: 'PATCH', body: JSON.stringify(p),
  })
}

export function updateContact(p: Partial<{ email: string; phone: string }>) {
  return apiClient<AccountProfile>('/account/contact', {
    method: 'PATCH', body: JSON.stringify(p),
  })
}

export function changePassword(p: { current_password: string; new_password: string }) {
  return apiClient<{ message: string }>('/account/password', {
    method: 'POST', body: JSON.stringify(p),
  })
}
