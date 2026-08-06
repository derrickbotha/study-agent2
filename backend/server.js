import 'dotenv/config'
import express           from 'express'
import cors              from 'cors'
import helmet            from 'helmet'
import rateLimit         from 'express-rate-limit'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { mkdirSync }     from 'fs'
import { randomUUID }    from 'crypto'

// Routes
import authRouter         from './routes/auth.js'
import jobsRouter         from './routes/jobs.js'
import testsRouter        from './routes/tests.js'
import walletRouter       from './routes/wallet.js'
import accountRouter      from './routes/account.js'
import orchestratorRouter from './routes/orchestrator.js'
import paymentsRouter     from './routes/payments.js'
import contactsRouter, { verificationsRouter } from './routes/contacts.js'
import filesRouter        from './routes/files.js'

// Middleware
import { requireAuth } from './middleware/auth.js'

// Config must be valid before anything else boots.
import { assertConfiguration } from './config/validate.js'
try {
  assertConfiguration()
} catch (err) {
  console.error(`[FATAL] ${err.message}`)
  process.exit(1)
}

// Init DB (creates tables + runs migrations on first call)
import { getDb } from './db/database.js'
getDb()

const __dir   = dirname(fileURLToPath(import.meta.url))
const UPLOADS = process.env.UPLOADS_DIR || './uploads'
const PORT    = parseInt(process.env.PORT || '8000')
const IS_PROD = process.env.NODE_ENV === 'production'

mkdirSync(UPLOADS, { recursive: true })

const app = express()

// ─── Security headers ─────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'same-site' },
  contentSecurityPolicy: false,
}))

// ─── CORS ─────────────────────────────────────────────────────────
const ALLOWED_ORIGINS = [
  'http://localhost:3000', 'http://localhost:3001', 'http://localhost:3002',
  process.env.FRONTEND_URL,
].filter(Boolean)

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true)
    cb(new Error('CORS: origin not allowed'))
  },
  credentials: true,
}))

// ─── Body parsing (1 MB max — DoS guard) ─────────────────────────
app.use(express.json({ limit: '1mb' }))
app.use(express.urlencoded({ extended: true, limit: '1mb' }))

// ─── Request correlation ID ────────────────────────────────────────
app.use((req, _res, next) => {
  req.requestId = (req.headers['x-request-id'] || randomUUID()).toString().slice(0, 36)
  next()
})

// ─── Global rate limiter (per IP) — 300 req/min ──────────────────
app.use(rateLimit({
  windowMs: 60_000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: 'error', message: 'Too many requests. Slow down.' },
}))

// ─── Auth routes get a tighter limiter (brute-force protection) ───
const authLimiter = rateLimit({
  windowMs: 15 * 60_000,   // 15 minutes
  max: 20,
  message: { status: 'error', message: 'Too many auth attempts. Try again in 15 minutes.' },
})

// ─── Uploads ──────────────────────────────────────────────────────
// Static serving was removed: requireAuth alone let ANY authenticated user
// download ANY other user's document by guessing the filename. Downloads now
// go through /api/v1/files/:id, which checks ownership. The static mount is
// kept only when explicitly opted into, for local debugging.
if (process.env.SERVE_UPLOADS_STATIC === 'true' && !IS_PROD) {
  console.warn('[server] SERVE_UPLOADS_STATIC=true — /uploads is served without ownership checks (dev only).')
  app.use('/uploads', requireAuth, express.static(join(__dir, UPLOADS), { index: false }))
}

// ─── API Routes ────────────────────────────────────────────────────
app.use('/api/v1/auth',         authLimiter, authRouter)
app.use('/api/v1/users',         contactsRouter)
app.use('/api/v1/verifications', verificationsRouter)
app.use('/api/v1/files',        filesRouter)
app.use('/api/v1/jobs',         jobsRouter)
app.use('/api/v1/tests',        testsRouter)
app.use('/api/v1/wallet',       walletRouter)
app.use('/api/v1/account',      accountRouter)
app.use('/api/v1/orchestrator', orchestratorRouter)
app.use('/api/v1/payments',     paymentsRouter)

// ─── Health check ─────────────────────────────────────────────────
app.get('/health', (_, res) => res.json({
  status: 'ok',
  timestamp: new Date().toISOString(),
  uptime_s: Math.round(process.uptime()),
}))

// ─── 404 ──────────────────────────────────────────────────────────
app.use('*', (_, res) => res.status(404).json({ status: 'error', message: 'Not found.' }))

// ─── Global error handler ─────────────────────────────────────────
app.use((err, req, res, _next) => {
  const id = req.requestId || 'unknown'
  console.error(`[ERROR] req=${id}`, err.stack || err.message)
  const msg = IS_PROD ? 'Internal server error.' : (err.message || 'Internal server error.')
  res.status(err.status || 500).json({ status: 'error', message: msg, request_id: id })
})

app.listen(PORT, () => {
  console.log(`\n ScholarAgent API  http://localhost:${PORT}`)
  console.log(`   Uploads : ${UPLOADS}`)
  console.log(`   DB      : ${process.env.DB_PATH || './data/scholar.db'}`)
  console.log(`   Mode    : ${IS_PROD ? 'production' : 'development'}\n`)
})

export default app
