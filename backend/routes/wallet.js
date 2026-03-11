import { Router }       from 'express'
import { v4 as uuid }   from 'uuid'
import { getDb }        from '../db/database.js'
import { requireAuth }  from '../middleware/auth.js'

const router = Router()

// GET /wallet
router.get('/', requireAuth, (req, res) => {
  const db = getDb()
  const w  = db.prepare('SELECT * FROM wallets WHERE user_id = ?').get(req.user.id)
  res.json({ status: 'success', data: { user_id: req.user.id, balance: w?.balance ?? 0 } })
})

// POST /wallet/deposit
router.post('/deposit', requireAuth, (req, res) => {
  const { amount } = req.body
  if (!amount || amount < 5) return res.status(400).json({ status: 'error', message: 'Minimum deposit $5.' })

  const db = getDb()
  db.prepare(`
    INSERT INTO wallets (id, user_id, balance)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET balance = balance + excluded.balance
  `).run(uuid(), req.user.id, parseFloat(amount))

  db.prepare(`
    INSERT INTO wallet_transactions (id, user_id, amount, transaction_type)
    VALUES (?, ?, ?, 'deposit')
  `).run(uuid(), req.user.id, parseFloat(amount))

  const w = db.prepare('SELECT * FROM wallets WHERE user_id = ?').get(req.user.id)
  res.json({ status: 'success', data: { user_id: req.user.id, balance: w.balance } })
})

// GET /wallet/transactions
router.get('/transactions', requireAuth, (req, res) => {
  const db   = getDb()
  const page = parseInt(req.query.page || '1')
  const size = 20
  const off  = (page - 1) * size

  const total = db.prepare('SELECT COUNT(*) as c FROM wallet_transactions WHERE user_id = ?').get(req.user.id).c
  const items = db.prepare(
    'SELECT * FROM wallet_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?'
  ).all(req.user.id, size, off)

  res.json({ status: 'success', data: { items, total, page, page_size: size } })
})

export default router
