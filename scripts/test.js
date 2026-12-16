const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
if (process.env.NODE_ENV === 'production') {
  console.error('Refus de lancer scripts/test.js en NODE_ENV=production.');
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'linens-test-'));
const dbFile = path.join(tmpDir, 'test.db');
process.env.DB_PATH = dbFile;
process.env.BBH_UPLOADS_DIR = path.join(tmpDir, 'uploads', 'products');
process.env.BBH_CMS_UPLOADS_DIR = path.join(tmpDir, 'uploads', 'cms');
process.env.APP_SECRET = 'functional-test-secret-key-at-least-32-chars-2026';

const realDbDir = path.resolve(REPO_ROOT, 'database');
if (path.resolve(process.env.DB_PATH).startsWith(realDbDir + path.sep)) {
  console.error('Refus d’exécuter les tests sur le dossier database/ de production.');
  process.exit(1);
}

const { openSqlite } = require('../database/database');
const { runMigrations } = require('./migrate');
const { hashPassword } = require('../src/utils/crypto');
const { createAppServer } = require('../src/server');

class TestClient {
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

  _storeSetCookies(headers) {
    const rawList = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
    for (const line of rawList) {
      const [pair] = line.split(';');
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (val === '' || /Max-Age=0/i.test(line)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
  }

  async req(method, urlPath, body = null, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    const cookieStr = this._cookieHeader();
    if (cookieStr) headers.Cookie = cookieStr;
    if (this.csrfToken && method !== 'GET' && !headers['X-CSRF-Token'] && !extraHeaders._skipCsrf) {
      headers['X-CSRF-Token'] = this.csrfToken;
    }
    delete headers._skipCsrf;

    let finalBody = body;
    if (body && !(body instanceof FormData) && !Buffer.isBuffer(body) && typeof body !== 'string') {
      headers['Content-Type'] = 'application/json';
      finalBody = JSON.stringify(body);
    }

    const res = await fetch(this.baseUrl + urlPath, {
      method,
      headers,
      body: finalBody,
      redirect: 'manual',
    });
    this._storeSetCookies(res.headers);

    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : await res.text();
    if (data && typeof data === 'object' && data.csrfToken) {
      this.csrfToken = data.csrfToken;
    }
    return { status: res.status, headers: res.headers, data };
  }
}

async function runTests() {
  const db = openSqlite(dbFile);
  runMigrations(db);

  // Seed test admin directly in test DB
  const adminHash = hashPassword('AdminPass123');
  db.prepare('INSERT INTO admins (username, email, password_hash) VALUES (?, ?, ?)').run(
    'admin',
    'admin@linenshome.dz',
    adminHash
  );

  const server = createAppServer(db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  let passed = 0;
  const check = (name, fnResult) => {
    passed += 1;
    console.log(`  [OK] ${passed}. ${name}`);
    return fnResult;
  };

  try {
    const visitor = new TestClient(baseUrl);
    const custA = new TestClient(baseUrl);
    const custB = new TestClient(baseUrl);
    const admin = new TestClient(baseUrl);

    // 1. Pages load
    for (const p of ['/', '/login', '/register', '/account', '/admin']) {
      const r = await visitor.req('GET', p);
      assert.equal(r.status, 200, `Page ${p} should return 200`);
      assert.ok(r.data.includes('BBH LINGE DE MAISON'));
    }
    check('Pages HTML (/ /login /register /account /admin) se chargent', true);

    // 2. Products load from SQLite (p1..p10 preserved)
    let r = await visitor.req('GET', '/api/products');
    assert.equal(r.status, 200);
    assert.equal(r.data.products.length, 10);
    assert.equal(r.data.products[0].id, 'p1');
    assert.equal(r.data.products[0].price, 5000);
    assert.equal(r.data.products.find((p) => p.id === 'p8').stock, 0);
    check('Catalogue initial p1..p10 chargé depuis SQLite', true);

    // 3. Search & category filtering
    r = await visitor.req('GET', '/api/products?category=Bain');
    assert.equal(r.data.products.length, 2);
    r = await visitor.req('GET', '/api/products?search=Emoa');
    assert.equal(r.data.products.length, 2);
    r = await visitor.req('GET', '/api/products?new=1');
    assert.equal(r.data.products.length, 3);
    check('Recherche et filtrage par catégorie / nouveautés', true);

    // 4. Wilayas (58) & fees preserved
    r = await visitor.req('GET', '/api/wilayas');
    assert.equal(r.data.wilayas.length, 58);
    assert.equal(r.data.wilayas.find((w) => w.code === 16).fee, 400);
    assert.equal(r.data.wilayas.find((w) => w.code === 1).fee, 900);
    check('58 wilayas et tarifs de livraison exacts', true);

    // 5. Visitor cart without account + stock limits + out of stock rejection
    r = await visitor.req('POST', '/api/cart/items', { product_id: 'p8', quantity: 1 });
    assert.equal(r.status, 409); // p8 has 0 stock
    r = await visitor.req('POST', '/api/cart/items', { product_id: 'p9', quantity: 99 });
    assert.equal(r.status, 409); // p9 has 5 stock
    r = await visitor.req('POST', '/api/cart/items', { product_id: 'p1', color_index: 1, quantity: 2 });
    assert.equal(r.status, 200);
    assert.equal(r.data.cart.subtotal, 10000);
    assert.equal(r.data.cart.delivery_fee, 400);
    assert.equal(r.data.cart.total, 10400);
    check('Panier visiteur persistant + contrôle stock & rupture', true);

    // 6. Cart persists across simulated refresh (cookie) + wilaya update
    await visitor.req('PUT', '/api/cart/wilaya', { wilaya_code: 31 }); // Oran = 700 DA
    r = await visitor.req('GET', '/api/cart');
    assert.equal(r.data.cart.wilaya_code, 31);
    assert.equal(r.data.cart.delivery_fee, 700);
    assert.equal(r.data.cart.total, 10700);
    check('Panier conservé après rafraîchissement et changement de wilaya', true);

    // 7. Unauthenticated order MUST be rejected by backend
    r = await visitor.req('POST', '/api/orders', {
      customer_name: 'Visiteur',
      customer_phone: '0550123456',
      wilaya_code: 16,
      delivery_address: 'Rue Test Alger',
    });
    assert.equal(r.status, 401);
    check('Commande sans authentification rejetée par le backend (401)', true);

    // 8. Registration validation + password hashing + cart merge on register
    r = await custA.req('POST', '/api/auth/register', {
      full_name: 'Amira Benali',
      email: 'amira@example.dz',
      phone: '0550112233',
      password: 'BbhCust2026!',
      confirm_password: 'BbhCust2026!',
    });
    assert.equal(r.status, 201);
    assert.ok(r.data.customer.id);
    const dbCustA = db.prepare('SELECT password_hash FROM customers WHERE email = ?').get('amira@example.dz');
    assert.ok(dbCustA.password_hash.startsWith('$2'));
    assert.notEqual(dbCustA.password_hash, 'BbhCust2026!');
    check('Inscription client + hachage bcrypt vérifié en base', true);

    // Duplicate email rejected
    r = await custB.req('POST', '/api/auth/register', {
      full_name: 'Dup',
      email: 'amira@example.dz',
      phone: '0550998877',
      password: 'BbhCust2026!',
      confirm_password: 'BbhCust2026!',
    });
    assert.equal(r.status, 409);
    check('Doublon e-mail rejeté (409)', true);

    // Register Customer B + login cart preservation test
    const visitor2 = new TestClient(baseUrl);
    await visitor2.req('POST', '/api/cart/items', { product_id: 'p5', quantity: 2 });
    await visitor2.req('PUT', '/api/cart/wilaya', { wilaya_code: 9 }); // Blida = 500 DA
    // Simulate visitor logging in as Amira (custA's credentials) using visitor2's cookie jar!
    r = await visitor2.req('POST', '/api/auth/login', {
      email: 'amira@example.dz',
      password: 'BbhCust2026!',
    });
    assert.equal(r.status, 200);
    r = await visitor2.req('GET', '/api/cart');
    assert.equal(r.data.cart.items.length, 1);
    assert.equal(r.data.cart.items[0].product_id, 'p5');
    assert.equal(r.data.cart.wilaya_code, 9);
    assert.equal(r.data.cart.subtotal, 3600);
    assert.equal(r.data.cart.delivery_fee, 500);
    assert.equal(r.data.cart.total, 4100);
    check('Connexion client + conservation et fusion du panier visiteur', true);

    // 9. CSRF protection check on authenticated request
    r = await visitor2.req('PUT', '/api/account', {
      full_name: 'Hack',
      email: 'amira@example.dz',
      phone: '0550112233',
    }, { _skipCsrf: true });
    assert.equal(r.status, 403);
    check('Protection CSRF active sur les requêtes authentifiées', true);

    // 10. Order creation (server ignores tampered prices/fees/customer_id)
    r = await visitor2.req('POST', '/api/orders', {
      customer_id: 9999,
      subtotal: 1,
      delivery_fee: 0,
      total: 1,
      customer_name: 'Amira Benali',
      customer_phone: '0550112233',
      wilaya_code: 9,
      city: 'Blida',
      delivery_address: 'Cité 100 logements, Blida',
    });
    assert.equal(r.status, 201);
    const order1 = r.data.order;
    assert.equal(order1.customer_id, db.prepare('SELECT id FROM customers WHERE email = ?').get('amira@example.dz').id);
    assert.equal(order1.subtotal, 3600);
    assert.equal(order1.delivery_fee, 500);
    assert.equal(order1.total, 4100);
    assert.equal(order1.status, 'Nouvelle');
    check('Création de commande en SQLite avec calcul serveur sécurisé', true);

    // Duplicate order submit fails because cart is now empty
    r = await visitor2.req('POST', '/api/orders', {
      customer_name: 'Amira Benali',
      customer_phone: '0550112233',
      wilaya_code: 9,
      delivery_address: 'Cité 100 logements, Blida',
    });
    assert.equal(r.status, 400);
    check('Soumission en double empêchée (panier vidé atomiquement)', true);

    // 11. Customer B cannot view Customer A's order (IDOR protection)
    await custB.req('POST', '/api/auth/register', {
      full_name: 'Karim Zidi',
      email: 'karim@example.dz',
      phone: '0661223344',
      password: 'BbhCust2026!',
      confirm_password: 'BbhCust2026!',
    });
    r = await custB.req('GET', `/api/orders/${order1.id}`);
    assert.equal(r.status, 404);
    check('Protection IDOR : un client ne peut pas lire les commandes d’un autre client', true);

    // 12. Customer account: profile, password, addresses
    r = await visitor2.req('PUT', '/api/account', {
      full_name: 'Amira Benali-Kaci',
      email: 'amira@example.dz',
      phone: '0550112234',
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.customer.full_name, 'Amira Benali-Kaci');

    r = await visitor2.req('POST', '/api/addresses', {
      full_name: 'Amira Benali',
      phone: '0550112234',
      wilaya_code: 16,
      city: 'Zeralda',
      address: 'Rue des Frères 12',
      is_default: true,
    });
    assert.equal(r.status, 201);
    const addrId = r.data.address.id;
    r = await custB.req('DELETE', `/api/addresses/${addrId}`);
    assert.equal(r.status, 404); // IDOR protection on addresses
    r = await visitor2.req('PUT', '/api/account/password', {
      current_password: 'BbhCust2026!',
      new_password: 'NewBbhPassword456!',
      confirm_password: 'NewBbhPassword456!',
    });
    assert.equal(r.status, 200);
    check('Compte client : profil, adresse, mot de passe et anti-IDOR adresses', true);

    // 13. Newsletter subscription
    r = await visitor.req('POST', '/api/newsletter', { email: 'news@example.dz' });
    assert.equal(r.status, 201);
    check('Inscription newsletter persistée en SQLite', true);

    // 14. Customer CANNOT access Admin APIs
    r = await visitor2.req('GET', '/api/admin/dashboard');
    assert.equal(r.status, 401);
    r = await custB.req('GET', '/api/admin/customers');
    assert.equal(r.status, 401);
    check('Clients bloqués sur les APIs administrateur (401)', true);

    // 15. Admin login, dashboard stats, product CRUD, image upload validation
    r = await admin.req('POST', '/api/admin/login', {
      identifier: 'admin',
      password: 'AdminPass123',
    });
    assert.equal(r.status, 200);

    r = await admin.req('GET', '/api/admin/dashboard');
    assert.equal(r.status, 200);
    assert.equal(r.data.stats.total_products, 10);
    assert.equal(r.data.stats.total_customers, 2);
    assert.equal(r.data.stats.total_subscribers, 1);
    assert.equal(r.data.stats.total_orders, 1);
    assert.equal(r.data.stats.total_sales, 4100);
    check('Connexion admin et statistiques réelles du tableau de bord', true);

    r = await admin.req('GET', '/api/admin/newsletter?search=news@');
    assert.equal(r.status, 200);
    assert.equal(r.data.subscribers.length, 1);
    const subId = r.data.subscribers[0].id;
    r = await admin.req('DELETE', `/api/admin/newsletter/${subId}`);
    assert.equal(r.status, 200);
    r = await admin.req('GET', '/api/admin/newsletter');
    assert.equal(r.data.subscribers.length, 0);

    // Reject invalid file upload (e.g., fake PNG containing HTML/script)
    const badForm = new FormData();
    badForm.append('image', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'evil.png');
    r = await admin.req('POST', '/api/admin/uploads', badForm);
    assert.equal(r.status, 400);

    // Accept valid real 1x1 PNG (IHDR + IDAT + IEND)
    const validPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
      'base64'
    );
    const goodForm = new FormData();
    goodForm.append('image', new Blob([validPng], { type: 'image/png' }), '../../hack.png');
    r = await admin.req('POST', '/api/admin/uploads', goodForm);
    assert.equal(r.status, 201);
    assert.ok(/^\/uploads\/products\/[a-f0-9]+\.png$/.test(r.data.url));
    const uploadedUrl = r.data.url;
    check('Upload image : rejet faux fichiers et sauvegarde sécurisée PNG', true);

    // Create, edit, and delete product + verify storefront reflects changes
    r = await admin.req('POST', '/api/admin/products', {
      name: 'Drap Test SQLite',
      description: 'Description complète',
      category: 'Lit',
      price: 3200,
      stock: 7,
      colors: ['#ffffff'],
      images: [uploadedUrl],
      is_new: true,
    });
    assert.equal(r.status, 201);
    const createdProdId = r.data.product.id;

    r = await visitor.req('GET', `/api/products/${createdProdId}`);
    assert.equal(r.status, 200);
    assert.equal(r.data.product.img, uploadedUrl);

    r = await admin.req('PUT', `/api/admin/products/${createdProdId}`, { price: 3400, stock: 5 });
    assert.equal(r.status, 200);
    assert.equal(r.data.product.price, 3400);

    r = await admin.req('DELETE', `/api/admin/products/${createdProdId}`);
    assert.equal(r.status, 200);
    r = await visitor.req('GET', `/api/products/${createdProdId}`);
    assert.equal(r.status, 404);
    check('CRUD produit admin + répercussion immédiate sur la boutique', true);

    // 16. Order lifecycle & stock deduction / no double deduction / terminal Livrée & cancellation restore
    const stockBefore = (await visitor.req('GET', '/api/products/p5')).data.product.stock; // 40
    await admin.req('PUT', `/api/admin/orders/${order1.id}/status`, { status: 'Confirmée' });
    const stockAfterConfirm = (await visitor.req('GET', '/api/products/p5')).data.product.stock;
    assert.equal(stockAfterConfirm, stockBefore - 2);

    // Move Confirmée -> Expédiée -> Livrée: stock must NOT be deducted twice!
    await admin.req('PUT', `/api/admin/orders/${order1.id}/status`, { status: 'Expédiée' });
    await admin.req('PUT', `/api/admin/orders/${order1.id}/status`, { status: 'Livrée' });
    const stockAfterShipped = (await visitor.req('GET', '/api/products/p5')).data.product.stock;
    assert.equal(stockAfterShipped, stockBefore - 2);

    // Delivered order (Livrée) is terminal: cannot cancel or revert & never restores stock
    const cancelDelivered = await admin.req('PUT', `/api/admin/orders/${order1.id}/status`, { status: 'Annulée' });
    assert.equal(cancelDelivered.status, 409);
    assert.equal((await visitor.req('GET', '/api/products/p5')).data.product.stock, stockBefore - 2);

    // Cancel a non-delivered confirmed order -> stock restored!
    await visitor2.req('POST', '/api/cart/items', { product_id: 'p5', quantity: 2 });
    const ord2Res = await visitor2.req('POST', '/api/orders', {
      customer_name: 'Amira Benali',
      customer_phone: '0550112234',
      wilaya_code: 16,
      delivery_address: 'Rue Test Annulation 12',
    });
    assert.equal(ord2Res.status, 201);
    const order2 = ord2Res.data.order;
    await admin.req('PUT', `/api/admin/orders/${order2.id}/status`, { status: 'Confirmée' });
    assert.equal((await visitor.req('GET', '/api/products/p5')).data.product.stock, stockBefore - 4);
    await admin.req('PUT', `/api/admin/orders/${order2.id}/status`, { status: 'Annulée' });
    assert.equal((await visitor.req('GET', '/api/products/p5')).data.product.stock, stockBefore - 2);
    check('Gestion stock commandes : déduction unique, Livrée terminale et restauration si annulée', true);

    // 17. Admin customers management (never leaks password_hash)
    r = await admin.req('GET', '/api/admin/customers?search=amira');
    assert.equal(r.status, 200);
    assert.equal(r.data.customers.length, 1);
    assert.equal(r.data.customers[0].password_hash, undefined);
    assert.equal(r.data.customers[0].order_count, 2);
    r = await admin.req('GET', `/api/admin/customers/${r.data.customers[0].id}`);
    assert.equal(r.status, 200);
    assert.equal(r.data.orders.length, 2);
    assert.equal(r.data.addresses.length, 1);
    const custAId = r.data.customer.id;
    check('Gestion clients admin (recherche, profil, commandes, aucun hash exposé)', true);

    // 17a. Client & order protection, cancellation, reopening, and safe deletion (no orphans)
    // Client with associated order CANNOT be deleted
    r = await admin.req('DELETE', `/api/admin/customers/${custAId}`);
    assert.equal(r.status, 409);

    // Non-cancelled order CANNOT be deleted directly (reopen order2 Annulée -> Confirmée re-deducts stock)
    r = await admin.req('PUT', `/api/admin/orders/${order2.id}/status`, { status: 'Confirmée' });
    assert.equal(r.status, 200);
    assert.equal((await visitor.req('GET', '/api/products/p5')).data.product.stock, stockBefore - 4);
    r = await admin.req('DELETE', `/api/admin/orders/${order2.id}`);
    assert.equal(r.status, 409);

    // Cancel order2 restores stock, then cancelled order CAN be deleted cleanly (cascade order_items)
    r = await admin.req('PUT', `/api/admin/orders/${order2.id}/status`, { status: 'Annulée' });
    assert.equal(r.status, 200);
    assert.equal((await visitor.req('GET', '/api/products/p5')).data.product.stock, stockBefore - 2);
    r = await admin.req('DELETE', `/api/admin/orders/${order2.id}`);
    assert.equal(r.status, 200);
    assert.equal((await admin.req('GET', `/api/admin/orders/${order2.id}`)).status, 404);
    assert.equal(db.prepare('SELECT COUNT(*) AS cnt FROM order_items WHERE order_id = ?').get(order2.id).cnt, 0);

    // Client without orders CAN be deleted cleanly (including sessions, no orphans)
    const allCusts = (await admin.req('GET', '/api/admin/customers')).data.customers;
    const custNoOrders = allCusts.find((c) => c.id !== custAId && c.order_count === 0);
    assert.ok(custNoOrders);
    r = await admin.req('DELETE', `/api/admin/customers/${custNoOrders.id}`);
    assert.equal(r.status, 200);
    assert.equal((await admin.req('GET', `/api/admin/customers/${custNoOrders.id}`)).status, 404);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS cnt FROM sessions WHERE user_type = 'customer' AND user_id = ?").get(custNoOrders.id).cnt,
      0
    );
    check('Suppression sécurisée clients & commandes (protection historique + aucun orphelin)', true);

    // 17b. CMS content management security, validation, upload, replacement, promos & reset
    r = await visitor2.req('GET', '/api/admin/content');
    assert.equal(r.status, 401);
    r = await visitor.req('PUT', '/api/admin/content/images/hero_image', { image_url: 'https://evil.com/x.png' });
    assert.equal(r.status, 401);

    const cmsBadForm = new FormData();
    cmsBadForm.append('image', new Blob(['not-an-image'], { type: 'image/png' }), 'bad.png');
    r = await admin.req('POST', '/api/admin/content/upload', cmsBadForm);
    assert.equal(r.status, 400);

    const cmsGoodForm = new FormData();
    cmsGoodForm.append('image', new Blob([validPng], { type: 'image/png' }), 'hero-custom.png');
    r = await admin.req('POST', '/api/admin/content/upload', cmsGoodForm);
    assert.equal(r.status, 201);
    assert.ok(/^\/uploads\/cms\/[a-f0-9]+\.png$/.test(r.data.url));
    const cmsHeroUrl = r.data.url;

    // Reject Base64 data URIs in DB
    r = await admin.req('PUT', '/api/admin/content/images/hero_image', { image_url: 'data:image/png;base64,AAAA' });
    assert.equal(r.status, 400);

    // Save hero image -> public content & SSR HTML immediately reflect new URL
    r = await admin.req('PUT', '/api/admin/content/images/hero_image', { image_url: cmsHeroUrl });
    assert.equal(r.status, 200);
    r = await visitor.req('GET', '/api/content/public');
    assert.equal(r.status, 200);
    assert.equal(r.data.images.hero_image, cmsHeroUrl);
    r = await visitor.req('GET', '/');
    assert.ok(r.data.includes(cmsHeroUrl));

    // Create, update & delete promotional banner
    const promoForm = new FormData();
    promoForm.append('image', new Blob([validPng], { type: 'image/png' }), 'promo.png');
    const promoUpload = await admin.req('POST', '/api/admin/content/upload', promoForm);
    assert.equal(promoUpload.status, 201);
    r = await admin.req('POST', '/api/admin/content/promos', {
      title: 'Promo Test',
      subtitle: 'Offre test',
      link_url: '#shop',
      image_url: promoUpload.data.url,
      is_active: true,
    });
    assert.equal(r.status, 201);
    const createdPromoId = r.data.promo.id;
    r = await visitor.req('GET', '/api/content/public');
    assert.equal(r.data.promos.length, 1);
    r = await admin.req('DELETE', `/api/admin/content/promos/${createdPromoId}`);
    assert.equal(r.status, 200);
    r = await admin.req('DELETE', '/api/admin/content/images/hero_image');
    assert.equal(r.status, 200);
    r = await visitor.req('GET', '/api/content/public');
    assert.equal(r.data.promos.length, 0);
    assert.notEqual(r.data.images.hero_image, cmsHeroUrl);
    check('CMS Gestion du contenu : sécurité, upload, aperçu/remplacement, promos & persistance', true);

    // 18. SQL injection attempt handled safely
    r = await visitor.req('GET', `/api/products?search=${encodeURIComponent("' OR 1=1 --")}`);
    assert.equal(r.status, 200);
    assert.equal(r.data.products.length, 0);
    check('Requête paramétrée protégée contre l’injection SQL', true);

    // 19. Customer logout destroys session
    r = await visitor2.req('POST', '/api/auth/logout');
    assert.equal(r.status, 200);
    r = await visitor2.req('GET', '/api/orders');
    assert.equal(r.status, 401);
    check('Déconnexion client détruit la session serveur', true);

    console.log(`\nTous les tests ont réussi (${passed}/${passed}).`);
  } finally {
    server.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('ÉCHEC DU TEST :', err);
  process.exit(1);
});
