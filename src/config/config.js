require('dotenv').config();

const crypto = require('crypto');

const port = Number(process.env.PORT) || 3005;

const KNOWN_PLACEHOLDER_SECRETS = new Set([
  'change-me-secret',
  'change-me-refresh-secret',
  'change-me',
  'secret',
]);

/**
 * Fail closed on missing/weak JWT signing secrets (P1 #13).
 * Production requires real secrets (>= 32 chars, not placeholders, and the
 * access/refresh secrets must differ). Local development must also set real
 * secrets, unless ALLOW_EPHEMERAL_DEV_SECRETS=true is set explicitly, in
 * which case a random per-process secret is generated (all tokens die on
 * restart). There is no built-in fallback secret.
 */
function resolveJwtSecret(envName) {
  const value = process.env[envName];
  const isProduction = process.env.NODE_ENV === 'production';

  if (!value) {
    if (!isProduction && process.env.ALLOW_EPHEMERAL_DEV_SECRETS === 'true') {
      console.warn(
        `[config] ${envName} is not set; using an ephemeral random secret for this ` +
          'process only (ALLOW_EPHEMERAL_DEV_SECRETS=true). Tokens will not survive a restart.'
      );
      return crypto.randomBytes(48).toString('hex');
    }
    throw new Error(
      `${envName} environment variable is required. Set a long random value ` +
        '(e.g. `openssl rand -hex 48`) in the backend .env. Refusing to start ' +
        'with a built-in signing secret.'
    );
  }

  if (isProduction && (value.length < 32 || KNOWN_PLACEHOLDER_SECRETS.has(value))) {
    throw new Error(
      `${envName} is too weak for production (must be at least 32 characters ` +
        'and not a placeholder). Refusing to start.'
    );
  }

  return value;
}

function assertDistinctJwtSecrets(authConfig) {
  if (authConfig.JWT_SECRET === authConfig.JWT_SECRET_REFRESH) {
    throw new Error(
      'JWT_SECRET and JWT_SECRET_REFRESH must be different values. Refusing to start.'
    );
  }
}

const config = {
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
    JWT_SECRET: resolveJwtSecret('JWT_SECRET'),
    JWT_SECRET_REFRESH: resolveJwtSecret('JWT_SECRET_REFRESH'),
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

assertDistinctJwtSecrets(config.authConfig);

module.exports = config;
