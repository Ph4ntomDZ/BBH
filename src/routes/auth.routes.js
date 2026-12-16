const { sendJson, sendError, readJsonBody, parseCookies, getClientIp } = require('../utils/http');
const { hashPasswordAsync, verifyPasswordConstantTimeAsync } = require('../utils/crypto');
const { isValidEmail, isValidDzPhone, normalizePhone, validatePassword, cleanText } = require('../utils/validate');
const { logSecurityEvent, maskEmail } = require('../utils/securityLog');
const {
  CUSTOMER_COOKIE,
  deleteSessionByRawToken,
  rotateSession,
  setSessionCookie,
  clearSessionCookie,
  getCustomerAuth,
} = require('../middleware/auth');
const { verifyOrigin, verifyCsrf } = require('../middleware/csrf');
const {
  loginLimiter,
  loginPairLimiter,
  loginAccountLimiter,
  registerLimiter,
} = require('../middleware/rateLimit');
const { mergeVisitorCartToCustomer } = require('../services/cart.service');

async function handleAuthRoutes(db, req, res, pathname) {
  if (pathname === '/api/auth/me' && req.method === 'GET') {
    const auth = getCustomerAuth(db, req);
    if (!auth) {
      return sendJson(res, 200, { authenticated: false, customer: null, csrfToken: null });
    }
    return sendJson(res, 200, {
      authenticated: true,
      customer: auth.customer,
      csrfToken: auth.session.csrf_token,
    });
  }

  if (pathname === '/api/auth/register' && req.method === 'POST') {
    if (!verifyOrigin(req)) return sendError(res, 403, 'Origine non autorisée.');
    if (!registerLimiter.check(req, res, 'register')) return true;

    const body = await readJsonBody(req);
    const fullName = cleanText(body.full_name, 120);
    const email = cleanText(body.email, 160).toLowerCase();
    const phone = normalizePhone(body.phone);
    const password = typeof body.password === 'string' ? body.password : '';
    const confirmPassword = typeof body.confirm_password === 'string' ? body.confirm_password : '';

    if (!fullName || fullName.length < 2) {
      return sendError(res, 400, 'Veuillez saisir votre nom complet (minimum 2 caractères).');
    }
    if (!isValidEmail(email)) {
      return sendError(res, 400, 'Adresse e-mail invalide.');
    }
    if (!isValidDzPhone(phone)) {
      return sendError(res, 400, 'Numéro de téléphone algérien invalide (ex : 0550123456).');
    }
    const pwErr = validatePassword(password);
    if (pwErr) return sendError(res, 400, pwErr);
    if (password !== confirmPassword) {
      return sendError(res, 400, 'Les mots de passe ne correspondent pas.');
    }

    const existing = db.prepare('SELECT id FROM customers WHERE email = ?').get(email);
    if (existing) {
      return sendError(res, 409, 'Un compte existe déjà avec cette adresse e-mail.');
    }

    const passwordHash = await hashPasswordAsync(password);
    const info = db
      .prepare('INSERT INTO customers (full_name, email, phone, password_hash) VALUES (?, ?, ?, ?)')
      .run(fullName, email, phone, passwordHash);

    const customerId = Number(info.lastInsertRowid);
    const { rawToken, csrfToken } = rotateSession(db, req, CUSTOMER_COOKIE, customerId, 'customer');
    setSessionCookie(res, CUSTOMER_COOKIE, rawToken);
    mergeVisitorCartToCustomer(db, req, res, customerId);
    logSecurityEvent('CUSTOMER_REGISTER', { customerId, ip: getClientIp(req) });

    const customer = db
      .prepare('SELECT id, full_name, email, phone, is_active, created_at, updated_at FROM customers WHERE id = ?')
      .get(customerId);

    return sendJson(res, 201, { customer, csrfToken });
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    if (!verifyOrigin(req)) return sendError(res, 403, 'Origine non autorisée.');
    if (!loginLimiter.isIpBlocked(req, res, 'customer_login')) return true;

    const body = await readJsonBody(req);
    const email = cleanText(body.email, 160).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!isValidEmail(email) || !password) {
      loginLimiter.recordIpFailure(req, 'customer_login');
      return sendError(res, 400, 'Veuillez saisir votre e-mail et votre mot de passe.');
    }

    if (!loginPairLimiter.isPairBlocked(req, res, 'customer_login_pair', email)) return true;
    if (!loginAccountLimiter.isIdentifierBlocked(req, res, 'customer_login_acct', email)) return true;

    const row = db.prepare('SELECT * FROM customers WHERE email = ?').get(email);
    const ok = await verifyPasswordConstantTimeAsync(password, row?.password_hash);
    if (!ok) {
      loginLimiter.recordIpFailure(req, 'customer_login');
      loginPairLimiter.recordPairFailure(req, 'customer_login_pair', email);
      loginAccountLimiter.recordIdentifierFailure('customer_login_acct', email);
      logSecurityEvent('CUSTOMER_LOGIN_FAIL', { email: maskEmail(email), ip: getClientIp(req) });
      return sendError(res, 401, 'E-mail ou mot de passe incorrect.');
    }
    if (!row.is_active) {
      logSecurityEvent('CUSTOMER_LOGIN_DISABLED', { customerId: row.id, ip: getClientIp(req) });
      return sendError(res, 403, 'Ce compte est désactivé. Contactez le support.');
    }

    // Never clear IP-level failure history on success (prevents attacker using 1 valid account to reset IP count)
    loginPairLimiter.resetPair(req, 'customer_login_pair', email);
    loginAccountLimiter.resetIdentifier('customer_login_acct', email);
    const { rawToken, csrfToken } = rotateSession(db, req, CUSTOMER_COOKIE, row.id, 'customer');
    setSessionCookie(res, CUSTOMER_COOKIE, rawToken);
    mergeVisitorCartToCustomer(db, req, res, row.id);
    logSecurityEvent('CUSTOMER_LOGIN_OK', { customerId: row.id, ip: getClientIp(req) });

    const customer = {
      id: row.id,
      full_name: row.full_name,
      email: row.email,
      phone: row.phone,
      is_active: row.is_active,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };

    return sendJson(res, 200, { customer, csrfToken });
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    if (!verifyOrigin(req)) return sendError(res, 403, 'Origine non autorisée.');
    const auth = getCustomerAuth(db, req);
    if (auth && !verifyCsrf(req, res, { csrfToken: auth.session.csrf_token })) return true;
    const cookies = parseCookies(req);
    deleteSessionByRawToken(db, cookies[CUSTOMER_COOKIE], 'customer');
    clearSessionCookie(res, CUSTOMER_COOKIE);
    return sendJson(res, 200, { ok: true });
  }

  return false;
}

module.exports = { handleAuthRoutes };
