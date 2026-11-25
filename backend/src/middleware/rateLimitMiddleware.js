/**
 * Lightweight in-memory rate limiter for AI endpoints.
 * Keys on the authenticated user ID (falls back to IP before auth runs).
 *
 * Not a substitute for a distributed limiter in large deployments,
 * but adequate for a single-instance Express app and requires no extra dependencies.
 */

const DEFAULT_WINDOW_MS = 60 * 1000; // 1 minute
const DEFAULT_MAX_REQUESTS = 20; // per user per window
const MAX_TRACKED_KEYS = 5000;

const buckets = new Map();

// Periodically drop stale buckets so memory stays bounded
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}, DEFAULT_WINDOW_MS).unref();

function aiRateLimit({ windowMs = DEFAULT_WINDOW_MS, max = DEFAULT_MAX_REQUESTS } = {}) {
  return (req, res, next) => {
    const key = `ai:${req.user ? req.user.id : req.ip}`;
    const now = Date.now();

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (buckets.size >= MAX_TRACKED_KEYS) buckets.clear(); // safety valve
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, max - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        success: false,
        message: `Too many AI requests. Please wait ${retryAfter} second(s) and try again.`,
      });
    }

    next();
  };
}

module.exports = { aiRateLimit };
