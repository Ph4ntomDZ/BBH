# BBH – Linge de Maison : Rapport de Sécurité et Durcissement

**Date de l’évaluation :** 1er décembre 2026  
**Périmètre audité :** Backend Node.js (`src/`), base SQLite (`database/`), scripts (`scripts/`), interface publique et administration (`public/`), configuration (`.env.example`, `.gitignore`, `package.json`, `package-lock.json`).  
**Statut global :** **0 vulnérabilité critique, élevée, moyenne ou faible non résolue dans le périmètre vérifié** (sous réserve des conditions de déploiement production documentées en section 8 et des limites en section 9).

> **Transparence de vérification :** Ce rapport distingue strictement ce qui a été **Vérifié**, **Corrigé et retesté**, **Non testé** (outil externe absent de la machine locale) et **Non vérifiable** (environnement d’hébergement production distant non encore provisionné). Aucun mot de passe, jeton de session, hachage réel ou secret n’est exposé dans ce document.

---

## 1. Résumé exécutif

L’application e-commerce **BBH – Linge de Maison** (Node.js pur + SQLite + stockage local d’images) disposait déjà d’une base architecturale solide (requêtes paramétrées, cookies `HttpOnly`, protection CSRF, hachage `bcryptjs`, séparation client/administrateur).

L’audit approfondi du code source et les tests d’intrusion automatisés ont toutefois mis en évidence **10 faiblesses et zones de durcissement nécessaires** (dont **2 de sévérité Élevée** et **6 de sévérité Moyenne**). Chaque anomalie identifiée a été **corrigée directement dans le code source** et **validée par des tests de non-régression automatisés**.

---

## 2. Vulnérabilités découvertes et corrections implémentées

