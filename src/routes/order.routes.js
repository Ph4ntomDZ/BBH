const { sendJson, sendError, readJsonBody } = require('../utils/http');
const { requireCustomer } = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/csrf');
const { orderLimiter } = require('../middleware/rateLimit');
const { createOrder, formatOrderWithItems, formatOrdersWithItems } = require('../services/order.service');

async function handleOrderRoutes(db, req, res, pathname) {
  if (pathname !== '/api/orders' && !pathname.startsWith('/api/orders/')) return false;

  const auth = requireCustomer(db, req, res);
  if (!auth) return true;

  if (req.method !== 'GET' && !verifyCsrf(req, res, { csrfToken: auth.session.csrf_token })) {
    return true;
  }

  if (pathname === '/api/orders' && req.method === 'POST') {
    if (!orderLimiter.check(req, res, 'order_create', String(auth.customer.id))) return true;
    const body = await readJsonBody(req);
    const result = createOrder(db, auth.customer, body);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 201, { order: result.order });
  }

  if (pathname === '/api/orders' && req.method === 'GET') {
    const rows = db
      .prepare('SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC, id DESC')
      .all(auth.customer.id);
    const orders = formatOrdersWithItems(db, rows);
    return sendJson(res, 200, { orders });
  }

  if (pathname.startsWith('/api/orders/') && req.method === 'GET') {
    const orderId = Number(pathname.slice('/api/orders/'.length));
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return sendError(res, 400, 'Numéro de commande invalide.');
    }
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ? AND customer_id = ?')
      .get(orderId, auth.customer.id);
    if (!order) {
      return sendError(res, 404, 'Commande introuvable.');
    }
    return sendJson(res, 200, { order: formatOrderWithItems(db, order) });
  }

  return false;
}

module.exports = { handleOrderRoutes };
