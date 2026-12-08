# BBH – Linge de Maison : Guide des Tests de Sécurité

Ce document explique comment exécuter les vérifications de sécurité automatisées, les tests fonctionnels de non-régression et l’audit des dépendances sur le projet **BBH – Linge de Maison**.

Toutes les suites de tests créent une **base SQLite temporaire isolée** et un **serveur HTTP local éphémère** : elles n’altèrent ni `database/store.db` ni vos données clients/produits/commandes réelles.

---

## 1. Suite de tests de sécurité et d’intrusion (`test:security`)

Exécute les **14 scénarios d’attaque et contrôles de sécurité** (`scripts/security-test.js`) :

```bash
npm run test:security
```
*(Ou sous Windows PowerShell si l’exécution de scripts `.ps1` est restreinte : `node scripts/security-test.js`)*

### Contrôles couverts
1. Rejet des jetons de session forgés, malformés ou expirés.
2. Isolation stricte client / administrateur et blocage du *Mass Assignment*.
3. Résistance aux injections SQL sur les recherches, formulaires d’authentification et recherches d’entités.
4. Protection CSRF complète (`Origin` tiers, `Origin: null`, `Sec-Fetch-Site: cross-site`, `Referer` tiers, jeton CSRF absent/invalide, refus des requêtes `GET` mutatives).
5. Protection IDOR inter-clients sur les commandes et adresses.
6. Hachage HMAC-SHA256 des jetons en base, rotation anti-fixation à la connexion et révocation globale des sessions lors du changement de mot de passe.
7. Intégrité e-commerce : prix, frais de livraison, propriété, statut initial et stocks calculés/imposés exclusivement côté serveur.
8. Validation avancée d’upload d’images : rejet des polyglottes HTML/PNG, SVG XSS, doubles extensions (`shell.php.png`), types MIME trompeurs, fichiers tronqués, bombes dimensionnelles (`99999×99999`) et URLs Base64 en CMS.
9. Protection XSS, sanitisation `javascript:`, présence de `Content-Security-Policy` stricte par nonce, en-têtes HTTP de sécurité et absence de CORS `*`.
10. Blocage des traversées de répertoires, de l’accès aux fichiers `.db`/`.db-wal`/`.db-shm`/`.env`, des en-têtes `Host` malformés et des méthodes HTTP non autorisées (`TRACE`).
11. Limitation de débit brute-force (`429` + `Retry-After`) et réponses uniformes anti-énumération de comptes.
12. Refus de démarrage en `NODE_ENV=production` si `APP_SECRET` est faible ou laissé à la valeur d’exemple.
13. Protection DoS contre les requêtes JSON > 256 Ko et uploads > 5 Mo (HTTP `413`).
14. Résistance aux conditions de concurrence (*race condition*) sur stock limité via transactions `BEGIN IMMEDIATE`.

---

## 2. Suite de tests fonctionnels et de non-régression (`test`)

Vérifie les **26 parcours complets** (pages HTML, catalogue, 58 wilayas, panier, commandes, compte client, administration, suppression sécurisée clients/commandes, CMS *Gestion du contenu* et newsletter) :

```bash
node scripts/test.js
```
*(ou `npm test`)*

---

## 3. Audit des dépendances

Vérifie l’absence de vulnérabilités connues dans `package.json` et `package-lock.json` :

```bash
npm audit
```
*(Ou `cmd /c "npm audit"` sous PowerShell restreint)*

---

## 4. Vérification manuelle des en-têtes HTTP en local

Une fois le serveur démarré (`node src/server.js`), vous pouvez inspecter les en-têtes de sécurité retournés sur la page d’accueil :

```bash
curl.exe -I http://127.0.0.1:3000/
```

Vérifiez notamment la présence de :
- `Content-Security-Policy` (avec `script-src 'self' 'nonce-...'` et `object-src 'none'`)
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: SAMEORIGIN`
- `Cross-Origin-Opener-Policy: same-origin`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy`
- Absence de `X-Powered-By` et d’en-tête `Access-Control-Allow-Origin: *`

---

## 5. Vérification recommandée en pré-production

- Exécuter un scan DAST externe (ex. OWASP ZAP Baseline / Full Scan) contre l’URL HTTPS de pré-production avant ouverture publique.
- Vérifier que `NODE_ENV=production` active `Strict-Transport-Security` et le drapeau `Secure` sur les cookies `lh_session`, `lh_admin_session` et `lh_cart_token`.