| ID | Sévérité | Constat / Cause racine | Fichiers concernés | Statut |
|---|---|---|---|---|
| **SEC-01** | **Élevée** | **Contournement de double extension à l’upload** : l’expression régulière des extensions dangereuses utilisait une ancre de fin (`$`), permettant à un fichier nommé `shell.php.png` de passer le filtre d’extension lorsque des octets PNG valides étaient présents. | `src/services/upload.service.js` | **Corrigé et retesté** |
| **SEC-02** | **Élevée** | **Persistance de session après changement de mot de passe & risque de fixation de session** : `PUT /api/account/password` ne révoquait pas les sessions actives (autres appareils/navigateurs), et `login`/`register` ne supprimaient pas un éventuel jeton de cookie préexistant avant d’émettre une nouvelle session. | `src/routes/account.routes.js`, `src/routes/auth.routes.js`, `src/routes/admin.routes.js`, `src/middleware/auth.js` | **Corrigé et retesté** |
| **SEC-03** | **Moyenne** | **Validation incomplète des fichiers image** : la détection reposait uniquement sur les 3 à 12 premiers octets (*magic bytes*), sans contrôle du type MIME déclaré de la partie multipart, de l’intégrité complète des marqueurs/chunks ni des dimensions maximales (risque de bombes de décompression ou de fichiers tronqués/polyglottes). | `src/services/upload.service.js` | **Corrigé et retesté** |
| **SEC-04** | **Moyenne** | **Absence de `Content-Security-Policy` (CSP), `Permissions-Policy`, `Cross-Origin-Opener-Policy` et HSTS** : les pages HTML n’émettaient pas de CSP stricte ni d’en-têtes de cloisonnement navigateur modernes. | `src/server.js` | **Corrigé et retesté** |
| **SEC-05** | **Moyenne** | **Durcissement HTTP natif incomplet & fermeture prématurée `413`** : l’en-tête `Host` n’était pas validé avant `new URL(...)`, les timeouts HTTP Node par défaut n’étaient pas bornés, et `readRawBody` détruisait le socket avant l’envoi de la réponse HTTP `413`. | `src/server.js`, `src/utils/http.js` | **Corrigé et retesté** |
| **SEC-06** | **Moyenne** | **Défense CSRF incomplète en l’absence d’en-tête `Origin`** : `verifyOrigin` ne vérifiait ni `Sec-Fetch-Site: cross-site` ni l’en-tête `Referer` lorsque `Origin` était absent, et `logout` ne vérifiait pas l’origine si la session était déjà expirée. | `src/middleware/csrf.js`, `src/routes/auth.routes.js`, `src/routes/admin.routes.js` | **Corrigé et retesté** |
| **SEC-07** | **Moyenne** | **Conditions de concurrence sur les stocks (`better-sqlite3`)** : les transactions par défaut (`DEFERRED`) pouvaient permettre à deux requêtes simultanées de lire le même stock avant écriture ; `busy_timeout` n’était pas défini. | `database/database.js`, `src/services/order.service.js` | **Corrigé et retesté** |
| **SEC-08** | **Moyenne** | **Énumération temporelle possible & facteur de coût bcrypt** : lors d’une connexion avec e-mail inexistant, `bcrypt.compareSync` n’était pas exécuté (différence de temps de réponse) ; coût bcrypt fixé à `10` (relevé à `12`) ; absence de limitation de débit sur `/api/newsletter`, `/api/account/password` et `/api/orders`. | `src/utils/crypto.js`, `src/middleware/rateLimit.js`, `src/routes/auth.routes.js`, `src/routes/admin.routes.js`, `src/routes/account.routes.js`, `src/routes/order.routes.js`, `src/routes/product.routes.js` | **Corrigé et retesté** |
| **SEC-09** | **Faible** | **Défense en profondeur XSS côté client & validation `APP_SECRET` en production** : l’échappement `esc()` n’incluait pas `'`, les couleurs CSS et URLs dynamiques n’avaient pas de validation de schéma dédiée côté DOM, et `APP_SECRET` faible/placeholder n’était pas bloqué lorsque `NODE_ENV=production`. | `public/js/api.js`, `public/js/app.js`, `public/js/products.js`, `public/js/cart.js`, `public/js/account.js`, `public/js/admin.js`, `src/config.js` | **Corrigé et retesté** |
| **SEC-10** | **Faible** | **Protection explicite des fichiers sensibles & `.gitignore` CMS** : ajout du blocage explicite des fichiers cachés (`.env`, `.git*`), fichiers `.db`/`.db-wal`/`.db-shm`/`.sql`/`.bak`/`.log` et octets nuls, ajout de `uploads/cms/*` dans `.gitignore`, nettoyage des images produits orphelines lors des mises à jour, et journalisation sécurisée sans secrets (`securityLog.js`). | `src/server.js`, `.gitignore`, `src/services/product.service.js`, `src/utils/securityLog.js` | **Corrigé et retesté** |

---

## 3. Résultats de la suite de tests de sécurité et d’intrusion (`scripts/security-test.js`)

Tous les tests s’exécutent sur une base SQLite temporaire isolée et un serveur HTTP local éphémère afin de **ne jamais altérer les données réelles**.

| # | Catégorie de test | Résultat | Statut |
|---|---|---|---|
| 1 | Contournement d’authentification (jetons forgés, malformés, expirés) | **14/14 PASS** | **Vérifié** |
| 2 | Élévation de privilèges & Mass Assignment (client → routes `/api/admin/*`, champs sensibles) | PASS | **Vérifié** |
| 3 | Injection SQL (`' OR 1=1`, `UNION SELECT`, `DROP TABLE` sur recherche/auth) | PASS | **Vérifié** |
| 4 | CSRF (`Origin` tiers, `Origin: null`, `Sec-Fetch-Site: cross-site`, `Referer` tiers, jeton CSRF absent/invalide, GET mutatif) | PASS | **Vérifié** |
| 5 | IDOR multi-clients (commandes et adresses entre client A et client B) | PASS | **Vérifié** |
| 6 | Sécurité des sessions (hachage HMAC-SHA256 en base, rotation anti-fixation, révocation multi-appareils au changement de mot de passe) | PASS | **Vérifié** |
| 7 | Intégrité e-commerce (falsification prix/sous-total/remise/statut/propriété, rupture et quantités excessives) | PASS | **Vérifié** |
| 8 | Exploitation d’upload (polyglotte HTML/PNG, SVG XSS, `shell.php.png`, MIME trompeur, PNG tronqué, bombe `99999×99999`, Base64) | PASS | **Corrigé et retesté** |
| 9 | XSS, sanitisation `javascript:`, CSP stricte avec nonce (`script-src 'self' 'nonce-...'`), en-têtes HTTP et absence de CORS `*` | PASS | **Vérifié** |
| 10 | Traversée de répertoires, accès direct `store.db`/`.env`, injection `Host` et méthode `TRACE` | PASS | **Vérifié** |
| 11 | Résistance brute-force (`429` + `Retry-After`) et messages d’erreur uniformes anti-énumération | PASS | **Vérifié** |
| 12 | Blocage au démarrage en `NODE_ENV=production` si `APP_SECRET` faible ou valeur d’exemple | PASS | **Vérifié** |
| 13 | Protection DoS (rejet HTTP `413` propre pour JSON > 256 Ko et image > 5 Mo) | PASS | **Corrigé et retesté** |
| 14 | Concurrence (`Promise.all` sur stock = 1) : sérialisation `BEGIN IMMEDIATE`, 1 succès (`200`), 1 conflit (`409`), stock final `0` | PASS | **Vérifié** |

