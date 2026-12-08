# BBH – Linge de Maison : Audit de sécurité ciblé de `app.js` (`window.LHApp`)

## 1. Synthèse de la revue

Une revue de sécurité ciblée a été conduite sur [public/js/app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js) (`window.LHApp`) ainsi que sur ses dépendances directes côté client ([public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js), [public/js/products.js](file:///c:/Users/PC/Desktop/mehdi/public/js/products.js), [public/index.html](file:///c:/Users/PC/Desktop/mehdi/public/index.html)) et côté serveur ([src/services/content.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/content.service.js), [src/routes/admin.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/admin.routes.js), [src/routes/product.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/product.routes.js), [src/middleware/rateLimit.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/rateLimit.js), [src/utils/validate.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/validate.js), [src/middleware/csrf.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/csrf.js)).

---

## 2. Constats détaillés (points 1 à 9)

### 1. Normalisation d'URL, `//` et antislashs `\` dans `safeHref()` et `safeImgUrl()` — **Faille confirmée (`APP-01`, Gravité : Moyenne)**
- **Preuve reproduite avant correction :**
  - `window.LH.safeHref('/shop\\..\\admin')` renvoyait `'/shop\\..\\admin'` (seul `val[1]` était vérifié par `/^\/(?![/\\])/`).
  - `window.LH.safeImgUrl('/uploads\\x.png')` renvoyait `'/uploads\\x.png'`.
  - Les informations d'identification embarquées (`https://user:pass@...`) et les antislashs dans les URL externes n'étaient pas explicitement rejetés avant normalisation.
- **Correction appliquée :**
  - [public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js#L19-L54) : `isRelativeSafePath` rejette désormais tout `\` sur l'ensemble du chemin (`!val.includes('\\')`). `safeHref()` et `safeImgUrl()` rejettent `val.includes('\\')`, interdisent `p.username || p.password` et canonisent les URL valides via `p.href`.
  - [src/services/content.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/content.service.js#L43-L59) : `sanitizeLinkUrl()` applique les mêmes rejets (`\`, `..`, userinfo).

### 2. Politique d'URL des bannières promotionnelles CMS (liens et images) — **Faille confirmée (`APP-02`, Gravité : Moyenne)**
- **Preuve reproduite avant correction :**
  - `window.LH.safeImgUrl('https://tracker.evil.example/px.png')` renvoyait `'https://tracker.evil.example/px.png'` et `isSafeCmsImageUrl('https://tracker.evil.example/px.png')` renvoyait `true` côté serveur, autorisant des domaines externes arbitraires non alignés avec la CSP (`img-src 'self' https://images.unsplash.com blob:`).
  - Les liens promotionnels acceptaient `http://` non chiffré et n'appliquaient pas de liste blanche explicite d'hôtes externes ni `noreferrer` (`rel="noopener"` uniquement dans `app.js`).
- **Correction appliquée :**
  - **Images :** `safeImgUrl()` ([public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js#L36-L54)) n'autorise que `/uploads/...` et `/images/...` (sans `..` ni `\`), `blob:<origin>/` (prévisualisations admin uniquement), la même origine HTTPS, ou l'hôte explicite `images.unsplash.com`. Côté client CMS ([app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js#L40-L45)), `safeCmsImgUrl()` interdit en plus `blob:`. Côté serveur ([content.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/content.service.js#L14-L28)), `isSafeCmsImageUrl()` restreint les images distantes à `https://images.unsplash.com`.
  - **Liens promotionnels :** `safePromoHref()` ([public/js/app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js#L47-L68)) et `sanitizeLinkUrl()` ([content.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/content.service.js#L43-L59)) autorisent uniquement les ancres `#...` valides, les chemins relatifs internes sûrs (sans `//`, `\` ni `..`), ou des URL `https:` sans userinfo vers la même origine, `instagram.com` / `*.instagram.com`, `wa.me` ou `api.whatsapp.com`. Les liens externes s'ouvrent avec `target="_blank" rel="noopener noreferrer"`.

### 3. Validation du logo et du favicon CMS dans `applyCmsBranding()` — **Faille confirmée (`APP-03`, Gravité : Moyenne)**
- **Preuve reproduite avant correction :**
  - `applyCmsBranding({ images: { site_logo: 'https://evil.example/favicon.png' } })` assignait `'https://evil.example/favicon.png'` à `<link rel="icon">` et aux balises `<img>` du logo. Les URI `blob:` et les chemins relatifs non applicatifs étaient également acceptés.
- **Correction appliquée :**
  - [public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js#L195-L210) : `applyCmsBranding()` valide la structure (`cms` et `cms.images` objets non-tableaux, `site_logo` de type `string`) et n'accepte que les ressources locales `/uploads/cms/<hex>.(jpg|jpeg|png|webp)` ou `/images/<nom>.(jpg|jpeg|png|webp|ico)`.
  - [src/services/content.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/content.service.js#L102-L106) : `updateSiteImage()` applique la même règle stricte `isSafeLocalAssetImageUrl()` lorsque `slotKey === 'site_logo'`.

### 4. Restriction de l'URL Instagram au domaine légitime — **Faille confirmée (`APP-04`, Gravité : Moyenne)**
- **Preuve reproduite avant correction :**
  - [public/js/app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js) acceptait tout lien `http://` ou `https://` (`https://evil.example/phish`) pour `#igLink`, et [src/routes/admin.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/admin.routes.js) l'enregistrait sans vérifier le nom d'hôte.
- **Correction appliquée :**
  - [public/js/app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js#L25-L38) & [lignes 165-171](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js#L165-L171) : `safeInstagramUrl()` exige `https:`, absence de `username`/`password`, et `hostname === 'instagram.com'` ou `.endsWith('.instagram.com')` (ex. `www.instagram.com`, `m.instagram.com`), puis applique `rel="noopener noreferrer"`. Sinon le lien par défaut du HTML reste inchangé.
  - [src/routes/admin.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/admin.routes.js#L441-L458) : validation identique côté serveur lors de la mise à jour des paramètres (`instagram_url`).

### 5. Validation des identifiants produit issus de `location.hash` — **Durcissement / Gap confirmé (`APP-05`, Gravité : Faible)**
- **Analyse & preuve :**
  - Avant correction, `location.hash.slice(9)` et `t.dataset.i` étaient passés directement à `window.LHProducts.openProductModal()` sans décodage protégé ni contrôle de format, provoquant des appels `/api/products/...` inutiles voire des `403` (`hasUnsafePathChars`) sur des fragments malveillants (`#produit-../../admin`, `#produit-%ZZ`, chaînes surdimensionnées).
- **Correction appliquée :**
  - [public/js/app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js#L8-L23), [ligne 251](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js#L251) & [ligne 352](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js#L352) : `extractValidProductId()` décode dans un `try/catch` et impose `/^[a-zA-Z0-9_-]{1,40}$/` avant d'appeler `openProductModal()`.
  - [src/routes/product.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/product.routes.js#L20-L21) : court-circuite immédiatement en `404` si l'identifiant ne correspond pas à `/^[a-zA-Z0-9_-]{1,40}$/`.

### 6. Revue des usages `innerHTML` et contextualisation de l'échappement — **Vérifié sûr + Durcissement (`APP-06`, Gravité : Faible)**
- **Audit de chaque `innerHTML` dans `app.js` :**
  - `renderAuthHeader()` : `esc(customer.full_name)` en contenu texte, lien statique `/account`. Aucune injection possible.
  - `#promoBannersWrap` dans `applyCmsContent()` : les URL (`href`, `imgSrc`) sont d'abord validées par `safePromoHref()` et `safeCmsImgUrl()`, puis échappées pour attribut HTML via `esc()` ; `title` et `subtitle` sont vérifiés de type `string`, bornés et échappés par `esc()`.
  - `#lgc` (modale légale) : clé `t.dataset.leg` durcie via `Object.prototype.hasOwnProperty.call(LEG, t.dataset.leg)` ([app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js#L255)) afin d'écarter tout accès aux propriétés héritées du prototype (`toString`, `constructor`), puis rendu via `esc()`.

### 7. Vérification CSRF sur toutes les requêtes modifiant l'état — **Vérifié conforme (Aucune vulnérabilité)**
- **Constat vérifié dans le code backend réel :**
  - Requêtes initiées par `app.js` :
    - `POST /api/auth/logout` : envoyé via `api()` avec `X-CSRF-Token` en mémoire et `credentials: 'same-origin'` ; [src/routes/auth.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/auth.routes.js#L123-L126) applique `verifyOrigin(req)` + `verifyCsrf(req, res, { csrfToken })`.
    - `POST /api/newsletter` : action publique anonyme ; [src/routes/product.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/product.routes.js#L50-L51) applique `verifyOrigin(req)` (bloquant `Sec-Fetch-Site: cross-site`, `Origin` tiers, `Origin: null` et `Referer` tiers).
  - Toutes les routes authentifiées restantes ([cart.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/cart.routes.js#L26-L33), [order.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/order.routes.js#L13), [account.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/account.routes.js#L23), [admin.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/admin.routes.js#L90-L104)) vérifient `verifyOrigin` et `verifyCsrf` pour les méthodes non-`GET`.

### 8. Sécurité de la soumission newsletter (validation, anti-abus, limitation de débit) — **Durcissement appliqué (Gravité : Faible)**
- **Faiblesses identifiées avant correction :**
  - [src/utils/validate.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/validate.js) utilisait une expression trop permissive (`isValidEmail('a@b..c') === true`) et `product.routes.js` tronquait `body.email` à 160 caractères avant validation au lieu de rejeter les entrées trop longues ou non-chaînes.
  - Absence de limitation de débit par adresse e-mail ciblée (seule la limite IP `10`/15 min était en place).
- **Correction appliquée :**
  - [src/utils/validate.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/validate.js#L1-L13) : rejet des types non-`string`, caractères de contrôle, doubles points `..`, parties locales > 64 caractères et longueurs > 160.
  - [src/middleware/rateLimit.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/rateLimit.js#L69-L70) & [src/routes/product.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/product.routes.js#L53-L61) : validation stricte avant troncature (`400`) + ajout de `newsletterEmailLimiter` (`max: 3` par fenêtre/e-mail) en complément de `newsletterLimiter` par IP.
  - [public/js/app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js#L298-L310) : validation syntaxique/longueur et gardes DOM avant soumission.

### 9. Résilience aux données CMS malformées ou surdimensionnées — **Bug/DoS client confirmé (`APP-06`, Gravité : Moyenne)**
- **Preuve reproduite avant correction :**
  - `window.__BBH_CMS__ = { images: {}, promos: [null] }` levait `TypeError: Cannot read properties of null (reading 'link_url')` dans `applyCmsContent()` et interrompait `window.LHApp.init()` avant le chargement des produits, du panier et des écouteurs d'événements.
  - `cms.promos` n'avait aucune borne de taille et acceptait des types primitifs (`cms.images` non-objet, tableaux ou chaînes).
- **Correction appliquée :**
  - [public/js/app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js#L180-L240) : contrôle strict des types (`!Array.isArray(...)`, `typeof ... === 'object'`, `typeof title === 'string'`), filtrage des entrées `null`/non-objet, borne à `MAX_CMS_PROMOS = 20` côté client (et `LIMIT 20` SQL dans `getPublicContent()` de [content.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/content.service.js#L71)), masquage propre de `#promoBannersWrap` si aucune bannière valide ne subsiste.

---

## 3. Fichiers modifiés

- [public/js/app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js)
- [public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js)
- [src/services/content.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/content.service.js)
- [src/routes/admin.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/admin.routes.js)
- [src/routes/product.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/product.routes.js)
- [src/middleware/rateLimit.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/rateLimit.js)
- [src/utils/validate.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/validate.js)
- [scripts/security-test.js](file:///c:/Users/PC/Desktop/mehdi/scripts/security-test.js)

---

## 4. Résultats des tests (après dernière modification)

1. **Vérification syntaxique (`node --check`)** sur `public/js/*.js`, `src/**/*.js`, `scripts/*.js` :
   - Résultat : `Syntax check OK` (code de sortie `0`).
2. **Suite fonctionnelle ([scripts/test.js](file:///c:/Users/PC/Desktop/mehdi/scripts/test.js))** :
   - Résultat : `Tous les tests ont réussi (26/26).` (code de sortie `0`).
3. **Suite de sécurité ([scripts/security-test.js](file:///c:/Users/PC/Desktop/mehdi/scripts/security-test.js))** :
   - Résultat : `Suite de sécurité terminée : 20/20 contrôles réussis.` (code de sortie `0`), incluant le nouveau contrôle n°20 (`APP-01..06 window.LHApp URL/hash/branding/Instagram/CMS/newsletter sécurité`).

---

## 5. Risques résiduels et hypothèses

- **Énumération limitée sur `/api/newsletter` :** l'API distingue une nouvelle inscription (`201`) d'un e-mail déjà abonné (`200`, comportement conservé pour compatibilité fonctionnelle). Ce risque est atténué par les deux limiteurs (`10` requêtes/IP et `3` requêtes/e-mail par fenêtre de 15 minutes), et l'absence de CAPTCHA laisse une exposition résiduelle face à des botnets distribués ciblant des adresses distinctes.
- **Portée externe des bannières CMS :** restreindre les liens promotionnels externes à la même origine, Instagram et WhatsApp protège contre l'hameçonnage arbitraire ; si une future campagne nécessite un partenaire externe tiers, son domaine devra être ajouté explicitement dans `safePromoHref()` et `isAllowedPromoLinkHost()`.
- **Portée des tests :** les tests d'intégration et de simulation `vm` vérifient précisément le comportement des modules audités et ne garantissent pas l'absence de vulnérabilités dans des composants non testés ou l'infrastructure d'hébergement.
