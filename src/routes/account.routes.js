const { sendJson, sendError, readJsonBody, getClientIp } = require('../utils/http');
const { hashPasswordAsync, verifyPasswordAsync } = require('../utils/crypto');
const { isValidEmail, isValidDzPhone, normalizePhone, validatePassword, cleanText, parseBoolStrict } = require('../utils/validate');
const { findWilaya } = require('../utils/wilayas');
const {
  CUSTOMER_COOKIE,
  requireCustomer,
  invalidateAllUserSessions,
  createSession,
  setSessionCookie,
} = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/csrf');
const { passwordChangeLimiter } = require('../middleware/rateLimit');
const { logSecurityEvent } = require('../utils/securityLog');

async function handleAccountRoutes(db, req, res, pathname) {
  if (!pathname.startsWith('/api/account') && !pathname.startsWith('/api/addresses')) {
    return false;
  }

  const auth = requireCustomer(db, req, res);
  if (!auth) return true;
  if (req.method !== 'GET' && !verifyCsrf(req, res, { csrfToken: auth.session.csrf_token })) {
    return true;
  }

  const cid = auth.customer.id;

  if (pathname === '/api/account' && req.method === 'GET') {
    return sendJson(res, 200, { customer: auth.customer });
  }

  if (pathname === '/api/account' && req.method === 'PUT') {
    const body = await readJsonBody(req);
    const fullName = cleanText(body.full_name, 120);
    const email = cleanText(body.email, 160).toLowerCase();
    const phone = normalizePhone(body.phone);

    if (!fullName || fullName.length < 2) {
      return sendError(res, 400, 'Nom complet invalide (min 2 caractères).');
    }
    if (!isValidEmail(email)) {
      return sendError(res, 400, 'Adresse e-mail invalide.');
    }
    if (!isValidDzPhone(phone)) {
      return sendError(res, 400, 'Numéro de téléphone algérien invalide.');
    }

    const conflict = db.prepare('SELECT id FROM customers WHERE email = ? AND id != ?').get(email, cid);
    if (conflict) {
      return sendError(res, 409, 'Cette adresse e-mail est déjà utilisée par un autre compte.');
    }

    db.prepare(
      "UPDATE customers SET full_name = ?, email = ?, phone = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(fullName, email, phone, cid);

    const updated = db
      .prepare('SELECT id, full_name, email, phone, is_active, created_at, updated_at FROM customers WHERE id = ?')
      .get(cid);
    return sendJson(res, 200, { customer: updated });
  }

  if (pathname === '/api/account/password' && req.method === 'PUT') {
    if (!passwordChangeLimiter.check(req, res, 'pw_change', String(cid))) return true;
    const body = await readJsonBody(req);
    const currentPw = typeof body.current_password === 'string' ? body.current_password : '';
    const newPw = typeof body.new_password === 'string' ? body.new_password : '';
    const confirmPw = typeof body.confirm_password === 'string' ? body.confirm_password : '';

    const row = db.prepare('SELECT password_hash FROM customers WHERE id = ?').get(cid);
    if (!row || !(await verifyPasswordAsync(currentPw, row.password_hash))) {
      logSecurityEvent('CUSTOMER_PW_CHANGE_FAIL', { customerId: cid, ip: getClientIp(req) });
      return sendError(res, 400, 'Le mot de passe actuel est incorrect.');
    }
    const pwErr = validatePassword(newPw);
    if (pwErr) return sendError(res, 400, pwErr);
    if (newPw !== confirmPw) {
      return sendError(res, 400, 'La confirmation du nouveau mot de passe ne correspond pas.');
    }

    const newHash = await hashPasswordAsync(newPw);
    const rotated = db.transaction(() => {
      db.prepare("UPDATE customers SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(newHash, cid);
      // Invalidate all existing sessions (prevent stolen session persistence) and issue a fresh rotated session
      invalidateAllUserSessions(db, cid, 'customer');
      return createSession(db, cid, 'customer');
    })();

    passwordChangeLimiter.reset(req, 'pw_change', String(cid));
    setSessionCookie(res, CUSTOMER_COOKIE, rotated.rawToken);
    logSecurityEvent('CUSTOMER_PW_CHANGE_OK', { customerId: cid, ip: getClientIp(req) });
    return sendJson(res, 200, {
      ok: true,
      csrfToken: rotated.csrfToken,
      message: 'Mot de passe mis à jour avec succès.',
    });
  }

  if (pathname === '/api/addresses' && req.method === 'GET') {
    const addresses = db
      .prepare('SELECT * FROM customer_addresses WHERE customer_id = ? ORDER BY is_default DESC, id DESC')
      .all(cid);
    return sendJson(res, 200, { addresses });
  }

  if (pathname === '/api/addresses' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const fullName = cleanText(body.full_name, 120);
    const phone = normalizePhone(body.phone);
    const wilaya = findWilaya(db, body.wilaya_code ?? body.wilaya);
    const city = cleanText(body.city || '', 100);
    const address = cleanText(body.address || '', 300);
    const instructions = cleanText(body.instructions || '', 300);

    if (!fullName || fullName.length < 2) return sendError(res, 400, 'Nom complet requis.');
    if (!isValidDzPhone(phone)) return sendError(res, 400, 'Numéro de téléphone algérien invalide.');
    if (!wilaya) return sendError(res, 400, 'Wilaya invalide.');
    if (!address || address.length < 5) return sendError(res, 400, 'Adresse complète requise (min 5 caractères).');

    const count = db.prepare('SELECT COUNT(*) AS cnt FROM customer_addresses WHERE customer_id = ?').get(cid).cnt;
    const isDefault = parseBoolStrict(body.is_default, false) || count === 0 ? 1 : 0;

    const saved = db.transaction(() => {
      if (isDefault) {
        db.prepare('UPDATE customer_addresses SET is_default = 0 WHERE customer_id = ?').run(cid);
      }
      const info = db
        .prepare(
          `INSERT INTO customer_addresses
            (customer_id, full_name, phone, wilaya_code, wilaya, city, address, instructions, is_default)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(cid, fullName, phone, wilaya.code, wilaya.label, city, address, instructions, isDefault);
      return db.prepare('SELECT * FROM customer_addresses WHERE id = ?').get(Number(info.lastInsertRowid));
    })();

    return sendJson(res, 201, { address: saved });
  }

  if (pathname.startsWith('/api/addresses/') && req.method === 'PUT') {
    const addrId = Number(pathname.slice('/api/addresses/'.length));
    if (!Number.isInteger(addrId) || addrId <= 0) return sendError(res, 400, 'Adresse invalide.');

    const existing = db.prepare('SELECT * FROM customer_addresses WHERE id = ? AND customer_id = ?').get(addrId, cid);
    if (!existing) return sendError(res, 404, 'Adresse introuvable.');

    const body = await readJsonBody(req);
    const fullName = body.full_name !== undefined ? cleanText(body.full_name, 120) : existing.full_name;
    const phone = body.phone !== undefined ? normalizePhone(body.phone) : existing.phone;
    const wilaya = body.wilaya_code !== undefined || body.wilaya !== undefined
      ? findWilaya(db, body.wilaya_code ?? body.wilaya)
      : findWilaya(db, existing.wilaya_code);
    const city = body.city !== undefined ? cleanText(body.city, 100) : existing.city;
    const address = body.address !== undefined ? cleanText(body.address, 300) : existing.address;
    const instructions = body.instructions !== undefined ? cleanText(body.instructions, 300) : existing.instructions;
    const isDefault = body.is_default !== undefined
      ? (parseBoolStrict(body.is_default, Boolean(existing.is_default)) ? 1 : 0)
      : existing.is_default;

    if (!fullName || fullName.length < 2) return sendError(res, 400, 'Nom complet requis.');
    if (!isValidDzPhone(phone)) return sendError(res, 400, 'Numéro de téléphone algérien invalide.');
    if (!wilaya) return sendError(res, 400, 'Wilaya invalide.');
    if (!address || address.length < 5) return sendError(res, 400, 'Adresse complète requise.');

    const updated = db.transaction(() => {
      if (isDefault) {
        db.prepare('UPDATE customer_addresses SET is_default = 0 WHERE customer_id = ?').run(cid);
      }
      db.prepare(
        `UPDATE customer_addresses
         SET full_name = ?, phone = ?, wilaya_code = ?, wilaya = ?, city = ?, address = ?, instructions = ?, is_default = ?
         WHERE id = ? AND customer_id = ?`
      ).run(fullName, phone, wilaya.code, wilaya.label, city, address, instructions, isDefault, addrId, cid);
      return db.prepare('SELECT * FROM customer_addresses WHERE id = ?').get(addrId);
    })();

    return sendJson(res, 200, { address: updated });
  }

  if (pathname.startsWith('/api/addresses/') && req.method === 'DELETE') {
    const addrId = Number(pathname.slice('/api/addresses/'.length));
    if (!Number.isInteger(addrId) || addrId <= 0) return sendError(res, 400, 'Adresse invalide.');
    const existing = db.prepare('SELECT * FROM customer_addresses WHERE id = ? AND customer_id = ?').get(addrId, cid);
    if (!existing) return sendError(res, 404, 'Adresse introuvable.');

    db.prepare('DELETE FROM customer_addresses WHERE id = ? AND customer_id = ?').run(addrId, cid);
    if (existing.is_default) {
      const next = db
        .prepare('SELECT id FROM customer_addresses WHERE customer_id = ? ORDER BY id DESC LIMIT 1')
        .get(cid);
      if (next) {
        db.prepare('UPDATE customer_addresses SET is_default = 1 WHERE id = ?').run(next.id);
      }
    }
    return sendJson(res, 200, { ok: true });
  }

  return false;
}

module.exports = { handleAccountRoutes };
