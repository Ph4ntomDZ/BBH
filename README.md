# LINENS HOME — Linge de maison premium en Algérie

Application e-commerce full-stack sans framework (HTML5, CSS3, Vanilla JavaScript, Node.js HTTP natif, SQLite).

## Prérequis

- **Node.js >= 22.5.0** (testé avec Node.js v26 LTS, utilisant `node:sqlite` natif ou `better-sqlite3` si installé).
- **npm** (fourni avec Node.js).

## Installation

1. Installer les dépendances Node.js :

```bash
npm install
```

*(Sous Windows PowerShell si l'exécution de scripts `.ps1` est restreinte, utiliser `npm.cmd install`.)*

2. Copier le fichier d'environnement et personnaliser la clé secrète :

```bash
cp .env.example .env
```

Dans `.env`, définissez notamment une valeur aléatoire longue pour `APP_SECRET`. Ne commitez jamais `.env` ni de vrais mots de passe.

## Initialisation & Migration de la base SQLite

Initialiser le schéma SQLite (`database/store.db`) et insérer les 10 produits initiaux (`p1` à `p10`), les 58 wilayas et les paramètres par défaut :

```bash
npm run migrate
```

## Création de l'administrateur initial

Il n'existe aucune page d'inscription administrateur publique. Créez le compte administrateur via le script CLI sécurisé :

```bash
npm run create-admin
```

Ou en passant les paramètres :

```bash
node scripts/create-admin.js --username admin --email admin@linenshome.dz --password "VotreMotDePasseSecurise1"
```

## Démarrer le serveur

```bash
npm start
```

Par défaut, l'application est accessible sur :
- **Boutique client** : `http://127.0.0.1:3000/`
- **Connexion / Inscription client** : `http://127.0.0.1:3000/login` et `http://127.0.0.1:3000/register`
- **Espace client** : `http://127.0.0.1:3000/account`
- **Interface d'administration** : `http://127.0.0.1:3000/admin`

## Téléversement d'images produits

1. Connectez-vous sur `/admin`.
2. Ouvrez l'onglet **Produits**, puis cliquez sur **+ Ajouter un produit** ou **Modifier**.
3. Sélectionnez une ou plusieurs images (JPEG, PNG ou WebP, 5 Mo max).
4. Les fichiers sont validés par signature binaire côté serveur et enregistrés dans `uploads/products/`.

## Sauvegarde de la base SQLite

La base de données est stockée dans `database/store.db` (mode WAL). Pour effectuer une sauvegarde à froid ou propre :

```bash
node -e "const { getDb } = require('./database/database'); getDb().exec(\"VACUUM INTO './database/backup-store.db'\");"
```

## Lancer les tests automatisés

```bash
npm test
```

## Structure du projet

```text
linens-home/
├── database/
│   ├── database.js
│   ├── schema.sql
│   └── store.db
├── public/
│   ├── css/ (style.css, auth.css, account.css, admin.css)
│   ├── js/  (api.js, app.js, products.js, cart.js, auth.js, account.js, admin.js)
│   ├── index.html
│   ├── login.html
│   ├── register.html
│   ├── account.html
│   └── admin.html
├── scripts/
│   ├── create-admin.js
│   ├── migrate.js
│   └── test.js
├── src/
│   ├── middleware/ (auth.js, csrf.js, rateLimit.js)
│   ├── routes/     (auth.routes.js, product.routes.js, cart.routes.js, order.routes.js, account.routes.js, admin.routes.js)
│   ├── services/   (product.service.js, cart.service.js, order.service.js, upload.service.js)
│   ├── utils/      (crypto.js, http.js, validate.js, wilayas.js)
│   ├── config.js
│   └── server.js
├── uploads/products/
├── .env.example
├── .gitignore
├── package.json
└── README.md
```
