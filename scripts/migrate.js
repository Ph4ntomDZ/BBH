const { getDb, initSchema, closeDb } = require('../database/database');
const { DEFAULT_WILAYAS } = require('../src/utils/wilayas');

const INITIAL_PRODUCTS = [
  {
    id: 'p1',
    name: 'Plaids & couvre-canapés Emoa 180x140cm',
    description: 'Plaid et couvre-canapé élégant Emoa 180×140 cm, texture douce et finitions soignées pour sublimer votre salon.',
    category: 'Déco',
    price: 5000,
    stock: 12,
    colors: ['#3b2a22', '#b59a7a'],
    images: [],
    is_new: 1,
  },
  {
    id: 'p2',
    name: 'Coussins & jetés Emoa Léopard 65x35cm',
    description: 'Coussin décoratif Emoa motif léopard 65×35 cm avec toucher velouté, idéal pour apporter une note chaleureuse.',
    category: 'Déco',
    price: 2200,
    stock: 20,
    colors: ['#a9772f', '#e8dcc4'],
    images: [],
    is_new: 1,
  },
  {
    id: 'p3',
    name: 'Coussins & jetés Eloa Fourrure 50x50cm',
    description: 'Coussin Eloa en fausse fourrure ultra-douce 50×50 cm, confort moelleux et allure raffinée.',
    category: 'Déco',
    price: 2200,
    stock: 15,
    colors: ['#7a1f3a', '#efe7da'],
    images: [],
    is_new: 0,
  },
  {
    id: 'p4',
    name: 'Housses de couette Princesse 2p lit 90',
    description: 'Parure housse de couette Princesse 2 pièces pour lit simple 90 cm, tissu doux et respirant pour enfants.',
    category: 'Kids',
    price: 4000,
    stock: 8,
    colors: ['#e9d3d3', '#d3e0e6'],
    images: [],
    is_new: 1,
  },
  {
    id: 'p5',
    name: 'Serviette de bain coton 70x140',
    description: 'Serviette de bain 100 % coton 70×140 cm, absorption optimale et douceur durable lavage après lavage.',
    category: 'Bain',
    price: 1800,
    stock: 40,
    colors: ['#f1ece2', '#6f8f7b', '#8f9aa5'],
    images: [],
    is_new: 0,
  },
  {
    id: 'p6',
    name: 'Peignoir gaufré adulte',
    description: 'Peignoir gaufré adulte léger et absorbant, coupe confortable avec ceinture et poches plaquées.',
    category: 'Bain',
    price: 4500,
    stock: 10,
    colors: ['#efe9dc', '#4a5d52'],
    images: [],
    is_new: 0,
  },
  {
    id: 'p7',
    name: 'Parure de lit satin 2 places',
    description: 'Parure de lit en satin soyeux pour lit 2 places, toucher frais et élégance intemporelle.',
    category: 'Lit',
    price: 7800,
    stock: 6,
    colors: ['#d9cdb6', '#2f4a3a', '#b88a80'],
    images: [],
    is_new: 0,
  },
  {
    id: 'p8',
    name: 'Couverture polaire douce 220x240',
    description: 'Grande couverture polaire 220×240 cm, chaleur enveloppante et légèreté pour vos nuits d’hiver.',
    category: 'Lit',
    price: 6200,
    stock: 0,
    colors: ['#cbbba2', '#8a6f58'],
    images: [],
    is_new: 0,
  },
  {
    id: 'p9',
    name: 'Tapis shaggy salon 160x230',
    description: 'Tapis shaggy grand format 160×230 cm à poils doux et denses pour réchauffer votre pièce de vie.',
    category: 'Déco',
    price: 9500,
    stock: 5,
    colors: ['#efe8da', '#9b8d78'],
    images: [],
    is_new: 0,
  },
  {
    id: 'p10',
    name: 'Tapis enfant forêt 100x150',
    description: 'Tapis ludique motif forêt 100×150 cm, doux sous les pieds et facile à entretenir pour la chambre enfant.',
    category: 'Kids',
    price: 3500,
    stock: 9,
    colors: ['#7fa77c', '#d8c9a6'],
    images: [],
    is_new: 0,
  },
];

