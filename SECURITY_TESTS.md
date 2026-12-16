# BBH – Linge de Maison : Guide et Résultats des Tests de Sécurité

**Date de dernière exécution complète :** 16 décembre 2026  
**Isolation garantie :** toutes les suites (`scripts/test.js`, `scripts/security-test.js`, et le serveur de test E2E sur `127.0.0.1:3199`) utilisent exclusivement une base SQLite et des répertoires d'upload **temporaires** dans `os.tmpdir()`. La base réelle (`database/store.db` : `10` produits, `1` commande, `1` client, `1` admin) et les répertoires `uploads/` restent strictement intacts.

> Les scripts de test refusent désormais explicitement de démarrer si `NODE_ENV=production` ou `ALLOW_PROD_TEST_RUN=1` n'est pas exclu (`process.exit(1)`).

---

## 1. Commandes d'exécution

| Suite | Commande | Résultat observé |
|---|---|---|
| Syntaxe JS | `Get-ChildItem ... \| ForEach-Object { node --check $_ }` | **`0` erreur de syntaxe** |
| Tests fonctionnels | `node scripts/test.js` (ou `npm test`) | **`26/26` OK (exit `0`)** |
| Tests sécurité & pénétration | `node scripts/security-test.js` (ou `npm run test:security`) | **`28/28` PASS (exit `0`)** |
| Audit dépendances prod | `npm.cmd audit --omit=dev` | **`0` vulnérabilité (exit `0`)** |
| Syntaxe script sauvegarde | `bash -n deploy/backup-bbh.sh` | **Exit `0`** |
| Garde-fou pré-publication | `node scripts/git-sync.js --verify-only` | **Exit `0`** |
| QA Navigateur Desktop & Mobile | Serveur isolé `:3199` (`Model: inherit`) | **100 % PASS** : Storefront, Compte, Checkout, Admin (upload PNG `32×32`, rejet SVG `400`, PNG corrompu `400`, PNG `> 5 Mio` `413`, suppression `404`) & Mobile `390x844` (`0` erreur console/CSP/HTTP inattendu) |
| Scan DAST externe (OWASP ZAP) | Non exécuté localement | **NON EXÉCUTÉ** (pré-production HTTPS non provisionnée) |

---

## 2. Couverture de `scripts/security-test.js` (28 contrôles)

