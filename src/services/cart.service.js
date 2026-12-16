const { ANONYMOUS_CART_TTL_HOURS } = require('../config');
const { parseCookies, serializeCookie, appendSetCookie } = require('../utils/http');
const { generateToken, hashToken } = require('../utils/crypto');
const { findWilaya, getWilayasFromDb } = require('../utils/wilayas');
const { safeNum } = require('../utils/validate');
const { formatProduct } = require('./product.service');
const { VISITOR_CART_COOKIE } = require('../middleware/auth');

const CART_TTL_SECONDS = ANONYMOUS_CART_TTL_HOURS * 3600;
const VISITOR_TOKEN_RE = /^[a-f0-9]{32,128}$/;
const MAX_ITEM_QTY = 100;
const MAX_CART_LINES = 50;

function getCartExpiryIso(ttlMs = CART_TTL_SECONDS * 1000) {
  return new Date(Date.now() + ttlMs).toISOString();
}

function formatSqliteDateTime(ms) {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

function cleanupExpiredAnonymousCarts(db) {
  const nowIso = new Date().toISOString();
  const legacyCutoff = formatSqliteDateTime(Date.now() - CART_TTL_SECONDS * 1000);
  // Avoid acquiring a write lock on read-only GET /api/cart when nothing is expired
  const hasExpired = db
    .prepare(
      `SELECT 1 FROM carts
       WHERE customer_id IS NULL
         AND (
           (expires_at IS NOT NULL AND expires_at <= ?)
           OR (expires_at IS NULL AND updated_at <= ?)
         )
       LIMIT 1`
    )
    .get(nowIso, legacyCutoff);
  if (!hasExpired) return;
  const tx = db.transaction(() => {
    // Only remove expired anonymous visitor carts (customer_id IS NULL); cart_items cascade automatically
    db.prepare(
      `DELETE FROM carts
       WHERE customer_id IS NULL
         AND (
           (expires_at IS NOT NULL AND expires_at <= ?)
           OR (expires_at IS NULL AND updated_at <= ?)
         )`
    ).run(nowIso, legacyCutoff);
  });
  return tx();
}

function hasValidVisitorCart(db, req) {
  const cookies = parseCookies(req);
  const rawVisitorToken = cookies[VISITOR_CART_COOKIE];
  if (!rawVisitorToken || !VISITOR_TOKEN_RE.test(String(rawVisitorToken))) return false;
  const tokenHash = hashToken(rawVisitorToken);
  const cart = db.prepare('SELECT id, expires_at FROM carts WHERE visitor_token_hash = ? AND customer_id IS NULL').get(tokenHash);
  if (!cart) return false;
  if (cart.expires_at && new Date(cart.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM carts WHERE id = ?').run(cart.id);
    return false;
  }
  return true;
}

function getOrCreateCart(db, req, res, customerId = null, createIfMissing = false) {
  if (customerId) {
    let cart = db.prepare('SELECT * FROM carts WHERE customer_id = ?').get(customerId);
    if (!cart && createIfMissing) {
      db.prepare('INSERT INTO carts (customer_id, wilaya_code, expires_at) VALUES (?, 16, NULL)').run(customerId);
      cart = db.prepare('SELECT * FROM carts WHERE customer_id = ?').get(customerId);
    }
    return cart || null;
  }

  cleanupExpiredAnonymousCarts(db);

  const cookies = parseCookies(req);
  let rawVisitorToken = cookies[VISITOR_CART_COOKIE];
  if (rawVisitorToken && VISITOR_TOKEN_RE.test(String(rawVisitorToken))) {
    const tokenHash = hashToken(rawVisitorToken);
    const cart = db.prepare('SELECT * FROM carts WHERE visitor_token_hash = ? AND customer_id IS NULL').get(tokenHash);
    if (cart) {
      if (cart.expires_at && new Date(cart.expires_at).getTime() <= Date.now()) {
        db.prepare('DELETE FROM carts WHERE id = ?').run(cart.id);
      } else {
        // Refresh rolling expiry only if stale by >1h to avoid write locks on every GET /api/cart
        const expMs = cart.expires_at ? new Date(cart.expires_at).getTime() : 0;
        if (!expMs || expMs < Date.now() + Math.max(0, CART_TTL_SECONDS - 3600) * 1000) {
          const nextExp = getCartExpiryIso();
          db.prepare('UPDATE carts SET expires_at = ? WHERE id = ?').run(nextExp, cart.id);
        }
        return cart;
      }
    }
  }

  if (!createIfMissing) return null;

  rawVisitorToken = generateToken(24);
  const tokenHash = hashToken(rawVisitorToken);
  const expiresAt = getCartExpiryIso();
  db.prepare('INSERT INTO carts (visitor_token_hash, wilaya_code, expires_at) VALUES (?, 16, ?)').run(
    tokenHash,
    expiresAt
  );
  appendSetCookie(
    res,
    serializeCookie(VISITOR_CART_COOKIE, rawVisitorToken, {
      httpOnly: true,
      sameSite: 'Lax',
      maxAge: CART_TTL_SECONDS,
    })
  );
  return db.prepare('SELECT * FROM carts WHERE visitor_token_hash = ?').get(tokenHash);
}

function mergeVisitorCartToCustomer(db, req, res, customerId) {
  const cookies = parseCookies(req);
  const rawVisitorToken = cookies[VISITOR_CART_COOKIE];
  if (!rawVisitorToken || !VISITOR_TOKEN_RE.test(String(rawVisitorToken))) return;

  const visitorHash = hashToken(rawVisitorToken);
  const visitorCart = db.prepare('SELECT * FROM carts WHERE visitor_token_hash = ? AND customer_id IS NULL').get(visitorHash);
  if (!visitorCart || (visitorCart.expires_at && new Date(visitorCart.expires_at).getTime() <= Date.now())) {
    if (visitorCart) db.prepare('DELETE FROM carts WHERE id = ?').run(visitorCart.id);
    appendSetCookie(res, serializeCookie(VISITOR_CART_COOKIE, '', { maxAge: 0 }));
    return;
  }

  const tx = db.transaction(() => {
    let customerCart = db.prepare('SELECT * FROM carts WHERE customer_id = ?').get(customerId);
    if (!customerCart) {
      db.prepare('INSERT INTO carts (customer_id, wilaya_code) VALUES (?, ?)').run(
        customerId,
        visitorCart.wilaya_code || 16
      );
      customerCart = db.prepare('SELECT * FROM carts WHERE customer_id = ?').get(customerId);
    } else if (visitorCart.wilaya_code && visitorCart.wilaya_code !== 16) {
      db.prepare("UPDATE carts SET wilaya_code = ?, updated_at = datetime('now') WHERE id = ?").run(
        visitorCart.wilaya_code,
        customerCart.id
      );
    }

    const visitorItems = db.prepare('SELECT * FROM cart_items WHERE cart_id = ?').all(visitorCart.id);
    for (const item of visitorItems) {
      const prod = db.prepare('SELECT stock, is_active FROM products WHERE id = ?').get(item.product_id);
      if (!prod || !prod.is_active || prod.stock <= 0) continue;

      const existing = db
        .prepare('SELECT id, quantity FROM cart_items WHERE cart_id = ? AND product_id = ? AND color_index = ?')
        .get(customerCart.id, item.product_id, item.color_index);

      if (existing) {
        const mergedQty = Math.min(prod.stock, existing.quantity + item.quantity);
        db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ?').run(mergedQty, existing.id);
      } else {
        const clampedQty = Math.min(prod.stock, item.quantity);
        db.prepare('INSERT INTO cart_items (cart_id, product_id, color_index, quantity) VALUES (?, ?, ?, ?)')
          .run(customerCart.id, item.product_id, item.color_index, clampedQty);
      }
    }

    db.prepare('DELETE FROM carts WHERE id = ?').run(visitorCart.id);
  });

  tx();
  appendSetCookie(res, serializeCookie(VISITOR_CART_COOKIE, '', { maxAge: 0 }));
}

function buildCartResponse(db, cart, { persistCleanup = false } = {}) {
  const wilayas = getWilayasFromDb(db);
  const wilayaCode = cart?.wilaya_code || 16;
  const selectedWilaya = wilayas.find((w) => w.code === wilayaCode) || wilayas.find((w) => w.code === 16);

  if (!cart) {
    return {
      items: [],
      item_count: 0,
      subtotal: 0,
      wilaya_code: selectedWilaya.code,
      wilaya: selectedWilaya.label,
      delivery_fee: 0,
      total: 0,
    };
  }

  const rows = db
    .prepare(
      `SELECT ci.id AS item_id, ci.product_id, ci.color_index, ci.quantity, p.*
       FROM cart_items ci
       JOIN products p ON p.id = ci.product_id
       WHERE ci.cart_id = ?
       ORDER BY ci.id ASC`
    )
    .all(cart.id);

  const items = [];
  let subtotal = 0;
  let itemCount = 0;

  for (const r of rows) {
    if (!r.is_active) {
      if (persistCleanup) db.prepare('DELETE FROM cart_items WHERE id = ?').run(r.item_id);
      continue;
    }
    const prod = formatProduct(r);
    const qty = prod.stock > 0 ? Math.min(r.quantity, prod.stock) : 0;
    if (qty <= 0) {
      if (persistCleanup) db.prepare('DELETE FROM cart_items WHERE id = ?').run(r.item_id);
      continue;
    }
    if (qty !== r.quantity && persistCleanup) {
      db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ?').run(qty, r.item_id);
    }

    const colorIdx = Math.max(0, Math.min(r.color_index, Math.max(0, prod.colors.length - 1)));
    const selectedColor = prod.colors[colorIdx] || '';
    const lineTotal = prod.price * qty;
    subtotal += lineTotal;
    itemCount += qty;

    items.push({
      id: r.item_id,
      product_id: prod.id,
      name: prod.name,
      price: prod.price,
      stock: prod.stock,
      img: prod.img,
      colors: prod.colors,
      color_index: colorIdx,
      selected_color: selectedColor,
      quantity: qty,
      line_total: lineTotal,
    });
  }

  const deliveryFee = items.length ? selectedWilaya.fee : 0;
  return {
    items,
    item_count: itemCount,
    subtotal,
    wilaya_code: selectedWilaya.code,
    wilaya: selectedWilaya.label,
    delivery_fee: deliveryFee,
    total: subtotal + deliveryFee,
  };
}

function addItemToCart(db, req, res, customerId, { product_id, color_index = 0, quantity = 1 }) {
  if (typeof product_id !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(product_id)) {
    return { error: 'Identifiant de produit invalide.', status: 400 };
  }
  const prodRow = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(product_id);
  if (!prodRow) return { error: 'Produit introuvable ou indisponible.', status: 404 };
  const prod = formatProduct(prodRow);
  if (prod.stock <= 0) return { error: 'Ce produit est actuellement épuisé.', status: 409 };

  const qty = safeNum(quantity);
  if (!Number.isInteger(qty) || qty <= 0 || qty > MAX_ITEM_QTY) {
    return { error: `La quantité doit être comprise entre 1 et ${MAX_ITEM_QTY}.`, status: 400 };
  }

  const rawColorIdx = safeNum(color_index);
  const cIdx = Number.isInteger(rawColorIdx) && rawColorIdx >= 0 ? rawColorIdx : 0;
  const cart = getOrCreateCart(db, req, res, customerId, true);

  const lineCount = db.prepare('SELECT COUNT(*) AS cnt FROM cart_items WHERE cart_id = ?').get(cart.id).cnt;
  const existing = db
    .prepare('SELECT id, quantity FROM cart_items WHERE cart_id = ? AND product_id = ? AND color_index = ?')
    .get(cart.id, prod.id, cIdx);
  if (!existing && lineCount >= MAX_CART_LINES) {
    return { error: `Limite de ${MAX_CART_LINES} articles différents dans le panier atteinte.`, status: 400 };
  }

  const nextQty = (existing ? existing.quantity : 0) + qty;
  if (nextQty > MAX_ITEM_QTY) {
    return { error: `Quantité maximale par article : ${MAX_ITEM_QTY}.`, status: 400 };
  }
  const otherColorsQty = Number(
    db
      .prepare('SELECT COALESCE(SUM(quantity), 0) AS total FROM cart_items WHERE cart_id = ? AND product_id = ? AND color_index != ?')
      .get(cart.id, prod.id, cIdx).total || 0
  );
  if (otherColorsQty + nextQty > prod.stock) {
    return {
      error: `Stock insuffisant : seulement ${prod.stock} exemplaire(s) disponible(s).`,
      status: 409,
    };
  }

  if (existing) {
    db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ?').run(nextQty, existing.id);
  } else {
    db.prepare('INSERT INTO cart_items (cart_id, product_id, color_index, quantity) VALUES (?, ?, ?, ?)')
      .run(cart.id, prod.id, cIdx, nextQty);
  }
  db.prepare("UPDATE carts SET updated_at = datetime('now') WHERE id = ?").run(cart.id);

  return { cart: buildCartResponse(db, cart, { persistCleanup: true }) };
}

function updateCartItem(db, req, res, customerId, itemId, quantity) {
  const cart = getOrCreateCart(db, req, res, customerId, false);
  if (!cart) return { error: 'Panier introuvable.', status: 404 };

  const item = db.prepare('SELECT * FROM cart_items WHERE id = ? AND cart_id = ?').get(itemId, cart.id);
  if (!item) return { error: 'Article introuvable dans le panier.', status: 404 };

  const qty = safeNum(quantity);
  if (!Number.isInteger(qty) || qty < 0 || qty > MAX_ITEM_QTY) {
    return { error: 'Quantité invalide.', status: 400 };
  }

  if (qty === 0) {
    db.prepare('DELETE FROM cart_items WHERE id = ?').run(item.id);
  } else {
    const prod = db.prepare('SELECT stock, is_active FROM products WHERE id = ?').get(item.product_id);
    if (!prod || !prod.is_active || prod.stock <= 0) {
      db.prepare('DELETE FROM cart_items WHERE id = ?').run(item.id);
      return { error: 'Ce produit n’est plus disponible.', status: 409 };
    }
    const otherColorsQty = Number(
      db
        .prepare('SELECT COALESCE(SUM(quantity), 0) AS total FROM cart_items WHERE cart_id = ? AND product_id = ? AND id != ?')
        .get(cart.id, item.product_id, item.id).total || 0
    );
    if (otherColorsQty + qty > prod.stock) {
      return { error: `Stock insuffisant : maximum ${prod.stock} disponible(s).`, status: 409 };
    }
    db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ?').run(qty, item.id);
  }

  db.prepare("UPDATE carts SET updated_at = datetime('now') WHERE id = ?").run(cart.id);
  return { cart: buildCartResponse(db, cart, { persistCleanup: true }) };
}

function updateCartWilaya(db, req, res, customerId, wilayaCode) {
  const wilaya = findWilaya(db, wilayaCode);
  if (!wilaya) return { error: 'Wilaya de livraison invalide.', status: 400 };

  const cart = getOrCreateCart(db, req, res, customerId, true);
  db.prepare("UPDATE carts SET wilaya_code = ?, updated_at = datetime('now') WHERE id = ?").run(wilaya.code, cart.id);
  const refreshed = db.prepare('SELECT * FROM carts WHERE id = ?').get(cart.id);
  return { cart: buildCartResponse(db, refreshed, { persistCleanup: true }) };
}

module.exports = {
  getOrCreateCart,
  hasValidVisitorCart,
  cleanupExpiredAnonymousCarts,
  mergeVisitorCartToCustomer,
  buildCartResponse,
  addItemToCart,
  updateCartItem,
  updateCartWilaya,
};
