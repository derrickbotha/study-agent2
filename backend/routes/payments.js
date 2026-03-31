/**
 * Payments Route (Stripe)
 *
 * POST /payments/checkout      — create a Stripe PaymentIntent (top-up wallet)
 * POST /payments/webhook       — Stripe webhook (confirms payment, credits wallet)
 * GET  /payments/orders        — list user's payment history
 *
 * Set env vars:
 *   STRIPE_SECRET_KEY=sk_live_...
 *   STRIPE_WEBHOOK_SECRET=whsec_...
 */

import { Router }        from 'express'
import express           from 'express'
import { v4 as uuid }    from 'uuid'
import { getDb }         from '../db/database.js'
import { requireAuth }   from '../middleware/auth.js'

const router = Router()

let stripe = null
function getStripe() {
  if (!stripe) {
    if (!process.env.STRIPE_SECRET_KEY) return null
    const Stripe = require('stripe')
    stripe = Stripe(process.env.STRIPE_SECRET_KEY)
  }
  return stripe
}

// ─── POST /payments/checkout — create PaymentIntent ──────────────
router.post('/checkout', requireAuth, async (req, res) => {
  const s = getStripe()
  if (!s) return res.status(503).json({ status: 'error', message: 'Payment processing is not configured.' })

  const amount = parseFloat(req.body.amount)
  if (!amount || isNaN(amount) || amount < 5 || amount > 10000)
    return res.status(400).json({ status: 'error', message: 'Amount must be between $5 and $10,000.' })

  const amountCents = Math.round(amount * 100)

  try {
    const intent = await s.paymentIntents.create({
      amount:   amountCents,
      currency: 'usd',
      metadata: { user_id: req.user.id, email: req.user.email },
    })

    const db = getDb()
    const id = uuid()
    db.prepare(`
      INSERT INTO payment_orders (id, user_id, amount, provider, provider_ref, status)
      VALUES (?, ?, ?, 'stripe', ?, 'pending')
    `).run(id, req.user.id, amount, intent.id)

    res.json({
      status: 'success',
      data: {
        order_id:      id,
        client_secret: intent.client_secret,
        amount,
        currency:      'usd',
      },
    })
  } catch (err) {
    console.error('[Payments] Stripe error:', err.message)
    res.status(500).json({ status: 'error', message: 'Payment setup failed. Try again.' })
  }
})

// ─── POST /payments/webhook — Stripe event handler ───────────────
// Must receive raw body — mount BEFORE express.json() parses it
router.post('/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const s = getStripe()
  if (!s) return res.sendStatus(503)

  const sig     = req.headers['stripe-signature']
  const secret  = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret)  return res.sendStatus(501)

  let event
  try {
    event = s.webhooks.constructEvent(req.body, sig, secret)
  } catch (err) {
    console.error('[Payments] Webhook signature failed:', err.message)
    return res.sendStatus(400)
  }

  if (event.type === 'payment_intent.succeeded') {
    const intent = event.data.object
    const db     = getDb()

    const order = db.prepare('SELECT * FROM payment_orders WHERE provider_ref = ?').get(intent.id)
    if (!order || order.status === 'paid') {
      return res.sendStatus(200)   // idempotent
    }

    const amount = intent.amount_received / 100

    // Atomic: mark order paid + credit wallet in a transaction
    db.prepare('BEGIN').run()
    try {
      db.prepare(`UPDATE payment_orders SET status='paid', updated_at=datetime('now') WHERE id=?`).run(order.id)
      db.prepare(`
        INSERT INTO wallets (id, user_id, balance) VALUES (?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET balance = balance + excluded.balance
      `).run(uuid(), order.user_id, amount)
      db.prepare(`
        INSERT INTO wallet_transactions (id, user_id, amount, transaction_type, reference_id)
        VALUES (?, ?, ?, 'deposit', ?)
      `).run(uuid(), order.user_id, amount, order.id)
      db.prepare('COMMIT').run()
      console.log(`[Payments] Credited $${amount} to user ${order.user_id}`)
    } catch (err) {
      db.prepare('ROLLBACK').run()
      console.error('[Payments] DB error during webhook:', err.message)
      return res.sendStatus(500)
    }
  }

  res.sendStatus(200)
})

// ─── GET /payments/orders ─────────────────────────────────────────
router.get('/orders', requireAuth, (req, res) => {
  const db   = getDb()
  const page = Math.max(1, parseInt(req.query.page || '1'))
  const size = Math.min(100, Math.max(1, parseInt(req.query.page_size || '20')))
  const off  = (page - 1) * size

  const rows = db.prepare(`
    SELECT id, amount, currency, status, provider, provider_ref, created_at, updated_at,
           COUNT(*) OVER() AS _total
    FROM payment_orders WHERE user_id = ?
    ORDER BY created_at DESC LIMIT ? OFFSET ?
  `).all(req.user.id, size, off)

  const total = rows[0]?._total ?? 0
  const items = rows.map(({ _total, ...r }) => r)

  res.json({ status: 'success', data: { items, total, page, page_size: size } })
})

export default router
