/**
 * In-memory fixed-window rate limiter (P1 #7).
 *
 * The deployment is a single API process, so in-memory counters are
 * sufficient and avoid a new dependency. If the API is ever scaled to
 * multiple processes, move these counters to Redis (already a dependency)
 * or enforce limits at the gateway. Limits can be disabled for local
 * debugging only via RATE_LIMIT_DISABLED=true outside production.
 */

const MAX_TRACKED_KEYS = 50000;

function createRateLimiter({ name, windowMs, max, keyFn }) {
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const buckets = new Map();

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, windowMs);
  cleanup.unref?.();

  return function rateLimitMiddleware(req, res, next) {
    if (
      process.env.RATE_LIMIT_DISABLED === 'true' &&
      process.env.NODE_ENV !== 'production'
    ) {
      return next();
    }

    const key = keyFn(req);
    if (!key) return next();

    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (buckets.size >= MAX_TRACKED_KEYS) {
        // Fail open for brand-new keys rather than growing without bound;
        // existing tracked keys keep being enforced.
        return next();
      }
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;

    if (bucket.count > max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        success: false,
        message: 'Too many requests. Please try again later.',
        code: 'RATE_LIMITED',
        retryAfterSeconds,
      });
    }

    return next();
  };
}

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function accountKey(req) {
  const email = req.body?.email;
  if (typeof email === 'string' && email.trim()) {
    return email.trim().toLowerCase();
  }
  return null;
}

/** Per-IP limiter for an auth route group. */
function ipRateLimit(name, windowMs, max) {
  return createRateLimiter({
    name,
    windowMs,
    max,
    keyFn: (req) => `${name}:ip:${clientIp(req)}`,
  });
}

/** Per-account (email) limiter; skipped when no email is present. */
function accountRateLimit(name, windowMs, max) {
  return createRateLimiter({
    name,
    windowMs,
    max,
    keyFn: (req) => {
      const account = accountKey(req);
      return account ? `${name}:account:${account}` : null;
    },
  });
}

/** Per-authenticated-user limiter (SSH connect attempts). */
function userRateLimit(name, windowMs, max) {
  return createRateLimiter({
    name,
    windowMs,
    max,
    keyFn: (req) => (req.user?.userId ? `${name}:user:${req.user.userId}` : null),
  });
}

const MINUTE = 60 * 1000;

const rateLimits = {
  // Credential guessing / token endpoints.
  login: [ipRateLimit('login', 15 * MINUTE, 30), accountRateLimit('login', 15 * MINUTE, 10)],
  // Account creation + email-sending endpoints (OTP issuance).
  emailIssuance: [
    ipRateLimit('email-issuance', 60 * MINUTE, 10),
    accountRateLimit('email-issuance', 60 * MINUTE, 5),
  ],
  // OTP verification / password reset completion.
  otpVerify: [
    ipRateLimit('otp-verify', 15 * MINUTE, 30),
    accountRateLimit('otp-verify', 15 * MINUTE, 10),
  ],
  refresh: [ipRateLimit('refresh', 15 * MINUTE, 120)],
  // SSH connection attempts (password guessing against remote servers).
  sshConnect: [ipRateLimit('ssh-connect', 15 * MINUTE, 30), userRateLimit('ssh-connect', 15 * MINUTE, 20)],
};

module.exports = {
  createRateLimiter,
  ipRateLimit,
  accountRateLimit,
  userRateLimit,
  rateLimits,
};
