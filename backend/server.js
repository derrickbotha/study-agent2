import 'dotenv/config'
import express    from 'express'
import cors       from 'cors'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { mkdirSync } from 'fs'

// Routes
import authRouter    from './routes/auth.js'
import jobsRouter    from './routes/jobs.js'
import walletRouter  from './routes/wallet.js'
import accountRouter from './routes/account.js'

// Init DB (creates tables on first run)
import { getDb }     from './db/database.js'
getDb()

const __dir      = dirname(fileURLToPath(import.meta.url))
const UPLOADS    = process.env.UPLOADS_DIR || './uploads'
const PORT       = parseInt(process.env.PORT || '8000')

// Ensure uploads directory exists
mkdirSync(UPLOADS, { recursive: true })

const app = express()

// ─── Middleware ────────────────────────────────────────────────────
app.use(cors({
  origin: [
    'http://localhost:3000',
    'http://localhost:3001',
    process.env.FRONTEND_URL,
  ].filter(Boolean),
  credentials: true,
}))

app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true }))

// ─── Static file serving (DOCX downloads) ─────────────────────────
app.use('/uploads', express.static(join(__dir, UPLOADS)))

// ─── API Routes ────────────────────────────────────────────────────
app.use('/api/v1/auth',    authRouter)
app.use('/api/v1/jobs',    jobsRouter)
app.use('/api/v1/wallet',  walletRouter)
app.use('/api/v1/account', accountRouter)

// ─── Health check ─────────────────────────────────────────────────
app.get('/health', (_, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }))

// ─── 404 catch-all ────────────────────────────────────────────────
app.use('*', (_, res) => res.status(404).json({ status: 'error', message: 'Not found.' }))

// ─── Error handler ────────────────────────────────────────────────
app.use((err, req, res, _next) => {
  console.error(err)
  res.status(500).json({ status: 'error', message: err.message || 'Internal server error.' })
})

app.listen(PORT, () => {
  console.log(`\n🎓 ScholarAgent API running on http://localhost:${PORT}`)
  console.log(`   Uploads:  ${UPLOADS}`)
  console.log(`   DB:       ${process.env.DB_PATH || './data/scholar.db'}\n`)
})

export default app
