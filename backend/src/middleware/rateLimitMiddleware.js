/**
 * Lightweight in-memory rate limiting + request size guards for AI endpoints.
 * No external dependencies — fits the project's simple, self-contained stack.
 */

function createRateLimit({ windowMs = 60000, max = 10, message } = {}) {
  const hits = new Map(); // key -> { start, count }

  return (req, res, next) => {
    const key = (req.user && req.user.id) || req.ip || 'anon';
    const now = Date.now();

    // Opportunistic pruning so the map never grows unbounded
    if (hits.size > 1000) {
      for (const [k, entry] of hits) {
        if (now - entry.start >= windowMs) hits.delete(k);
      }
    }

    let entry = hits.get(key);
    if (!entry || now - entry.start >= windowMs) {
      entry = { start: now, count: 0 };
      hits.set(key, entry);
    }
    entry.count += 1;

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));

    if (entry.count > max) {
      return res.status(429).json({
        success: false,
        code: 'RATE_LIMITED',
        message: message || 'Too many requests. Please wait a moment and try again.',
      });
    }

    next();
  };
}

/** Reject oversized bodies before they reach the controller (Content-Length check). */
function requestSizeGuard(maxBytes) {
  return (req, res, next) => {
    const len = parseInt(req.headers['content-length'] || '0', 10);
    if (len > maxBytes) {
      return res.status(413).json({
        success: false,
        message: 'Request body is too large.',
      });
    }
    next();
  };
}

module.exports = { createRateLimit, requestSizeGuard };
