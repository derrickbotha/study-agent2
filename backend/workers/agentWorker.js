/**
 * BullMQ Agent Worker
 *
 * Pulls jobs from the Redis queue and runs the full pipeline.
 * Concurrency: 5 (one Playwright browser per active job max).
 * PM2 cluster mode adds more workers on bigger machines.
 */

import 'dotenv/config'
import { Worker }      from 'bullmq'
import { connection }  from '../config/redis.js'
import { runPipeline } from '../agents/pipeline.js'
import { runTestPipeline } from '../agents/testPipeline.js'
import { getDb }       from '../db/database.js'

const CONCURRENCY = parseInt(process.env.WORKER_CONCURRENCY || '5')

console.log(`[Worker] Starting agent worker (concurrency=${CONCURRENCY})…`)

// ─── Essay / assignment pipeline worker ───────────────────────────
const essayWorker = new Worker(
  'agent-jobs',

  async (job) => {
    console.log(`[Worker] Processing job ${job.data.jobId} — "${job.data.title}"`)

    const db     = getDb()
    const jobRow = db.prepare('SELECT * FROM jobs WHERE id = ?').get(job.data.jobId)

    if (!jobRow) {
      console.error(`[Worker] Job ${job.data.jobId} not found in DB. Skipping.`)
      return { skipped: true }
    }

    if (jobRow.status === 'completed') {
      console.log(`[Worker] Job ${job.data.jobId} already completed — skipping re-run.`)
      return { skipped: true, reason: 'already_completed' }
    }

    await runPipeline(jobRow)
    return { success: true, jobId: job.data.jobId }
  },

  {
    connection,
    concurrency:     CONCURRENCY,
    lockDuration:    600000,   // 10 min (was 30 min — reduced to prevent zombie job pile-up)
    stalledInterval: 30000,
    maxStalledCount: 3,
  }
)

essayWorker.on('completed', (job, result) => {
  console.log(`[EssayWorker] Job ${job.id} completed.`, result)
})
essayWorker.on('failed', (job, err) => {
  console.error(`[EssayWorker] Job ${job?.id} failed:`, err.message)
})
essayWorker.on('error', err => {
  console.error('[EssayWorker] error:', err)
})

// ─── Online test pipeline worker ──────────────────────────────────
const testWorker = new Worker(
  'test-jobs',

  async (job) => {
    console.log(`[TestWorker] Processing test ${job.data.testId} — "${job.data.title}"`)

    const db      = getDb()
    const testRow = db.prepare('SELECT * FROM online_tests WHERE id = ?').get(job.data.testId)

    if (!testRow) {
      console.error(`[TestWorker] Test ${job.data.testId} not found in DB. Skipping.`)
      return { skipped: true }
    }

    if (testRow.status === 'completed') {
      console.log(`[TestWorker] Test ${job.data.testId} already completed — skipping.`)
      return { skipped: true, reason: 'already_completed' }
    }

    await runTestPipeline(testRow)
    return { success: true, testId: job.data.testId }
  },

  {
    connection,
    concurrency:     2,           // Oracle browsers are heavy — limit to 2 concurrent
    lockDuration:    600000,      // 10 minutes per test
    stalledInterval: 30000,
    maxStalledCount: 1,
  }
)

testWorker.on('completed', (job, result) => {
  console.log(`[TestWorker] Test ${job.id} completed.`, result)
})
testWorker.on('failed', (job, err) => {
  console.error(`[TestWorker] Test ${job?.id} failed:`, err.message)
})
testWorker.on('error', err => {
  console.error('[TestWorker] error:', err)
})

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('[Worker] Shutting down gracefully…')
  await Promise.all([essayWorker.close(), testWorker.close()])
  process.exit(0)
})
