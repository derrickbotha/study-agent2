import IORedis from 'ioredis'

export const connection = new IORedis(process.env.REDIS_URL || 'redis://127.0.0.1:6379', {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
})

connection.on('error', err => {
  // Only log, don't crash — queue falls back gracefully
  if (process.env.NODE_ENV !== 'test') console.error('[Redis]', err.message)
})
