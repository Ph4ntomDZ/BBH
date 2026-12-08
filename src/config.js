const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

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

const TRUST_PROXY = process.env.TRUST_PROXY === 'true';
const RAW_TRUSTED_PROXIES = String(process.env.TRUSTED_PROXIES || '127.0.0.1,::1,::ffff:127.0.0.1')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const ANONYMOUS_CART_TTL_HOURS = Math.max(1, Number(process.env.ANONYMOUS_CART_TTL_HOURS) || 24 * 30);
const RATE_LIMIT_WINDOW_MS = Math.max(100, Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000);

module.exports = {
  ROOT_DIR,
  PUBLIC_DIR,
  UPLOADS_DIR,
  CMS_UPLOADS_DIR,
  DB_PATH,
  PORT: Number(process.env.PORT) || 3000,
  HOST: process.env.HOST || '127.0.0.1',
  NODE_ENV,
  IS_PROD,
  TRUST_PROXY,
  TRUSTED_PROXIES: new Set(RAW_TRUSTED_PROXIES),
  APP_SECRET,
  SESSION_TTL_HOURS: Math.max(1, Number(process.env.SESSION_TTL_HOURS) || 168),
  ANONYMOUS_CART_TTL_HOURS,
  RATE_LIMIT_WINDOW_MS,
  APP_ORIGIN: process.env.APP_ORIGIN || '',
  MAX_UPLOAD_BYTES: 5 * 1024 * 1024, // 5 Mo max par image
  MAX_PRODUCT_IMAGES: 6,
};
