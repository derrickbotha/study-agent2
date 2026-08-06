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

export const testQueue = new Queue('test-jobs', {
  connection,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: 'exponential', delay: 5000 },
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

/**
 * Enqueue an online test job for processing.
 * @param {string} testId - DB online_tests id
 * @param {object} data   - full test record
 */
export async function enqueueTestJob(testId, data) {
  return testQueue.add('run-test', { testId, ...data }, {
    jobId: `test-${testId}`,   // deduplication key
  })
}