1. Authentification : rejet jetons forgés, invalides et sessions expirées.
2. Contrôle d'accès & Mass Assignment : isolation stricte client / administrateur.
3. Injection SQL : requêtes paramétrées résistantes sur recherche, auth et lookup.
4. CSRF : blocage `Origin` invalide, `null`, `Sec-Fetch-Site: cross-site`, `Referer` tiers et jeton CSRF manquant/invalide.
5. IDOR : isolation stricte des commandes et adresses entre clients.
6. Sécurité des sessions : hachage HMAC-SHA256, rotation anti-fixation et révocation au changement de mot de passe.
7. Logique e-commerce : prix, frais, statut, propriété et stock strictement imposés côté serveur.
8. Upload sécurisé : JPG/PNG/WebP valides, rejet VP8X factices/polyglottes/SVG/bombes & CSP images.
9. XSS, CSP (nonce strict), en-têtes HTTP de sécurité & absence de CORS permissif.
10. Traversée de répertoires, blocage fichiers SQLite/`.env`, en-tête `Host` & méthodes HTTP.
11. Anti brute-force (`429` + `Retry-After`) & résistance à l'énumération de comptes.
12. Validation de configuration production : blocage `APP_SECRET` faible ou par défaut.
13. Protection DoS : rejet des charges JSON (> 256 Ko) et images (> 5 Mo) avec `413`.
14. Concurrence (*Race Condition*) : sérialisation `BEGIN IMMEDIATE` sans survente ni stock négatif.
15. `IND-01` : Rate limit double clé (`IP` + identifiant), proxy de confiance & récupération après fenêtre.
16. `IND-03` : Paniers anonymes : expiration, nettoyage cascade sans toucher aux clients & anti-flood.
17. `IND-05` : Décodage URL unique & blocage encodages malformés / doubles (`%ZZ`, `%252e`).
18. `IND-06` : Agrégation stock multi-variantes par produit & zéro stock négatif.
19. `IND-07` & `FE-01..05` : Échappement DOM, anti `//evil.com`, garde URL API & SSR `</script>`.
20. `APP-01..06` : `window.LHApp` URL/hash/branding/Instagram/CMS/newsletter sécurité.
21. `CART-01..06` : `window.LHCart` XSS/DOM/panier/adresse/commande & protections serveur.
22. `FRONT-001` : Validation email stricte & neutralisation export CSV newsletter (`csvCell`).
23. `BBH-AUD-01..06` : Confusion de type, dégradation d'origine, DOM `FRONT-002`, plafond `RateLimiter`, TTL admin (`43200` s) & polyglotte PNG.
24. Hardening complet : `safeNum()`, validation stricte `APP_ORIGIN` / `TRUST_PROXY` & logs `ADMIN_ACTION` sans PII.
25. Auth / RateLimit / Cookies : limite `72` octets UTF-8, mots de passe Unicode/arabes, `bcrypt` async, anti-reset IP sur connexion réussie, isolation de blocage par IP attaquante & cookies `__Host-` en production.
26. Serveur HTTP / Config / Migrations / Upload : rejet cibles `//`, validation stricte `NODE_ENV` & secrets placeholders, profondeur JSON > `20`, protection `$&` SSR, suppression métadonnées JPEG & non ré-amorçage des démos.
27. Commandes & Frontend : transitions `Livrée` terminales (`409`), réouverture `Annulée -> Confirmée`, `GET /api/cart` sans écriture DB, anti-boucle `/account` & absence d'images fallback trompeuses.
28. Scripts & Hooks : suppression de `--password` dans `create-admin.js`, garde-fou anti-exécution en production des suites de tests & détection de secrets dans `.githooks/pre-commit`.

---

## 3. Résultats détaillés des tests E2E navigateur (serveur isolé `http://127.0.0.1:3199`)

- **Desktop Storefront (`1280x800`) — PASS :** accueil, `p1..p10`, filtres catégories (`Tout`, `Bain`, `Lit`, `Déco`, `Kids`), recherche `"Serviette"`, modal produit avec emplacement neutre, sélection couleur/quantité, ajout panier (`2` unités), changement wilaya (`16 -> 31`) et persistance après rechargement.
- **Compte & Checkout — PASS :** inscription sur `/register`, redirection directe vers `/account` sans boucle `/login`, rechargement `/account`, déconnexion, reconnexion `/login`, validation commande COD (`201 Created`, suivi visible sur `/account`).
- **Administration (`/admin`) & Upload UI — PASS :**
  - Connexion admin, tableau de bord, onglets (`Articles & Stock`, `Commandes`, `Clients`, `Newsletter`, `CMS`, `Paramètres`), transition commande vers `Confirmée`, et déconnexion : **PASS**.
  - Téléversement image produit depuis l'UI : **PASS** (`e2e-swatch.png` `32×32` accepté HTTP `200`, vignette et carte boutique `/` affichées, puis image supprimée avec retour `Sans photo` et `404` serveur + fichier temporaire effacé du disque) ; rejets UI vérifiés sur SVG XSS (`400`), PNG tronqué (`400`) et PNG `> 5 Mio` (`413`) avec toast d'erreur propre.
- **Responsive Mobile (`390x844`) — PASS :** `body.scrollWidth <= 390px` (aucun débordement horizontal), ouverture tiroir navigation mobile et panier sur `/`, et consultation de `/admin` sur mobile avec conteneurs défilables propres.
- **Télémétrie relevée :** `0` erreur console JS, `0` exception non gérée, `0` violation CSP, `0` réponse HTTP `>= 400` inattendue (seuls rejets attendus : `400` SVG, `400` PNG tronqué, `413` PNG `> 5 Mio`, et `404` après suppression ; `1` requête annulée `status: 0` bénigne lors d'un changement rapide d'onglet admin).