---

## 4. Résultats des tests fonctionnels et d’intégration (`scripts/test.js`)

Exécutés après les dernières modifications de sécurité : **26/26 tests réussis** (authentification, panier, 58 wilayas, commandes, anti-IDOR, CRUD produits, gestion stock, protection clients/commandes contre suppressions accidentelles, CMS *Gestion du contenu*, newsletter, SQLi et déconnexion).

---

## 5. Audit des dépendances et chaîne d’approvisionnement

- **Dépendances déclarées (`package.json`) :** 1 seule dépendance de production (`bcryptjs@^2.4.3`), 0 dépendance de développement.
- **`npm audit --json` :**
  - Vulnérabilités détectées : **0 critique, 0 élevée, 0 modérée, 0 faible** (`total: 0` sur 2 paquets analysés dans l’arbre de dépendances).
- **Environnement d’exécution :** Node.js v26.13.1 avec modules natifs `node:http`, `node:crypto`, `node:sqlite`.

---

## 6. Matrice de contrôle d’accès (Clients vs Administrateurs)

| Ressource / Endpoint | Visiteur anonyme | Client connecté | Administrateur connecté | Statut |
|---|---|---|---|---|
| `GET /api/products*`, `/api/wilayas`, `/api/settings/public`, `/api/content/public` | Autorisé | Autorisé | Autorisé | **Vérifié** |
| `POST /api/cart/*`, `PUT /api/cart/*`, `DELETE /api/cart/*` | Autorisé (jeton panier + Origin) | Autorisé (session + CSRF) | N/A | **Vérifié** |
| `GET/POST /api/orders*`, `GET/PUT/DELETE /api/account*`, `/api/addresses*` | Refusé (`401`) | Propres ressources uniquement (`404` si autre client) | N/A | **Vérifié** |
| `GET/POST/PUT/DELETE /api/admin/*` (produits, commandes, clients, newsletter, CMS, uploads, paramètres) | Refusé (`401`) | Refusé (`401`) | Autorisé (session admin + CSRF sur mutations) | **Vérifié** |

---

## 7. Évaluation de sécurité de la base de données SQLite

