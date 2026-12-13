const { sendJson, sendError, readJsonBody } = require('../utils/http');
const { safeNum } = require('../utils/validate');
const { getCustomerAuth } = require('../middleware/auth');
const { verifyOrigin, verifyCsrf } = require('../middleware/csrf');
const { anonymousCartCreateLimiter } = require('../middleware/rateLimit');
const {
  getOrCreateCart,
  hasValidVisitorCart,
  buildCartResponse,
  addItemToCart,
  updateCartItem,
  updateCartWilaya,
} = require('../services/cart.service');

async function handleCartRoutes(db, req, res, pathname) {
  if (!pathname.startsWith('/api/cart')) return false;

  const auth = getCustomerAuth(db, req);
  const customerId = auth ? auth.customer.id : null;

  if (pathname === '/api/cart' && req.method === 'GET') {
    const cart = getOrCreateCart(db, req, res, customerId, false);
    return sendJson(res, 200, { cart: buildCartResponse(db, cart) });
  }

  // State-changing requests: verify origin (and CSRF token if logged in)
  if (auth) {
    if (!verifyCsrf(req, res, { csrfToken: auth.session.csrf_token })) return true;
  } else {
    if (!verifyOrigin(req)) {
      sendError(res, 403, 'Origine non autorisée.');
      return true;
    }
  }

  if (pathname === '/api/cart/items' && req.method === 'POST') {
    if (!customerId && !hasValidVisitorCart(db, req)) {
      if (!anonymousCartCreateLimiter.check(req, res, 'anon_cart_create')) return true;
    }
    const body = await readJsonBody(req);
    const result = addItemToCart(db, req, res, customerId, body);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 200, { cart: result.cart });
  }

  if (pathname.startsWith('/api/cart/items/') && (req.method === 'PUT' || req.method === 'DELETE')) {
    const itemId = Number(pathname.slice('/api/cart/items/'.length));
    if (!Number.isInteger(itemId) || itemId <= 0) {
      return sendError(res, 400, 'Identifiant d’article invalide.');
    }
    const qty = req.method === 'DELETE' ? 0 : safeNum((await readJsonBody(req)).quantity);
    const result = updateCartItem(db, req, res, customerId, itemId, qty);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 200, { cart: result.cart });
  }

  if (pathname === '/api/cart/wilaya' && req.method === 'PUT') {
    if (!customerId && !hasValidVisitorCart(db, req)) {
      if (!anonymousCartCreateLimiter.check(req, res, 'anon_cart_create')) return true;
    }
    const body = await readJsonBody(req);
    const result = updateCartWilaya(db, req, res, customerId, body.wilaya_code ?? body.wilaya);
    if (result.error) return sendError(res, result.status || 400, result.error);
    return sendJson(res, 200, { cart: result.cart });
  }

  return false;
}

module.exports = { handleCartRoutes };
