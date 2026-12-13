const { APP_ORIGIN, IS_PROD } = require('../config');
const { sendError, getClientIp } = require('../utils/http');
const { timingSafeEqualStr } = require('../utils/crypto');
const { logSecurityEvent } = require('../utils/securityLog');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function isAllowedOriginUrl(rawUrl, host) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (APP_ORIGIN) {
      if (parsed.origin === APP_ORIGIN) return true;
      if (IS_PROD) return false;
      try {
        const expected = new URL(APP_ORIGIN);
        if (parsed.hostname.toLowerCase() === expected.hostname.toLowerCase()) {
          return false;
        }
      } catch {}
    }
    if (host && parsed.host === host) return true;
  } catch {
    return false;
  }
  return false;
}

function verifyOrigin(req) {
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite === 'cross-site') return false;

  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const host = req.headers.host;

  if (origin !== undefined) {
    if (!origin || origin === 'null') return false;
    return isAllowedOriginUrl(origin, host);
  }

  if (referer) {
    return isAllowedOriginUrl(referer, host);
  }

  // Non-browser CLI/API requests without Origin/Referer remain gated by X-CSRF-Token when authenticated
  return true;
}

function verifyCsrf(req, res, session) {
  if (SAFE_METHODS.has(req.method)) return true;

  if (!verifyOrigin(req)) {
    logSecurityEvent('CSRF_ORIGIN_BLOCK', { ip: getClientIp(req), method: req.method, path: req.url });
    sendError(res, 403, 'Origine de requête non autorisée.');
    return false;
  }

  if (session) {
    const headerToken = req.headers['x-csrf-token'];
    if (!headerToken || !timingSafeEqualStr(headerToken, session.csrfToken)) {
      logSecurityEvent('CSRF_TOKEN_BLOCK', { ip: getClientIp(req), method: req.method, path: req.url });
      sendError(res, 403, 'Jeton CSRF invalide ou manquant. Veuillez actualiser la page.');
      return false;
    }
  }
  return true;
}

module.exports = {
  verifyOrigin,
  verifyCsrf,
};
