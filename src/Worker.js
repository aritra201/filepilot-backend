require('dotenv').config();

const { Worker } = require('bullmq');
const { connection } = require('./config/queue');
const { redisQueueName } = require('./config/config');
const { processStorageScanJob } = require('./services/jobs.service');

const queueName = `${redisQueueName}-storage-scan`;

const worker = new Worker(
  queueName,
  async (job) => processStorageScanJob(job),
  { connection }
);

worker.on('completed', (job) => {
  console.log(`Storage scan job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.error(`Storage scan job ${job?.id} failed:`, err.message);
});

console.log(`Storage scan worker listening on queue: ${queueName}`);
