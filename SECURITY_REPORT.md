# BBH – Linge de Maison : Rapport d'Audit de Sécurité et de Durcissement Complet

**Date de révision :** 16 décembre 2026  
**Référence de base Git :** `b74c049` (`main`)  
**Environnement d'exécution vérifié :** Node.js `v26.13.1` (`engines`: `>=22.5.0`), SQLite natif (`node:sqlite` en mode WAL), 1 dépendance de production (`bcryptjs@^2.4.3`).  
**Périmètre audité et durci :** `src/`, `database/database.js`, `public/` (HTML/CSS/JS), `scripts/`, `deploy/`, `.githooks/pre-commit`, `.gitignore`, `.env.production.example`.

> **Avertissement d'objectivité :** Aucun logiciel exposé sur Internet ne peut garantir « 100 % de sécurité ». Ce rapport distingue rigoureusement ce qui a été **Vérifié et retesté**, **Partiellement vérifié** et **Non exécuté** (outils externes ou infrastructure de production non encore provisionnés). Aucun secret, mot de passe, jeton, hash ou donnée client réelle n'est exposé.

---

## 1. Résumé exécutif

L'audit complet de bout en bout a confirmé que les fondations précédentes (requêtes SQL paramétrées, cookies `HttpOnly`, protection CSRF multicouche, transactions `BEGIN IMMEDIATE`, validation binaire des images, et garde-fous DOM `esc()` / `safeHref()` / `safeImgUrl()`) étaient fonctionnelles, tout en mettant en évidence des points de durcissement importants sur :

1. **Authentification, mots de passe et limitation de débit (*rate limiting*) :**
   - Opérations `bcrypt` bloquantes synchrones dans les routes HTTP remplacées par des appels asynchrones (`hashPasswordAsync`, `verifyPasswordAsync`, `verifyPasswordConstantTimeAsync`) dans `src/utils/crypto.js`, `src/routes/auth.routes.js`, `src/routes/account.routes.js` et `src/routes/admin.routes.js`.
   - Validation de mot de passe prenant désormais en compte la limite **72 octets UTF-8 de bcrypt** (`Buffer.byteLength <= 72`), les **lettres Unicode/arabes** (`/\p{L}/u` et `/\p{Nd}/u`) et une liste de mots de passe courants faibles (`COMMON_WEAK_PASSWORDS`) dans `src/utils/validate.js`.
   - Correction d'une faiblesse de contournement du limiteur de débit : une connexion valide **ne réinitialise plus** l'historique d'échecs IP (`loginLimiter` / `adminLoginLimiter`). Séparation en trois seaux indépendants dans `src/middleware/rateLimit.js` :
     - **Par IP (`/64` IPv6 normalisé)** : `18` échecs client / `15` échecs admin par fenêtre (`RATE_LIMIT_WINDOW_MS`), tolérant les CGNAT/opérateurs mobiles sans réinitialisation sur succès.
     - **Par couple `(IP + identifiant)`** : `5` échecs maximum (`loginPairLimiter` / `adminPairLimiter`), bloquant uniquement l'IP attaquante sans verrouiller l'administrateur ou le client légitime sur une autre IP.
     - **Par identifiant distribué** : `7` échecs maximum (`loginAccountLimiter` / `adminAccountLimiter`) contre les attaques par bourrage distribué (*credential stuffing*).
   - Cookies avec préfixe **`__Host-`** activé en production (`__Host-lh_session`, `__Host-lh_admin_session`, `__Host-lh_cart_token`) dans `src/middleware/auth.js`.

