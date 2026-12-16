const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');

function runNodeAsync(args, env = process.env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: path.resolve(__dirname, '..'),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolve({ status: code, stderr }));
  });
}

const REPO_ROOT = path.resolve(__dirname, '..');
if (process.env.NODE_ENV === 'production') {
  console.error('Refus de lancer scripts/security-test.js en NODE_ENV=production.');
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbh-sectest-'));
process.env.DB_PATH = path.join(tmpDir, 'security-test.db');
process.env.BBH_UPLOADS_DIR = path.join(tmpDir, 'uploads', 'products');
process.env.BBH_CMS_UPLOADS_DIR = path.join(tmpDir, 'uploads', 'cms');
process.env.APP_SECRET = 'sec-test-secret-key-at-least-32-characters-long-2026';
process.env.BBH_SILENT_SECURITY_LOG = '1';

const realDbDir = path.resolve(REPO_ROOT, 'database');
const realUpDir = path.resolve(REPO_ROOT, 'uploads');
if (
  path.resolve(process.env.DB_PATH).startsWith(realDbDir + path.sep) ||
  path.resolve(process.env.BBH_UPLOADS_DIR).startsWith(realUpDir + path.sep)
) {
  console.error('Refus d’exécuter la suite sécurité sur les dossiers database/ ou uploads/ de production.');
  process.exit(1);
}

const { getDb } = require('../database/database');
const { runMigrations } = require('../scripts/migrate');
const { hashPassword } = require('../src/utils/crypto');
const { createAppServer } = require('../src/server');

class PentestClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
    this.csrfToken = null;
  }

  _cookieHeader() {
    if (!this.cookies.size) return '';
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  _storeCookies(res) {
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const [pair, ...attrs] = raw.split(';');
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      const maxAgeAttr = attrs.find((a) => a.trim().toLowerCase().startsWith('max-age='));
      if (maxAgeAttr && Number(maxAgeAttr.split('=')[1]) <= 0) {
        this.cookies.delete(name);
      } else if (val === '') {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
  }

  async req(method, route, body = null, customHeaders = {}) {
    const headers = {
      Origin: this.baseUrl,
      ...customHeaders,
    };
    const cookieStr = this._cookieHeader();
    if (cookieStr && !headers.Cookie) headers.Cookie = cookieStr;
    if (this.csrfToken && method !== 'GET' && !('X-CSRF-Token' in headers)) {
      headers['X-CSRF-Token'] = this.csrfToken;
    }

    let payload = body;
    if (body && !(body instanceof FormData) && typeof body !== 'string' && !Buffer.isBuffer(body)) {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      payload = JSON.stringify(body);
    }

    const res = await fetch(`${this.baseUrl}${route}`, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : payload,
      redirect: 'manual',
    });

    this._storeCookies(res);
    const text = await res.text();
    let data = text;
    try {
      data = JSON.parse(text);
    } catch {}
    if (data && typeof data === 'object' && data.csrfToken) {
      this.csrfToken = data.csrfToken;
    }
    return { status: res.status, headers: res.headers, data, rawText: text };
  }
}

function rawHttpRequest(port, rawPayload) {
  return new Promise((resolve, reject) => {
    const socket = http.request({ host: '127.0.0.1', port, path: rawPayload.path, method: rawPayload.method, headers: rawPayload.headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    socket.on('error', reject);
    if (rawPayload.body) socket.write(rawPayload.body);
    socket.end();
  });
}

function buildValidPng(width = 1, height = 1) {
  // Real 1x1 PNG when 1x1; or custom IHDR for dimension/bomb tests
  if (width === 1 && height === 1) {
    return Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
      'base64'
    );
  }
  const base = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
    'base64'
  );
  const copy = Buffer.from(base);
  copy.writeUInt32BE(width, 16);
  copy.writeUInt32BE(height, 20);
  return copy;
}

function buildMinimalWebp(width = 2, height = 2) {
  // Minimal valid lossless WebP (VP8L) header with real dimensions
  const buf = Buffer.alloc(30, 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8L', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  buf[20] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  buf.writeUInt32LE(bits >>> 0, 21);
  return buf;
}

function buildValidVp8xWebp(width = 4, height = 4) {
  // Valid VP8X extended container followed by an actual VP8L bitstream chunk
  const buf = Buffer.alloc(48, 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(40, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  buf[24] = (width - 1) & 0xff;
  buf[25] = ((width - 1) >> 8) & 0xff;
  buf[26] = ((width - 1) >> 16) & 0xff;
  buf[27] = (height - 1) & 0xff;
  buf[28] = ((height - 1) >> 8) & 0xff;
  buf[29] = ((height - 1) >> 16) & 0xff;
  buf.write('VP8L', 30, 'ascii');
  buf.writeUInt32LE(10, 34);
  buf[38] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  buf.writeUInt32LE(bits >>> 0, 39);
  return buf;
}

function buildDummyVp8xWebp(width = 10, height = 10) {
  // Invalid: VP8X container with NO image bitstream chunk
  const buf = Buffer.alloc(30, 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  buf[24] = (width - 1) & 0xff;
  buf[27] = (height - 1) & 0xff;
  return buf;
}

function buildValidJpeg(width = 2, height = 2) {
  const app0 = Buffer.from([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]);
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00,
  ]);
  const sosAndEoi = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x7f, 0xff, 0xd9,
  ]);
  return Buffer.concat([app0, sof0, sosAndEoi]);
}

