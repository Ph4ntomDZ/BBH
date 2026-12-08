const { sendJson, sendError, readJsonBody } = require('../utils/http');
const { isValidEmail } = require('../utils/validate');
const { getWilayasFromDb } = require('../utils/wilayas');
const { verifyOrigin } = require('../middleware/csrf');
const { newsletterLimiter, newsletterEmailLimiter } = require('../middleware/rateLimit');
const { listPublicProducts, getPublicProduct } = require('../services/product.service');
const { getPublicContent } = require('../services/content.service');

const PRODUCT_ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;

async function handleProductRoutes(db, req, res, pathname, searchParams) {
  if (pathname === '/api/products' && req.method === 'GET') {
    const category = searchParams.get('category') || '';
    const search = searchParams.get('search') || '';
    const isNew = searchParams.get('new') === '1' || searchParams.get('new') === 'true';
    const products = listPublicProducts(db, { category, search, isNew });
    return sendJson(res, 200, { products });
  }

  if (pathname.startsWith('/api/products/') && req.method === 'GET') {
    const id = pathname.slice('/api/products/'.length);
    if (!PRODUCT_ID_RE.test(id)) return sendError(res, 404, 'Produit introuvable.');
    const product = getPublicProduct(db, id);
    if (!product) return sendError(res, 404, 'Produit introuvable.');
    return sendJson(res, 200, { product });
  }

  if (pathname === '/api/wilayas' && req.method === 'GET') {
    return sendJson(res, 200, { wilayas: getWilayasFromDb(db) });
  }

  if (pathname === '/api/settings/public' && req.method === 'GET') {
    const keys = [
      'whatsapp_number',
      'contact_phone',
      'store_address',
      'store_hours',
      'instagram_handle',
      'instagram_url',
    ];
    const rows = db
      .prepare(`SELECT setting_key, setting_value FROM settings WHERE setting_key IN (${keys.map(() => '?').join(',')})`)
      .all(...keys);
    const settings = {};
    for (const r of rows) settings[r.setting_key] = r.setting_value;
    return sendJson(res, 200, { settings });
  }

  if (pathname === '/api/content/public' && req.method === 'GET') {
    return sendJson(res, 200, getPublicContent(db));
  }

  if (pathname === '/api/newsletter' && req.method === 'POST') {
    if (!verifyOrigin(req)) return sendError(res, 403, 'Origine non autorisée.');
    if (!newsletterLimiter.check(req, res, 'newsletter')) return true;
    const body = await readJsonBody(req);
    const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
    if (!rawEmail || rawEmail.length > 160 || !isValidEmail(rawEmail)) {
      return sendError(res, 400, 'Veuillez saisir une adresse e-mail valide.');
    }
    const email = rawEmail.toLowerCase();
    if (!newsletterEmailLimiter.checkIdentifier(req, res, 'newsletter_email', email)) return true;
    const existing = db.prepare('SELECT id FROM newsletter_subscribers WHERE email = ?').get(email);
    if (existing) {
      return sendJson(res, 200, { ok: true, message: 'Vous êtes déjà inscrit(e) à notre newsletter.' });
    }
    db.prepare('INSERT INTO newsletter_subscribers (email) VALUES (?)').run(email);
    return sendJson(res, 201, { ok: true, message: 'Merci, vous êtes inscrit(e) aux nouveautés BBH Linge de Maison.' });
  }

  return false;
}

module.exports = { handleProductRoutes };
