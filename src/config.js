const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');

const ROOT_DIR = path.resolve(__dirname, '..');

function loadEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadEnv();

const DB_PATH = path.resolve(ROOT_DIR, process.env.DB_PATH || './database/store.db');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads', 'products');
const CMS_UPLOADS_DIR = path.join(ROOT_DIR, 'uploads', 'cms');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';

// Ephemeral fallback secret for local dev if .env is not configured yet
const RAW_SECRET = String(process.env.APP_SECRET || '').trim();
const WEAK_PLACEHOLDER = 'change-this-secret-to-a-long-random-string-in-production';
if (IS_PROD && (!RAW_SECRET || RAW_SECRET === WEAK_PLACEHOLDER || RAW_SECRET.length < 32)) {
  throw new Error(
    'CONFIGURATION DE SÉCURITÉ INVALIDE : APP_SECRET doit être défini avec au moins 32 caractères aléatoires en production.'
  );
}
const APP_SECRET = RAW_SECRET || crypto.randomBytes(32).toString('hex');

function validateProxyConfig(rawTrustProxy, rawProxiesEnv) {
  const trustStr = String(rawTrustProxy || '').trim().toLowerCase();
  if (trustStr && trustStr !== 'true' && trustStr !== 'false') {
    throw new Error('CONFIGURATION PROXY INVALIDE : TRUST_PROXY doit valoir "true" ou "false".');
  }
  const trustProxy = trustStr === 'true';
  const list = String(
    rawProxiesEnv === undefined ? '127.0.0.1,::1,::ffff:127.0.0.1' : rawProxiesEnv
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (trustProxy) {
    if (list.length === 0) {
      throw new Error(
        'CONFIGURATION PROXY INVALIDE : TRUSTED_PROXIES ne peut pas être vide lorsque TRUST_PROXY=true.'
      );
    }
    for (const proxyIp of list) {
      if (proxyIp === '*' || proxyIp.includes('/') || net.isIP(proxyIp) === 0) {
        throw new Error(
          `CONFIGURATION PROXY INVALIDE : "${proxyIp}" n’est pas une adresse IP de proxy de confiance valide (CIDR/joker interdits).`
        );
      }
    }
  }
  return { trustProxy, trustedProxies: list };
}

function validateAppOrigin(rawOrigin, isProd) {
  const val = String(rawOrigin || '').trim();
  if (!val) {
    if (isProd) {
      throw new Error(
        'CONFIGURATION DE SÉCURITÉ INVALIDE : APP_ORIGIN (https://votre-domaine) est obligatoire en production.'
      );
    }
    return '';
  }
  if (val.endsWith('/')) {
    throw new Error(
      'CONFIGURATION DE SÉCURITÉ INVALIDE : APP_ORIGIN ne doit pas se terminer par "/".'
    );
  }
  let parsed;
  try {
    parsed = new URL(val);
  } catch {
    throw new Error(
      'CONFIGURATION DE SÉCURITÉ INVALIDE : APP_ORIGIN doit être une URL d’origine valide (ex : https://bbh.example).'
    );
  }
  if (parsed.username || parsed.password) {
    throw new Error('CONFIGURATION DE SÉCURITÉ INVALIDE : APP_ORIGIN ne doit contenir aucun identifiant.');
  }
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
    throw new Error(
      'CONFIGURATION DE SÉCURITÉ INVALIDE : APP_ORIGIN ne doit contenir ni chemin, ni requête, ni fragment.'
    );
  }
  if (isProd && parsed.protocol !== 'https:') {
    throw new Error(
      'CONFIGURATION DE SÉCURITÉ INVALIDE : APP_ORIGIN doit utiliser HTTPS (https://) en production.'
    );
  }
  if (!isProd && parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      'CONFIGURATION DE SÉCURITÉ INVALIDE : APP_ORIGIN doit utiliser HTTP ou HTTPS.'
    );
  }
  if (parsed.origin !== val) {
    throw new Error(
      `CONFIGURATION DE SÉCURITÉ INVALIDE : APP_ORIGIN doit correspondre exactement à son origine canonique (${parsed.origin}).`
    );
  }
  return parsed.origin;
}

const { trustProxy: TRUST_PROXY, trustedProxies: RAW_TRUSTED_PROXIES } = validateProxyConfig(
  process.env.TRUST_PROXY,
  process.env.TRUSTED_PROXIES
);

const APP_ORIGIN = validateAppOrigin(process.env.APP_ORIGIN, IS_PROD);
if (!IS_PROD && /^https:\/\//i.test(APP_ORIGIN)) {
  console.warn('[SECURITY CONFIG] APP_ORIGIN utilise HTTPS alors que NODE_ENV !== "production" — activez NODE_ENV=production pour émettre HSTS et les cookies Secure.');
}
const HOST = process.env.HOST || '127.0.0.1';
if (IS_PROD && HOST === '0.0.0.0' && TRUST_PROXY) {
  console.warn('[SECURITY CONFIG] HOST=0.0.0.0 avec TRUST_PROXY=true en production : utilisez HOST=127.0.0.1 derrière le reverse proxy local.');
}

const ANONYMOUS_CART_TTL_HOURS = Math.max(1, Number(process.env.ANONYMOUS_CART_TTL_HOURS) || 24 * 30);
const RATE_LIMIT_WINDOW_MS = Math.max(100, Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000);
const SESSION_TTL_HOURS = Math.max(1, Number(process.env.SESSION_TTL_HOURS) || 168);
const ADMIN_SESSION_TTL_HOURS = Math.max(1, Number(process.env.ADMIN_SESSION_TTL_HOURS) || 12);

module.exports = {
  ROOT_DIR,
  PUBLIC_DIR,
  UPLOADS_DIR,
  CMS_UPLOADS_DIR,
  DB_PATH,
  PORT: Number(process.env.PORT) || 3000,
  HOST,
  NODE_ENV,
  IS_PROD,
  TRUST_PROXY,
  TRUSTED_PROXIES: new Set(RAW_TRUSTED_PROXIES),
  APP_SECRET,
  SESSION_TTL_HOURS,
  ADMIN_SESSION_TTL_HOURS,
  ANONYMOUS_CART_TTL_HOURS,
  RATE_LIMIT_WINDOW_MS,
  APP_ORIGIN,
  MAX_UPLOAD_BYTES: 5 * 1024 * 1024, // 5 Mo max par image
  MAX_PRODUCT_IMAGES: 6,
  validateAppOrigin,
  validateProxyConfig,
};
