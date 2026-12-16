# CHANGELOG_SECURITY — BBH Linge de Maison

Journal des modifications de sécurité, robustesse et qualité appliquées depuis le commit `b74c049`.  
Aucune modification n'a été apportée à `database/store.db`, `.env` ou `uploads/`.

---

## Backend & Configuration

- **[src/config.js](file:///c:/Users/PC/Desktop/mehdi/src/config.js)** :
  - Ajout de `ALLOWED_NODE_ENVS` (`development`, `production`, `test`) et arrêt sur `NODE_ENV` invalide.
  - Ajout de `isWeakSecret()` détectant placeholders (`REPLACE_WITH...`, `changeme`, etc.), motifs répétitifs et faible entropie ; `parseIntEnv()` avec bornes sûres.
  - Ajout de surcharges optionnelles `BBH_UPLOADS_DIR` et `BBH_CMS_UPLOADS_DIR` permettant l'isolation totale des tests automatisés et E2E.
- **[src/server.js](file:///c:/Users/PC/Desktop/mehdi/src/server.js)** :
  - Ajout de `isMalformedRequestTarget()` rejetant `//` et `/\` en HTTP `400` avant le parsing d'URL.
  - Correction de `serveHtmlWithCms()` (`() => headBlock`) pour neutraliser l'interprétation des motifs `$&`/`$` de `String.prototype.replace`.
  - Passage aux lectures de fichiers statiques et HTML asynchrones via `fs.promises`, omission du corps HTTP sur `HEAD`, et prise en charge MIME pour `.woff2`, `.woff`, `.ttf`, `.txt`, `.webmanifest`.
  - Ajout de `X-Robots-Tag: noindex, nofollow` sur `/api/*` et les pages privées (`/login`, `/register`, `/account`, `/admin`), et arrêt gracieux `SIGTERM`/`SIGINT` (`server.close()` + `closeDb()`).
- **[src/middleware/auth.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/auth.js)** :
  - Activation des préfixes `__Host-` en production (`__Host-lh_session`, `__Host-lh_admin_session`, `__Host-lh_cart_token`).
- **[src/middleware/rateLimit.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/rateLimit.js)** :
  - Refonte anti-contournement : suivi sur échecs uniquement (`isIpBlocked`, `isPairBlocked`, `isIdentifierBlocked`, `recordIpFailure`, `recordPairFailure`, `recordIdentifierFailure`, `resetPair`, `resetIdentifier`), sans jamais réinitialiser le compteur IP lors d'une connexion valide.
  - Normalisation IPv6 `/64` via `normalizeIpForRateLimit()`, et limites équilibrées `(18/15 IP, 5 pair, 7 identifiant)`.
- **[src/utils/crypto.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/crypto.js)** :
  - Ajout des versions asynchrones non bloquantes `hashPasswordAsync()`, `verifyPasswordAsync()` et `verifyPasswordConstantTimeAsync()`.
- **[src/utils/http.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/http.js)** :
  - Limitation de la profondeur JSON à `20` niveaux dans `stripProtoKeys()` (HTTP `400` sur JSON excessivement imbriqué).
- **[src/utils/validate.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/validate.js)** :
  - Validation de mot de passe incluant la limite `Buffer.byteLength(pw, 'utf8') <= 72`, le support Unicode/arabe (`/\p{L}/u` + `/\p{Nd}/u`) et le rejet de `COMMON_WEAK_PASSWORDS`.
  - Ajout de `parseBoolStrict()`.

## Routes & Services

- **[src/routes/auth.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/auth.routes.js)** & **[src/routes/admin.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/admin.routes.js)** :
  - Adoption des opérations bcrypt asynchrones, des nouveaux limiteurs à 3 clés, et validation stricte des champs booléens/téléphone (`whatsapp_number`, `contact_phone`).
  - Pagination des listings administrateur (`limit`/`offset` + `total`).
- **[src/routes/account.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/account.routes.js)** & **[src/routes/order.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/order.routes.js)** :
  - Vérification de mot de passe asynchrone, limitation sur changements sensibles, et masquage des erreurs internes en production.
- **[src/services/order.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/order.service.js)** :
  - Définition de `ALLOWED_ORDER_TRANSITIONS` rendant `Livrée` terminal (`409` en cas de tentative de retour ou d'annulation après livraison) ; regroupement `formatOrdersWithItems()` éliminant les requêtes N+1.
- **[src/services/cart.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/cart.service.js)** :
  - `buildCartResponse()` passé en lecture seule par défaut (`persistCleanup = false`), et formatage exact SQLite `YYYY-MM-DD HH:MM:SS` pour `legacyCutoff`.
- **[src/services/product.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/product.service.js)** & **[src/services/content.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/content.service.js)** :
  - Identifiants produits générés avec `crypto.randomBytes(6).toString('hex')` et normalisation booléenne via `parseBoolStrict()`.
- **[src/services/upload.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/upload.service.js)** :
  - Suppression des segments EXIF/APP/COM des JPEG (`stripJpegMetadata()` + ré-inspection) et quotas par dossier (`500` fichiers / `500 Mio` via `checkDirectoryQuota()`).

## Base de données, Frontend & Scripts

- **[database/database.js](file:///c:/Users/PC/Desktop/mehdi/database/database.js)** & **[scripts/migrate.js](file:///c:/Users/PC/Desktop/mehdi/scripts/migrate.js)** :
  - Durcissement des permissions DB (`chmod 0o600`), `PRAGMA wal_checkpoint(TRUNCATE)` dans `closeDb()`, table `schema_migrations` (`v1..v4` + `PRAGMA user_version = 4`), index de performance et garde-fou anti-ré-amorçage des produits de démo.
- **[public/js/account.js](file:///c:/Users/PC/Desktop/mehdi/public/js/account.js)**, **[public/js/products.js](file:///c:/Users/PC/Desktop/mehdi/public/js/products.js)**, **[public/js/cart.js](file:///c:/Users/PC/Desktop/mehdi/public/js/cart.js)**, **[public/js/admin.js](file:///c:/Users/PC/Desktop/mehdi/public/js/admin.js)**, **[public/js/app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js)** & **HTML (`public/*.html`)** :
  - Réparation anti-boucle `/account` <-> `/login` (bouton `#retryAccountInit` sur erreur non-`401`), suppression des visuels Unsplash fallback mensongers, vérification asynchrone du presse-papier, synchronisation téléphone vitrine/pied de page, lien profond `?produit=<id>` et balises `<meta name="robots" content="noindex, nofollow">` sur les pages privées.
- **[scripts/create-admin.js](file:///c:/Users/PC/Desktop/mehdi/scripts/create-admin.js)**, **[scripts/test.js](file:///c:/Users/PC/Desktop/mehdi/scripts/test.js)**, **[scripts/security-test.js](file:///c:/Users/PC/Desktop/mehdi/scripts/security-test.js)**, **[.gitignore](file:///c:/Users/PC/Desktop/mehdi/.gitignore)**, **[.githooks/pre-commit](file:///c:/Users/PC/Desktop/mehdi/.githooks/pre-commit)**, **[scripts/git-sync.js](file:///c:/Users/PC/Desktop/mehdi/scripts/git-sync.js)** :
  - Retrait de `--password` en CLI (saisie masquée interactive), révocation des sessions admin à la mise à jour, isolation des dossiers d'upload dans tous les tests/sous-processus, garde-fou anti-`NODE_ENV=production` dans les suites de tests, ajout des tests de régression `#25`–`#28`, et contrôle étendu des fichiers/secrets indexés avant commit ou push.