const INITIAL_SITE_IMAGES = [
  {
    slot_key: 'site_logo',
    section: 'branding',
    label: 'Logo du site',
    description: 'Affiché dans l’en-tête, le pied de page, les pages compte/connexion et l’onglet du navigateur.',
    image_url: '/images/bbh-logo.jpg',
    default_url: '/images/bbh-logo.jpg',
    alt_text: 'BBH Linge de Maison',
    sort_order: 1,
  },
  {
    slot_key: 'hero_image',
    section: 'homepage',
    label: 'Bannière principale (Hero)',
    description: 'Grande image d’accueil affichée en haut de la boutique (recommandé : paysage 1400×900 min.).',
    image_url: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1400&q=80',
    default_url: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1400&q=80',
    alt_text: 'Chambre de luxe avec linge de maison premium',
    sort_order: 10,
  },
  {
    slot_key: 'lifestyle_1',
    section: 'homepage',
    label: 'Galerie d’ambiance · Tuile 1',
    description: 'Première photo de la galerie d’inspiration en bas de la page d’accueil (format carré 1:1).',
    image_url: 'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?w=400&q=75',
    default_url: 'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?w=400&q=75',
    alt_text: 'Lifestyle linge',
    sort_order: 11,
  },
  {
    slot_key: 'lifestyle_2',
    section: 'homepage',
    label: 'Galerie d’ambiance · Tuile 2',
    description: 'Deuxième photo de la galerie d’inspiration (format carré 1:1).',
    image_url: 'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?w=500&q=75',
    default_url: 'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?w=500&q=75',
    alt_text: 'Salle de bain spa',
    sort_order: 12,
  },
  {
    slot_key: 'lifestyle_3',
    section: 'homepage',
    label: 'Galerie d’ambiance · Tuile 3',
    description: 'Troisième photo de la galerie d’inspiration (format carré 1:1).',
    image_url: 'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=400&q=75',
    default_url: 'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=400&q=75',
    alt_text: 'Tapis salon',
    sort_order: 13,
  },
  {
    slot_key: 'lifestyle_4',
    section: 'homepage',
    label: 'Galerie d’ambiance · Tuile 4',
    description: 'Quatrième photo de la galerie d’inspiration (format carré 1:1).',
    image_url: 'https://images.unsplash.com/photo-1540518614846-7eded433c457?w=400&q=75',
    default_url: 'https://images.unsplash.com/photo-1540518614846-7eded433c457?w=400&q=75',
    alt_text: 'Couverture cosy',
    sort_order: 14,
  },
  {
    slot_key: 'lifestyle_5',
    section: 'homepage',
    label: 'Galerie d’ambiance · Tuile 5',
    description: 'Cinquième photo de la galerie d’inspiration (format carré 1:1).',
    image_url: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400&q=75',
    default_url: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400&q=75',
    alt_text: 'Chambre luxe',
    sort_order: 15,
  },
  {
    slot_key: 'cat_bain',
    section: 'categories',
    label: 'Catégorie · Linge de bain',
    description: 'Grande vignette de la collection Linge de bain (Serviettes, Peignoirs, Tapis de bain).',
    image_url: 'https://images.unsplash.com/photo-1779209219001-c71bb71f6410?w=900&q=80',
    default_url: 'https://images.unsplash.com/photo-1779209219001-c71bb71f6410?w=900&q=80',
    alt_text: 'Linge de bain',
    sort_order: 20,
  },
  {
    slot_key: 'cat_lit',
    section: 'categories',
    label: 'Catégorie · Linge de lit',
    description: 'Vignette de la collection Linge de lit (Couvre-lits, Draps, Housses).',
    image_url: 'https://images.unsplash.com/photo-1578683010236-d716f9a3f461?w=700&q=80',
    default_url: 'https://images.unsplash.com/photo-1578683010236-d716f9a3f461?w=700&q=80',
    alt_text: 'Linge de lit',
    sort_order: 21,
  },
  {
    slot_key: 'cat_deco',
    section: 'categories',
    label: 'Catégorie · Tapis & déco',
    description: 'Vignette de la collection Tapis & déco (Salon, Chambre, Entrée).',
    image_url: 'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=700&q=80',
    default_url: 'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=700&q=80',
    alt_text: 'Tapis et décoration',
    sort_order: 22,
  },
  {
    slot_key: 'cat_couvertures',
    section: 'categories',
    label: 'Catégorie · Couvertures',
    description: 'Vignette de la collection Couvertures (Chaleur, Douceur, Hiver).',
    image_url: 'https://images.unsplash.com/photo-1540518614846-7eded433c457?w=700&q=80',
    default_url: 'https://images.unsplash.com/photo-1540518614846-7eded433c457?w=700&q=80',
    alt_text: 'Couvertures',
    sort_order: 23,
  },
  {
    slot_key: 'cat_kids',
    section: 'categories',
    label: 'Catégorie · Kids',
    description: 'Vignette de la collection Kids (Tapis, Linge enfant).',
    image_url: 'https://images.unsplash.com/photo-1508882626481-75955d087f59?w=700&q=80',
    default_url: 'https://images.unsplash.com/photo-1508882626481-75955d087f59?w=700&q=80',
    alt_text: 'Chambre enfant',
    sort_order: 24,
  },
  {
    slot_key: 'about_image',
    section: 'about',
    label: 'Section À propos (Notre Histoire)',
    description: 'Image éditoriale affichée à gauche du texte Notre Histoire.',
    image_url: 'https://images.unsplash.com/photo-1560185893-a55cbc8c57e8?w=900&q=80',
    default_url: 'https://images.unsplash.com/photo-1560185893-a55cbc8c57e8?w=900&q=80',
    alt_text: 'BBH Linge de Maison Birkhadem',
    sort_order: 30,
  },
];

