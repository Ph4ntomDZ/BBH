const { IS_PROD, SESSION_TTL_HOURS, ADMIN_SESSION_TTL_HOURS } = require('../config');
const { parseCookies, serializeCookie, appendSetCookie, sendError } = require('../utils/http');
const { generateToken, hashToken } = require('../utils/crypto');

const CUSTOMER_COOKIE = IS_PROD ? '__Host-lh_session' : 'lh_session';
const ADMIN_COOKIE = IS_PROD ? '__Host-lh_admin_session' : 'lh_admin_session';
const VISITOR_CART_COOKIE = IS_PROD ? '__Host-lh_cart_token' : 'lh_cart_token';
const TOKEN_HEX_RE = /^[a-f0-9]{32,128}$/;

function getSessionTtlHours(userType) {
  return userType === 'admin' ? ADMIN_SESSION_TTL_HOURS : SESSION_TTL_HOURS;
}

function pruneExpiredSessions(db) {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
}

function createSession(db, userId, userType) {
  pruneExpiredSessions(db);
  const rawToken = generateToken(32);
  const tokenHash = hashToken(rawToken);
  const csrfToken = generateToken(24);
  const ttlHours = getSessionTtlHours(userType);
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();

  db.prepare(`
    INSERT INTO sessions (user_id, user_type, session_token_hash, csrf_token, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(userId, userType, tokenHash, csrfToken, expiresAt);

  return { rawToken, csrfToken, expiresAt };
}

function deleteSessionByRawToken(db, rawToken, userType) {
  if (!rawToken || !TOKEN_HEX_RE.test(String(rawToken))) return;
  const tokenHash = hashToken(rawToken);
  db.prepare('DELETE FROM sessions WHERE session_token_hash = ? AND user_type = ?').run(tokenHash, userType);
}

function invalidateAllUserSessions(db, userId, userType) {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND user_type = ?').run(userId, userType);
}

function rotateSession(db, req, cookieName, userId, userType) {
  const cookies = parseCookies(req);
  if (cookies[cookieName]) {
    deleteSessionByRawToken(db, cookies[cookieName], userType);
  }
  return createSession(db, userId, userType);
}

function setSessionCookie(res, cookieName, rawToken) {
  const ttlHours = cookieName === ADMIN_COOKIE ? ADMIN_SESSION_TTL_HOURS : SESSION_TTL_HOURS;
  appendSetCookie(
    res,
    serializeCookie(cookieName, rawToken, {
      httpOnly: true,
      sameSite: 'Lax',
      maxAge: ttlHours * 3600,
    })
  );
}

function clearSessionCookie(res, cookieName) {
  appendSetCookie(
    res,
    serializeCookie(cookieName, '', {
      httpOnly: true,
      sameSite: 'Lax',
      maxAge: 0,
    })
  );
}

function getSessionFromCookie(db, req, cookieName, userType) {
  const cookies = parseCookies(req);
  const rawToken = cookies[cookieName];
  if (!rawToken || !TOKEN_HEX_RE.test(String(rawToken))) return null;

  const tokenHash = hashToken(rawToken);
  const session = db
    .prepare(
      `SELECT id, user_id, user_type, csrf_token, expires_at
       FROM sessions
       WHERE session_token_hash = ? AND user_type = ?`
    )
    .get(tokenHash, userType);

  if (!session) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
    return null;
  }
  return { ...session, rawToken };
}

function getCustomerAuth(db, req) {
  const session = getSessionFromCookie(db, req, CUSTOMER_COOKIE, 'customer');
  if (!session) return null;
  const customer = db
    .prepare('SELECT id, full_name, email, phone, is_active, created_at, updated_at FROM customers WHERE id = ?')
    .get(session.user_id);
  if (!customer || !customer.is_active) return null;
  return { customer, session };
}

function getAdminAuth(db, req) {
  const session = getSessionFromCookie(db, req, ADMIN_COOKIE, 'admin');
  if (!session) return null;
  const admin = db
    .prepare('SELECT id, username, email, created_at FROM admins WHERE id = ?')
    .get(session.user_id);
  if (!admin) return null;
  return { admin, session };
}

function requireCustomer(db, req, res) {
  const auth = getCustomerAuth(db, req);
  if (!auth) {
    sendError(res, 401, 'Veuillez vous connecter pour continuer.');
    return null;
  }
  return auth;
}

function requireAdmin(db, req, res) {
  const auth = getAdminAuth(db, req);
  if (!auth) {
    sendError(res, 401, 'Authentification administrateur requise.');
    return null;
  }
  return auth;
}

module.exports = {
  CUSTOMER_COOKIE,
  ADMIN_COOKIE,
  VISITOR_CART_COOKIE,
  createSession,
  deleteSessionByRawToken,
  invalidateAllUserSessions,
  rotateSession,
  setSessionCookie,
  clearSessionCookie,
  getCustomerAuth,
  getAdminAuth,
  requireCustomer,
  requireAdmin,
};
