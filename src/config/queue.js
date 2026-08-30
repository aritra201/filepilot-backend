const { Queue } = require('bullmq');
const IORedis = require('ioredis');
const { redisConfig, redisQueueName } = require('./config');

const connection = new IORedis({
  host: redisConfig.host,
  port: redisConfig.port,
  password: redisConfig.password,
  maxRetriesPerRequest: null,
  lazyConnect: true,
  retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 2000)),
});

connection.on('error', (err) => {
  console.warn('BullMQ Redis error:', err.message);
});

const defaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 10000 },
  removeOnComplete: { age: 24 * 60 * 60, count: 500 },
  removeOnFail: { age: 24 * 60 * 60, count: 200 },
};

const storageScanQueue = new Queue(`${redisQueueName}-storage-scan`, {
  connection,
  defaultJobOptions,
});

const zipGenerationQueue = new Queue(`${redisQueueName}-zip-generation`, {
  connection,
  defaultJobOptions,
});

module.exports = {
  connection,
  storageScanQueue,
  zipGenerationQueue,
  defaultJobOptions,
};
