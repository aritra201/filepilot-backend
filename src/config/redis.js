const IORedis = require('ioredis');
const { redisConfig } = require('./config');

const NODE_INSTANCE_ID = process.env.NODE_INSTANCE_ID || `node-${process.pid}`;

const redis = new IORedis({
  host: redisConfig.host,
  port: redisConfig.port,
  password: redisConfig.password,
  maxRetriesPerRequest: null,
  lazyConnect: true,
  retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 2000)),
});

redis.on('error', (err) => {
  console.warn('Redis error:', err.message);
});

function sessionKey(userId, savedServerId) {
  return `session:${userId}:${savedServerId}`;
}

async function setServerSession(userId, savedServerId) {
  try {
    const payload = JSON.stringify({
      nodeInstanceId: NODE_INSTANCE_ID,
      connectedAt: new Date().toISOString(),
    });
    await redis.set(sessionKey(userId, savedServerId), payload);
  } catch (err) {
    console.warn('Redis session write skipped:', err.message);
  }
}

async function clearServerSession(userId, savedServerId) {
  try {
    await redis.del(sessionKey(userId, savedServerId));
  } catch (err) {
    console.warn('Redis session clear skipped:', err.message);
  }
}

async function getServerSession(userId, savedServerId) {
  try {
    const raw = await redis.get(sessionKey(userId, savedServerId));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

module.exports = {
  redis,
  NODE_INSTANCE_ID,
  setServerSession,
  clearServerSession,
  getServerSession,
};
