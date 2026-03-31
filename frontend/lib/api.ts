const BASE = process.env.NEXT_PUBLIC_API_URL || '/api/v1'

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

export interface TestCreatePayload {
  title:              string
  platform_url:       string
  platform_username:  string
  platform_password:  string
  test_url:           string
  instructions?:      string
}

export interface TestResult {
  score:          number | null
  total:          number | null
  percentage:     number | null
  raw:            string | null
  screenshotPath: string | null
  submitted:      boolean
  answersGiven:   number
  modules:        number
  transcriptWords: number
}

export interface TestData {
  id:                 string
  student_id:         string
  title:              string
  platform_url:       string
  platform_username:  string
  test_url:           string
  instructions:       string | null
  status:             string
  result:             TestResult | null
  error_msg:          string | null
  created_at:         string
  updated_at:         string
}

export interface TestListData {
  items:     TestData[]
  total:     number
  page:      number
  page_size: number
}

export interface TestProgress {
  status:    string
  log_lines: string[]
  result:    TestResult | null
  error:     string | null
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

// ─── HTTP client with automatic token refresh ──────────────────────

let _refreshing: Promise<string | null> | null = null

async function attemptRefresh(): Promise<string | null> {
  if (_refreshing) return _refreshing
  _refreshing = (async () => {
    try {
      const rt = typeof window !== 'undefined' ? localStorage.getItem('refresh_token') : null
      if (!rt) return null
      const res = await fetch(`${BASE}/auth/refresh`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ refresh_token: rt }),
      })
      if (!res.ok) {
        // Refresh failed — clear session
        if (typeof window !== 'undefined') {
          localStorage.removeItem('auth_token')
          localStorage.removeItem('refresh_token')
          localStorage.removeItem('user')
          window.location.href = '/auth/login'
        }
        return null
      }
      const data = await res.json()
      const newToken = data.data?.access_token
      if (newToken && typeof window !== 'undefined') {
        localStorage.setItem('auth_token', newToken)
        if (data.data?.refresh_token) localStorage.setItem('refresh_token', data.data.refresh_token)
      }
      return newToken ?? null
    } finally {
      _refreshing = null
    }
  })()
  return _refreshing
}

async function apiClient<T>(
  path: string,
  options: RequestInit = {},
  _retry = true,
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

  // Auto-refresh on 401 (expired token)
  if (res.status === 401 && _retry && path !== '/auth/login' && path !== '/auth/refresh') {
    const newToken = await attemptRefresh()
    if (newToken) return apiClient<T>(path, options, false)
    throw new Error('Session expired. Please log in again.')
  }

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

// ─── Online Tests ─────────────────────────────────────────────────

export function createTest(p: TestCreatePayload) {
  return apiClient<TestData>('/tests', { method: 'POST', body: JSON.stringify(p) })
}

export function getMyTests(page = 1) {
  return apiClient<TestListData>(`/tests/mine?page=${page}`)
}

export function getTest(id: string) {
  return apiClient<TestData>(`/tests/${id}`)
}

export function getTestProgress(id: string) {
  return apiClient<TestProgress>(`/tests/${id}/progress`)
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

// ─── Orchestrator ─────────────────────────────────────────────────

export interface AgentRunSummary {
  id:             string
  job_id:         string | null
  job_type:       string
  agent_name:     string
  status:         string
  input_summary:  string | null
  output_summary: string | null
  error_msg:      string | null
  duration_ms:    number | null
  started_at:     string
  ended_at:       string | null
  meta:           Record<string, unknown> | null
  description?:   string
  category?:      string
  icon?:          string
}

export interface OrchestratorSummary {
  totals:       { total_runs: number; completed: number; failed: number; running: number; pending: number; avg_duration_ms: number | null }
  byAgent:      Array<{ agent_name: string; total: number; ok: number; err: number; avg_ms: number | null }>
  recentJobs:   Array<{ id: string; title: string; status: string; created_at: string; student_email: string }>
  recentTests:  Array<{ id: string; title: string; status: string; created_at: string; student_email: string }>
}

export function getOrchestratorSummary() {
  return apiClient<OrchestratorSummary>('/orchestrator/summary')
}

export function getOrchestratorAgents() {
  return apiClient<AgentRunSummary[]>('/orchestrator/agents')
}

export function getOrchestratorRuns(params?: { page?: number; agent_name?: string; status?: string; job_id?: string }) {
  const qs = params ? '?' + new URLSearchParams(
    Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))
  ).toString() : ''
  return apiClient<{ items: AgentRunSummary[]; total: number; page: number; page_size: number }>(`/orchestrator/runs${qs}`)
}

// ─── Payments ─────────────────────────────────────────────────────

export interface PaymentOrder {
  id:           string
  amount:       number
  currency:     string
  status:       string
  provider:     string
  provider_ref: string | null
  created_at:   string
  updated_at:   string
}

export function createCheckout(amount: number) {
  return apiClient<{ order_id: string; client_secret: string; amount: number; currency: string }>(
    '/payments/checkout', { method: 'POST', body: JSON.stringify({ amount }) }
  )
}

export function getPaymentOrders(page = 1) {
  return apiClient<{ items: PaymentOrder[]; total: number; page: number; page_size: number }>(
    `/payments/orders?page=${page}`
  )
}
