const { sendJson, sendError, readJsonBody, parseCookies, getClientIp } = require('../utils/http');
const { verifyPasswordConstantTime } = require('../utils/crypto');
const { cleanText } = require('../utils/validate');
const { getWilayasFromDb } = require('../utils/wilayas');
const { logSecurityEvent, maskEmail } = require('../utils/securityLog');
const {
  ADMIN_COOKIE,
  deleteSessionByRawToken,
  rotateSession,
  setSessionCookie,
  clearSessionCookie,
  getAdminAuth,
  requireAdmin,
} = require('../middleware/auth');
const { verifyOrigin, verifyCsrf } = require('../middleware/csrf');
const { adminLoginLimiter, adminAccountLimiter } = require('../middleware/rateLimit');
const {
  listAdminProducts,
  createProduct,
  updateProduct,
  deleteProduct,
} = require('../services/product.service');
const { formatOrderWithItems, updateOrderStatus, deleteOrder } = require('../services/order.service');
const { handleProductImageUpload, handleCmsImageUpload } = require('../services/upload.service');
const {
  listAdminContent,
  updateSiteImage,
  resetSiteImage,
  createPromoBanner,
  updatePromoBanner,
  deletePromoBanner,
} = require('../services/content.service');

async function handleAdminRoutes(db, req, res, pathname, searchParams) {
  if (!pathname.startsWith('/api/admin')) return false;

  if (pathname === '/api/admin/me' && req.method === 'GET') {
    const auth = getAdminAuth(db, req);
    if (!auth) {
      return sendJson(res, 200, { authenticated: false, admin: null, csrfToken: null });
    }
    return sendJson(res, 200, {
      authenticated: true,
      admin: auth.admin,
      csrfToken: auth.session.csrf_token,
    });
  }

  if (pathname === '/api/admin/login' && req.method === 'POST') {
    if (!verifyOrigin(req)) return sendError(res, 403, 'Origine non autorisée.');
    if (!adminLoginLimiter.check(req, res, 'admin_login')) return true;

    const body = await readJsonBody(req);
    const identifier = cleanText(body.identifier || body.email || body.username, 160);
    const password = String(body.password || '');

    if (!identifier || !password) {
      return sendError(res, 400, 'Identifiant et mot de passe requis.');
    }

    if (!adminAccountLimiter.checkIdentifier(req, res, 'admin_login_acct', identifier)) return true;

    const row = db
      .prepare('SELECT * FROM admins WHERE email = ? COLLATE NOCASE OR username = ?')
      .get(identifier, identifier);

    if (!verifyPasswordConstantTime(password, row?.password_hash)) {
      logSecurityEvent('ADMIN_LOGIN_FAIL', { identifier: maskEmail(identifier), ip: getClientIp(req) });
      return sendError(res, 401, 'Identifiants administrateur invalides.');
    }

    adminLoginLimiter.reset(req, 'admin_login');
    adminAccountLimiter.resetIdentifier('admin_login_acct', identifier);
    const { rawToken, csrfToken } = rotateSession(db, req, ADMIN_COOKIE, row.id, 'admin');
    setSessionCookie(res, ADMIN_COOKIE, rawToken);
    logSecurityEvent('ADMIN_LOGIN_OK', { adminId: row.id, ip: getClientIp(req) });

    return sendJson(res, 200, {
      admin: {
        id: row.id,
        username: row.username,
        email: row.email,
        created_at: row.created_at,
      },
      csrfToken,
    });
  }

  if (pathname === '/api/admin/logout' && req.method === 'POST') {
    if (!verifyOrigin(req)) return sendError(res, 403, 'Origine non autorisée.');
    const auth = getAdminAuth(db, req);
    if (auth && !verifyCsrf(req, res, { csrfToken: auth.session.csrf_token })) return true;
    const cookies = parseCookies(req);
    deleteSessionByRawToken(db, cookies[ADMIN_COOKIE], 'admin');
    clearSessionCookie(res, ADMIN_COOKIE);
    return sendJson(res, 200, { ok: true });
  }

  // All remaining /api/admin/* endpoints strictly require admin auth + CSRF
  const auth = requireAdmin(db, req, res);
  if (!auth) return true;
  if (req.method !== 'GET' && !verifyCsrf(req, res, { csrfToken: auth.session.csrf_token })) {
    return true;
  }

  // Dashboard statistics
  if (pathname === '/api/admin/dashboard' && req.method === 'GET') {
    const prodStats = db
      .prepare(
        `SELECT
           COUNT(*) AS total_products,
           SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active_products,
           SUM(CASE WHEN stock <= 5 THEN 1 ELSE 0 END) AS low_stock_products,
           SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END) AS out_of_stock_products
         FROM products`
      )
      .get();

    const customerCount = db.prepare('SELECT COUNT(*) AS total_customers FROM customers').get().total_customers;
    const subscriberCount = db.prepare('SELECT COUNT(*) AS total_subscribers FROM newsletter_subscribers').get().total_subscribers;

    const orderStats = db
      .prepare(
        `SELECT
           COUNT(*) AS total_orders,
           SUM(CASE WHEN status = 'Nouvelle' THEN 1 ELSE 0 END) AS new_orders,
           SUM(CASE WHEN status = 'Confirmée' THEN 1 ELSE 0 END) AS confirmed_orders,
           SUM(CASE WHEN status = 'Expédiée' THEN 1 ELSE 0 END) AS shipped_orders,
           SUM(CASE WHEN status = 'Livrée' THEN 1 ELSE 0 END) AS delivered_orders,
           SUM(CASE WHEN status = 'Annulée' THEN 1 ELSE 0 END) AS cancelled_orders,
           COALESCE(SUM(CASE WHEN status != 'Annulée' THEN total ELSE 0 END), 0) AS total_sales,
           COALESCE(SUM(CASE WHEN status = 'Livrée' THEN total ELSE 0 END), 0) AS delivered_sales
         FROM orders`
      )
      .get();

    const lowStockItems = db
      .prepare('SELECT id, name, category, stock, price, is_active FROM products WHERE stock <= 5 ORDER BY stock ASC, name ASC')
      .all();

    const recentOrders = db
      .prepare('SELECT * FROM orders ORDER BY created_at DESC, id DESC LIMIT 8')
      .all()
      .map((o) => formatOrderWithItems(db, o));

    return sendJson(res, 200, {
      stats: {
        total_products: Number(prodStats.total_products || 0),
        active_products: Number(prodStats.active_products || 0),
        low_stock_products: Number(prodStats.low_stock_products || 0),
        out_of_stock_products: Number(prodStats.out_of_stock_products || 0),
        total_customers: Number(customerCount || 0),
        total_subscribers: Number(subscriberCount || 0),
        total_orders: Number(orderStats.total_orders || 0),
        new_orders: Number(orderStats.new_orders || 0),
        confirmed_orders: Number(orderStats.confirmed_orders || 0),
        shipped_orders: Number(orderStats.shipped_orders || 0),
        delivered_orders: Number(orderStats.delivered_orders || 0),
        cancelled_orders: Number(orderStats.cancelled_orders || 0),
        total_sales: Number(orderStats.total_sales || 0),
        delivered_sales: Number(orderStats.delivered_sales || 0),
      },
      low_stock_items: lowStockItems,
      recent_orders: recentOrders,
    });
  }

  // Products CRUD
  if (pathname === '/api/admin/products' && req.method === 'GET') {
    const category = searchParams.get('category') || '';
    const search = searchParams.get('search') || '';
    const stockFilter = searchParams.get('stock') || '';
    return sendJson(res, 200, { products: listAdminProducts(db, { category, search, stockFilter }) });
  }

  if (pathname === '/api/admin/products' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = createProduct(db, body);
    if (result.error) return sendError(res, 400, result.error);
    return sendJson(res, 201, { product: result.product });
  }

  if (pathname.startsWith('/api/admin/products/') && req.method === 'PUT') {
    const id = pathname.slice('/api/admin/products/'.length);
    const body = await readJsonBody(req);
    const result = updateProduct(db, id, body);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 200, { product: result.product });
  }

  if (pathname.startsWith('/api/admin/products/') && req.method === 'DELETE') {
    const id = pathname.slice('/api/admin/products/'.length);
    const result = deleteProduct(db, id);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 200, { ok: true });
  }

  // Image upload
  if (pathname === '/api/admin/uploads' && req.method === 'POST') {
    const uploaded = await handleProductImageUpload(req);
    return sendJson(res, 201, uploaded);
  }

  // Orders management
  if (pathname === '/api/admin/orders' && req.method === 'GET') {
    const status = searchParams.get('status') || '';
    const search = (searchParams.get('search') || '').trim().toLowerCase();
    const where = ['1 = 1'];
    const params = [];

    if (status) {
      where.push('o.status = ?');
      params.push(status);
    }
    if (search) {
      where.push(
        '(LOWER(o.order_number) LIKE ? OR LOWER(o.customer_name) LIKE ? OR LOWER(o.customer_phone) LIKE ? OR LOWER(o.wilaya) LIKE ?)'
      );
      const q = `%${search}%`;
      params.push(q, q, q, q);
    }

    const rows = db
      .prepare(
        `SELECT o.*, c.email AS customer_email
         FROM orders o
         LEFT JOIN customers c ON c.id = o.customer_id
         WHERE ${where.join(' AND ')}
         ORDER BY o.created_at DESC, o.id DESC`
      )
      .all(...params);

    const orders = rows.map((o) => formatOrderWithItems(db, o));
    return sendJson(res, 200, { orders });
  }

  if (pathname.startsWith('/api/admin/orders/') && pathname.endsWith('/status') && req.method === 'PUT') {
    const idStr = pathname.slice('/api/admin/orders/'.length, -'/status'.length);
    const orderId = Number(idStr);
    if (!Number.isInteger(orderId) || orderId <= 0) return sendError(res, 400, 'ID de commande invalide.');
    const body = await readJsonBody(req);
    const result = updateOrderStatus(db, orderId, body.status);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 200, { order: result.order });
  }

  if (pathname.startsWith('/api/admin/orders/') && req.method === 'GET') {
    const orderId = Number(pathname.slice('/api/admin/orders/'.length));
    if (!Number.isInteger(orderId) || orderId <= 0) return sendError(res, 400, 'ID de commande invalide.');
    const row = db
      .prepare(
        `SELECT o.*, c.email AS customer_email, c.full_name AS account_name
         FROM orders o
         LEFT JOIN customers c ON c.id = o.customer_id
         WHERE o.id = ?`
      )
      .get(orderId);
    if (!row) return sendError(res, 404, 'Commande introuvable.');
    return sendJson(res, 200, { order: formatOrderWithItems(db, row) });
  }

  if (pathname.startsWith('/api/admin/orders/') && req.method === 'DELETE') {
    const orderId = Number(pathname.slice('/api/admin/orders/'.length));
    if (!Number.isInteger(orderId) || orderId <= 0) return sendError(res, 400, 'ID de commande invalide.');
    const result = deleteOrder(db, orderId);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 200, { ok: true });
  }

  // Customers management (never expose password_hash!)
  if (pathname === '/api/admin/customers' && req.method === 'GET') {
    const search = (searchParams.get('search') || '').trim().toLowerCase();
    const where = ['1 = 1'];
    const params = [];
    if (search) {
      where.push('(LOWER(c.full_name) LIKE ? OR LOWER(c.email) LIKE ? OR LOWER(c.phone) LIKE ?)');
      const q = `%${search}%`;
      params.push(q, q, q);
    }

    const customers = db
      .prepare(
        `SELECT
           c.id, c.full_name, c.email, c.phone, c.is_active, c.created_at, c.updated_at,
           COUNT(o.id) AS order_count,
           COALESCE(SUM(CASE WHEN o.status != 'Annulée' THEN o.total ELSE 0 END), 0) AS total_spent
         FROM customers c
         LEFT JOIN orders o ON o.customer_id = c.id
         WHERE ${where.join(' AND ')}
         GROUP BY c.id
         ORDER BY c.created_at DESC, c.id DESC`
      )
      .all(...params);

    return sendJson(res, 200, { customers });
  }

  if (pathname.startsWith('/api/admin/customers/') && req.method === 'GET') {
    const custId = Number(pathname.slice('/api/admin/customers/'.length));
    if (!Number.isInteger(custId) || custId <= 0) return sendError(res, 400, 'ID client invalide.');

    const customer = db
      .prepare('SELECT id, full_name, email, phone, is_active, created_at, updated_at FROM customers WHERE id = ?')
      .get(custId);
    if (!customer) return sendError(res, 404, 'Client introuvable.');

    const addresses = db
      .prepare('SELECT * FROM customer_addresses WHERE customer_id = ? ORDER BY is_default DESC, id DESC')
      .all(custId);

    const orders = db
      .prepare('SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC, id DESC')
      .all(custId)
      .map((o) => formatOrderWithItems(db, o));

    return sendJson(res, 200, { customer, addresses, orders });
  }

  if (pathname.startsWith('/api/admin/customers/') && req.method === 'DELETE') {
    const custId = Number(pathname.slice('/api/admin/customers/'.length));
    if (!Number.isInteger(custId) || custId <= 0) return sendError(res, 400, 'ID client invalide.');

    const customer = db.prepare('SELECT id, full_name FROM customers WHERE id = ?').get(custId);
    if (!customer) return sendError(res, 404, 'Client introuvable.');

    const orderCount = db.prepare('SELECT COUNT(*) AS cnt FROM orders WHERE customer_id = ?').get(custId).cnt;
    if (orderCount > 0) {
      return sendError(
        res,
        409,
        `Suppression refusée : ce client possède ${orderCount} commande(s) dans l’historique. Les clients ayant des commandes sont protégés.`
      );
    }

    db.transaction(() => {
      db.prepare("DELETE FROM sessions WHERE user_type = 'customer' AND user_id = ?").run(custId);
      // customer_addresses, carts and cart_items cascade automatically
      db.prepare('DELETE FROM customers WHERE id = ?').run(custId);
    })();

    return sendJson(res, 200, { ok: true });
  }

  // Newsletter subscribers management
  if (pathname === '/api/admin/newsletter' && req.method === 'GET') {
    const search = (searchParams.get('search') || '').trim().toLowerCase();
    const rows = search
      ? db
          .prepare('SELECT id, email, created_at FROM newsletter_subscribers WHERE LOWER(email) LIKE ? ORDER BY created_at DESC, id DESC')
          .all(`%${search}%`)
      : db
          .prepare('SELECT id, email, created_at FROM newsletter_subscribers ORDER BY created_at DESC, id DESC')
          .all();
    return sendJson(res, 200, { subscribers: rows });
  }

  if (pathname.startsWith('/api/admin/newsletter/') && req.method === 'DELETE') {
    const subId = Number(pathname.slice('/api/admin/newsletter/'.length));
    if (!Number.isInteger(subId) || subId <= 0) return sendError(res, 400, 'ID abonné invalide.');
    const info = db.prepare('DELETE FROM newsletter_subscribers WHERE id = ?').run(subId);
    if (!info.changes) return sendError(res, 404, 'Abonné introuvable.');
    return sendJson(res, 200, { ok: true });
  }

  // CMS Content & Visuals management
  if (pathname === '/api/admin/content' && req.method === 'GET') {
    return sendJson(res, 200, listAdminContent(db));
  }

  if (pathname === '/api/admin/content/upload' && req.method === 'POST') {
    const uploaded = await handleCmsImageUpload(req);
    return sendJson(res, 201, uploaded);
  }

  if (pathname.startsWith('/api/admin/content/images/') && req.method === 'PUT') {
    const slotKey = pathname.slice('/api/admin/content/images/'.length);
    const body = await readJsonBody(req);
    const result = updateSiteImage(db, slotKey, body);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 200, { slot: result.slot });
  }

  if (pathname.startsWith('/api/admin/content/images/') && req.method === 'DELETE') {
    const slotKey = pathname.slice('/api/admin/content/images/'.length);
    const result = resetSiteImage(db, slotKey);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 200, { slot: result.slot });
  }

  if (pathname === '/api/admin/content/promos' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = createPromoBanner(db, body);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 201, { promo: result.promo });
  }

  if (pathname.startsWith('/api/admin/content/promos/') && req.method === 'PUT') {
    const promoId = Number(pathname.slice('/api/admin/content/promos/'.length));
    if (!Number.isInteger(promoId) || promoId <= 0) return sendError(res, 400, 'ID de bannière invalide.');
    const body = await readJsonBody(req);
    const result = updatePromoBanner(db, promoId, body);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 200, { promo: result.promo });
  }

  if (pathname.startsWith('/api/admin/content/promos/') && req.method === 'DELETE') {
    const promoId = Number(pathname.slice('/api/admin/content/promos/'.length));
    if (!Number.isInteger(promoId) || promoId <= 0) return sendError(res, 400, 'ID de bannière invalide.');
    const result = deletePromoBanner(db, promoId);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 200, { ok: true });
  }

  // Settings
  if (pathname === '/api/admin/settings' && req.method === 'GET') {
    const rows = db.prepare('SELECT setting_key, setting_value FROM settings').all();
    const settings = {};
    for (const r of rows) settings[r.setting_key] = r.setting_value;
    return sendJson(res, 200, { settings, wilayas: getWilayasFromDb(db) });
  }

  if (pathname === '/api/admin/settings' && req.method === 'PUT') {
    const body = await readJsonBody(req);
    const upsert = db.prepare(
      'INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value'
    );

    const textKeys = [
      'whatsapp_number',
      'contact_phone',
      'store_address',
      'store_hours',
      'instagram_handle',
      'instagram_url',
    ];

    db.transaction(() => {
      for (const k of textKeys) {
        if (body[k] !== undefined) {
          let val = cleanText(body[k], 240);
          if (k === 'instagram_url' && val) {
            if (val.includes('\\')) {
              val = '';
            } else {
              try {
                const parsed = new URL(val);
                const host = parsed.hostname.toLowerCase();
                const isIgHost = host === 'instagram.com' || host.endsWith('.instagram.com');
                if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !isIgHost) {
                  val = '';
                } else {
                  val = parsed.href;
                }
              } catch {
                val = '';
              }
            }
          }
          upsert.run(k, val);
        }
      }

      if (body.wilaya_fees && typeof body.wilaya_fees === 'object') {
        const cleanFees = {};
        for (let code = 1; code <= 58; code++) {
          const val = Number(body.wilaya_fees[String(code)]);
          if (!Number.isInteger(val) || val < 0 || val > 50000) {
            const err = new Error(`Tarif invalide pour la wilaya ${code}.`);
            err.statusCode = 400;
            throw err;
          }
          cleanFees[String(code)] = val;
        }
        upsert.run('wilaya_fees', JSON.stringify(cleanFees));
      }
    })();

    const rows = db.prepare('SELECT setting_key, setting_value FROM settings').all();
    const settings = {};
    for (const r of rows) settings[r.setting_key] = r.setting_value;
    return sendJson(res, 200, { settings, wilayas: getWilayasFromDb(db) });
  }

  return false;
}

module.exports = { handleAdminRoutes };
