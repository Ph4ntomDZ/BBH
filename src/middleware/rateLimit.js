const { RATE_LIMIT_WINDOW_MS } = require('../config');
const { getClientIp, sendError } = require('../utils/http');
const { logSecurityEvent } = require('../utils/securityLog');

class RateLimiter {
  constructor({ windowMs = RATE_LIMIT_WINDOW_MS, max = 10, maxEntries = 10000 } = {}) {
    this.windowMs = windowMs;
    this.max = max;
    this.maxEntries = maxEntries;
    this.hits = new Map();
    this.lastPruneAt = 0;
  }

  _prune(now) {
    this.lastPruneAt = now;
    for (const [key, entry] of this.hits.entries()) {
      if (now >= entry.resetAt) this.hits.delete(key);
    }
  }

  _consumeKey(key, req, res, bucket) {
    const now = Date.now();
    if (this.hits.size >= this.maxEntries || (this.hits.size > 4000 && now - this.lastPruneAt >= 30_000)) {
      this._prune(now);
    }
    while (this.hits.size >= this.maxEntries && !this.hits.has(key)) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey === undefined) break;
      this.hits.delete(oldestKey);
    }

    let entry = this.hits.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
    }

    entry.count += 1;
    if (entry.count > this.max) {
      const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      logSecurityEvent('RATE_LIMIT_TRIGGERED', { bucket, ip: getClientIp(req), retrySec });
      res.setHeader('Retry-After', String(retrySec));
      sendError(res, 429, `Trop de tentatives. Veuillez réessayer dans ${retrySec} secondes.`);
      return false;
    }
    return true;
  }

  check(req, res, bucket = 'default', subKey = '') {
    const ip = getClientIp(req);
    const key = subKey ? `${bucket}:${ip}:${subKey}` : `${bucket}:${ip}`;
    return this._consumeKey(key, req, res, bucket);
  }

  checkIdentifier(req, res, bucket = 'default', identifier = '') {
    const norm = String(identifier || '').trim().toLowerCase().slice(0, 160);
    if (!norm) return true;
    return this._consumeKey(`${bucket}:id:${norm}`, req, res, bucket);
  }

  reset(req, bucket = 'default', subKey = '') {
    const ip = getClientIp(req);
    const key = subKey ? `${bucket}:${ip}:${subKey}` : `${bucket}:${ip}`;
    this.hits.delete(key);
  }

  resetIdentifier(bucket = 'default', identifier = '') {
    const norm = String(identifier || '').trim().toLowerCase().slice(0, 160);
    if (norm) this.hits.delete(`${bucket}:id:${norm}`);
  }
}

const loginLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 15 });
const loginAccountLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 5 });
const adminLoginLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 10 });
const adminAccountLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 5 });
const registerLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 15 });
const passwordChangeLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 10 });
const newsletterLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 10 });
const newsletterEmailLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 3 });
const orderLimiter = new RateLimiter({ windowMs: Math.min(RATE_LIMIT_WINDOW_MS, 10 * 60 * 1000), max: 20 });
const anonymousCartCreateLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 30 });
const adminUploadLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 100 });

module.exports = {
  RateLimiter,
  loginLimiter,
  loginAccountLimiter,
  adminLoginLimiter,
  adminAccountLimiter,
  registerLimiter,
  passwordChangeLimiter,
  newsletterLimiter,
  newsletterEmailLimiter,
  orderLimiter,
  anonymousCartCreateLimiter,
  adminUploadLimiter,
};
