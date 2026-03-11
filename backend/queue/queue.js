import { Queue } from 'bullmq'
import { connection } from '../config/redis.js'

export const agentQueue = new Queue('agent-jobs', {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 10000 },
    removeOnComplete: { count: 100 },
    removeOnFail:     { count: 50 },
  },
})

/**
 * Enqueue an agent job for processing.
 * @param {string} jobId  - DB job id
 * @param {object} data   - full job record
 */
export async function enqueueAgentJob(jobId, data) {
  return agentQueue.add('run-pipeline', { jobId, ...data }, {
    jobId: `agent-${jobId}`,   // deduplication key
  })
}
