const crypto = require('node:crypto');
const { findWilaya } = require('../utils/wilayas');
const { cleanText, isValidDzPhone, normalizePhone, safeNum } = require('../utils/validate');
const { formatProduct } = require('./product.service');

const ORDER_STATUSES = ['Nouvelle', 'Confirmée', 'Expédiée', 'Livrée', 'Annulée'];
const STOCK_DEDUCTED_STATUSES = new Set(['Confirmée', 'Expédiée', 'Livrée']);
const ALLOWED_ORDER_TRANSITIONS = {
  Nouvelle: new Set(['Nouvelle', 'Confirmée', 'Annulée']),
  Confirmée: new Set(['Confirmée', 'Expédiée', 'Livrée', 'Annulée']),
  Expédiée: new Set(['Expédiée', 'Livrée', 'Annulée']),
  Livrée: new Set(['Livrée']),
  Annulée: new Set(['Annulée', 'Nouvelle', 'Confirmée']),
};
const MAX_ITEM_QTY = 100;
const MAX_ORDER_ITEMS = 50;

function runImmediate(db, fn) {
  return (db.immediateTransaction ? db.immediateTransaction(fn) : db.transaction(fn))();
}

function generateOrderNumber() {
  const now = new Date();
  const datePart = now.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `LH-${datePart}-${rand}`;
}

function formatOrderWithItems(db, order) {
  if (!order) return null;
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC').all(order.id);
  return { ...order, items };
}