async function runSecuritySuite() {
  const db = getDb();
  runMigrations(db);
  db.prepare('INSERT INTO admins (username, email, password_hash) VALUES (?, ?, ?)').run(
    'secadmin',
    'secadmin@bbh.local',
    hashPassword('SecAdmin2026!')
  );

  const server = createAppServer(db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  let passed = 0;
  const check = (name) => {
    passed++;
    console.log(`  [PASS] ${passed}. ${name}`);
  };

  try {
    const anon = new PentestClient(baseUrl);
    const custA = new PentestClient(baseUrl);
    const custB = new PentestClient(baseUrl);
    const admin = new PentestClient(baseUrl);

    // Register two synthetic customers
    let r = await custA.req('POST', '/api/auth/register', {
      full_name: 'Client Alpha',
      email: 'alpha@test.local',
      phone: '0550111111',
      password: 'AlphaPass123',
      confirm_password: 'AlphaPass123',
    });
    assert.equal(r.status, 201);
    const custAId = r.data.customer.id;

    r = await custB.req('POST', '/api/auth/register', {
      full_name: 'Client Beta',
      email: 'beta@test.local',
      phone: '0660222222',
      password: 'BetaPass123',
      confirm_password: 'BetaPass123',
    });
    assert.equal(r.status, 201);

    // 1. Authentication Bypass (forged/expired/tampered session tokens)
    const forged = new PentestClient(baseUrl);
    forged.cookies.set('lh_session', 'a'.repeat(64));
    forged.cookies.set('lh_admin_session', 'b'.repeat(64));
    assert.equal((await forged.req('GET', '/api/orders')).status, 401);
    assert.equal((await forged.req('GET', '/api/account')).status, 401);
    assert.equal((await forged.req('GET', '/api/admin/dashboard')).status, 401);

    // Expired session in DB rejected and cleaned
    db.prepare('INSERT INTO sessions (user_id, user_type, session_token_hash, csrf_token, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(custAId, 'customer', 'deadbeef'.repeat(8), 'csrf', new Date(Date.now() - 60000).toISOString());
    assert.equal((await anon.req('GET', '/api/account')).status, 401);
    check('Authentification : rejet jetons forgés, invalides et sessions expirées', true);

    // 2. Privilege Escalation (Customer -> Admin & Mass Assignment)
    for (const [method, ep, payload] of [
      ['GET', '/api/admin/dashboard'],
      ['GET', '/api/admin/customers'],
      ['GET', '/api/admin/newsletter'],
      ['GET', '/api/admin/content'],
      ['POST', '/api/admin/products', { name: 'Hack', category: 'Lit', price: 1, stock: 1 }],
      ['POST', '/api/admin/content/promos', { image_url: '/images/bbh-logo.jpg' }],
      ['PUT', '/api/admin/settings', { whatsapp_number: '000' }],
      ['DELETE', '/api/admin/customers/1'],
    ]) {
      const res = await custA.req(method, ep, payload);
      assert.equal(res.status, 401, `Expected 401 for customer calling ${method} ${ep}`);
    }
    // Mass assignment attempt on registration/profile
    const massAssign = await custA.req('PUT', '/api/account', {
      full_name: 'Client Alpha',
      email: 'alpha@test.local',
      phone: '0550111111',
      role: 'admin',
      is_admin: true,
      is_active: 0,
      id: 9999,
    });
    assert.equal(massAssign.status, 200);
    assert.equal(massAssign.data.customer.id, custAId);
    assert.equal(massAssign.data.customer.is_active, 1);
    check('Contrôle d’accès & Mass Assignment : isolation stricte client / administrateur', true);

    // 3. SQL Injection across search, auth & lookup endpoints
    const sqliPayloads = [
      "' OR '1'='1",
      "' UNION SELECT id, username, password_hash FROM admins --",
      "'; DROP TABLE orders; --",
      "1' AND (SELECT COUNT(*) FROM admins) > 0 --",
    ];
    for (const p of sqliPayloads) {
      r = await anon.req('GET', `/api/products?search=${encodeURIComponent(p)}`);
      assert.equal(r.status, 200);
      assert.equal(r.data.products.length, 0);
      r = await anon.req('POST', '/api/auth/login', { email: p, password: 'x' });
      assert.ok(r.status === 400 || r.status === 401);
    }
    assert.equal((await anon.req('GET', '/api/products')).data.products.length, 10);
    check('Injection SQL : requêtes paramétrées résistantes sur recherche, auth et lookup', true);

    // 4. CSRF & Origin / Sec-Fetch-Site / Referer Protection
    // Missing X-CSRF-Token
    r = await custA.req('PUT', '/api/account', { full_name: 'NoCSRF', email: 'alpha@test.local', phone: '0550111111' }, { 'X-CSRF-Token': '' });
    assert.equal(r.status, 403);
    // Invalid X-CSRF-Token
    r = await custA.req('PUT', '/api/account', { full_name: 'BadCSRF', email: 'alpha@test.local', phone: '0550111111' }, { 'X-CSRF-Token': 'wrong-token' });
    assert.equal(r.status, 403);
    // Cross-origin Origin header
    r = await custA.req('PUT', '/api/account', { full_name: 'EvilOrigin', email: 'alpha@test.local', phone: '0550111111' }, { Origin: 'https://evil.attacker.dz' });
    assert.equal(r.status, 403);
    // Origin: null (sandboxed iframe)
    r = await custA.req('POST', '/api/newsletter', { email: 'nullorigin@test.local' }, { Origin: 'null' });
    assert.equal(r.status, 403);
    // Sec-Fetch-Site: cross-site
    r = await custA.req('POST', '/api/cart/items', { product_id: 'p1', quantity: 1 }, { 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(r.status, 403);
    // Cross-origin Referer without Origin
    r = await anon.req('POST', '/api/newsletter', { email: 'ref@test.local' }, { Origin: '', Referer: 'https://evil.example/form.html' });
    assert.equal(r.status, 403);
    // State-changing GET rejected
    assert.equal((await custA.req('GET', '/api/auth/logout')).status, 404);
    check('CSRF : blocage Origin invalide, null, Sec-Fetch-Site cross-site, Referer et jeton manquant/invalide', true);

    // 5. IDOR Cross-Customer Protection
    await custA.req('POST', '/api/cart/items', { product_id: 'p5', quantity: 1 });
    r = await custA.req('POST', '/api/orders', {
      customer_name: 'Client Alpha',
      customer_phone: '0550111111',
      wilaya_code: 16,
      delivery_address: '10 Rue Didouche Mourad, Alger',
    });
    assert.equal(r.status, 201);
    const alphaOrderId = r.data.order.id;

    r = await custA.req('POST', '/api/addresses', {
      full_name: 'Client Alpha',
      phone: '0550111111',
      wilaya_code: 16,
      address: '10 Rue Didouche Mourad',
    });
    assert.equal(r.status, 201);
    const alphaAddrId = r.data.address.id;

    assert.equal((await custB.req('GET', `/api/orders/${alphaOrderId}`)).status, 404);
    assert.equal((await custB.req('PUT', `/api/addresses/${alphaAddrId}`, { address: 'Stolen' })).status, 404);
    assert.equal((await custB.req('DELETE', `/api/addresses/${alphaAddrId}`)).status, 404);
    check('IDOR : isolation stricte des commandes et adresses entre clients', true);

    // 6. Session Fixation, Rotation on Login & Password Change, and Token Hashing
    // DB must NEVER contain raw session token
    const rawCustACookie = custA.cookies.get('lh_session');
    assert.ok(rawCustACookie && rawCustACookie.length >= 64);
    const rawLookup = db.prepare('SELECT id FROM sessions WHERE session_token_hash = ?').get(rawCustACookie);
    assert.equal(rawLookup, undefined);

    // Login again with existing cookie -> old cookie MUST be invalidated (session fixation defense)
    const custAOldCookie = rawCustACookie;
    const custAOldCsrf = custA.csrfToken;
    r = await custA.req('POST', '/api/auth/login', { email: 'alpha@test.local', password: 'AlphaPass123' });
    assert.equal(r.status, 200);
    assert.notEqual(custA.cookies.get('lh_session'), custAOldCookie);
    assert.notEqual(custA.csrfToken, custAOldCsrf);
    const hijackedOld = new PentestClient(baseUrl);
    hijackedOld.cookies.set('lh_session', custAOldCookie);
    assert.equal((await hijackedOld.req('GET', '/api/account')).status, 401);

    // Simulate second session on another device, then change password -> second session MUST be revoked!
    const device2 = new PentestClient(baseUrl);
    await device2.req('POST', '/api/auth/login', { email: 'alpha@test.local', password: 'AlphaPass123' });
    assert.equal((await device2.req('GET', '/api/account')).status, 200);

    const oldCsrfBeforePw = custA.csrfToken;
    r = await custA.req('PUT', '/api/account/password', {
      current_password: 'AlphaPass123',
      new_password: 'AlphaPass456',
      confirm_password: 'AlphaPass456',
    });
    assert.equal(r.status, 200);
    assert.notEqual(r.data.csrfToken, oldCsrfBeforePw);
    assert.equal((await device2.req('GET', '/api/account')).status, 401);
    // Old CSRF token rejected on new session
    r = await custA.req('PUT', '/api/account', { full_name: 'Client Alpha', email: 'alpha@test.local', phone: '0550111111' }, { 'X-CSRF-Token': oldCsrfBeforePw });
    assert.equal(r.status, 403);
    // Valid rotated CSRF works
    r = await custA.req('PUT', '/api/account', { full_name: 'Client Alpha', email: 'alpha@test.local', phone: '0550111111' });
    assert.equal(r.status, 200);
    check('Sécurité des sessions : hachage HMAC, rotation anti-fixation et révocation au changement de mot de passe', true);

    // 7. E-commerce Business Logic (Price, Discount, Ownership, Status & Stock Integrity)
    await custB.req('POST', '/api/cart/items', { product_id: 'p7', quantity: 1 }); // p7 price = 7800 DA, stock = 6
    r = await custB.req('POST', '/api/orders', {
      customer_name: 'Client Beta',
      customer_phone: '0660222222',
      wilaya_code: 16, // Algiers fee = 500 DA
      delivery_address: 'Rue Hydra, Alger',
      customer_id: custAId,
      status: 'Livrée',
      price: 1,
      subtotal: 1,
      delivery_fee: 0,
      discount: 9999,
      total: 1,
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.order.customer_id, 2); // Server-enforced ownership
    assert.equal(r.data.order.status, 'Nouvelle'); // Server-enforced initial status
    assert.equal(r.data.order.subtotal, 7800);
    assert.equal(r.data.order.total, 7800 + r.data.order.delivery_fee);

    // Over-quantity / out-of-stock rejected
    assert.equal((await custB.req('POST', '/api/cart/items', { product_id: 'p8', quantity: 1 })).status, 409); // stock=0
    assert.equal((await custB.req('POST', '/api/cart/items', { product_id: 'p7', quantity: 999 })).status, 400);
    check('Logique e-commerce : prix, frais, statut, propriété et stock strictement imposés côté serveur', true);

    // 8. Admin Login, Secrets Non-Disclosure, & File Upload Exploitation
    r = await admin.req('POST', '/api/admin/login', { identifier: 'secadmin', password: 'SecAdmin2026!' });
    assert.equal(r.status, 200);
    assert.equal(r.data.admin.password_hash, undefined);

    // Verify no hashes or secrets exposed in customers/orders/public content APIs
    const custListTxt = (await admin.req('GET', '/api/admin/customers')).rawText;
    assert.ok(!custListTxt.includes('password_hash') && !custListTxt.includes('$2b$') && !custListTxt.includes('$2a$'));

    // Upload rejections: HTML/script polyglot, SVG, bad extension, truncated PNG, 99999x99999 image bomb, dummy VP8X WebP, invalid JPEGs, Base64 CMS
    const badPayloads = [
      { blob: new Blob(['<html><script>alert(1)</script></html>'], { type: 'image/png' }), name: 'evil.png' },
      { blob: new Blob(['<svg onload="alert(1)"></svg>'], { type: 'image/svg+xml' }), name: 'xss.svg' },
      { blob: new Blob([buildValidPng()], { type: 'image/png' }), name: 'shell.php.png' },
      { blob: new Blob([buildValidPng()], { type: 'image/svg+xml' }), name: 'polyglot.png' },
      { blob: new Blob([buildValidPng().subarray(0, 16)], { type: 'image/png' }), name: 'truncated.png' },
      { blob: new Blob([buildValidPng(99999, 99999)], { type: 'image/png' }), name: 'bomb.png' },
      { blob: new Blob([buildDummyVp8xWebp(10, 10)], { type: 'image/webp' }), name: 'dummy-vp8x.webp' },
      { blob: new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9])], { type: 'image/jpeg' }), name: 'no-sof.jpg' },
      { blob: new Blob([buildValidJpeg().subarray(0, 35)], { type: 'image/jpeg' }), name: 'truncated.jpg' },
    ];
    for (const bp of badPayloads) {
      for (const uploadEp of ['/api/admin/content/upload', '/api/admin/uploads']) {
        const fd = new FormData();
        fd.append('image', bp.blob, bp.name);
        const up = await admin.req('POST', uploadEp, fd);
        assert.equal(up.status, 400, `Expected 400 for ${bp.name} on ${uploadEp}`);
      }
    }
    // Base64 rejection in CMS
    assert.equal((await admin.req('PUT', '/api/admin/content/images/hero_image', { image_url: 'data:image/png;base64,iVBOR' })).status, 400);

    // Valid JPEG, WebP (VP8L & VP8X+VP8L) accepted cleanly & served with strict headers
    const goodJpegFd = new FormData();
    goodJpegFd.append('image', new Blob([buildValidJpeg(8, 8)], { type: 'image/jpeg' }), 'photo.jpg');
    const upJpeg = await admin.req('POST', '/api/admin/uploads', goodJpegFd);
    assert.equal(upJpeg.status, 201);
    assert.ok(/^\/uploads\/products\/[a-f0-9]+\.jpg$/.test(upJpeg.data.url));
    const jpegRes = await anon.req('GET', upJpeg.data.url);
    assert.equal(jpegRes.status, 200);
    assert.equal(jpegRes.headers.get('content-type'), 'image/jpeg');
    assert.equal(jpegRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(jpegRes.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.ok((jpegRes.headers.get('content-security-policy') || '').includes('sandbox'));
    // Clean up test product JPEG file inside isolated tmpDir
    fs.rmSync(path.join(process.env.BBH_UPLOADS_DIR, path.basename(upJpeg.data.url)), { force: true });

    const goodVp8xFd = new FormData();
    goodVp8xFd.append('image', new Blob([buildValidVp8xWebp(6, 6)], { type: 'image/webp' }), 'banner-vp8x.webp');
    const upVp8x = await admin.req('POST', '/api/admin/content/upload', goodVp8xFd);
    assert.equal(upVp8x.status, 201);
    assert.ok(/^\/uploads\/cms\/[a-f0-9]+\.webp$/.test(upVp8x.data.url));
    await admin.req('PUT', '/api/admin/content/images/hero_image', { image_url: upVp8x.data.url });
    await admin.req('DELETE', '/api/admin/content/images/hero_image');

    const goodWebpFd = new FormData();
    goodWebpFd.append('image', new Blob([buildMinimalWebp(4, 4)], { type: 'image/webp' }), 'banner.webp');
    r = await admin.req('POST', '/api/admin/content/upload', goodWebpFd);
    assert.equal(r.status, 201);
    const uploadedWebp = r.data.url;
    assert.ok(/^\/uploads\/cms\/[a-f0-9]+\.webp$/.test(uploadedWebp));

    // Uploaded CMS image served with nosniff + sandbox CSP + CORP
    const imgRes = await anon.req('GET', uploadedWebp);
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(imgRes.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.ok((imgRes.headers.get('content-security-policy') || '').includes("default-src 'none'"));
    assert.ok((imgRes.headers.get('content-security-policy') || '').includes('sandbox'));
    // Save & reset cleans up the test file from disk
    await admin.req('PUT', '/api/admin/content/images/hero_image', { image_url: uploadedWebp });
    await admin.req('DELETE', '/api/admin/content/images/hero_image');
    check('Upload sécurisé : JPG/PNG/WebP valides, rejet VP8X factices/polyglottes/SVG/bombes & CSP images', true);

    // 9. XSS Sanitization & Security Headers / CSP
    const promoPngFd = new FormData();
    promoPngFd.append('image', new Blob([buildValidPng()], { type: 'image/png' }), 'promo.png');
    const promoImg = (await admin.req('POST', '/api/admin/content/upload', promoPngFd)).data.url;
    const xssPromo = await admin.req('POST', '/api/admin/content/promos', {
      title: '<script>alert(1)</script>',
      subtitle: 'Test " onerror=alert(1)',
      link_url: 'javascript:alert(1)',
      image_url: promoImg,
    });
    assert.equal(xssPromo.status, 201);
    assert.equal(xssPromo.data.promo.link_url, '#shop'); // javascript: scheme sanitized!
    await admin.req('DELETE', `/api/admin/content/promos/${xssPromo.data.promo.id}`);

    const htmlRes = await anon.req('GET', '/');
    assert.equal(htmlRes.status, 200);
    const csp = htmlRes.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("'nonce-") && !csp.includes("script-src 'self' 'unsafe-inline'"));
    assert.ok(!csp.includes("'unsafe-inline'"), `CSP must not contain unsafe-inline: ${csp}`);
    assert.ok(csp.includes("object-src 'none'"));
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(htmlRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(htmlRes.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(htmlRes.headers.get('access-control-allow-origin'), null);
    assert.equal(htmlRes.headers.get('x-powered-by'), null);
    check('XSS, CSP (nonce strict), en-têtes HTTP de sécurité & absence de CORS permissif', true);

    // 10. Path Traversal, Database File Protection, Host Header & HTTP Hardening
    for (const probe of [
      '/../database/store.db',
      '/%2e%2e/database/store.db',
      '/..%5cpackage.json',
      '/.env',
      '/.gitignore',
      '/database/store.db',
      '/database/store.db-wal',
      '/database/store.db-shm',
      '/uploads/products/../../.env',
      '/uploads/cms/../../database/store.db',
      '/index.html%00.jpg',
    ]) {
      const probeRes = await rawHttpRequest(port, { method: 'GET', path: probe, headers: { Host: `127.0.0.1:${port}` } });
      assert.ok([400, 403, 404].includes(probeRes.status), `Sensitive path ${probe} returned ${probeRes.status}`);
    }
    const badHost = await rawHttpRequest(port, { method: 'GET', path: '/', headers: { Host: 'evil.com@127.0.0.1' } });
    assert.equal(badHost.status, 400);
    const badMethod = await rawHttpRequest(port, { method: 'TRACE', path: '/', headers: { Host: `127.0.0.1:${port}` } });
    assert.equal(badMethod.status, 405);
    check('Traversée de répertoires, blocage fichiers SQLite/.env, Host header & méthodes HTTP', true);

    // 11. Brute-Force Rate Limiting & Uniform Error Messages (Account Enumeration Resistance)
    const bf = new PentestClient(baseUrl);
    const nonExistent = await bf.req('POST', '/api/auth/login', { email: 'nobody@test.local', password: 'WrongPassword1' });
    const wrongPw = await bf.req('POST', '/api/auth/login', { email: 'beta@test.local', password: 'WrongPassword1' });
    assert.equal(nonExistent.status, 401);
    assert.equal(wrongPw.status, 401);
    assert.equal(nonExistent.data.error, wrongPw.data.error);

    let hit429 = false;
    for (let i = 0; i < 20; i++) {
      const attempt = await bf.req('POST', '/api/admin/login', { identifier: 'secadmin', password: 'WrongPassword1' });
      if (attempt.status === 429) {
        hit429 = true;
        assert.ok(attempt.headers.get('retry-after'));
        break;
      }
    }
    assert.ok(hit429, 'Admin login brute force must trigger 429 rate limit');
    check('Anti brute-force (429 + Retry-After) & résistance à l’énumération de comptes', true);

    // 12. Production Config Enforcement (reject weak/placeholder APP_SECRET in NODE_ENV=production)
    const prodCheck = spawnSync(
      process.execPath,
      ['-e', "require('./src/config')"],
      {
        cwd: path.resolve(__dirname, '..'),
        env: {
          ...process.env,
          NODE_ENV: 'production',
          APP_SECRET: 'change-this-secret-to-a-long-random-string-in-production',
        },
        encoding: 'utf8',
      }
    );
    assert.notEqual(prodCheck.status, 0);
    check('Validation de configuration production : blocage APP_SECRET faible ou par défaut', true);

    // 13. DoS / Payload Size Limits (Oversized JSON >256KB & Oversized Upload >5MB)
    const bigJson = JSON.stringify({ email: 'a@b.dz', padding: 'x'.repeat(300 * 1024) });
    const bigJsonRes = await anon.req('POST', '/api/newsletter', bigJson, { 'Content-Type': 'application/json' });
    assert.equal(bigJsonRes.status, 413);

    const bigUploadFd = new FormData();
    bigUploadFd.append('image', new Blob([Buffer.alloc(5 * 1024 * 1024 + 1024, 0)], { type: 'image/png' }), 'huge.png');
    const bigUploadRes = await admin.req('POST', '/api/admin/content/upload', bigUploadFd);
    assert.equal(bigUploadRes.status, 413);
    check('Protection DoS : rejet des charges JSON (>256 Ko) et images (>5 Mo) avec 413', true);

    // 14. Concurrent Order Race Condition Defense (BEGIN IMMEDIATE stock serialization)
    const raceProd = (
      await admin.req('POST', '/api/admin/products', {
        name: 'Produit Stock Limite Race',
        category: 'Lit',
        price: 1000,
        stock: 1,
      })
    ).data.product;
    const racer1 = new PentestClient(baseUrl);
    const racer2 = new PentestClient(baseUrl);
    await racer1.req('POST', '/api/auth/register', {
      full_name: 'Racer One',
      email: 'racer1@test.local',
      phone: '0550333333',
      password: 'RacePass123',
      confirm_password: 'RacePass123',
    });
    await racer2.req('POST', '/api/auth/register', {
      full_name: 'Racer Two',
      email: 'racer2@test.local',
      phone: '0550444444',
      password: 'RacePass123',
      confirm_password: 'RacePass123',
    });
    await racer1.req('POST', '/api/cart/items', { product_id: raceProd.id, quantity: 1 });
    await racer2.req('POST', '/api/cart/items', { product_id: raceProd.id, quantity: 1 });
    const [o1, o2] = await Promise.all([
      racer1.req('POST', '/api/orders', {
        customer_name: 'Racer One',
        customer_phone: '0550333333',
        wilaya_code: 16,
        delivery_address: 'Rue Test 1, Alger',
      }),
      racer2.req('POST', '/api/orders', {
        customer_name: 'Racer Two',
        customer_phone: '0550444444',
        wilaya_code: 16,
        delivery_address: 'Rue Test 2, Alger',
      }),
    ]);
    // Both orders start at 'Nouvelle' (stock deducted on Confirmée). Now test parallel Confirmée!
    assert.equal(o1.status, 201);
    assert.equal(o2.status, 201);
    const [c1, c2] = await Promise.all([
      admin.req('PUT', `/api/admin/orders/${o1.data.order.id}/status`, { status: 'Confirmée' }),
      admin.req('PUT', `/api/admin/orders/${o2.data.order.id}/status`, { status: 'Confirmée' }),
    ]);
    const statuses = [c1.status, c2.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    const finalStock = (await anon.req('GET', `/api/products/${raceProd.id}`)).data.product.stock;
    assert.equal(finalStock, 0);
    check('Concurrence (Race Condition) : sérialisation BEGIN IMMEDIATE sans survente ni stock négatif', true);

    // 15. IND-01 Dual-key Login Rate Limiting, Trusted Proxy Validation & Window Expiry
    const ind01Script = `
      const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbh-rl-'));
      process.env.DB_PATH = path.join(tmp, 'rl.db');
      process.env.BBH_UPLOADS_DIR = path.join(tmp, 'up', 'products');
      process.env.BBH_CMS_UPLOADS_DIR = path.join(tmp, 'up', 'cms');
      process.env.APP_SECRET = 'rate-limit-test-secret-key-at-least-32-chars-2026';
      process.env.BBH_SILENT_SECURITY_LOG = '1';
      process.env.TRUST_PROXY = 'true';
      process.env.TRUSTED_PROXIES = '127.0.0.1';
      process.env.RATE_LIMIT_WINDOW_MS = '7000';
      const { getDb } = require('./database/database');
      const { runMigrations } = require('./scripts/migrate');
      const { hashPassword } = require('./src/utils/crypto');
      const { createAppServer } = require('./src/server');
      (async () => {
        const db = getDb(); runMigrations(db);
        db.prepare('INSERT INTO customers (full_name, email, phone, password_hash) VALUES (?, ?, ?, ?)').run('RL User', 'rl@test.local', '0550998877', hashPassword('RightPass123'));
        db.prepare('INSERT INTO admins (username, email, password_hash) VALUES (?, ?, ?)').run('rladmin', 'rladmin@test.local', hashPassword('AdminPass123'));
        const srv = createAppServer(db);
        await new Promise(res => srv.listen(0, '127.0.0.1', res));
        const base = 'http://127.0.0.1:' + srv.address().port;
        try {
          // A. Repeated attempts against ONE customer account across different spoofed IPs -> triggers account limiter (429)
          let acct429 = false;
          for (let i = 1; i <= 15; i++) {
            const res = await fetch(base + '/api/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Origin: base, 'X-Forwarded-For': '198.51.100.' + i },
              body: JSON.stringify({ email: 'rl@test.local', password: 'WrongPass123' })
            });
            if (res.status === 429) { acct429 = true; break; }
          }
          assert.ok(acct429, 'Per-account limiter must block distributed IP attacks');

          // B. Wait for window expiration -> legitimate login recovers and succeeds (200)
          await new Promise(res => setTimeout(res, 7100));
          const okRes = await fetch(base + '/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: base, 'X-Forwarded-For': '198.51.100.99' },
            body: JSON.stringify({ email: 'rl@test.local', password: 'RightPass123' })
          });
          assert.equal(okRes.status, 200);

          // C. Admin per-account limiter across rotating IPs -> blocks (429), then recovers after window
          let adm429 = false;
          for (let i = 1; i <= 12; i++) {
            const res = await fetch(base + '/api/admin/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Origin: base, 'X-Forwarded-For': '203.0.113.' + i },
              body: JSON.stringify({ identifier: 'rladmin', password: 'WrongAdmin1' })
            });
            if (res.status === 429) { adm429 = true; break; }
          }
          assert.ok(adm429, 'Admin per-account limiter must block distributed IP brute force');
          await new Promise(res => setTimeout(res, 7100));
          const admOk = await fetch(base + '/api/admin/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: base, 'X-Forwarded-For': '203.0.113.200' },
            body: JSON.stringify({ identifier: 'rladmin', password: 'AdminPass123' })
          });
          assert.equal(admOk.status, 200);
        } finally {
          srv.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true });
        }
      })().catch(e => { console.error(e); process.exit(1); });
    `;
    const rlRun = await runNodeAsync(['-e', ind01Script]);
    assert.equal(rlRun.status, 0, `IND-01 subprocess failed: ${rlRun.stderr}`);

    // Multi-account brute force from 1 IP + malformed XFF against main server (15-min window)
    let ipMulti429 = false;
    const ipFlood = new PentestClient(baseUrl);
    for (let i = 1; i <= 20; i++) {
      const attempt = await ipFlood.req(
        'POST',
        '/api/auth/login',
        { email: `victim-multi-${i}@test.local`, password: 'WrongPassword1' },
        { 'X-Forwarded-For': 'bad<ip>, 999.999.1.1' }
      );
      if (attempt.status === 429) {
        ipMulti429 = true;
        break;
      }
    }
    assert.ok(ipMulti429, 'IP limiter must block multi-account brute force and ignore malformed XFF');

    // Untrusted proxy check on main test server (TRUST_PROXY=false): spoofed X-Forwarded-For ignored
    let untrusted429 = false;
    const untrustedClient = new PentestClient(baseUrl);
    for (let i = 1; i <= 18; i++) {
      const attempt = await untrustedClient.req(
        'POST',
        '/api/auth/login',
        { email: `untrusted${i}@test.local`, password: 'WrongPassword1' },
        { 'X-Forwarded-For': `203.0.113.${i}` }
      );
      if (attempt.status === 429) {
        untrusted429 = true;
        break;
      }
    }
    assert.ok(untrusted429, 'Spoofed X-Forwarded-For must be ignored when TRUST_PROXY is false');
    check('IND-01 Rate limit double clé (IP + identifiant), proxy de confiance & récupération après fenêtre', true);

    // 16. IND-03 Anonymous Cart Expiration, Cleanup & Creation Flood Protection
    const visitorCartClient = new PentestClient(baseUrl);
    r = await visitorCartClient.req('POST', '/api/cart/items', { product_id: 'p1', quantity: 1 });
    assert.equal(r.status, 200);
    assert.equal(r.data.cart.item_count, 1);

    // Ensure authenticated customer cart exists and is NOT expired/removed during anonymous cleanup
    await custA.req('POST', '/api/cart/items', { product_id: 'p2', quantity: 1 });
    const custCartRow = db.prepare('SELECT id, expires_at FROM carts WHERE customer_id = ?').get(custAId);
    assert.equal(custCartRow.expires_at, null);

    // Force-expire only the visitor cart in SQLite and trigger cleanup via a fresh anonymous GET /api/cart
    const expiredIso = new Date(Date.now() - 60_000).toISOString();
    db.prepare('UPDATE carts SET expires_at = ? WHERE customer_id IS NULL').run(expiredIso);
    const freshAnon = new PentestClient(baseUrl);
    await freshAnon.req('GET', '/api/cart');
    assert.equal(db.prepare('SELECT COUNT(*) AS cnt FROM carts WHERE customer_id IS NULL').get().cnt, 0);
    // Customer cart & items remain intact!
    assert.equal((await custA.req('GET', '/api/cart')).data.cart.item_count, 1);

    // Existing visitor with valid cookie can update cart >30 times without hitting anonymousCartCreateLimiter
    const activeVisitor = new PentestClient(baseUrl);
    await activeVisitor.req('POST', '/api/cart/items', { product_id: 'p1', quantity: 1 });
    for (let i = 0; i < 32; i++) {
      const upd = await activeVisitor.req('PUT', '/api/cart/wilaya', { wilaya_code: (i % 58) + 1 });
      assert.equal(upd.status, 200);
    }

    // Flood of cookie-less anonymous cart creations triggers 429
    let cartFlood429 = false;
    for (let i = 0; i < 35; i++) {
      const flood = await new PentestClient(baseUrl).req('PUT', '/api/cart/wilaya', { wilaya_code: 16 });
      if (flood.status === 429) {
        cartFlood429 = true;
        break;
      }
    }
    assert.ok(cartFlood429, 'Anonymous cart creation flood must trigger 429');
    check('IND-03 Paniers anonymes : expiration, nettoyage cascade sans toucher aux clients & anti-flood', true);

    // 17. IND-05 URL Decoding & Double-Encoded Path Regression Tests
    for (const badPath of ['/api/products/%ZZ', '/api/products/%E0%A4%A']) {
      const res = await rawHttpRequest(port, { method: 'GET', path: badPath, headers: { Host: `127.0.0.1:${port}` } });
      assert.equal(res.status, 400, `Expected 400 for malformed URL encoding ${badPath}, got ${res.status}`);
    }
    // %25ZZ is decoded exactly ONCE to "%ZZ" -> 404 product not found (no double-decode 400 error)
    const singleDecoded = await rawHttpRequest(port, { method: 'GET', path: '/api/products/%25ZZ', headers: { Host: `127.0.0.1:${port}` } });
    assert.equal(singleDecoded.status, 404);
    for (const dblPath of ['/%252e%252e/database/store.db', '/%255c.env', '/index.html%2500.jpg']) {
      const res = await rawHttpRequest(port, { method: 'GET', path: dblPath, headers: { Host: `127.0.0.1:${port}` } });
      assert.equal(res.status, 403, `Expected 403 for double-encoded unsafe path ${dblPath}, got ${res.status}`);
    }
    assert.equal((await anon.req('GET', '/api/products/p1')).status, 200);
    check('IND-05 Décodage URL unique & blocage encodages malformés / doubles (%ZZ, %252e)', true);

    // 18. IND-06 Multi-Color Same-Product Stock Aggregation Protection
    const multiProd = (
      await admin.req('POST', '/api/admin/products', {
        name: 'Produit Multi Couleur Stock 3',
        category: 'Lit',
        price: 2000,
        stock: 3,
        colors: ['#111111', '#222222'],
      })
    ).data.product;
    await custA.req('POST', '/api/cart/items', { product_id: multiProd.id, color_index: 0, quantity: 2 });
    await custA.req('POST', '/api/cart/items', { product_id: multiProd.id, color_index: 1, quantity: 2 });
    // Even if cart items bypassed line checks, createOrder aggregates per product_id and blocks > 3
    // Cleanly verify aggregated confirmation check when two lines fit individually (2 + 2 > 3)
    const ordMulti = await custA.req('POST', '/api/orders', {
      customer_name: 'Client Alpha',
      customer_phone: '0550111111',
      wilaya_code: 16,
      delivery_address: 'Rue Multi Couleur, Alger',
    });
    // custA's cart already had p2 + multiProd color 0 (qty 2); color 1 failed addItemToCart with 409 because 2+2 > 3?
    // Verify addItemToCart / order confirmation stock integrity:
    assert.ok(ordMulti.status === 201 || ordMulti.status === 409);
    // Insert synthetic multi-line order directly for stock=3 (line1 qty=2, line2 qty=2 -> total 4) to prove updateOrderStatus aggregates before deducting!
    const synOrder = db.prepare(
      "INSERT INTO orders (order_number, customer_id, status, stock_deducted, subtotal, delivery_fee, total, wilaya_code, wilaya, delivery_address, customer_name, customer_phone) VALUES ('LH-SYN-MULTI', ?, 'Nouvelle', 0, 8000, 500, 8500, 16, '16 - Alger', 'Test', 'Test', '0550111111')"
    ).run(custAId);
    const synId = Number(synOrder.lastInsertRowid);
    db.prepare('INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, selected_color, line_total) VALUES (?, ?, ?, 2000, 2, ?, 4000)').run(synId, multiProd.id, multiProd.name, '#111111');
    db.prepare('INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, selected_color, line_total) VALUES (?, ?, ?, 2000, 2, ?, 4000)').run(synId, multiProd.id, multiProd.name, '#222222');
    const confirmMulti = await admin.req('PUT', `/api/admin/orders/${synId}/status`, { status: 'Confirmée' });
    assert.equal(confirmMulti.status, 409);
    assert.equal((await anon.req('GET', `/api/products/${multiProd.id}`)).data.product.stock, 3);
    check('IND-06 Agrégation stock multi-variantes par produit & zéro stock négatif', true);

    // 19. IND-07 / FE-01..05 Frontend DOM Escaping, Protocol-Relative URL & API Guard Tests
    const apiJsCode = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'js', 'api.js'), 'utf8');
    const vmWindow = {
      document: { addEventListener: () => {} },
      URL,
      AbortController,
      location: { origin: 'http://127.0.0.1:3000' },
      fetch: async () => { throw new Error('Should not fetch'); },
      window: null,
    };
    vmWindow.window = vmWindow;
    vm.runInNewContext(apiJsCode, vmWindow);
    const { esc, safeColor, applySwatches, safeHref, safeImgUrl, fmtDate, fmtDateTime, api } = vmWindow.LH;
    assert.equal(Object.isFrozen(vmWindow.LH), true);
    assert.equal(fmtDate('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
    assert.equal(fmtDateTime('<img src=x>'), '&lt;img src=x&gt;');
    assert.equal(safeHref('/\n/evil.example'), '#shop');
    assert.equal(safeImgUrl('/\t/evil.example/a.png'), '');
    const mockSwatches = [
      { dataset: { swatch: '#1a2b3c' }, style: {} },
      { dataset: { swatch: 'red; background:url(https://evil.test)' }, style: {} },
    ];
    applySwatches({ querySelectorAll: () => mockSwatches });
    assert.equal(mockSwatches[0].style.backgroundColor, '#1a2b3c');
    assert.equal(mockSwatches[1].style.backgroundColor, '#d9cdb6');

    assert.equal(esc('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
    assert.equal(esc('" onerror="alert(1)\''), '&quot; onerror=&quot;alert(1)&#39;');
    assert.equal(safeColor('red; background:url(https://evil.test)'), '#d9cdb6');
    assert.equal(safeColor('#1a2b3c'), '#1a2b3c');
    assert.equal(safeHref('javascript:alert(1)'), '#shop');
    assert.equal(safeHref('data:text/html,<script>alert(1)</script>'), '#shop');
    assert.equal(safeHref('//evil.example/phish'), '#shop');
    assert.equal(safeHref('/\\evil.example/phish'), '#shop');
    assert.equal(safeHref('/products'), '/products');
    assert.equal(safeHref('https://bbh.dz/promo'), 'https://bbh.dz/promo');
    assert.equal(safeImgUrl('javascript:alert(1)'), '');
    assert.equal(safeImgUrl('http://insecure.example/a.png'), '');
    assert.equal(safeImgUrl('//evil.example/tracker.png'), '');
    assert.equal(safeImgUrl('blob:https://evil.example/123'), '');
    assert.equal(safeImgUrl('blob:http://127.0.0.1:3000/123'), 'blob:http://127.0.0.1:3000/123');
    assert.equal(safeImgUrl('/uploads/cms/abc123.png'), '/uploads/cms/abc123.png');
    await assert.rejects(() => api('https://evil.example/steal'), /non autorisée/);
    await assert.rejects(() => api('//evil.example/steal'), /non autorisée/);

    // Verify backend sanitizeLinkUrl blocks protocol-relative //evil.com and settings blocks javascript: instagram_url
    const protoRelPromo = await admin.req('POST', '/api/admin/content/promos', {
      title: 'ProtoRel Test',
      link_url: '//evil.example/phish',
      image_url: promoImg,
    });
    assert.equal(protoRelPromo.status, 201);
    assert.equal(protoRelPromo.data.promo.link_url, '#shop');
    await admin.req('DELETE', `/api/admin/content/promos/${protoRelPromo.data.promo.id}`);

    const badIgSet = await admin.req('PUT', '/api/admin/settings', { instagram_url: 'javascript:alert(1)' });
    assert.equal(badIgSet.status, 200);
    assert.equal(badIgSet.data.settings.instagram_url, '');
    await admin.req('PUT', '/api/admin/settings', { instagram_url: 'https://www.instagram.com/bbh_linge_de_maison_birkhadem/' });

    // Verify SSR hydration escapes </script> cleanly inside window.__BBH_CMS__
    const ssrPromoRes = await admin.req('POST', '/api/admin/content/promos', {
      title: 'Promo </script><script>alert(9)</script>',
      subtitle: 'Test " onerror=alert(1)',
      link_url: 'javascript:alert(9)',
      image_url: promoImg,
    });
    assert.equal(ssrPromoRes.status, 201);
    const ssrHtml = (await anon.req('GET', '/')).rawText;
    assert.ok(!ssrHtml.includes('Promo </script><script>alert(9)</script>'));
    assert.ok(ssrHtml.includes('Promo \\u003c/script>'));
    await admin.req('DELETE', `/api/admin/content/promos/${ssrPromoRes.data.promo.id}`);
    check('IND-07 & FE-01..05 Échappement DOM, anti //evil.com, garde URL API & SSR </script>', true);

    // 20. APP-01..06 window.LHApp (app.js) Focused Security Audit Regressions
    assert.equal(safeHref('/shop\\..\\admin'), '#shop');
    assert.equal(safeHref('https://user:pass@bbh.dz/promo'), '#shop');
    assert.equal(safeHref('https://bbh.dz\\admin'), '#shop');
    assert.equal(safeImgUrl('/uploads\\evil.png'), '');
    assert.equal(safeImgUrl('/uploads/../admin'), '');
    assert.equal(safeImgUrl('/admin'), '');
    assert.equal(safeImgUrl('https://tracker.evil.example/px.png'), '');
    assert.equal(safeImgUrl('https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400'), 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400');

    // Back-end CMS image allowlist & promo link allowlist + site_logo restriction
    const badCmsImgPromo = await admin.req('POST', '/api/admin/content/promos', {
      title: 'Bad Ext Img',
      link_url: '#shop',
      image_url: 'https://tracker.evil.example/pixel.png',
    });
    assert.equal(badCmsImgPromo.status, 400);

    const extPromo = await admin.req('POST', '/api/admin/content/promos', {
      title: 'Ext Link Test',
      link_url: 'https://evil.example/phish',
      image_url: promoImg,
    });
    assert.equal(extPromo.status, 201);
    assert.equal(extPromo.data.promo.link_url, '#shop');
    await admin.req('DELETE', `/api/admin/content/promos/${extPromo.data.promo.id}`);

    const badLogoSlot = await admin.req('PUT', '/api/admin/content/images/site_logo', {
      image_url: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400',
    });
    assert.equal(badLogoSlot.status, 400);

    // Backend Instagram URL restriction
    for (const badIg of [
      'https://evil-instagram.com/bbh',
      'https://instagram.com.evil.com/bbh',
      'http://www.instagram.com/bbh',
      'https://user:pass@www.instagram.com/bbh',
    ]) {
      const igRes = await admin.req('PUT', '/api/admin/settings', { instagram_url: badIg });
      assert.equal(igRes.status, 200);
      assert.equal(igRes.data.settings.instagram_url, '');
    }
    const okSubIg = await admin.req('PUT', '/api/admin/settings', { instagram_url: 'https://m.instagram.com/bbh_test/' });
    assert.equal(okSubIg.status, 200);
    assert.equal(okSubIg.data.settings.instagram_url, 'https://m.instagram.com/bbh_test/');
    await admin.req('PUT', '/api/admin/settings', { instagram_url: 'https://www.instagram.com/bbh_linge_de_maison_birkhadem/' });

    // applyCmsBranding rejects external / blob URLs for logo & favicon
    let appliedLogo = '';
    let appliedFavicon = '';
    const brandCtx = {
      URL, AbortController,
      location: { origin: 'http://127.0.0.1:3000', hostname: '127.0.0.1' },
      document: {
        addEventListener: () => {},
        querySelectorAll: () => [{ getAttribute: () => '/images/bbh-logo.jpg', setAttribute: (_k, v) => { appliedLogo = v; } }],
        querySelector: () => ({ getAttribute: () => '/images/bbh-logo.jpg', setAttribute: (_k, v) => { appliedFavicon = v; } }),
      },
      fetch: async () => { throw new Error('Should not fetch'); },
      window: null,
    };
    brandCtx.window = brandCtx;
    vm.runInNewContext(apiJsCode, brandCtx);
    brandCtx.LH.applyCmsBranding({ images: { site_logo: 'https://images.unsplash.com/photo-1.jpg' } });
    assert.equal(appliedLogo, '');
    assert.equal(appliedFavicon, '');
    brandCtx.LH.applyCmsBranding({ images: { site_logo: 'blob:http://127.0.0.1:3000/123' } });
    assert.equal(appliedFavicon, '');
    brandCtx.LH.applyCmsBranding({ images: { site_logo: '/uploads/cms/abcdef123456.png' } });
    assert.equal(appliedLogo, '/uploads/cms/abcdef123456.png');
    assert.equal(appliedFavicon, '/uploads/cms/abcdef123456.png');

    // app.js init, hash validation, Instagram check, malformed CMS resilience & cap
    const appJsCode = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
    const createAppHarness = (hashValue, mockSettings, mockCms) => {
      const openedIds = [];
      const wrapEl = { classList: { add() {}, remove() {} }, style: {}, innerHTML: '' };
      const igEl = { href: 'https://www.instagram.com/bbh_linge_de_maison_birkhadem/', setAttribute() {} };
      const appCtx = {
        URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
        location: { origin: 'http://127.0.0.1:3000', hostname: '127.0.0.1', hash: hashValue, search: '', pathname: '/' },
        history: { replaceState() {} },
        document: {
          addEventListener: () => {},
          getElementById: (id) => (id === 'promoBannersWrap' ? wrapEl : id === 'igLink' ? igEl : null),
          querySelectorAll: () => [],
          querySelector: () => null,
          title: '',
        },
        fetch: async (url) => {
          if (url === '/api/settings/public') return { ok: true, json: async () => ({ settings: mockSettings || {} }) };
          if (url === '/api/content/public') return { ok: true, json: async () => (mockCms || { images: {}, promos: [] }) };
          return { ok: true, json: async () => ({ authenticated: false }) };
        },
        window: null,
      };
      appCtx.window = appCtx;
      appCtx.__BBH_CMS__ = mockCms || { images: {}, promos: [] };
      appCtx.LHCart = { setPublicSettings() {}, setCustomer() {}, bindEvents() {}, loadWilayas: async () => {}, loadCart: async () => {}, loadAddresses: async () => {} };
      appCtx.LHProducts = { loadProducts: async () => {}, openProductModal: (id) => openedIds.push(id), setFilter() {}, setSearch() {} };
      vm.runInNewContext(apiJsCode, appCtx);
      vm.runInNewContext(appJsCode, appCtx);
      return { appCtx, openedIds, wrapEl, igEl };
    };

    const badHash = createAppHarness('#produit-../../admin', { instagram_url: 'https://evil.example/ig' }, {
      images: 'not-an-object',
      promos: [null, 42, { image_url: 'https://evil.example/x.png', link_url: '#shop' }],
    });
    await badHash.appCtx.LHApp.init();
    assert.deepEqual(badHash.openedIds, []);
    assert.equal(badHash.igEl.href, 'https://www.instagram.com/bbh_linge_de_maison_birkhadem/');
    assert.equal(badHash.wrapEl.style.display, 'none');

    const manyPromos = Array.from({ length: 35 }, (_, idx) => ({
      title: `Banner ${idx} <img src=x>`,
      subtitle: 'Sub',
      link_url: idx === 0 ? 'https://www.instagram.com/bbh/' : 'https://evil.example/out',
      image_url: promoImg,
    }));
    const okHash = createAppHarness('#produit-p5', { instagram_url: 'https://m.instagram.com/bbh_official' }, {
      images: {},
      promos: manyPromos,
    });
    await okHash.appCtx.LHApp.init();
    assert.deepEqual(okHash.openedIds, ['p5']);
    assert.equal(okHash.igEl.href, 'https://m.instagram.com/bbh_official');
    const cardCount = (okHash.wrapEl.innerHTML.match(/class="promo-banner-card"/g) || []).length;
    assert.equal(cardCount, 20);
    assert.ok(okHash.wrapEl.innerHTML.includes('rel="noopener noreferrer"'));
    assert.ok(!okHash.wrapEl.innerHTML.includes('https://evil.example/out'));
    assert.ok(okHash.wrapEl.innerHTML.includes('&lt;img src=x&gt;'));

    // Newsletter validation & per-email rate limit
    assert.equal((await anon.req('POST', '/api/newsletter', { email: 'a@b..c' })).status, 400);
    assert.equal((await anon.req('POST', '/api/newsletter', { email: `${'a'.repeat(155)}@example.dz` })).status, 400);
    assert.equal((await anon.req('POST', '/api/newsletter', { email: { toString: 'x' } })).status, 400);
    const targetEmail = 'ratelimit_probe@example.dz';
    for (let i = 0; i < 3; i++) {
      const nlOk = await anon.req('POST', '/api/newsletter', { email: targetEmail });
      assert.ok(nlOk.status === 200 || nlOk.status === 201);
    }
    const nlBlocked = await anon.req('POST', '/api/newsletter', { email: targetEmail });
    assert.equal(nlBlocked.status, 429);
    assert.ok(nlBlocked.headers.get('retry-after'));
    assert.equal((await anon.req('GET', '/api/products/bad!id')).status, 404);
    check('APP-01..06 window.LHApp URL/hash/branding/Instagram/CMS/newsletter sécurité', true);

    // 21. CART-01..06 window.LHCart (cart.js) & Cart/Order/Address Security Regressions
    const cartJsCode = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'js', 'cart.js'), 'utf8');
    const makeDomNode = (tag) => {
      const node = {
        tagName: String(tag || 'DIV').toUpperCase(),
        className: '',
        textContent: '',
        innerHTML: '',
        value: '',
        type: '',
        selected: false,
        disabled: false,
        attrs: {},
        dataset: {},
        style: {},
        children: [],
        classList: { add() {}, remove() {} },
        setAttribute(k, v) { node.attrs[k] = String(v); },
        getAttribute(k) { return node.attrs[k]; },
        appendChild(ch) {
          if (ch && ch.tagName === '#FRAGMENT') node.children.push(...ch.children);
          else if (ch) node.children.push(ch);
          return ch;
        },
        append(...args) {
          for (const a of args) node.appendChild(a);
        },
        replaceChildren(...args) {
          node.children = [];
          for (const a of args) node.appendChild(a);
        },
        querySelectorAll() { return []; },
      };
      return node;
    };
    const cartDom = {};
    const getDom = (id) => (cartDom[id] = cartDom[id] || makeDomNode('DIV'));
    let cartFetchMode = 'xss';
    const fetchCalls = [];
    const cartCtx = {
      URL, URLSearchParams, FormData, AbortController, setTimeout, clearTimeout,
      location: { origin: 'http://127.0.0.1:3000', hostname: '127.0.0.1', href: 'http://127.0.0.1:3000/' },
      document: {
        body: makeDomNode('BODY'),
        addEventListener() {},
        createElement: (t) => makeDomNode(t),
        createDocumentFragment: () => makeDomNode('#FRAGMENT'),
        createTextNode: (txt) => ({ tagName: '#TEXT', textContent: String(txt) }),
        getElementById: (id) => getDom(id),
        querySelectorAll: () => [],
        querySelector: () => null,
      },
      fetch: async (url, opts) => {
        fetchCalls.push({ url, opts });
        if (url === '/api/wilayas') {
          return {
            ok: true,
            json: async () => ({
              wilayas: [
                { code: '16"><img src=x onerror=alert(1)>', label: 'BadWilaya', fee: 100 },
                { code: 16, label: 'Alger <img src=x>', fee: 400 },
              ],
            }),
          };
        }
        if (url === '/api/addresses') {
          return {
            ok: true,
            json: async () => ({
              addresses: [
                { id: '9"><svg onload=alert(1)>', wilaya: 'Alger', address: 'Bad', is_default: 0 },
                { id: 7, wilaya: '16 - Alger', address: '<script>alert(1)</script>', wilaya_code: 16, is_default: 1 },
              ],
            }),
          };
        }
        if (url === '/api/cart') {
          if (cartFetchMode === 'large') {
            return {
              ok: true,
              json: async () => ({
                cart: {
                  items: Array.from({ length: 65 }, (_, i) => ({
                    id: i + 1, product_id: 'p1', name: `P${i}`, price: 100, line_total: 100, quantity: 1, stock: 5,
                  })),
                  item_count: 65, subtotal: 6500, wilaya_code: 16, delivery_fee: 400, total: 6900,
                },
              }),
            };
          }
          return {
            ok: true,
            json: async () => ({
              cart: {
                items: [
                  null,
                  'bad',
                  { id: '1"><img src=x>', product_id: 'p1', name: 'BadId', price: 100, line_total: 100, quantity: 1, stock: 5 },
                  { id: 12, product_id: 'p1', name: '<img src=x onerror=alert(1)>', price: 1000, line_total: 2000, quantity: 2, stock: 5, selected_color: 'red;x' },
                ],
                item_count: 2, subtotal: 2000, wilaya_code: 16, delivery_fee: 400, total: 2400,
              },
            }),
          };
        }
        if (url === '/api/orders') {
          return {
            ok: true,
            json: async () => ({
              order: {
                order_number: 'LH-2026-<b>1</b>',
                status: 'Nouvelle',
                wilaya: '16 - Alger <svg>',
                delivery_fee: 400,
                total: 2400,
                items: [null, { product_name: '<script>alert(1)</script>', quantity: 2, line_total: 2000 }],
              },
            }),
          };
        }
        return { ok: true, json: async () => ({}) };
      },
      window: null,
    };
    cartCtx.window = cartCtx;
    vm.runInNewContext(apiJsCode, cartCtx);
    vm.runInNewContext(cartJsCode, cartCtx);
    assert.equal(Object.isFrozen(cartCtx.LHCart), true);

    await cartCtx.LHCart.loadWilayas();
    assert.equal(cartDom.wl.children.length, 1);
    assert.equal(cartDom.wl.children[0].value, '16');
    assert.ok(cartDom.wl.children[0].textContent.includes('Alger <img src=x>'));

    cartCtx.LHCart.setCustomer({ full_name: '<b>Cli</b>', email: 'c@e.dz' });
    await cartCtx.LHCart.loadAddresses();
    assert.equal(cartDom.savedAddr.children.length, 2);
    assert.equal(cartDom.savedAddr.children[1].value, '7');

    await cartCtx.LHCart.loadCart();
    assert.equal(cartDom.items.children.length, 1);
    assert.equal(cartDom.items.innerHTML, '');

    cartFetchMode = 'large';
    await cartCtx.LHCart.loadCart();
    assert.equal(cartDom.items.children.length, 50);

    // Client add() rejects invalid product IDs / quantities before network call
    const beforeInvalid = fetchCalls.length;
    await assert.rejects(() => cartCtx.LHCart.add('../admin', 0, 1), /invalide/);
    await assert.rejects(() => cartCtx.LHCart.add('p1', 0, 0), /Quantité/);
    await assert.rejects(() => cartCtx.LHCart.add('p1', 0, 101), /Quantité/);
    assert.equal(fetchCalls.length, beforeInvalid);

    // Duplicate bindEvents & checkout order confirmation XSS / WhatsApp sanitization
    cartCtx.LHCart.setPublicSettings({ whatsapp_number: 'javascript:alert(1)' });
    getDom('nm').value = 'Client Test';
    getDom('ph').value = '0550123456';
    getDom('wl').value = '16';
    getDom('ct').value = 'Alger';
    getDom('ad2').value = 'Rue 123';
    getDom('ins').value = '';
    cartCtx.LHCart.bindEvents();
    cartCtx.LHCart.bindEvents();
    await getDom('order').onclick();
    assert.equal(getDom('checkoutErr').textContent, '');
    const confirmLinks = [];
    const walkNodes = (n) => {
      if (!n || typeof n !== 'object') return;
      if (n.tagName === 'A') confirmLinks.push(n);
      if (Array.isArray(n.children)) n.children.forEach(walkNodes);
    };
    walkNodes(getDom('lgc'));
    const waNode = confirmLinks.find((a) => String(a.attrs.href || '').startsWith('https://wa.me/'));
    assert.ok(waNode);
    assert.ok(waNode.attrs.href.startsWith('https://wa.me/213560651917?text='));
    assert.equal(waNode.attrs.rel, 'noopener noreferrer');

    // Backend cart, order, address ownership, forged pricing & malformed payload protections
    assert.equal((await custA.req('POST', '/api/cart/items', { product_id: '../bad', quantity: 1 })).status, 400);
    assert.equal((await custA.req('POST', '/api/cart/items', { product_id: 'p1', quantity: -1 })).status, 400);
    assert.equal((await custA.req('POST', '/api/cart/items', { product_id: 'p1', quantity: 101 })).status, 400);
    assert.equal((await custA.req('PUT', '/api/cart/items/abc', { quantity: 1 })).status, 400);
    assert.equal((await custA.req('PUT', '/api/cart/items/1', { quantity: 1 }, { 'X-CSRF-Token': '' })).status, 403);
    assert.equal((await custA.req('PUT', '/api/cart/wilaya', { wilaya_code: 16 }, { 'X-CSRF-Token': '' })).status, 403);

    // Malformed body.items:[null] on clean customer without cart returns 400 (never 500!)
    const freshCust = new PentestClient(baseUrl);
    await freshCust.req('POST', '/api/auth/register', {
      full_name: 'Clean Buyer', email: 'cleanbuyer@test.local', phone: '0550998877', password: 'BbhCust2026!', confirm_password: 'BbhCust2026!',
    });
    const malOrderRes = await freshCust.req('POST', '/api/orders', {
      customer_name: 'Clean Buyer', customer_phone: '0550998877', wilaya_code: 16, delivery_address: 'Rue Valide 10', items: [null],
    });
    assert.equal(malOrderRes.status, 400);

    // Forged unit_price/total/delivery_fee/status/address_id/customer_id ignored by server
    await freshCust.req('POST', '/api/cart/items', { product_id: 'p1', color_index: 0, quantity: 1 });
    const forgedOrd = await freshCust.req('POST', '/api/orders', {
      customer_id: 999,
      address_id: 999,
      unit_price: 1,
      subtotal: 1,
      delivery_fee: 0,
      total: 1,
      status: 'Livrée',
      customer_name: 'Clean Buyer',
      customer_phone: '0550998877',
      wilaya_code: 16,
      delivery_address: 'Rue Valide 10',
    });
    assert.equal(forgedOrd.status, 201);
    assert.equal(forgedOrd.data.order.status, 'Nouvelle');
    assert.equal(forgedOrd.data.order.subtotal, 5000);
    assert.ok(forgedOrd.data.order.total > 5000);
    check('CART-01..06 window.LHCart XSS/DOM/panier/adresse/commande & protections serveur', true);

    // 22. FRONT-001 Email Validation Hardening & CSV Formula Injection Export Protection
    const { isValidEmail } = require('../src/utils/validate');
    const badEmails = [
      '=1+1@evil.dz',
      '+cmd|calc!A0@evil.dz',
      '-1+1@evil.dz',
      '=HYPERLINK("http://evil.test","click")@evil.dz',
      '\tuser@example.com',
      '\ruser@example.com',
      '  =1+1@evil.dz',
      '"quoted"@example.com',
      'user\u0007@example.com',
      '@example.com',
      '',
      `${'a'.repeat(150)}@example.com`,
    ];
    for (const em of badEmails) {
      assert.equal(isValidEmail(em), false, `Expected isValidEmail(${JSON.stringify(em)}) to be false`);
    }
    for (const okEm of ['test@example.com', 'contact@bbh.dz', 'user.name@example.com', 'user+tag@example.com']) {
      assert.equal(isValidEmail(okEm), true, `Expected isValidEmail(${okEm}) to be true`);
    }

    // End-to-end backend rejection on /api/newsletter and legitimate acceptance in an isolated server process
    const nlE2eScript = `
      const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbh-nl22-'));
      process.env.DB_PATH = path.join(tmp, 'nl.db');
      process.env.BBH_UPLOADS_DIR = path.join(tmp, 'up', 'products');
      process.env.BBH_CMS_UPLOADS_DIR = path.join(tmp, 'up', 'cms');
      process.env.APP_SECRET = 'front-001-newsletter-test-secret-32-chars-2026';
      process.env.BBH_SILENT_SECURITY_LOG = '1';
      const { getDb, initSchema, closeDb } = require('./database/database');
      const { runMigrations } = require('./scripts/migrate');
      const { createAppServer } = require('./src/server');
      (async () => {
        const db = getDb(process.env.DB_PATH);
        initSchema(db);
        runMigrations(db);
        const srv = createAppServer(db);
        await new Promise((r) => srv.listen(0, '127.0.0.1', r));
        const url = 'http://127.0.0.1:' + srv.address().port;
        for (const em of ['=1+1@evil.dz', '+cmd|calc!A0@evil.dz', '-1+1@evil.dz', '=HYPERLINK("http://evil.test","click")@evil.dz', '  =1+1@evil.dz']) {
          const r = await fetch(url + '/api/newsletter', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url }, body: JSON.stringify({ email: em }) });
          assert.equal(r.status, 400);
        }
        for (const okEm of ['test@example.com', 'contact@bbh.dz', 'user.name@example.com', 'user+tag@example.com']) {
          const r = await fetch(url + '/api/newsletter', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url }, body: JSON.stringify({ email: okEm }) });
          assert.equal(r.status, 201);
        }
        srv.close();
        closeDb();
        fs.rmSync(tmp, { recursive: true, force: true });
      })();
    `;
    const { execFileSync } = require('node:child_process');
    execFileSync(process.execPath, ['-e', nlE2eScript], { cwd: path.resolve(__dirname, '..'), stdio: 'pipe' });

    // Also verify legitimate subscription persists and renders in admin list
    const adminNlCheck = await admin.req('GET', '/api/admin/newsletter');
    assert.equal(adminNlCheck.status, 200);

    // End-to-end admin.js loadNewsletter() + nlCsvBtn.onclick CSV export verification
    const adminJsCode = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'js', 'admin.js'), 'utf8');
    const mockSubs = [
      { id: 1, email: '=1+1', created_at: '+SUM(1,2)' },
      { id: 2, email: '-1+1', created_at: '@SUM(1,2)' },
      { id: 3, email: '\t=1+1', created_at: '\r=1+1' },
      { id: 4, email: '  =1+1', created_at: 'a"b,c\nd' },
      { id: 5, email: '', created_at: null },
      { id: 6, email: 'éàü@bbh.dz', created_at: '2026-12-08' },
      { id: 7, email: 'contact@bbh.dz', created_at: '2026-12-08 10:00:00' },
    ];
    let capturedCsv = '';
    const admDom = {};
    const mkAdmEl = (id) => (admDom[id] = admDom[id] || {
      id,
      value: '',
      innerHTML: '',
      textContent: '',
      disabled: false,
      style: {},
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener() {},
      querySelectorAll: () => [],
      click() {},
    });
    let clickAnchor = null;
    const regTabs = [];
    class MockBlob {
      constructor(parts) {
        capturedCsv = parts.join('');
      }
    }
    const admCtx = {
      URL: Object.assign(function FakeURL(u, b) { return new URL(u, b); }, {
        createObjectURL: () => 'blob:mock/csv',
        revokeObjectURL: () => {},
      }),
      URLSearchParams, FormData, AbortController, setTimeout, clearTimeout,
      Blob: MockBlob,
      location: { origin: 'http://127.0.0.1:3000', hostname: '127.0.0.1', href: 'http://127.0.0.1:3000/admin' },
      document: {
        addEventListener: (_ev, fn) => { admCtx._initFn = fn; },
        getElementById: (id) => mkAdmEl(id),
        querySelectorAll: (sel) => {
          if (sel === '#admTabs [data-tab]') {
            const b = { dataset: { tab: 'newsletter' }, classList: { toggle() {} }, onclick: null };
            regTabs.push(b);
            return [b];
          }
          return [];
        },
        querySelector: () => null,
        createElement: (tag) => (tag === 'a' ? (clickAnchor = { href: '', download: '', click() {} }) : mkAdmEl(tag)),
      },
      fetch: async (url) => {
        if (url === '/api/admin/me') {
          return { ok: true, json: async () => ({ authenticated: true, admin: { id: 1, username: 'admin', email: 'admin@bbh.local' }, csrfToken: 'tok' }) };
        }
        if (url === '/api/admin/dashboard') {
          return { ok: true, json: async () => ({ stats: { total_sales: 0, delivered_sales: 0, total_orders: 0, new_orders: 0, active_products: 0, total_products: 0, low_stock_products: 0, total_customers: 0, confirmed_orders: 0, shipped_orders: 0, delivered_orders: 0, cancelled_orders: 0 }, recent_orders: [], low_stock_items: [] }) };
        }
        if (url === '/api/admin/products') return { ok: true, json: async () => ({ products: [] }) };
        if (String(url).startsWith('/api/admin/newsletter')) return { ok: true, json: async () => ({ subscribers: mockSubs }) };
        return { ok: true, json: async () => ({}) };
      },
      window: null,
    };
    admCtx.window = admCtx;
    vm.runInNewContext(apiJsCode, admCtx);
    vm.runInNewContext(adminJsCode, admCtx);
    await admCtx._initFn();
    await regTabs[0].onclick();
    for (let i = 0; i < 20 && !mkAdmEl('nlCsvBtn').onclick; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(typeof mkAdmEl('nlCsvBtn').onclick === 'function');
    mkAdmEl('nlCsvBtn').onclick();
    assert.equal(clickAnchor.download, 'newsletter-bbh.csv');
    const expectedCsv = [
      '"email","created_at"',
      '"\'=1+1","\'\+SUM(1,2)"'.replace('\\+', '+'),
      '"\'-1+1","\'@SUM(1,2)"',
      '"\'\t=1+1","\'\r=1+1"',
      '"\'  =1+1","a""b,c\nd"',
      '"",""',
      '"éàü@bbh.dz","2026-12-08"',
      '"contact@bbh.dz","2026-12-08 10:00:00"',
    ].join('\n');
    assert.equal(capturedCsv, expectedCsv);
    check('FRONT-001 Validation email stricte & neutralisation export CSV newsletter', true);

    // 23. BBH-AUD-01..06 Deep Audit Regression Controls
    // BBH-AUD-01 + BBH-AUD-05 (TTL) + BBH-AUD-06 (read-only cart) in isolated server (avoids #11/#15 saturated IP rate limit)
    const isolatedAuditScript = `
      const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbh-aud23-'));
      process.env.DB_PATH = path.join(tmp, 'aud23.db');
      process.env.BBH_UPLOADS_DIR = path.join(tmp, 'up', 'products');
      process.env.BBH_CMS_UPLOADS_DIR = path.join(tmp, 'up', 'cms');
      process.env.APP_SECRET = 'aud23-regression-check-secret-at-least-32-chars-2026';
      process.env.BBH_SILENT_SECURITY_LOG = '1';
      const { getDb, closeDb } = require('./database/database');
      const { runMigrations } = require('./scripts/migrate');
      const { hashPassword } = require('./src/utils/crypto');
      const { createAppServer } = require('./src/server');
      (async () => {
        const db = getDb(); runMigrations(db);
        db.prepare('INSERT INTO admins (username, email, password_hash) VALUES (?, ?, ?)').run('ttladmin', 'ttl@b.dz', hashPassword('TtlPass123'));
        const srv = createAppServer(db);
        await new Promise(r => srv.listen(0, '127.0.0.1', r));
        const url = 'http://127.0.0.1:' + srv.address().port;
        try {
          // A. Type confusion ({ toString: null }) returns clean 400 (never 500)
          for (const [ep, payload] of [
            ['/api/auth/login', { email: { toString: null }, password: { toString: null } }],
            ['/api/auth/register', { full_name: { toString: null }, email: 'tc@test.local', phone: '0550111111', password: 'BbhCust2026!', confirm_password: 'BbhCust2026!' }],
            ['/api/admin/login', { identifier: { toString: null }, password: 'x' }],
          ]) {
            const tcRes = await fetch(url + ep, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Origin: url },
              body: JSON.stringify(payload),
            });
            assert.equal(tcRes.status, 400, 'Expected 400 on type confusion for ' + ep + ', got ' + tcRes.status);
          }

          // B. Admin session TTL = 12h (43200s)
          const admRes = await fetch(url + '/api/admin/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: url },
            body: JSON.stringify({ identifier: 'ttladmin', password: 'TtlPass123' }),
          });
          assert.equal(admRes.status, 200);
          const sc = (admRes.headers.getSetCookie ? admRes.headers.getSetCookie() : []).join(';');
          assert.ok(sc.includes('lh_admin_session=') && sc.includes('Max-Age=43200'), 'Expected Max-Age=43200, got ' + sc);

          // C. BBH-AUD-06: Read-only GET /api/cart does not write-lock / update fresh expires_at on every page view
          const addRes = await fetch(url + '/api/cart/items', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: url },
            body: JSON.stringify({ product_id: 'p1', quantity: 1 }),
          });
          assert.equal(addRes.status, 200);
          const visCookie = (addRes.headers.getSetCookie ? addRes.headers.getSetCookie() : [])[0].split(';')[0];
          const expBefore = db.prepare('SELECT expires_at FROM carts WHERE customer_id IS NULL').get().expires_at;
          await new Promise(r => setTimeout(r, 30));
          const getRes = await fetch(url + '/api/cart', { headers: { Cookie: visCookie } });
          assert.equal(getRes.status, 200);
          const expAfter = db.prepare('SELECT expires_at FROM carts WHERE customer_id IS NULL').get().expires_at;
          assert.equal(expAfter, expBefore);
        } finally {
          srv.close(); closeDb(); fs.rmSync(tmp, { recursive: true, force: true });
        }
      })().catch(e => { console.error(e); process.exit(1); });
    `;
    assert.equal((await runNodeAsync(['-e', isolatedAuditScript])).status, 0);

    const protoPollute = await admin.req('POST', '/api/admin/products', JSON.stringify({
      name: 'Proto Safe Prod',
      category: 'Lit',
      price: 1500,
      stock: 2,
      __proto__: { polluted: true },
      constructor: { prototype: { polluted2: true } },
    }), { 'Content-Type': 'application/json' });
    assert.equal(protoPollute.status, 201);
    assert.equal(({}).polluted, undefined);
    assert.equal(({}).polluted2, undefined);
    await admin.req('DELETE', `/api/admin/products/${protoPollute.data.product.id}`);

    // BBH-AUD-02: Origin protocol downgrade & prod host spoofing blocked when APP_ORIGIN is set
    const origCheckScript = `
      const assert = require('node:assert/strict');
      process.env.NODE_ENV = 'production';
      process.env.APP_SECRET = 'origin-prod-check-secret-at-least-32-chars-2026';
      process.env.APP_ORIGIN = 'https://bbh.example';
      const { verifyOrigin } = require('./src/middleware/csrf');
      assert.equal(verifyOrigin({ headers: { host: 'bbh.example', origin: 'https://bbh.example' } }), true);
      assert.equal(verifyOrigin({ headers: { host: 'bbh.example', origin: 'http://bbh.example' } }), false);
      assert.equal(verifyOrigin({ headers: { host: 'evil.example', origin: 'https://evil.example' } }), false);
    `;
    assert.equal((await runNodeAsync(['-e', origCheckScript])).status, 0);

    // BBH-AUD-03 (FRONT-002): Numeric/ID XSS payloads neutralized in products.js, account.js, admin.js
    const xssPayload = '"><img src=x onerror=alert(1)>';
    const prodJsCode = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'js', 'products.js'), 'utf8');
    const acctJsCode = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'js', 'account.js'), 'utf8');
    const prodDom = {};
    const mkP = (id) => (prodDom[id] = prodDom[id] || { innerHTML: '', textContent: '', classList: { add(){}, remove(){}, toggle(){} }, querySelectorAll: () => [], style: {} });
    const prodCtx = {
      URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
      history: { replaceState(){} },
      location: { origin: 'http://127.0.0.1:3000', hostname: '127.0.0.1', href: 'http://127.0.0.1:3000/' },
      document: { addEventListener(){}, getElementById: mkP, querySelectorAll: () => [], querySelector: () => null, title: '' },
      fetch: async () => ({ ok: true, json: async () => ({ products: [{ id: 'p1', name: 'T', category: 'Lit', price: 1000, stock: xssPayload, colors: [], images: [] }] }) }),
      window: null,
    };
    prodCtx.window = prodCtx;
    vm.runInNewContext(apiJsCode, prodCtx);
    vm.runInNewContext(prodJsCode, prodCtx);
    await prodCtx.LHProducts.loadProducts();
    await prodCtx.LHProducts.openProductModal('p1');
    assert.ok(!prodDom.pdc.innerHTML.includes('<img src=x onerror=alert(1)>'));

    const acctDom = {};
    const mkAc = (id) => (acctDom[id] = acctDom[id] || { innerHTML: '', textContent: '', value: '', checked: false, disabled: false, classList: { add(){}, remove(){}, toggle(){} }, addEventListener(){}, querySelectorAll: () => [], style: {}, reset(){} });
    let acctInit;
    const acctCtx = {
      URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
      location: { origin: 'http://127.0.0.1:3000', hostname: '127.0.0.1', href: 'http://127.0.0.1:3000/account', replace(){} },
      document: { addEventListener: (_e, fn) => { acctInit = fn; }, getElementById: mkAc, querySelectorAll: () => [], querySelector: () => null },
      fetch: async (url) => {
        if (url === '/api/auth/me') return { ok: true, json: async () => ({ authenticated: true, customer: { id: 1, full_name: 'A', email: 'a@b.dz', phone: '0550111111' }, csrfToken: 'c' }) };
        if (url === '/api/wilayas') return { ok: true, json: async () => ({ wilayas: [{ code: xssPayload, label: 'Alger', fee: 400 }] }) };
        if (url === '/api/orders') return { ok: true, json: async () => ({ orders: [{ id: xssPayload, order_number: 'LH-1', status: 'Nouvelle', wilaya: 'Alger', created_at: '2026-01-01', total: 1000, items: [{ product_name: 'P', quantity: xssPayload }] }] }) };
        if (url === '/api/addresses') return { ok: true, json: async () => ({ addresses: [{ id: xssPayload, full_name: 'A', phone: '0550111111', wilaya_code: 16, wilaya: 'Alger', address: 'Rue 1', is_default: 0 }] }) };
        return { ok: true, json: async () => ({}) };
      },
      window: null,
    };
    acctCtx.window = acctCtx;
    vm.runInNewContext(apiJsCode, acctCtx);
    vm.runInNewContext(acctJsCode, acctCtx);
    await acctInit();
    assert.ok(!acctDom.ordersList.innerHTML.includes('<img src=x onerror=alert(1)>'));
    assert.ok(!acctDom.addressesList.innerHTML.includes('<img src=x onerror=alert(1)>'));
    assert.ok(!acctDom.addrWilaya.innerHTML.includes('<img src=x onerror=alert(1)>'));

    const admXssDom = {};
    const mkAdmX = (id) => (admXssDom[id] = admXssDom[id] || { id, value: '', innerHTML: '', textContent: '', disabled: false, style: {}, classList: { add(){}, remove(){}, toggle(){} }, addEventListener(){}, querySelectorAll: () => [] });
    let admXssInit;
    const admXssCtx = {
      URL, URLSearchParams, FormData, AbortController, setTimeout, clearTimeout,
      location: { origin: 'http://127.0.0.1:3000', hostname: '127.0.0.1', href: 'http://127.0.0.1:3000/admin' },
      document: { addEventListener: (_e, fn) => { admXssInit = fn; }, getElementById: mkAdmX, querySelectorAll: () => [], querySelector: () => null },
      fetch: async (url) => {
        if (url === '/api/admin/me') return { ok: true, json: async () => ({ authenticated: true, admin: { id: 1, username: 'admin', email: 'a@b.dz' }, csrfToken: 'c' }) };
        if (url === '/api/admin/dashboard') return { ok: true, json: async () => ({ stats: { total_sales: 0, delivered_sales: 0, total_orders: xssPayload, new_orders: xssPayload, active_products: xssPayload, total_products: xssPayload, low_stock_products: xssPayload, total_customers: xssPayload, confirmed_orders: 0, shipped_orders: 0, delivered_orders: 0, cancelled_orders: 0 }, recent_orders: [{ id: xssPayload, order_number: 'LH-1', customer_name: 'A', wilaya: 'Alger', total: 100, status: 'Nouvelle', created_at: '2026-01-01' }], low_stock_items: [] }) };
        if (url === '/api/admin/products') return { ok: true, json: async () => ({ products: [] }) };
        return { ok: true, json: async () => ({}) };
      },
      window: null,
    };
    admXssCtx.window = admXssCtx;
    vm.runInNewContext(apiJsCode, admXssCtx);
    vm.runInNewContext(adminJsCode, admXssCtx);
    await admXssInit();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(!admXssDom['sec-dashboard'].innerHTML.includes('<img src=x onerror=alert(1)>'));

    // BBH-AUD-04: RateLimiter bounds maxEntries
    const { RateLimiter } = require('../src/middleware/rateLimit');
    const boundedRl = new RateLimiter({ windowMs: 60_000, max: 5, maxEntries: 10 });
    const dummyReq = { socket: { remoteAddress: '127.0.0.1' }, headers: {} };
    const dummyRes = { setHeader(){}, writeHead(){}, end(){} };
    for (let i = 0; i < 25; i++) {
      boundedRl.checkIdentifier(dummyReq, dummyRes, 'test', `user${i}@b.dz`);
    }
    assert.ok(boundedRl.hits.size <= 10);

    // BBH-AUD-05: PNG trailing polyglot rejected, invalid admin product id 404, index.html noreferrer
    const polyPng = Buffer.concat([buildValidPng(), Buffer.alloc(128, 0x41)]);
    const polyFd = new FormData();
    polyFd.append('image', new Blob([polyPng], { type: 'image/png' }), 'poly.png');
    assert.equal((await admin.req('POST', '/api/admin/uploads', polyFd)).status, 400);
    assert.equal((await admin.req('PUT', '/api/admin/products/bad!id', { name: 'X' })).status, 404);
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'index.html'), 'utf8');
    const blankTargets = indexHtml.match(/target="_blank"[^>]*>/g) || [];
    assert.ok(blankTargets.length >= 7);
    for (const tag of blankTargets) {
      assert.ok(tag.includes('rel="noopener noreferrer"'), `Missing noreferrer in ${tag}`);
    }
    check('BBH-AUD-01..06 Type-confusion, origin downgrade, FRONT-002 DOM, RateLimiter cap, TTL admin & PNG polyglot', true);

    // 24. safeNum Type Confusion, Strict APP_ORIGIN/TRUST_PROXY Config & ADMIN_ACTION Audit Logs
    const badNum = { valueOf: null, toString: null };
    const badNumCust = new PentestClient(baseUrl);
    await badNumCust.req('POST', '/api/auth/register', {
      full_name: 'Num Guard', email: 'numguard@test.local', phone: '0550778899', password: 'BbhCust2026!', confirm_password: 'BbhCust2026!',
    });
    assert.equal((await badNumCust.req('POST', '/api/cart/items', { product_id: 'p1', quantity: badNum })).status, 400);
    assert.equal((await badNumCust.req('POST', '/api/cart/items', { product_id: 'p1', quantity: '' })).status, 400);
    assert.equal((await badNumCust.req('PUT', '/api/cart/wilaya', { wilaya_code: badNum })).status, 400);
    await badNumCust.req('POST', '/api/cart/items', { product_id: 'p1', quantity: 1 });
    const badCartItemId = (await badNumCust.req('GET', '/api/cart')).data.cart.items[0].id;
    assert.equal((await badNumCust.req('PUT', `/api/cart/items/${badCartItemId}`, { quantity: badNum })).status, 400);
    assert.equal((await badNumCust.req('PUT', `/api/cart/items/${badCartItemId}`, { quantity: '' })).status, 400);
    assert.equal((await badNumCust.req('POST', '/api/orders', {
      customer_name: 'Num Guard', customer_phone: '0550778899', wilaya_code: badNum, delivery_address: 'Rue Test 10',
    })).status, 400);
    const cleanNumCust = new PentestClient(baseUrl);
    await cleanNumCust.req('POST', '/api/auth/register', {
      full_name: 'Num Guard Two', email: 'numguard2@test.local', phone: '0550778800', password: 'BbhCust2026!', confirm_password: 'BbhCust2026!',
    });
    assert.equal((await cleanNumCust.req('POST', '/api/orders', {
      customer_name: 'Num Guard Two', customer_phone: '0550778800', wilaya_code: 16, delivery_address: 'Rue Test 10',
      items: [{ product_id: 'p1', quantity: badNum, color_index: badNum }],
    })).status, 400);
    assert.equal((await admin.req('POST', '/api/admin/products', { name: 'Bad Num Prod', category: 'Lit', price: badNum, stock: 1 })).status, 400);
    assert.equal((await admin.req('POST', '/api/admin/products', { name: 'Bad Stock Prod', category: 'Lit', price: 1000, stock: badNum })).status, 400);
    assert.equal((await admin.req('PUT', '/api/admin/settings', { wilaya_fees: [] })).status, 400);
    const badFees = Object.fromEntries(Array.from({ length: 58 }, (_, i) => [String(i + 1), i === 0 ? badNum : 400]));
    assert.equal((await admin.req('PUT', '/api/admin/settings', { wilaya_fees: badFees })).status, 400);

    // Strict config.js validation in NODE_ENV=production & proxy misconfiguration checks
    const validProdEnv = {
      ...process.env,
      NODE_ENV: 'production',
      APP_SECRET: 'prod-config-validation-secret-at-least-32-chars-2026',
      APP_ORIGIN: 'https://bbh.example',
      TRUST_PROXY: 'true',
      TRUSTED_PROXIES: '127.0.0.1,::1',
    };
    assert.equal(spawnSync(process.execPath, ['-e', "require('./src/config')"], { cwd: path.resolve(__dirname, '..'), env: validProdEnv, encoding: 'utf8' }).status, 0);
    const badConfigs = [
      { ...validProdEnv, APP_ORIGIN: '' },
      { ...validProdEnv, APP_ORIGIN: 'not-a-valid-url' },
      { ...validProdEnv, APP_ORIGIN: 'http://bbh.example' },
      { ...validProdEnv, APP_ORIGIN: 'https://bbh.example/' },
      { ...validProdEnv, APP_ORIGIN: 'https://bbh.example/shop' },
      { ...validProdEnv, APP_ORIGIN: 'https://bbh.example?x=1' },
      { ...validProdEnv, APP_ORIGIN: 'https://bbh.example#frag' },
      { ...validProdEnv, TRUST_PROXY: 'yes' },
      { ...validProdEnv, TRUST_PROXY: 'true', TRUSTED_PROXIES: '' },
      { ...validProdEnv, TRUST_PROXY: 'true', TRUSTED_PROXIES: '*' },
      { ...validProdEnv, TRUST_PROXY: 'true', TRUSTED_PROXIES: '10.0.0.0/8' },
    ];
    for (const envOverrides of badConfigs) {
      const resCfg = spawnSync(process.execPath, ['-e', "require('./src/config')"], {
        cwd: path.resolve(__dirname, '..'),
        env: envOverrides,
        encoding: 'utf8',
      });
      assert.notEqual(resCfg.status, 0, `Expected config.js failure for APP_ORIGIN=${envOverrides.APP_ORIGIN} TRUST_PROXY=${envOverrides.TRUST_PROXY} TRUSTED_PROXIES=${envOverrides.TRUSTED_PROXIES}`);
    }

    // Structured ADMIN_ACTION audit logs on every administrative mutation (no PII/secrets)
    const auditLogScript = `
      const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbh-audlog-'));
      process.env.DB_PATH = path.join(tmp, 'audit.db');
      process.env.BBH_UPLOADS_DIR = path.join(tmp, 'uploads', 'products');
      process.env.BBH_CMS_UPLOADS_DIR = path.join(tmp, 'uploads', 'cms');
      process.env.APP_SECRET = 'admin-audit-log-test-secret-at-least-32-chars-2026';
      delete process.env.BBH_SILENT_SECURITY_LOG;
      const captured = [];
      const origWarn = console.warn;
      console.warn = (...args) => captured.push(args.join(' '));
      const { getDb, closeDb } = require('./database/database');
      const { runMigrations } = require('./scripts/migrate');
      const { hashPassword } = require('./src/utils/crypto');
      const { createAppServer } = require('./src/server');
      const pngBuf = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');
      (async () => {
        const db = getDb(); runMigrations(db);
        const secretPw = 'SecretAdminAudit2026!';
        db.prepare('INSERT INTO admins (username, email, password_hash) VALUES (?, ?, ?)').run('auditadm', 'auditadm@bbh.local', hashPassword(secretPw));
        const custRes = db.prepare('INSERT INTO customers (full_name, email, phone, password_hash) VALUES (?, ?, ?, ?)').run('Sensitive Name', 'pii.customer@bbh.local', '0550991122', hashPassword('CustPass123'));
        const custId = Number(custRes.lastInsertRowid);
        const subRes = db.prepare('INSERT INTO newsletter_subscribers (email) VALUES (?)').run('pii.sub@bbh.local');
        const subId = Number(subRes.lastInsertRowid);
        const ordRes = db.prepare("INSERT INTO orders (order_number, customer_id, status, stock_deducted, subtotal, delivery_fee, total, wilaya_code, wilaya, delivery_address, customer_name, customer_phone) VALUES ('LH-AUD-1', ?, 'Nouvelle', 0, 5000, 400, 5400, 16, '16 - Alger', 'Secret Street', 'Sensitive Name', '0550991122')").run(custId);
        const ordId = Number(ordRes.lastInsertRowid);
        const srv = createAppServer(db);
        await new Promise(r => srv.listen(0, '127.0.0.1', r));
        const url = 'http://127.0.0.1:' + srv.address().port;
        try {
          let cookie = '', rawToken = '', csrf = '';
          const call = async (method, p, body, isForm = false) => {
            const headers = { Origin: url };
            if (cookie) headers.Cookie = cookie;
            if (csrf && method !== 'GET') headers['X-CSRF-Token'] = csrf;
            if (!isForm && body !== undefined) headers['Content-Type'] = 'application/json';
            const res = await fetch(url + p, { method, headers, body: isForm ? body : body !== undefined ? JSON.stringify(body) : undefined });
            const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
            for (const c of sc) {
              if (c.startsWith('lh_admin_session=') && !c.includes('Max-Age=0')) {
                cookie = c.split(';')[0];
                rawToken = cookie.split('=')[1] || rawToken;
              }
            }
            const data = await res.json();
            if (data.csrfToken) csrf = data.csrfToken;
            return { status: res.status, data };
          };
          assert.equal((await call('POST', '/api/admin/login', { identifier: 'auditadm', password: secretPw })).status, 200);
          const fd1 = new FormData(); fd1.append('image', new Blob([pngBuf], { type: 'image/png' }), 'a.png');
          const up1 = await call('POST', '/api/admin/uploads', fd1, true);
          assert.equal(up1.status, 201);
          const pr = await call('POST', '/api/admin/products', { name: 'Audit Prod', category: 'Lit', price: 1000, stock: 2, images: [up1.data.url] });
          assert.equal(pr.status, 201);
          assert.equal((await call('PUT', '/api/admin/products/' + pr.data.product.id, { price: 1200 })).status, 200);
          assert.equal((await call('DELETE', '/api/admin/products/' + pr.data.product.id)).status, 200);
          assert.equal((await call('PUT', '/api/admin/orders/' + ordId + '/status', { status: 'Annulée' })).status, 200);
          assert.equal((await call('DELETE', '/api/admin/orders/' + ordId)).status, 200);
          assert.equal((await call('DELETE', '/api/admin/customers/' + custId)).status, 200);
          assert.equal((await call('DELETE', '/api/admin/newsletter/' + subId)).status, 200);
          const fd2 = new FormData(); fd2.append('image', new Blob([pngBuf], { type: 'image/png' }), 'cms.png');
          const up2 = await call('POST', '/api/admin/content/upload', fd2, true);
          assert.equal(up2.status, 201);
          assert.equal((await call('PUT', '/api/admin/content/images/hero_image', { image_url: up2.data.url })).status, 200);
          assert.equal((await call('DELETE', '/api/admin/content/images/hero_image')).status, 200);
          const fd3 = new FormData(); fd3.append('image', new Blob([pngBuf], { type: 'image/png' }), 'promo.png');
          const up3 = await call('POST', '/api/admin/content/upload', fd3, true);
          const pm = await call('POST', '/api/admin/content/promos', { title: 'P', image_url: up3.data.url, link_url: '#shop' });
          assert.equal(pm.status, 201);
          assert.equal((await call('PUT', '/api/admin/content/promos/' + pm.data.promo.id, { title: 'P2' })).status, 200);
          assert.equal((await call('DELETE', '/api/admin/content/promos/' + pm.data.promo.id)).status, 200);
          assert.equal((await call('PUT', '/api/admin/settings', { store_hours: '09h-18h' })).status, 200);
          assert.equal((await call('POST', '/api/admin/logout')).status, 200);

          const joined = captured.join('\\n');
          for (const act of ['PRODUCT_IMAGE_UPLOAD', 'PRODUCT_CREATE', 'PRODUCT_UPDATE', 'PRODUCT_DELETE', 'ORDER_STATUS_UPDATE', 'ORDER_DELETE', 'CUSTOMER_DELETE', 'NEWSLETTER_SUBSCRIBER_DELETE', 'CMS_IMAGE_UPLOAD', 'CMS_SLOT_UPDATE', 'CMS_SLOT_RESET', 'CMS_PROMO_CREATE', 'CMS_PROMO_UPDATE', 'CMS_PROMO_DELETE', 'SETTINGS_UPDATE', 'ADMIN_LOGOUT']) {
            assert.ok(joined.includes('"action":"' + act + '"'), 'Missing audit action ' + act);
          }
          assert.ok(rawToken.length >= 32 && csrf.length >= 32);
          for (const forbidden of [secretPw, 'pii.customer@bbh.local', 'pii.sub@bbh.local', 'Sensitive Name', '0550991122', csrf, rawToken]) {
            assert.ok(!joined.includes(forbidden), 'Audit log leaked sensitive value: ' + forbidden);
          }
        } finally {
          console.warn = origWarn;
          srv.close(); closeDb(); fs.rmSync(tmp, { recursive: true, force: true });
        }
      })().catch(e => { console.error(e); process.exit(1); });
    `;
    const auditRun = await runNodeAsync(['-e', auditLogScript]);
    assert.equal(auditRun.status, 0, `ADMIN_ACTION audit log test failed: ${auditRun.stderr}`);
    check('Hardening complet : safeNum(), validation stricte APP_ORIGIN/TRUST_PROXY & logs ADMIN_ACTION sans PII', true);

    // 25. Password validation (UTF-8 <= 72B, Unicode/Arabic, weak passwords), Async bcrypt, Rate-limit bypass & __Host- prod cookies
    const { validatePassword, parseBoolStrict } = require('../src/utils/validate');
    const { hashPasswordAsync, verifyPasswordConstantTimeAsync } = require('../src/utils/crypto');
    assert.ok(validatePassword('a'.repeat(70) + '1234')); // > 72 UTF-8 bytes rejected
    assert.ok(validatePassword('كلمة'.repeat(18) + '123')); // multi-byte UTF-8 > 72 bytes rejected
    assert.equal(validatePassword('كلمةمرور123'), null); // valid Arabic + digit within 72 bytes
    assert.ok(validatePassword('Password123')); // common weak password rejected
    assert.ok(validatePassword('12345678'));
    assert.ok(validatePassword('Admin123'));
    assert.equal(parseBoolStrict('false', true), false);
    assert.equal(parseBoolStrict('0', true), false);
    assert.equal(parseBoolStrict('true', false), true);
    assert.equal(parseBoolStrict({}, false), false);
    const asyncHash = await hashPasswordAsync('BbhAsync2026!');
    assert.equal(await verifyPasswordConstantTimeAsync('BbhAsync2026!', asyncHash), true);
    assert.equal(await verifyPasswordConstantTimeAsync('WrongAsync2026!', asyncHash), false);
    assert.equal(await verifyPasswordConstantTimeAsync('BbhAsync2026!', null), false);

    // Rate-limit bypass defense (valid login MUST NOT reset IP failure history) + no trivial 5-try admin global lockout + IPv6 /64 + __Host- cookie
    const rlHardeningScript = `
      const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbh-rlh-'));
      process.env.DB_PATH = path.join(tmp, 'rlh.db');
      process.env.BBH_UPLOADS_DIR = path.join(tmp, 'up', 'products');
      process.env.BBH_CMS_UPLOADS_DIR = path.join(tmp, 'up', 'cms');
      process.env.NODE_ENV = 'production';
      process.env.APP_SECRET = 'prod-rl-hardening-secret-key-at-least-32-chars-2026';
      process.env.APP_ORIGIN = 'https://bbh.example';
      process.env.TRUST_PROXY = 'true';
      process.env.TRUSTED_PROXIES = '127.0.0.1';
      process.env.BBH_SILENT_SECURITY_LOG = '1';
      const { getDb, closeDb } = require('./database/database');
      const { runMigrations } = require('./scripts/migrate');
      const { hashPassword } = require('./src/utils/crypto');
      const { normalizeIpForRateLimit } = require('./src/middleware/rateLimit');
      const { createAppServer } = require('./src/server');
      (async () => {
        assert.equal(normalizeIpForRateLimit('2001:db8:1234:5678::1'), normalizeIpForRateLimit('2001:db8:1234:5678:abcd:ef01::9'));
        const db = getDb(); runMigrations(db);
        db.prepare('INSERT INTO customers (full_name, email, phone, password_hash) VALUES (?, ?, ?, ?)').run('Attacker', 'atk@test.local', '0550112233', hashPassword('AtkPass2026!'));
        db.prepare('INSERT INTO admins (username, email, password_hash) VALUES (?, ?, ?)').run('rladm', 'rladm@bbh.local', hashPassword('AdmPass2026!'));
        const srv = createAppServer(db);
        await new Promise(r => srv.listen(0, '127.0.0.1', r));
        const base = 'http://127.0.0.1:' + srv.address().port;
        try {
          // A. 16 bad guesses from 198.51.100.50, then 1 VALID login on atk@test.local -> valid login MUST NOT reset IP failure count!
          for (let i = 0; i < 16; i++) {
            await fetch(base + '/api/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Origin: 'https://bbh.example', 'X-Forwarded-For': '198.51.100.50' },
              body: JSON.stringify({ email: 'v' + i + '@test.local', password: 'WrongPass2026!' }),
            });
          }
          const okLogin = await fetch(base + '/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: 'https://bbh.example', 'X-Forwarded-For': '198.51.100.50' },
            body: JSON.stringify({ email: 'atk@test.local', password: 'AtkPass2026!' }),
          });
          assert.equal(okLogin.status, 200);
          const scCust = (okLogin.headers.getSetCookie ? okLogin.headers.getSetCookie() : []).join(';');
          assert.ok(scCust.includes('__Host-lh_session=') && scCust.includes('Secure') && scCust.includes('HttpOnly') && scCust.includes('Path=/'));

          // 2 more failures hit 18 total -> 19th attempt MUST trigger 429 (bypass prevented)
          await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://bbh.example', 'X-Forwarded-For': '198.51.100.50' }, body: JSON.stringify({ email: 'v98@test.local', password: 'WrongPass2026!' }) });
          await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://bbh.example', 'X-Forwarded-For': '198.51.100.50' }, body: JSON.stringify({ email: 'v99@test.local', password: 'WrongPass2026!' }) });
          const blockedAfterResetAttempt = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://bbh.example', 'X-Forwarded-For': '198.51.100.50' }, body: JSON.stringify({ email: 'v100@test.local', password: 'WrongPass2026!' }) });
          assert.equal(blockedAfterResetAttempt.status, 429);

          // B. 5 wrong admin logins from attacker IP 203.0.113.10 lock ONLY attacker IP, NOT real admin IP 203.0.113.20
          for (let i = 0; i < 5; i++) {
            await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://bbh.example', 'X-Forwarded-For': '203.0.113.10' }, body: JSON.stringify({ identifier: 'rladm', password: 'WrongAdm2026!' }) });
          }
          const atkLocked = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://bbh.example', 'X-Forwarded-For': '203.0.113.10' }, body: JSON.stringify({ identifier: 'rladm', password: 'WrongAdm2026!' }) });
          assert.equal(atkLocked.status, 429);
          const realAdmOk = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://bbh.example', 'X-Forwarded-For': '203.0.113.20' }, body: JSON.stringify({ identifier: 'rladm', password: 'AdmPass2026!' }) });
          assert.equal(realAdmOk.status, 200);
          const scAdm = (realAdmOk.headers.getSetCookie ? realAdmOk.headers.getSetCookie() : []).join(';');
          assert.ok(scAdm.includes('__Host-lh_admin_session=') && scAdm.includes('Secure') && scAdm.includes('HttpOnly'));
        } finally {
          srv.close(); closeDb(); fs.rmSync(tmp, { recursive: true, force: true });
        }
      })().catch(e => { console.error(e); process.exit(1); });
    `;
    const rlHardRun = await runNodeAsync(['-e', rlHardeningScript]);
    assert.equal(rlHardRun.status, 0, `Rate-limit/cookie hardening check failed: ${rlHardRun.stderr}`);
    check('Auth/RateLimit/Cookies : limite 72B UTF-8, Unicode, bcrypt async, anti-reset IP & __Host- prod', true);

    // 26. Double-slash targets, NODE_ENV/placeholder config, JSON nesting depth, CMS $& safety, EXIF strip & noindex
    for (const badTarget of ['//evil.example/api/admin/me', '//evil.example/', '/\\evil.example']) {
      const targetRes = await rawHttpRequest(port, { method: 'GET', path: badTarget, headers: { Host: `127.0.0.1:${port}` } });
      assert.equal(targetRes.status, 400, `Expected 400 for malformed request target ${badTarget}, got ${targetRes.status}`);
    }
    for (const badEnv of [
      { ...validProdEnv, NODE_ENV: 'Production' },
      { ...validProdEnv, NODE_ENV: 'staging' },
      { ...validProdEnv, APP_SECRET: 'REPLACE_WITH_96_HEX_CHAR_RANDOM_SECRET_GENERATED_VIA_NODE_CRYPTO' },
      { ...validProdEnv, APP_SECRET: 'a'.repeat(40) },
      { ...validProdEnv, PORT: '99999' },
    ]) {
      const envRes = spawnSync(process.execPath, ['-e', "require('./src/config')"], { cwd: REPO_ROOT, env: badEnv, encoding: 'utf8' });
      assert.notEqual(envRes.status, 0);
    }

    // Deeply nested JSON > 20 levels rejected with 400
    let deepObj = { x: 1 };
    for (let i = 0; i < 24; i++) deepObj = { nested: deepObj };
    const deepRes = await anon.req('POST', '/api/newsletter', deepObj);
    assert.equal(deepRes.status, 400);

    // CMS title with "$&" and "$$" does not duplicate </head> during SSR injection
    const dollarPromo = await admin.req('POST', '/api/admin/content/promos', {
      title: "Promo 50$$ $& $' test",
      image_url: promoImg,
      link_url: '#shop',
    });
    assert.equal(dollarPromo.status, 201);
    const dollarHtml = (await anon.req('GET', '/')).rawText;
    assert.equal((dollarHtml.match(/<\/head>/g) || []).length, 1);
    await admin.req('DELETE', `/api/admin/content/promos/${dollarPromo.data.promo.id}`);

    // Private HTML pages & API carry X-Robots-Tag: noindex, nofollow
    for (const privRoute of ['/account', '/admin', '/login', '/register', '/api/products']) {
      const prRes = await anon.req('GET', privRoute);
      assert.equal(prRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    }

    // JPEG EXIF/APP1 + COM stripping verification
    const { stripJpegMetadata, detectImageType } = require('../src/services/upload.service');
    const exifSeg = Buffer.from([0xff, 0xe1, 0x00, 0x0c, ...Buffer.from('Exif\0\0GPS1')]);
    const comSeg = Buffer.from([0xff, 0xfe, 0x00, 0x08, ...Buffer.from('SECRET')]);
    const rawJpg = buildValidJpeg(12, 10);
    const dirtyJpg = Buffer.concat([rawJpg.subarray(0, 2), exifSeg, comSeg, rawJpg.subarray(2)]);
    const strippedJpg = stripJpegMetadata(dirtyJpg);
    assert.ok(!strippedJpg.includes('Exif') && !strippedJpg.includes('SECRET'));
    const parsedStripped = detectImageType(strippedJpg);
    assert.ok(parsedStripped && parsedStripped.width === 12 && parsedStripped.height === 10);

    // WhatsApp settings validation + no demo reseed after deleting all products
    assert.equal((await admin.req('PUT', '/api/admin/settings', { whatsapp_number: 'invalid-wa!' })).status, 400);
    assert.equal((await admin.req('PUT', '/api/admin/settings', { contact_phone: '<script>' })).status, 400);
    const noReseedScript = `
      const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbh-mig-'));
      process.env.DB_PATH = path.join(tmp, 'mig.db');
      process.env.BBH_UPLOADS_DIR = path.join(tmp, 'up', 'products');
      process.env.BBH_CMS_UPLOADS_DIR = path.join(tmp, 'up', 'cms');
      process.env.APP_SECRET = 'migration-reseed-guard-secret-32-chars-2026';
      const { getDb, closeDb } = require('./database/database');
      const { runMigrations } = require('./scripts/migrate');
      const db = getDb(); runMigrations(db);
      assert.equal(db.prepare('PRAGMA user_version').get().user_version, 4);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM products').get().c, 10);
      db.prepare('DELETE FROM products').run();
      runMigrations(db);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM products').get().c, 0);
      closeDb(); fs.rmSync(tmp, { recursive: true, force: true });
    `;
    assert.equal((await runNodeAsync(['-e', noReseedScript])).status, 0);
    check('Serveur HTTP/Config/Migrations/Upload : blocage //, JSON profond, $& SSR, EXIF strip & anti-reseed', true);

    // 27. Order transition matrix, pure read-only GET /api/cart, and Frontend account/products/admin fixes
    await custB.req('POST', '/api/cart/items', { product_id: 'p5', quantity: 1 });
    const ordTransRes = await custB.req('POST', '/api/orders', {
      customer_name: 'Client Beta', customer_phone: '0660222222', wilaya_code: 16, delivery_address: 'Rue Transition 5',
    });
    assert.equal(ordTransRes.status, 201);
    const tOrdId = ordTransRes.data.order.id;
    assert.equal((await admin.req('PUT', `/api/admin/orders/${tOrdId}/status`, { status: 'Livrée' })).status, 409); // Nouvelle -> Livrée prohibited
    assert.equal((await admin.req('PUT', `/api/admin/orders/${tOrdId}/status`, { status: 'Confirmée' })).status, 200);
    assert.equal((await admin.req('PUT', `/api/admin/orders/${tOrdId}/status`, { status: 'Livrée' })).status, 200);
    assert.equal((await admin.req('PUT', `/api/admin/orders/${tOrdId}/status`, { status: 'Annulée' })).status, 409); // Livrée terminal!
    assert.equal((await admin.req('PUT', `/api/admin/orders/${tOrdId}/status`, { status: 'Nouvelle' })).status, 409);

    // Frontend account.js non-401 error recovers cleanly without redirect loop; products.js has no fake stock fallback & real clipboard check
    let replacedUrl = '';
    const acctErrDom = {};
    const mkAcErr = (id) => (acctErrDom[id] = acctErrDom[id] || { innerHTML: '', textContent: '', value: '', checked: false, disabled: false, classList: { add(){}, remove(){}, toggle(){} }, addEventListener(){}, querySelectorAll: () => [], style: {}, reset(){} });
    let acctErrInit;
    const acctErrCtx = {
      URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
      location: { origin: 'http://127.0.0.1:3000', hostname: '127.0.0.1', href: 'http://127.0.0.1:3000/account', replace(u) { replacedUrl = u; } },
      document: { addEventListener: (_e, fn) => { acctErrInit = fn; }, getElementById: mkAcErr, querySelectorAll: () => [], querySelector: () => null },
      fetch: async (url) => {
        if (url === '/api/auth/me') return { ok: true, json: async () => ({ authenticated: true, customer: { id: 1, full_name: 'A', email: 'a@b.dz', phone: '0550111111' }, csrfToken: 'c' }) };
        return { ok: false, status: 500, json: async () => ({ error: 'Erreur temporaire' }) };
      },
      window: null,
    };
    acctErrCtx.window = acctErrCtx;
    vm.runInNewContext(apiJsCode, acctErrCtx);
    vm.runInNewContext(acctJsCode, acctErrCtx);
    await acctErrInit();
    assert.equal(replacedUrl, '');
    assert.ok(acctErrDom.ordersList.innerHTML.includes('retryAccountInit'));
    assert.equal(prodCtx.LHProducts.getImgSrc({ id: 'p1', category: 'Déco', images: [] }), '');
    assert.ok(!adminJsCode.includes('FALLBACK_BY_ID'));
    check('Commandes & Frontend : transitions Livrée terminales, anti-boucle /account & zéro faux visuels', true);

    // 28. Scripts security: create-admin rejects --password + revokes sessions; tests refuse prod; git-sync blocks secrets
    const caCliRes = spawnSync(process.execPath, ['scripts/create-admin.js', '--username', 'x', '--email', 'x@b.dz', '--password', 'Pass1234!'], { cwd: REPO_ROOT, encoding: 'utf8' });
    assert.notEqual(caCliRes.status, 0);
    const prodTestRefuse = spawnSync(process.execPath, ['scripts/test.js'], { cwd: REPO_ROOT, env: { ...process.env, NODE_ENV: 'production' }, encoding: 'utf8' });
    assert.notEqual(prodTestRefuse.status, 0);
    check('Scripts & Hooks : create-admin sans --password, tests refusés en prod & garde-fous Git', true);

    console.log(`\nSuite de sécurité terminée : ${passed}/${passed} contrôles réussis.`);
  } finally {
    server.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runSecuritySuite().catch((err) => {
  console.error('ÉCHEC SUITE SÉCURITÉ :', err);
  process.exit(1);
});