2. **Serveur HTTP, configuration et requêtes malformées :**
   - Validation explicite de `NODE_ENV` (`development`, `production`, `test`) et rejet au démarrage des secrets faibles/placeholders (`isWeakSecret`) dans `src/config.js`.
   - Rejet précoce (`400`) des cibles HTTP ambiguës commençant par `//` ou `/\` (`isMalformedRequestTarget`) avant `new URL()` et le routage dans `src/server.js`.
   - Protection contre l'injection de motifs spéciaux `$&` / `$'` lors du remplacement `</head>` SSR dans `serveHtmlWithCms` (`() => headBlock`), passage aux lectures asynchrones `fs.promises`, omission du corps sur `HEAD`, en-tête `X-Robots-Tag: noindex, nofollow` sur `/api/*` et pages privées (`/login`, `/register`, `/account`, `/admin`), et arrêt propre `SIGTERM` / `SIGINT` (`server.close()` + `closeDb()`).
   - Profondeur JSON maximale bornée à `20` niveaux (`stripProtoKeys` dans `src/utils/http.js`) pour prévenir les dépassements de pile.
   - Validation booléenne stricte (`parseBoolStrict`) évitant que la chaîne `"false"` soit évaluée comme `true`.

3. **Intégrité des commandes, du panier, de SQLite et des uploads :**
   - Machine à états stricte des commandes (`ALLOWED_ORDER_TRANSITIONS` dans `src/services/order.service.js`) rendant l'état `Livrée` **terminal** (impossible de réattribuer ou d'annuler une commande déjà livrée pour recréditer le stock, réponse HTTP `409`).
   - Chargement groupé des lignes de commande (`formatOrdersWithItems`) supprimant les requêtes N+1 et pagination des listings admin (`limit`/`offset` + `total`).
   - Suppression d'un verrouillage d'écriture SQLite inutile à chaque lecture : `GET /api/cart` est strictement en lecture seule (`buildCartResponse(..., false)` dans `src/services/cart.service.js`), et formatage exact `YYYY-MM-DD HH:MM:SS` pour `legacyCutoff`.
   - Table `schema_migrations` et `PRAGMA user_version = 4` (`v1`..`v4`) dans `scripts/migrate.js`, avec garde-fou empêchant tout ré-amorçage des articles de démonstration `p1..p10` sur une boutique existante.
   - Suppression des métadonnées EXIF/APP/COM des images JPEG téléversées (`stripJpegMetadata`) et quotas disque par répertoire (`500` fichiers / `500 Mio` via `checkDirectoryQuota`) dans `src/services/upload.service.js`.
   - Droits SQLite durcis (`chmod 0o600` quand supporté par l'OS) et `PRAGMA wal_checkpoint(TRUNCATE)` dans `database/database.js`.

4. **Frontend, UX de sécurité et outillage DevSecOps :**
   - Fin de la boucle de redirection potentielle `/account` <-> `/login` lors d'erreurs transitoires (`503`/réseau) dans `public/js/account.js` (`#retryAccountInit` affiché si l'échec n'est pas `401`).
   - Suppression des photos tierces Unsplash trompeuses en cas de produit sans photo (retour aux emplacements neutres `.img-placeholder-bg` / `.img-placeholder-lg` dans `public/js/products.js`, `public/js/cart.js`, `public/js/admin.js`).
   - Suppression du drapeau `--password` dans `scripts/create-admin.js` (lecture interactive uniquement) et révocation des sessions admin existantes lors de la mise à jour d'un mot de passe.
   - Durcissement de `.gitignore`, `.githooks/pre-commit` et `scripts/git-sync.js` (inspection des blobs indexés `git show`, rejet des `.p12`/`.pfx`/`.kdbx`/`.ovpn`, URL de connexion et motifs secrets, et isolation `NODE_ENV=production` refusée dans les tests).

---

## 2. Synthèse des contrôles par couche

| Domaine | Contrôle principal vérifié | Références clés | Statut |
|---|---|---|---|
| **Auth & Mots de passe** | `bcryptjs` coût 12 async, limite 72B UTF-8, Unicode/Arabe, liste faible, rotation/révocation | [crypto.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/crypto.js), [validate.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/validate.js), [auth.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/auth.routes.js) | **Vérifié** |
| **Sessions & Cookies** | HMAC-SHA256 en base, `HttpOnly`, `SameSite=Lax`, `__Host-` + `Secure` en prod, TTL 168h client / 12h admin | [auth.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/auth.js), [http.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/http.js) | **Vérifié** |
| **Rate Limiting** | 3 seaux IP `/64` (18/15), pair `(IP+id)` (5), identifiant distribué (7), jamais réinitialisé au succès | [rateLimit.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/rateLimit.js) | **Vérifié** |
| **HTTP & En-têtes** | CSP nonce par requête, `X-Frame-Options`, `nosniff`, `COOP`, HSTS prod, blocage `//`, JSON depth <= 20 | [server.js](file:///c:/Users/PC/Desktop/mehdi/src/server.js), [http.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/http.js) | **Vérifié** |
| **SQLite & Intégrité** | Requêtes paramétrées, `BEGIN IMMEDIATE`, `foreign_keys=ON`, WAL, `schema_migrations`, anti-survente | [database.js](file:///c:/Users/PC/Desktop/mehdi/database/database.js), [migrate.js](file:///c:/Users/PC/Desktop/mehdi/scripts/migrate.js), [order.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/order.service.js) | **Vérifié** |
| **Commandes & Panier** | Prix/frais serveur, `Livrée` terminale (`409`), restauration stock unique, `GET /api/cart` read-only | [order.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/order.service.js), [cart.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/cart.service.js) | **Vérifié** |
| **Uploads Images** | Magic bytes + intégrité JPEG/PNG/WebP, anti-polyglottes/SVG, strip EXIF JPEG, quotas 500/500M | [upload.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/upload.service.js) | **Vérifié** |
| **Frontend XSS & DOM** | `esc()`, `safeHref()`, `safeImgUrl()`, `safeColor()`, anti-CSV injection (`csvCell`), anti-boucle `/account` | [public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js), [public/js/admin.js](file:///c:/Users/PC/Desktop/mehdi/public/js/admin.js), [public/js/account.js](file:///c:/Users/PC/Desktop/mehdi/public/js/account.js) | **Vérifié** |
| **Templates Déploiement** | Nginx/Caddy TLS 1.2/1.3, allowlist `/api/admin/login`, `age` AEAD + `rclone`, systemd sandboxé | [deploy/](file:///c:/Users/PC/Desktop/mehdi/deploy), [.env.production.example](file:///c:/Users/PC/Desktop/mehdi/.env.production.example) | **Revue statique uniquement** |

---

## 3. Périmètre non couvert ou non exécuté à ce stade

- **Tests navigateur E2E (Desktop `1280x800` & Mobile `390x844` sur serveur isolé `:3199`) :** intégralement exécutés et validés, y compris le téléversement PNG valide (`32×32`) dans `/admin` (`POST /api/admin/uploads` -> `200`, affichage boutique `/`, suppression -> `404` et suppression disque vérifiée), le rejet MIME SVG (`400`), le rejet PNG tronqué (`400`) et le rejet taille `> 5 Mio` (`413`), avec `0` erreur console JS, `0` page error et `0` violation CSP.
- **Scan DAST externe (OWASP ZAP) :** non exécuté faute de serveur de pré-production et de binaire ZAP localement installés.
- **Validation en conditions réelles d'hébergement :** `nginx -t`, `caddy validate`, renouvellement ACME/Let's Encrypt, exécution cron `backup-bbh.sh` avec `age` + `rclone` sous Linux doivent être testés sur le serveur cible lors du provisionnement.
- **Limitation intrinsèque SQLite / RateLimiter en mémoire :** le limiteur en mémoire (`RateLimiter`) est réinitialisé au redémarrage de Node.js (complété en production par Nginx `limit_req` dans [nginx-bbh-zones.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/nginx-bbh-zones.conf)). L'architecture SQLite + stockage local exige un hébergement mono-instance à disque persistant.
