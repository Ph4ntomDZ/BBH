const net = require('node:net');
const { IS_PROD, TRUST_PROXY, TRUSTED_PROXIES } = require('../config');

const HOST_HEADER_RE = /^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::\d{1,5})?$/;

function isValidHostHeader(host) {
  if (typeof host !== 'string') return false;
  const trimmed = host.trim();
  if (!trimmed || trimmed.length > 255) return false;
  if (trimmed.includes('@') || trimmed.includes('/') || trimmed.includes('\\')) return false;
  return HOST_HEADER_RE.test(trimmed);
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const cookies = Object.create(null);
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function serializeCookie(name, value, opts = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${opts.path || '/'}`);
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  parts.push(`SameSite=${opts.sameSite || 'Lax'}`);
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(opts.maxAge)}`);
  if (opts.expires) parts.push(`Expires=${opts.expires.toUTCString()}`);
  if (IS_PROD || opts.secure) parts.push('Secure');
  return parts.join('; ');
}

function appendSetCookie(res, cookieStr) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) {
    res.setHeader('Set-Cookie', [cookieStr]);
  } else if (Array.isArray(prev)) {
    res.setHeader('Set-Cookie', [...prev, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [prev, cookieStr]);
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, status, message, details = null) {
  const payload = { error: message };
  if (details) payload.details = details;
  sendJson(res, status, payload);
}

function readRawBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        req.resume();
        const err = new Error('Charge utile trop volumineuse.');
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function stripProtoKeys(value, depth = 0) {
  if (depth > 20) {
    const err = new Error('Structure JSON trop imbriquée.');
    err.statusCode = 400;
    throw err;
  }
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => stripProtoKeys(item, depth + 1));
  const clean = {};
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    clean[key] = stripProtoKeys(value[key], depth + 1);
  }
  return clean;
}

async function readJsonBody(req, maxBytes = 256 * 1024) {
  const raw = await readRawBody(req, maxBytes);
  if (!raw.length) return {};
  try {
    const parsed = JSON.parse(raw.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const err = new Error('JSON invalide');
      err.statusCode = 400;
      throw err;
    }
    return stripProtoKeys(parsed);
  } catch (e) {
    if (!e.statusCode) e.statusCode = 400;
    e.message = e.statusCode === 400 && e.message === 'Structure JSON trop imbriquée.'
      ? e.message
      : 'Corps JSON invalide.';
    throw e;
  }
}

function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) {
    const v4 = ip.slice(7);
    if (net.isIPv4(v4)) ip = v4;
  }
  return net.isIP(ip) ? ip : '';
}

function isTrustedProxy(remoteAddr) {
  if (!TRUST_PROXY) return false;
  const raw = String(remoteAddr || '').trim();
  const norm = normalizeIp(raw);
  return TRUSTED_PROXIES.has(raw) || (norm && TRUSTED_PROXIES.has(norm));
}

function getClientIp(req) {
  const remoteRaw = req.socket?.remoteAddress || 'unknown';
  const remoteNorm = normalizeIp(remoteRaw) || remoteRaw;

  if (!isTrustedProxy(remoteRaw)) {
    return remoteNorm;
  }

  // Walk X-Forwarded-For right-to-left: pick the first right-most valid IP that is not a trusted proxy
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0 && parts.length <= 16) {
      let validChain = true;
      const ips = [];
      for (const p of parts) {
        const cleaned = normalizeIp(p);
        if (!cleaned) {
          validChain = false;
          break;
        }
        ips.push(cleaned);
      }
      if (validChain) {
        for (let i = ips.length - 1; i >= 0; i--) {
          if (!isTrustedProxy(ips[i])) {
            return ips[i];
          }
        }
        return ips[0];
      }
    }
  }

  const realIp = normalizeIp(req.headers['x-real-ip']);
  if (realIp) return realIp;
  return remoteNorm;
}

module.exports = {
  isValidHostHeader,
  isTrustedProxy,
  parseCookies,
  serializeCookie,
  appendSetCookie,
  sendJson,
  sendError,
  readRawBody,
  readJsonBody,
  getClientIp,
};