function formatOrdersWithItems(db, orders) {
  if (!Array.isArray(orders) || orders.length === 0) return [];
  const ids = orders.map((o) => Number(o.id)).filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return orders.map((o) => ({ ...o, items: [] }));

  const byOrderId = new Map();
  // Batch in chunks of 400 to stay well below SQLite max variable limits
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = db
      .prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY order_id ASC, id ASC`)
      .all(...chunk);
    for (const item of rows) {
      let arr = byOrderId.get(item.order_id);
      if (!arr) {
        arr = [];
        byOrderId.set(item.order_id, arr);
      }
      arr.push(item);
    }
  }

  return orders.map((o) => ({ ...o, items: byOrderId.get(o.id) || [] }));
}

function createOrder(db, customer, body) {
  const fullName = cleanText(body.customer_name || customer.full_name, 120);
  const rawPhone = body.customer_phone || customer.phone;
  const phone = normalizePhone(rawPhone);
  const wilayaInput = body.wilaya_code ?? body.wilaya;
  const wilaya = findWilaya(db, wilayaInput);
  const city = cleanText(body.city || '', 100);
  const address = cleanText(body.delivery_address || '', 300);
  const instructions = cleanText(body.delivery_instructions || '', 300);

  if (!fullName || fullName.length < 2) {
    return { error: 'Veuillez renseigner un nom complet valide.', status: 400 };
  }
  if (!isValidDzPhone(phone)) {
    return { error: 'Numéro de téléphone algérien invalide (ex : 0550123456).', status: 400 };
  }
  if (!wilaya) {
    return { error: 'Veuillez sélectionner une wilaya valide parmi les 58 wilayas.', status: 400 };
  }
  if (!address || address.length < 5) {
    return { error: 'Veuillez saisir une adresse de livraison complète (min 5 caractères).', status: 400 };
  }

  try {
    const order = runImmediate(db, () => {
      const cart = db.prepare('SELECT * FROM carts WHERE customer_id = ?').get(customer.id);
      let requestedItems = [];

      if (cart) {
        requestedItems = db
          .prepare('SELECT product_id, color_index, quantity FROM cart_items WHERE cart_id = ? ORDER BY id ASC')
          .all(cart.id);
      }

      if (!requestedItems.length) {
        if (Array.isArray(body.items) && body.items.length > 0 && !cart) {
          requestedItems = body.items
            .slice(0, MAX_ORDER_ITEMS)
            .filter((x) => x && typeof x === 'object' && !Array.isArray(x))
            .map((x) => {
              const rawCIdx = safeNum(x.color_index);
              return {
                product_id: typeof x.product_id === 'string' ? x.product_id : '',
                color_index: Number.isInteger(rawCIdx) && rawCIdx >= 0 ? rawCIdx : 0,
                quantity: safeNum(x.quantity),
              };
            });
        }
        if (!requestedItems.length) {
          const err = new Error('Votre panier est vide.');
          err.statusCode = 400;
          throw err;
        }
      }

      if (requestedItems.length > MAX_ORDER_ITEMS) {
        const err = new Error(`Maximum ${MAX_ORDER_ITEMS} lignes par commande.`);
        err.statusCode = 400;
        throw err;
      }

      const lineSnapshots = [];
      let subtotal = 0;

      // Aggregate quantities by product_id in case same product appears with multiple colors
      const productTotalQty = new Map();

      for (const reqItem of requestedItems) {
        const qty = safeNum(reqItem.quantity);
        if (!Number.isInteger(qty) || qty <= 0 || qty > MAX_ITEM_QTY) {
          const err = new Error('Quantité de produit invalide.');
          err.statusCode = 400;
          throw err;
        }

        const prodRow = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(reqItem.product_id);
        if (!prodRow) {
          const err = new Error('Produit introuvable ou indisponible.');
          err.statusCode = 400;
          throw err;
        }

        const prod = formatProduct(prodRow);
        const prevTotal = productTotalQty.get(prod.id) || 0;
        const combinedQty = prevTotal + qty;
        if (combinedQty > prod.stock) {
          const err = new Error(
            prod.stock <= 0
              ? `Le produit « ${prod.name} » est épuisé.`
              : `Stock insuffisant pour « ${prod.name} » (disponible : ${prod.stock}).`
          );
          err.statusCode = 409;
          throw err;
        }
        productTotalQty.set(prod.id, combinedQty);

        const rawCIdx = safeNum(reqItem.color_index);
        const colorIdx = Math.max(0, Math.min(Number.isFinite(rawCIdx) ? Math.trunc(rawCIdx) : 0, Math.max(0, prod.colors.length - 1)));
        const selectedColor = prod.colors[colorIdx] || '';
        const lineTotal = prod.price * qty;
        subtotal += lineTotal;

        lineSnapshots.push({
          product_id: prod.id,
          product_name: prod.name,
          unit_price: prod.price,
          quantity: qty,
          selected_color: selectedColor,
          line_total: lineTotal,
        });
      }

      const deliveryFee = wilaya.fee;
      const total = subtotal + deliveryFee;
      const orderNumber = generateOrderNumber();

      const info = db
        .prepare(
          `INSERT INTO orders (
            order_number, customer_id, status, stock_deducted, subtotal, delivery_fee, total,
            wilaya_code, wilaya, city, delivery_address, delivery_instructions,
            customer_name, customer_phone
          ) VALUES (?, ?, 'Nouvelle', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          orderNumber,
          customer.id,
          subtotal,
          deliveryFee,
          total,
          wilaya.code,
          wilaya.label,
          city,
          address,
          instructions,
          fullName,
          phone
        );

      const orderId = Number(info.lastInsertRowid);
      const insertItem = db.prepare(`
        INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, selected_color, line_total)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      for (const item of lineSnapshots) {
        insertItem.run(
          orderId,
          item.product_id,
          item.product_name,
          item.unit_price,
          item.quantity,
          item.selected_color,
          item.line_total
        );
      }

      if (cart) {
        db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(cart.id);
        db.prepare("UPDATE carts SET wilaya_code = ?, updated_at = datetime('now') WHERE id = ?").run(
          wilaya.code,
          cart.id
        );
      }

      const savedOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      return formatOrderWithItems(db, savedOrder);
    });

    return { order };
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) {
      return { error: err.message, status: err.statusCode };
    }
    console.error('[ORDER CREATE ERROR]', err.message);
    return { error: 'Erreur lors de la création de la commande.', status: 500 };
  }
}

function updateOrderStatus(db, orderId, newStatus) {
  if (!ORDER_STATUSES.includes(newStatus)) {
    return { error: 'Statut de commande invalide.', status: 400 };
  }

  try {
    const updated = runImmediate(db, () => {
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (!order) {
        const err = new Error('Commande introuvable.');
        err.statusCode = 404;
        throw err;
      }

      const allowedNext = ALLOWED_ORDER_TRANSITIONS[order.status];
      if (!allowedNext || !allowedNext.has(newStatus)) {
        const msg =
          order.status === 'Livrée'
            ? 'Transition interdite : une commande déjà livrée ne peut pas être annulée ou modifiée.'
            : `Transition de statut non autorisée (${order.status} → ${newStatus}).`;
        const err = new Error(msg);
        err.statusCode = 409;
        throw err;
      }

      if (order.status === newStatus) {
        return formatOrderWithItems(db, order);
      }

      const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
      const shouldDeduct = STOCK_DEDUCTED_STATUSES.has(newStatus);
      let nextStockDeducted = Number(order.stock_deducted);

      if (shouldDeduct && nextStockDeducted === 0) {
        // Aggregate required quantities per product_id in case multiple color variants appear in one order
        const requiredByProduct = new Map();
        for (const item of items) {
          if (!item.product_id) continue;
          requiredByProduct.set(item.product_id, (requiredByProduct.get(item.product_id) || 0) + item.quantity);
        }
        for (const [prodId, neededQty] of requiredByProduct.entries()) {
          const prod = db.prepare('SELECT id, name, stock FROM products WHERE id = ?').get(prodId);
          if (!prod) continue;
          if (prod.stock < neededQty) {
            const err = new Error(
              `Stock insuffisant pour « ${prod.name} » (en stock : ${prod.stock}, requis : ${neededQty}).`
            );
            err.statusCode = 409;
            throw err;
          }
        }
        for (const [prodId, neededQty] of requiredByProduct.entries()) {
          db.prepare("UPDATE products SET stock = stock - ?, updated_at = datetime('now') WHERE id = ?").run(
            neededQty,
            prodId
          );
        }
        nextStockDeducted = 1;
      } else if (!shouldDeduct && nextStockDeducted === 1) {
        for (const item of items) {
          if (!item.product_id) continue;
          db.prepare("UPDATE products SET stock = stock + ?, updated_at = datetime('now') WHERE id = ?").run(
            item.quantity,
            item.product_id
          );
        }
        nextStockDeducted = 0;
      }

      db.prepare(
        "UPDATE orders SET status = ?, stock_deducted = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(newStatus, nextStockDeducted, order.id);

      return formatOrderWithItems(db, db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id));
    });

    return { order: updated };
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) {
      return { error: err.message, status: err.statusCode };
    }
    console.error('[ORDER STATUS ERROR]', err.message);
    return { error: 'Erreur lors de la mise à jour du statut.', status: 500 };
  }
}

function deleteOrder(db, orderId) {
  try {
    return db.transaction(() => {
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (!order) {
        return { error: 'Commande introuvable.', status: 404 };
      }
      if (order.status !== 'Annulée') {
        return {
          error:
            'Pour préserver l’historique et les données de ventes, veuillez d’abord annuler la commande avant de la supprimer.',
          status: 409,
        };
      }

      // Defensive stock guard: ensure cancelled order stock is restored if ever still deducted
      if (Number(order.stock_deducted) === 1) {
        const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(order.id);
        for (const item of items) {
          if (!item.product_id) continue;
          db.prepare("UPDATE products SET stock = stock + ?, updated_at = datetime('now') WHERE id = ?").run(
            item.quantity,
            item.product_id
          );
        }
      }

      // order_items are removed via ON DELETE CASCADE
      db.prepare('DELETE FROM orders WHERE id = ?').run(order.id);
      return { ok: true };
    })();
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) {
      return { error: err.message, status: err.statusCode };
    }
    console.error('[ORDER DELETE ERROR]', err.message);
    return { error: 'Erreur lors de la suppression de la commande.', status: 500 };
  }
}

module.exports = {
  ORDER_STATUSES,
  ALLOWED_ORDER_TRANSITIONS,
  formatOrderWithItems,
  formatOrdersWithItems,
  createOrder,
  updateOrderStatus,
  deleteOrder,
};
