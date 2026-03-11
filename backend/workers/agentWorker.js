/**
 * BullMQ Agent Worker
 *
 * Pulls jobs from the Redis queue and runs the full pipeline.
 * Concurrency: 5 (one Playwright browser per active job max).
 * PM2 cluster mode adds more workers on bigger machines.
 */

import 'dotenv/config'
import { Worker }   from 'bullmq'
import { connection } from '../config/redis.js'
import { runPipeline } from '../agents/pipeline.js'
import { getDb }       from '../db/database.js'

const CONCURRENCY = parseInt(process.env.WORKER_CONCURRENCY || '5')

console.log(`[Worker] Starting agent worker (concurrency=${CONCURRENCY})…`)

const worker = new Worker(
  'agent-jobs',

  async (job) => {
    console.log(`[Worker] Processing job ${job.data.jobId} — "${job.data.title}"`)

    const db     = getDb()
    const jobRow = db.prepare('SELECT * FROM jobs WHERE id = ?').get(job.data.jobId)

    if (!jobRow) {
      console.error(`[Worker] Job ${job.data.jobId} not found in DB. Skipping.`)
      return { skipped: true }
    }

    await runPipeline(jobRow)
    return { success: true, jobId: job.data.jobId }
  },

  {
    connection,
    concurrency: CONCURRENCY,
  }
)

worker.on('completed', (job, result) => {
  console.log(`[Worker] Job ${job.id} completed.`, result)
})

worker.on('failed', (job, err) => {
  console.error(`[Worker] Job ${job?.id} failed:`, err.message)
})

worker.on('error', err => {
  console.error('[Worker] Worker error:', err)
})

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('[Worker] Shutting down gracefully…')
  await worker.close()
  process.exit(0)
})