- **Requêtes SQL :** 100 % des requêtes utilisent des instructions préparées paramétrées (`?` ou `@param`). Aucune concaténation d’entrée utilisateur non fiable dans le SQL.
- **Intégrité référentielle :** `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, `PRAGMA busy_timeout = 5000`.
- **Transactions critiques :** `db.immediateTransaction` (`BEGIN IMMEDIATE`) appliqué sur la création de commandes, la mise à jour de statut/stock, la suppression de commandes/clients et la rotation de session.
- **Protection des fichiers :** `store.db`, `store.db-wal` et `store.db-shm` sont hors de `public/`, ignorés par Git (`.gitignore`), et explicitement bloqués par `FORBIDDEN_PATH_RE` dans `src/server.js`.
- **Données sensibles :** mots de passe hachés en `bcrypt` (coût `12`) ; jetons de session stockés uniquement sous forme de condensat `HMAC-SHA256` lié à `APP_SECRET` ; aucun `password_hash` ni `session_token_hash` exposé par les APIs.

---

## 8. Liste de contrôle avant mise en production

Avant de déployer sur un serveur public, vérifier obligatoirement les points suivants :

1. **HTTPS & Proxy inverse (Nginx / Caddy / Cloudflare) :**
   - Terminer TLS 1.2/1.3 devant Node.js et rediriger tout trafic HTTP vers HTTPS.
   - Définir `NODE_ENV=production` (active `Strict-Transport-Security` et le drapeau `Secure` sur tous les cookies de session et panier).
   - Lier Node.js sur `HOST=127.0.0.1` derrière le proxy inverse et définir `TRUST_PROXY=true` uniquement si le proxy réécrit proprement `X-Forwarded-For`.
2. **Secrets et variables d’environnement (`.env`) :**
   - Générer un `APP_SECRET` aléatoire unique ≥ 64 caractères (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`). L’application refuse désormais de démarrer en production si `APP_SECRET` est absent, court ou égal à la valeur d’exemple.
   - Définir `APP_ORIGIN=https://votre-domaine.dz`.
   - Changer le mot de passe administrateur via `npm run create-admin` avec un mot de passe fort et unique.
3. **Permissions système & Sauvegardes :**
   - Restreindre les droits sur `.env` (`600`), `database/` (`700` / `600` sur `store.db*`) et `uploads/` (`750` / `644`).
   - Sauvegarder `store.db` à chaud via l’API/CLI SQLite `.backup` (jamais par simple copie pendant une écriture sans checkpoint WAL) et chiffrer les sauvegardes hors site.
4. **Limitation de débit & Pare-feu :**
   - Activer également un rate-limiting au niveau du proxy inverse (ex : Nginx `limit_req`) en complément du `RateLimiter` applicatif en mémoire.

---

## 9. Risques résiduels, éléments non testés et limites

1. **OWASP ZAP (Non testé) :** le binaire OWASP ZAP n’était pas installé sur cette machine Windows ; le scan DAST automatisé a été couvert par la suite dédiée `scripts/security-test.js` (14 scénarios d’attaque) et l’inspection navigateur. Exécuter un scan OWASP ZAP complet contre l’environnement de pré-production reste recommandé.
2. **Stockage en mémoire du `RateLimiter` (Limitation architecturale assumée) :** les compteurs de limitation sont en mémoire du processus Node.js unique. Ils sont remis à zéro lors d’un redémarrage et ne conviennent pas tels quels à un déploiement multi-instances sans proxy frontal ou magasin partagé.
3. **Configuration HTTPS et infrastructure hôte (Non vérifiable localement) :** l’en-tête HSTS (`Strict-Transport-Security`), l’attribut cookie `Secure` en TLS réel, le pare-feu OS et les permissions POSIX du serveur de production ne peuvent être vérifiés définitivement que sur l’environnement de déploiement cible.
4. **Absence de rotation multi-administrateurs / 2FA (Limitation fonctionnelle) :** le modèle actuel comporte une authentification administrateur par identifiant + mot de passe bcrypt + rate-limiting ; l’ajout ultérieur d’un TOTP (2FA) pour `/admin` peut encore renforcer l’accès administrateur si souhaité.

---

## 10. Évaluation finale et processus continu

- **Évaluation finale :** L’application **BBH – Linge de Maison** présente **0 vulnérabilité connue non résolue** dans le périmètre audité et testé (`26/26` tests fonctionnels et `14/14` contrôles de sécurité automatisés réussis, `0` vulnérabilité `npm audit`).
- **Sécurité continue recommandée :**
  - Exécuter `npm test` et `npm run test:security` avant toute mise en ligne ou modification de route/service.
  - Exécuter `npm audit` mensuellement et maintenir Node.js à jour (correctifs CVE).
  - Surveiller les journaux `[SECURITY]` (`ADMIN_LOGIN_FAIL`, `CSRF_*`, `RATE_LIMIT_TRIGGERED`, `UPLOAD_*`, `HOST_HEADER_REJECT`).
  - Tester périodiquement la restauration d’une sauvegarde SQLite sur un environnement isolé.
