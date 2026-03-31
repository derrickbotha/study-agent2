import { Router }      from 'express'
import { v4 as uuid }  from 'uuid'
import { getDb }       from '../db/database.js'
import { requireAuth } from '../middleware/auth.js'

const router = Router()

const MAX_DEPOSIT     = parseFloat(process.env.MAX_DEPOSIT     || '10000')
const MAX_PAGE_SIZE   = 100

// GET /wallet
router.get('/', requireAuth, (req, res) => {
  const db = getDb()
  const w  = db.prepare('SELECT balance FROM wallets WHERE user_id = ?').get(req.user.id)
  res.json({ status: 'success', data: { user_id: req.user.id, balance: w?.balance ?? 0 } })
})

// POST /wallet/deposit  (simulation — real payments go via /payments/checkout)
router.post('/deposit', requireAuth, (req, res) => {
  const amount = parseFloat(req.body.amount)
  if (!amount || isNaN(amount) || amount < 5)
    return res.status(400).json({ status: 'error', message: 'Minimum deposit is $5.' })
  if (amount > MAX_DEPOSIT)
    return res.status(400).json({ status: 'error', message: `Maximum single deposit is $${MAX_DEPOSIT}.` })

  const db = getDb()
  // Atomic upsert — race-condition safe
  db.prepare(`
    INSERT INTO wallets (id, user_id, balance)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET balance = balance + excluded.balance
  `).run(uuid(), req.user.id, amount)

  db.prepare(`
    INSERT INTO wallet_transactions (id, user_id, amount, transaction_type)
    VALUES (?, ?, ?, 'deposit')
  `).run(uuid(), req.user.id, amount)

  const w = db.prepare('SELECT balance FROM wallets WHERE user_id = ?').get(req.user.id)
  res.json({ status: 'success', data: { user_id: req.user.id, balance: w.balance } })
})

// GET /wallet/transactions
router.get('/transactions', requireAuth, (req, res) => {
  const db   = getDb()
  const page = Math.max(1, parseInt(req.query.page || '1'))
  const size = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.page_size || '20')))
  const off  = (page - 1) * size

  // Single query with window function for total count
  const rows = db.prepare(`
    SELECT *, COUNT(*) OVER() as _total
    FROM wallet_transactions
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `).all(req.user.id, size, off)

  const total = rows[0]?._total ?? 0
  const items = rows.map(({ _total, ...r }) => r)

  res.json({ status: 'success', data: { items, total, page, page_size: size } })
})

export default router
