require('dotenv').config();

const port = Number(process.env.PORT) || 3005;

module.exports = {
  port,
  node_env: process.env.NODE_ENV || 'development',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  dbConfig: {
    host: process.env.DB_HOST || 'localhost',
    dialect: process.env.DB_DIALECT || 'postgres',
    database: process.env.DB_NAME || 'file_plot',
    username: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '',
    logging: process.env.DB_LOGGING === 'true',
    port: Number(process.env.DB_PORT) || 5432,
    sync: process.env.DB_SYNC === 'yes' || process.env.DB_SYNC === 'true',
    alter: process.env.DB_ALTER === 'true' || process.env.DB_ALTER === 'yes',
  },
  authConfig: {
    JWT_SECRET: process.env.JWT_SECRET || 'change-me-access-secret',
    JWT_SECRET_REFRESH: process.env.JWT_SECRET_REFRESH || 'change-me-refresh-secret',
    JWT_ACCESS_EXPIRY: process.env.JWT_ACCESS_EXPIRY || '15m',
    JWT_REFRESH_EXPIRY: process.env.JWT_REFRESH_EXPIRY || '30d',
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
    refreshCookieName: 'refreshToken',
  },
  redisConfig: {
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: Number(process.env.REDIS_PORT) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
  },
  redisQueueName:
    process.env.NODE_ENV === 'production' ? 'filePlot-production' : 'filePlot-development',
};
