module.exports = {
  apps: [
    {
      name:   'api',
      script: './server.js',
      env: { NODE_ENV: 'production', PORT: 8000 },
    },
    {
      name:             'worker',
      script:           './workers/agentWorker.js',
      instances:        2,
      exec_mode:        'cluster',
      max_memory_restart: '700M',
      env: { NODE_ENV: 'production', WORKER_CONCURRENCY: 5 },
    },
  ],
}