function runMigrations(db = getDb()) {
  initSchema(db);

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const appliedVersions = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map((r) => Number(r.version))
  );

  const recordMigration = db.prepare(
    'INSERT OR IGNORE INTO schema_migrations (version, name) VALUES (?, ?)'
  );

  if (!appliedVersions.has(1)) {
    recordMigration.run(1, 'v1_initial_schema');
  }

  // Safe schema evolution for older databases (version 2)
  if (!appliedVersions.has(2)) {
    db.transaction(() => {
      const orderCols = db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name);
      if (!orderCols.includes('stock_deducted')) {
        db.exec('ALTER TABLE orders ADD COLUMN stock_deducted INTEGER NOT NULL DEFAULT 0');
      }
      const cartCols = db.prepare('PRAGMA table_info(carts)').all().map((c) => c.name);
      if (!cartCols.includes('expires_at')) {
        db.exec('ALTER TABLE carts ADD COLUMN expires_at TEXT');
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_carts_expires ON carts(expires_at)');
      recordMigration.run(2, 'v2_orders_stock_deducted_and_carts_expiry');
    })();
  }

  // Seed default catalog, settings, and CMS slots ONCE on a brand-new database (version 3).
  // Never re-seed demo products if v3 was already recorded or existing store data already exists!
  if (!appliedVersions.has(3)) {
    const insertProduct = db.prepare(`
      INSERT OR IGNORE INTO products (id, name, description, category, price, stock, colors, images, is_new, is_active)
      VALUES (@id, @name, @description, @category, @price, @stock, @colors, @images, @is_new, 1)
    `);
    const insertSetting = db.prepare(`
      INSERT OR IGNORE INTO settings (setting_key, setting_value)
      VALUES (?, ?)
    `);
    const insertSiteImg = db.prepare(`
      INSERT OR IGNORE INTO site_images (slot_key, section, label, description, image_url, default_url, alt_text, sort_order)
      VALUES (@slot_key, @section, @label, @description, @image_url, @default_url, @alt_text, @sort_order)
    `);

    const defaultFeesMap = {};
    for (const w of DEFAULT_WILAYAS) {
      defaultFeesMap[String(w.code)] = w.fee;
    }

    db.transaction(() => {
      const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM products').get();
      const orderCount = db.prepare('SELECT COUNT(*) AS cnt FROM orders').get().cnt;
      const customerCount = db.prepare('SELECT COUNT(*) AS cnt FROM customers').get().cnt;
      const adminCount = db.prepare('SELECT COUNT(*) AS cnt FROM admins').get().cnt;
      const hasSettings = db.prepare('SELECT COUNT(*) AS cnt FROM settings').get().cnt > 0;
      const isFreshInstall = countRow.cnt === 0 && orderCount === 0 && customerCount === 0 && adminCount === 0 && !hasSettings;

      if (isFreshInstall) {
        for (const p of INITIAL_PRODUCTS) {
          insertProduct.run({
            ...p,
            colors: JSON.stringify(p.colors),
            images: JSON.stringify(p.images),
          });
        }
      }

      insertSetting.run('whatsapp_number', '213560651917');
      insertSetting.run('contact_phone', '0560 65 19 17 · 0558 54 96 57');
      insertSetting.run('store_address', 'Rue Kaïd El Bab, Birkhadem, Alger, Algérie');
      insertSetting.run('store_hours', 'Du samedi au jeudi : 09h00 – 19h30');
      insertSetting.run('instagram_handle', '@bbh_linge_de_maison_birkhadem');
      insertSetting.run('instagram_url', 'https://www.instagram.com/bbh_linge_de_maison_birkhadem/');
      insertSetting.run('wilaya_fees', JSON.stringify(defaultFeesMap));

      for (const img of INITIAL_SITE_IMAGES) {
        insertSiteImg.run(img);
      }

      recordMigration.run(3, 'v3_seed_defaults');
    })();
  }

  // Performance & query indexes (version 4)
  if (!appliedVersions.has(4)) {
    db.transaction(() => {
      db.exec('CREATE INDEX IF NOT EXISTS idx_carts_expires ON carts(expires_at)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_cart_items_cart ON cart_items(cart_id)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_products_new_active ON products(is_active, is_new)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_promo_active_order ON promo_banners(is_active, sort_order, id)');
      recordMigration.run(4, 'v4_performance_indexes');
    })();
  }

  db.exec('PRAGMA user_version = 4');
  return db;
}

if (require.main === module) {
  runMigrations();
  console.log('Migration SQLite terminée avec succès.');
  closeDb();
}

module.exports = { runMigrations, INITIAL_PRODUCTS, INITIAL_SITE_IMAGES };
