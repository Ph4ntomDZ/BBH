const { APP_ORIGIN } = require('../config');
const { cleanText, safeNum, parseBoolStrict } = require('../utils/validate');
const { deleteUnusedCmsUpload } = require('./upload.service');

const ALLOWED_CMS_IMG_HOSTS = new Set(['images.unsplash.com']);

function isSafeLocalAssetImageUrl(url) {
  const val = typeof url === 'string' ? url.trim() : '';
  if (!val || val.length > 500 || val.includes('\\')) return false;
  if (/^\/uploads\/cms\/[a-f0-9]{16,64}\.(jpg|png|webp)$/.test(val)) return true;
  if (/^\/images\/[a-z0-9._-]+\.(jpg|jpeg|png|webp|ico)$/i.test(val)) return true;
  return false;
}

function isSafeCmsImageUrl(url) {
  const val = typeof url === 'string' ? url.trim() : '';
  if (!val || val.length > 500 || val.includes('\\')) return false;
  if (/^data:/i.test(val)) return false; // Never store Base64 images in DB
  if (/^\/uploads\/cms\/[a-f0-9]{16,64}\.(jpg|png|webp)$/.test(val)) return true;
  if (/^\/images\/[a-z0-9._-]+\.(jpg|jpeg|png|webp|svg)$/i.test(val)) return true;
  try {
    const u = new URL(val);
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    return ALLOWED_CMS_IMG_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isAllowedPromoLinkHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (h === 'instagram.com' || h.endsWith('.instagram.com')) return true;
  if (h === 'wa.me' || h === 'api.whatsapp.com') return true;
  if (APP_ORIGIN) {
    try {
      if (h === new URL(APP_ORIGIN).hostname.toLowerCase()) return true;
    } catch {}
  }
  return false;
}

function sanitizeLinkUrl(raw) {
  const val = cleanText(raw, 300).replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if (!val || val.includes('\\')) return '#shop';
  if (val.startsWith('#')) {
    return /^#[A-Za-z0-9_:-]{1,80}$/.test(val) ? val : '#shop';
  }
  if (/^\/(?![/\\])/.test(val)) {
    return !val.includes('..') ? val : '#shop';
  }
  try {
    const u = new URL(val);
    if (u.protocol !== 'https:' || u.username || u.password) return '#shop';
    if (isAllowedPromoLinkHost(u.hostname)) return u.href;
  } catch {}
  return '#shop';
}

function getPublicContent(db) {
  const slots = db
    .prepare('SELECT slot_key, section, image_url, alt_text FROM site_images ORDER BY sort_order ASC, slot_key ASC')
    .all();

  const images = {};
  for (const row of slots) {
    images[row.slot_key] = row.image_url;
  }

  const promos = db
    .prepare(
      'SELECT id, title, subtitle, link_url, image_url, sort_order FROM promo_banners WHERE is_active = 1 ORDER BY sort_order ASC, id DESC LIMIT 20'
    )
    .all();

  return { images, slots, promos };
}

function listAdminContent(db) {
  const slots = db
    .prepare(
      `SELECT slot_key, section, label, description, image_url, default_url, alt_text, sort_order, updated_at,
              CASE WHEN image_url != default_url THEN 1 ELSE 0 END AS is_custom
       FROM site_images
       ORDER BY sort_order ASC, slot_key ASC`
    )
    .all();

  const promos = db
    .prepare('SELECT id, title, subtitle, link_url, image_url, is_active, sort_order, created_at, updated_at FROM promo_banners ORDER BY sort_order ASC, id DESC')
    .all()
    .map((p) => ({ ...p, is_active: Boolean(p.is_active) }));

  return { slots, promos };
}

function updateSiteImage(db, slotKey, payload) {
  const existing = db.prepare('SELECT * FROM site_images WHERE slot_key = ?').get(slotKey);
  if (!existing) {
    return { error: 'Emplacement d’image introuvable.', status: 404 };
  }

  const imageUrl = typeof payload.image_url === 'string' ? payload.image_url.trim() : '';
  const validImg = slotKey === 'site_logo' ? isSafeLocalAssetImageUrl(imageUrl) : isSafeCmsImageUrl(imageUrl);
  if (!validImg) {
    return { error: 'Chemin d’image invalide (utilisez le téléversement d’image local autorisé).', status: 400 };
  }

  const altText = payload.alt_text !== undefined ? cleanText(payload.alt_text, 160) : existing.alt_text;
  const previousUrl = existing.image_url;

  db.prepare(
    "UPDATE site_images SET image_url = ?, alt_text = ?, updated_at = datetime('now') WHERE slot_key = ?"
  ).run(imageUrl, altText, slotKey);

  if (previousUrl !== imageUrl) {
    deleteUnusedCmsUpload(db, previousUrl);
  }

  const updated = db
    .prepare(
      `SELECT slot_key, section, label, description, image_url, default_url, alt_text, sort_order, updated_at,
              CASE WHEN image_url != default_url THEN 1 ELSE 0 END AS is_custom
       FROM site_images WHERE slot_key = ?`
    )
    .get(slotKey);

  return { slot: updated };
}

function resetSiteImage(db, slotKey) {
  const existing = db.prepare('SELECT * FROM site_images WHERE slot_key = ?').get(slotKey);
  if (!existing) {
    return { error: 'Emplacement d’image introuvable.', status: 404 };
  }

  const previousUrl = existing.image_url;
  db.prepare(
    "UPDATE site_images SET image_url = default_url, updated_at = datetime('now') WHERE slot_key = ?"
  ).run(slotKey);

  if (previousUrl !== existing.default_url) {
    deleteUnusedCmsUpload(db, previousUrl);
  }

  const updated = db
    .prepare(
      `SELECT slot_key, section, label, description, image_url, default_url, alt_text, sort_order, updated_at,
              CASE WHEN image_url != default_url THEN 1 ELSE 0 END AS is_custom
       FROM site_images WHERE slot_key = ?`
    )
    .get(slotKey);

  return { slot: updated };
}

function createPromoBanner(db, payload) {
  const imageUrl = typeof payload.image_url === 'string' ? payload.image_url.trim() : '';
  if (!isSafeCmsImageUrl(imageUrl)) {
    return { error: 'Veuillez téléverser une image valide (JPG, PNG ou WebP).', status: 400 };
  }

  const title = cleanText(payload.title, 120);
  const subtitle = cleanText(payload.subtitle, 220);
  const linkUrl = sanitizeLinkUrl(payload.link_url);
  const isActive = parseBoolStrict(payload.is_active, true) ? 1 : 0;
  const rawOrder = safeNum(payload.sort_order);
  const sortOrder = Number.isInteger(rawOrder) ? rawOrder : 0;

  const res = db
    .prepare(
      `INSERT INTO promo_banners (title, subtitle, link_url, image_url, is_active, sort_order)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(title, subtitle, linkUrl, imageUrl, isActive, sortOrder);

  const promo = db.prepare('SELECT * FROM promo_banners WHERE id = ?').get(res.lastInsertRowid);
  return { promo: { ...promo, is_active: Boolean(promo.is_active) } };
}

function updatePromoBanner(db, promoId, payload) {
  const existing = db.prepare('SELECT * FROM promo_banners WHERE id = ?').get(promoId);
  if (!existing) {
    return { error: 'Bannière promotionnelle introuvable.', status: 404 };
  }

  const imageUrl =
    payload.image_url !== undefined ? (typeof payload.image_url === 'string' ? payload.image_url.trim() : '') : existing.image_url;
  if (!isSafeCmsImageUrl(imageUrl)) {
    return { error: 'Chemin d’image invalide.', status: 400 };
  }

  const title = payload.title !== undefined ? cleanText(payload.title, 120) : existing.title;
  const subtitle = payload.subtitle !== undefined ? cleanText(payload.subtitle, 220) : existing.subtitle;
  const linkUrl = payload.link_url !== undefined ? sanitizeLinkUrl(payload.link_url) : existing.link_url;
  const isActive = payload.is_active !== undefined
    ? (parseBoolStrict(payload.is_active, Boolean(existing.is_active)) ? 1 : 0)
    : existing.is_active;
  const rawOrder = payload.sort_order !== undefined ? safeNum(payload.sort_order) : existing.sort_order;
  const sortOrder =
    payload.sort_order !== undefined && Number.isInteger(rawOrder)
      ? rawOrder
      : existing.sort_order;

  const previousUrl = existing.image_url;

  db.prepare(
    `UPDATE promo_banners
     SET title = ?, subtitle = ?, link_url = ?, image_url = ?, is_active = ?, sort_order = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(title, subtitle, linkUrl, imageUrl, isActive, sortOrder, promoId);

  if (previousUrl !== imageUrl) {
    deleteUnusedCmsUpload(db, previousUrl);
  }

  const promo = db.prepare('SELECT * FROM promo_banners WHERE id = ?').get(promoId);
  return { promo: { ...promo, is_active: Boolean(promo.is_active) } };
}

function deletePromoBanner(db, promoId) {
  const existing = db.prepare('SELECT * FROM promo_banners WHERE id = ?').get(promoId);
  if (!existing) {
    return { error: 'Bannière promotionnelle introuvable.', status: 404 };
  }

  db.prepare('DELETE FROM promo_banners WHERE id = ?').run(promoId);
  deleteUnusedCmsUpload(db, existing.image_url);
  return { ok: true };
}

module.exports = {
  isSafeCmsImageUrl,
  getPublicContent,
  listAdminContent,
  updateSiteImage,
  resetSiteImage,
  createPromoBanner,
  updatePromoBanner,
  deletePromoBanner,
};
