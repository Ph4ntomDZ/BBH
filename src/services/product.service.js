const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { UPLOADS_DIR } = require('../config');
const { cleanText, isValidCategory, safeNum, parseBoolStrict } = require('../utils/validate');

function parseJsonArray(raw, fallback = []) {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function formatProduct(row) {
  if (!row) return null;
  const colors = parseJsonArray(row.colors, []);
  const images = parseJsonArray(row.images, []);
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    category: row.category,
    price: Number(row.price),
    stock: Number(row.stock),
    colors,
    images,
    img: images[0] || '',
    is_new: Boolean(row.is_new),
    isNew: Boolean(row.is_new),
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function listPublicProducts(db, { category = '', search = '', isNew = false } = {}) {
  const where = ['is_active = 1'];
  const params = [];

  if (category && isValidCategory(category)) {
    where.push('category = ?');
    params.push(category);
  }
  if (isNew) {
    where.push('is_new = 1');
  }
  if (search) {
    where.push('(LOWER(name) LIKE ? OR LOWER(description) LIKE ?)');
    const q = `%${search.toLowerCase()}%`;
    params.push(q, q);
  }

  const sql = `
    SELECT * FROM products
    WHERE ${where.join(' AND ')}
    ORDER BY
      CASE WHEN id GLOB 'p[0-9]*' AND length(id) <= 4 THEN CAST(substr(id, 2) AS INTEGER) ELSE 999999 END ASC,
      created_at DESC
  `;
  return db.prepare(sql).all(...params).map(formatProduct);
}

function getPublicProduct(db, id) {
  const row = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(id);
  return formatProduct(row);
}

function listAdminProducts(db, { category = '', search = '', stockFilter = '' } = {}) {
  const where = ['1 = 1'];
  const params = [];

  if (category && isValidCategory(category)) {
    where.push('category = ?');
    params.push(category);
  }
  if (search) {
    where.push('(LOWER(name) LIKE ? OR LOWER(id) LIKE ?)');
    const q = `%${search.toLowerCase()}%`;
    params.push(q, q);
  }
  if (stockFilter === 'low') {
    where.push('stock > 0 AND stock <= 5');
  } else if (stockFilter === 'out') {
    where.push('stock <= 0');
  } else if (stockFilter === 'inactive') {
    where.push('is_active = 0');
  }

  const sql = `
    SELECT * FROM products
    WHERE ${where.join(' AND ')}
    ORDER BY
      CASE WHEN id GLOB 'p[0-9]*' AND length(id) <= 4 THEN CAST(substr(id, 2) AS INTEGER) ELSE 999999 END ASC,
      created_at DESC
  `;
  return db.prepare(sql).all(...params).map(formatProduct);
}

function sanitizeColors(colors) {
  if (!Array.isArray(colors)) return ['#d9cdb6'];
  const valid = colors
    .map((c) => cleanText(c, 32))
    .filter((c) => /^#[0-9a-fA-F]{3,8}$/.test(c));
  return valid.length ? valid.slice(0, 10) : ['#d9cdb6'];
}

function sanitizeImages(images) {
  if (!Array.isArray(images)) return [];
  const clean = [];
  for (const img of images) {
    const s = typeof img === 'string' ? img.trim() : '';
    if (/^\/uploads\/products\/[a-f0-9]{16,64}\.(jpg|png|webp)$/.test(s)) {
      if (!clean.includes(s)) clean.push(s);
    }
  }
  return clean.slice(0, 6);
}

function createProduct(db, body) {
  const name = cleanText(body.name, 160);
  const description = cleanText(body.description, 2000);
  const category = cleanText(body.category, 30);
  const price = safeNum(body.price);
  const stock = body.stock === undefined || body.stock === null ? 0 : safeNum(body.stock);
  const rawNew = body.is_new !== undefined ? body.is_new : body.isNew;
  const isNew = parseBoolStrict(rawNew, false) ? 1 : 0;
  const isActive = parseBoolStrict(body.is_active, true) ? 1 : 0;

  if (!name || name.length < 2) return { error: 'Le nom du produit est requis (min 2 caractères).' };
  if (!isValidCategory(category)) return { error: 'Catégorie invalide (Bain, Lit, Déco, Kids).' };
  if (!Number.isInteger(price) || price < 0 || price > 100_000_000) return { error: 'Le prix doit être un entier positif en DA.' };
  if (!Number.isInteger(stock) || stock < 0 || stock > 100_000) return { error: 'Le stock doit être un entier positif ou nul.' };

  const id = 'p_' + crypto.randomBytes(6).toString('hex');
  const colors = JSON.stringify(sanitizeColors(body.colors));
  const images = JSON.stringify(sanitizeImages(body.images));

  db.prepare(`
    INSERT INTO products (id, name, description, category, price, stock, colors, images, is_new, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, name, description, category, price, stock, colors, images, isNew, isActive);

  return { product: formatProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(id)) };
}

function updateProduct(db, id, body) {
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!existing) return { error: 'Produit introuvable.', status: 404 };

  const name = body.name !== undefined ? cleanText(body.name, 160) : existing.name;
  const description = body.description !== undefined ? cleanText(body.description, 2000) : existing.description;
  const category = body.category !== undefined ? cleanText(body.category, 30) : existing.category;
  const price = body.price !== undefined ? safeNum(body.price) : existing.price;
  const stock = body.stock !== undefined ? safeNum(body.stock) : existing.stock;
  const rawNew = body.is_new !== undefined ? body.is_new : body.isNew;
  const isNew = rawNew !== undefined
    ? (parseBoolStrict(rawNew, Boolean(existing.is_new)) ? 1 : 0)
    : existing.is_new;
  const isActive = body.is_active !== undefined
    ? (parseBoolStrict(body.is_active, Boolean(existing.is_active)) ? 1 : 0)
    : existing.is_active;

  if (!name || name.length < 2) return { error: 'Le nom du produit est requis (min 2 caractères).', status: 400 };
  if (!isValidCategory(category)) return { error: 'Catégorie invalide (Bain, Lit, Déco, Kids).', status: 400 };
  if (!Number.isInteger(price) || price < 0 || price > 100_000_000) return { error: 'Le prix doit être un entier positif en DA.', status: 400 };
  if (!Number.isInteger(stock) || stock < 0 || stock > 100_000) return { error: 'Le stock doit être un entier positif ou nul.', status: 400 };

  const prevImages = parseJsonArray(existing.images, []);
  const nextImagesList = body.images !== undefined ? sanitizeImages(body.images) : prevImages;

  const colors = body.colors !== undefined
    ? JSON.stringify(sanitizeColors(body.colors))
    : existing.colors;
  const images = body.images !== undefined
    ? JSON.stringify(nextImagesList)
    : existing.images;

  db.prepare(`
    UPDATE products
    SET name = ?, description = ?, category = ?, price = ?, stock = ?, colors = ?, images = ?,
        is_new = ?, is_active = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(name, description, category, price, stock, colors, images, isNew, isActive, id);

  if (body.images !== undefined) {
    for (const oldImg of prevImages) {
      if (!nextImagesList.includes(oldImg)) {
        const stillUsed = db
          .prepare('SELECT COUNT(*) AS cnt FROM products WHERE id != ? AND images LIKE ?')
          .get(id, `%${oldImg}%`).cnt;
        if (stillUsed === 0) removeUploadedImageFile(oldImg);
      }
    }
  }

  return { product: formatProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(id)) };
}

function removeUploadedImageFile(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string') return;
  const match = /^\/uploads\/products\/([a-f0-9]{16,64}\.(jpg|png|webp))$/.exec(imageUrl);
  if (!match) return;
  const filePath = path.resolve(UPLOADS_DIR, match[1]);
  if (!filePath.startsWith(path.resolve(UPLOADS_DIR) + path.sep)) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignore file cleanup errors
  }
}

function deleteProduct(db, id) {
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!existing) return { error: 'Produit introuvable.', status: 404 };

  const images = parseJsonArray(existing.images, []);
  db.prepare('DELETE FROM products WHERE id = ?').run(id);
  for (const img of images) {
    const stillUsed = db
      .prepare('SELECT COUNT(*) AS cnt FROM products WHERE images LIKE ?')
      .get(`%${img}%`).cnt;
    if (stillUsed === 0) removeUploadedImageFile(img);
  }
  return { ok: true };
}

module.exports = {
  formatProduct,
  listPublicProducts,
  getPublicProduct,
  listAdminProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  removeUploadedImageFile,
  sanitizeImages,
};
