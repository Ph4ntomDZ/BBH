const net = require('node:net');
const { RATE_LIMIT_WINDOW_MS } = require('../config');
const { getClientIp, sendError } = require('../utils/http');
const { logSecurityEvent } = require('../utils/securityLog');

function normalizeIpForRateLimit(rawIp) {
  const ip = String(rawIp || '').trim();
  if (net.isIPv6(ip)) {
    if (ip.toLowerCase().startsWith('::ffff:')) {
      return ip.slice(7);
    }
    // Group IPv6 by /64 prefix to prevent trivial single-subnet address rotation
    const parts = expandIpv6(ip);
    if (parts) return `${parts.slice(0, 4).join(':')}::/64`;
  }
  return ip;
}

function expandIpv6(ip) {
  const halving = ip.split('::');
  if (halving.length > 2) return null;
  const left = halving[0] ? halving[0].split(':') : [];
  const right = halving.length === 2 && halving[1] ? halving[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const full = [...left, ...Array(missing).fill('0000'), ...right];
  if (full.length !== 8) return null;
  return full.map((h) => h.padStart(4, '0').toLowerCase());
}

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

  _getActiveEntry(key, now) {
    const entry = this.hits.get(key);
    if (!entry) return null;
    if (now >= entry.resetAt) {
      this.hits.delete(key);
      return null;
    }
    return entry;
  }

  _respondBlocked(entry, now, req, res, bucket) {
    const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    logSecurityEvent('RATE_LIMIT_TRIGGERED', { bucket, ip: getClientIp(req), retrySec });
    res.setHeader('Retry-After', String(retrySec));
    sendError(res, 429, `Trop de tentatives. Veuillez réessayer dans ${retrySec} secondes.`);
    return false;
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

    let entry = this._getActiveEntry(key, now);
    if (!entry) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
    }

    entry.count += 1;
    if (entry.count > this.max) {
      return this._respondBlocked(entry, now, req, res, bucket);
    }
    return true;
  }

  _isKeyBlocked(key, req, res, bucket) {
    const now = Date.now();
    const entry = this._getActiveEntry(key, now);
    if (entry && entry.count >= this.max) {
      return this._respondBlocked(entry, now, req, res, bucket);
    }
    return true;
  }

  _recordKeyFailure(key) {
    const now = Date.now();
    if (this.hits.size >= this.maxEntries || (this.hits.size > 4000 && now - this.lastPruneAt >= 30_000)) {
      this._prune(now);
    }
    while (this.hits.size >= this.maxEntries && !this.hits.has(key)) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey === undefined) break;
      this.hits.delete(oldestKey);
    }
    let entry = this._getActiveEntry(key, now);
    if (!entry) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
    }
    entry.count += 1;
    return entry.count;
  }

  _buildIpKey(req, bucket, subKey = '') {
    const ip = normalizeIpForRateLimit(getClientIp(req));
    return subKey ? `${bucket}:${ip}:${subKey}` : `${bucket}:${ip}`;
  }

  _buildPairKey(req, bucket, identifier = '') {
    const ip = normalizeIpForRateLimit(getClientIp(req));
    const norm = String(identifier || '').trim().toLowerCase().slice(0, 160);
    return `${bucket}:pair:${ip}:${norm}`;
  }

  _buildIdentifierKey(bucket, identifier = '') {
    const norm = String(identifier || '').trim().toLowerCase().slice(0, 160);
    return norm ? `${bucket}:id:${norm}` : '';
  }

  // Standard consume-on-request checks (registration, orders, uploads, newsletter)
  check(req, res, bucket = 'default', subKey = '') {
    return this._consumeKey(this._buildIpKey(req, bucket, subKey), req, res, bucket);
  }

  checkIdentifier(req, res, bucket = 'default', identifier = '') {
    const key = this._buildIdentifierKey(bucket, identifier);
    if (!key) return true;
    return this._consumeKey(key, req, res, bucket);
  }

  // Failure-only checks for login flows: prevents valid logins from resetting IP failure history
  // and protects against single-IP / trivial 5-request admin DoS.
  isIpBlocked(req, res, bucket = 'default') {
    return this._isKeyBlocked(this._buildIpKey(req, bucket), req, res, bucket);
  }

  isPairBlocked(req, res, bucket = 'default', identifier = '') {
    const norm = String(identifier || '').trim().toLowerCase().slice(0, 160);
    if (!norm) return true;
    return this._isKeyBlocked(this._buildPairKey(req, bucket, norm), req, res, bucket);
  }

  isIdentifierBlocked(req, res, bucket = 'default', identifier = '') {
    const key = this._buildIdentifierKey(bucket, identifier);
    if (!key) return true;
    return this._isKeyBlocked(key, req, res, bucket);
  }

  recordIpFailure(req, bucket = 'default') {
    return this._recordKeyFailure(this._buildIpKey(req, bucket));
  }

  recordPairFailure(req, bucket = 'default', identifier = '') {
    const norm = String(identifier || '').trim().toLowerCase().slice(0, 160);
    if (!norm) return 0;
    return this._recordKeyFailure(this._buildPairKey(req, bucket, norm));
  }

  recordIdentifierFailure(bucket = 'default', identifier = '') {
    const key = this._buildIdentifierKey(bucket, identifier);
    if (!key) return 0;
    return this._recordKeyFailure(key);
  }

  reset(req, bucket = 'default', subKey = '') {
    this.hits.delete(this._buildIpKey(req, bucket, subKey));
  }

  resetPair(req, bucket = 'default', identifier = '') {
    const norm = String(identifier || '').trim().toLowerCase().slice(0, 160);
    if (norm) this.hits.delete(this._buildPairKey(req, bucket, norm));
  }

  resetIdentifier(bucket = 'default', identifier = '') {
    const key = this._buildIdentifierKey(bucket, identifier);
    if (key) this.hits.delete(key);
  }
}

// Balanced auth rate limits:
// - Per-IP failure limit: tolerates shared carrier/NAT (18 customer / 15 admin failures per window), NEVER reset on valid login
// - Per-(IP + identifier) failure limit: 5 wrong guesses locks only that attacker's IP for that account
// - Distributed per-identifier limit: 7 failures across distinct IPs blocks distributed credential stuffing without trivial 5-try lockout
const loginLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 18 });
const loginPairLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 5 });
const loginAccountLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 7 });

const adminLoginLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 15 });
const adminPairLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 5 });
const adminAccountLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 7 });

const registerLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 15 });
const passwordChangeLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 10 });
const newsletterLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 10 });
const newsletterEmailLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 3 });
const orderLimiter = new RateLimiter({ windowMs: Math.min(RATE_LIMIT_WINDOW_MS, 10 * 60 * 1000), max: 20 });
const anonymousCartCreateLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 30 });
const adminUploadLimiter = new RateLimiter({ windowMs: RATE_LIMIT_WINDOW_MS, max: 100 });

module.exports = {
  RateLimiter,
  normalizeIpForRateLimit,
  loginLimiter,
  loginPairLimiter,
  loginAccountLimiter,
  adminLoginLimiter,
  adminPairLimiter,
  adminAccountLimiter,
  registerLimiter,
  passwordChangeLimiter,
  newsletterLimiter,
  newsletterEmailLimiter,
  orderLimiter,
  anonymousCartCreateLimiter,
  adminUploadLimiter,
};
