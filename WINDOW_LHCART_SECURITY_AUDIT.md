# BBH – Linge de Maison : Audit de sécurité et durcissement de `public/js/cart.js` (`window.LHCart`)

## 1. Constats confirmés et preuves reproduites

Une revue complète de [public/js/cart.js](file:///c:/Users/PC/Desktop/mehdi/public/js/cart.js) et de ses routes/services backend associés ([src/routes/cart.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/cart.routes.js), [src/services/cart.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/cart.service.js), [src/routes/order.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/order.routes.js), [src/services/order.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/order.service.js), [src/routes/account.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/account.routes.js)) a permis d'identifier et de reproduire avant correction les problèmes suivants :

1. **Injection d'attributs et de balises via `innerHTML` dans `cart.js` (`CART-01`, Gravité : Moyenne)** :
   - *Preuve reproduite* : `w.code = '16"><img src=x onerror=alert(1)>'` dans `loadWilayas()`, `a.id = '9"><svg onload=alert(1)>'` dans `renderCheckoutPanel()` (`#savedAddr`), ainsi que `x.id = '1"><img src=x>'` et `x.quantity = '<img src=y>'` dans `renderCart()` produisaient des balises HTML injectées non échappées dans les chaînes `innerHTML`. De même, `i.quantity` dans `showOrderConfirmation()` n'était pas validé/échappé.
2. **Validation et robustesse insuffisantes face aux réponses malformées ou volumineuses (`CART-02`, Gravité : Moyenne)** :
   - *Preuve reproduite* : `{ cart: { items: [null] } }` provoquait une exception `TypeError` dans `renderCart()`, et des tableaux surdimensionnés (> 50 lignes) n'étaient pas bornés côté client. `showOrderConfirmation()` ne vérifiait pas `order`, `order.items`, `lgc` / `lg` ni les valeurs numériques avant formatage.
3. **Validation de numéro WhatsApp dans `showOrderConfirmation()` (`CART-03`, Gravité : Faible)** :
   - *Preuve* : `publicSettings.whatsapp_number` non numérique produisait une URL `https://wa.me/?text=...` vide et le lien utilisait `rel="noopener"` sans `noreferrer`.
4. **Validation côté client, double liaison d'événements et doubles clics (`CART-04`, Gravité : Faible)** :
   - `add()`, `updateQty()`, et `setWilaya()` ne validaient pas `product_id`, `itemId` (`toPosInt`), `quantity` (`0..100`) ni `wilaya_code` (`1..58`) avant requête réseau ; `bindEvents()` n'avait pas de garde contre les appels multiples, `orderBtn.onclick` ne verrouillait pas `orderSubmitting` ni les lectures DOM optionnelles (`?.value`), et `window.LHCart` n'était pas figé par `Object.freeze()`.
5. **Contrôle agrégé du stock multi-variantes dans `cart.service.js` & gestion d'éléments `null` dans `order.service.js` (`CART-05`, Gravité : Moyenne)** :
   - *Preuve reproduite* : `POST /api/orders` avec `body.items = [null]` (sans panier en base) levait `TypeError: Cannot read properties of null (reading 'product_id')` et retournait HTTP `500` au lieu de `400`. Par ailleurs, `addItemToCart()` et `updateCartItem()` ne sommaient pas encore les quantités d'un même `product_id` réparti sur plusieurs couleurs dans le panier (seule la confirmation/création de commande le faisait).

---

## 2. Fichiers modifiés

- [public/js/cart.js](file:///c:/Users/PC/Desktop/mehdi/public/js/cart.js)
- [src/services/cart.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/cart.service.js)
- [src/services/order.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/order.service.js)
- [scripts/security-test.js](file:///c:/Users/PC/Desktop/mehdi/scripts/security-test.js) (ajout du contrôle de régression n°21 `CART-01..06`)

---

## 3. Correctifs implémentés

- **Suppression des interpolations `innerHTML` dynamiques dans [public/js/cart.js](file:///c:/Users/PC/Desktop/mehdi/public/js/cart.js)** :
  - `loadWilayas()`, `renderCheckoutPanel()` (`#checkoutAuthInfo`, `#savedAddr`), `renderCart()` (`#items` non vide) et `showOrderConfirmation()` (`#lgc`) construisent désormais leurs nœuds via `document.createElement()`, `textContent`, `setAttribute()` et `replaceChildren()`.
- **Normalisation stricte et bornage des données (`normalizeCartState`, `toPosInt`, `toNonNegInt`, `toNonNegNum`, `sanitizeWaPhone`)** :
  - Validation de `product_id` (`/^[a-zA-Z0-9_-]{1,40}$/`), `itemId > 0`, `quantity` (`1..100` pour `add`, `0..100` pour `updateQty`), `wilaya_code` (`1..58`), `MAX_CART_ITEMS = 50`, `MAX_ORDER_ITEMS = 50`, `MAX_ADDRESSES = 50`.
  - Numéro WhatsApp validé sur `8..15` chiffres (repli `213560651917`), lien `https://wa.me/<chiffres>?text=...` avec `rel="noopener noreferrer"`.
  - Gardes `eventsBound`, `orderSubmitting`, lectures DOM sécurisées (`?.value`) et `Object.freeze(...)` sur `window.LHCart`.
- **Durcissement serveur ([src/services/cart.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/cart.service.js), [src/services/order.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/order.service.js))** :
  - `addItemToCart()` et `updateCartItem()` valident `product_id` et agrègent les quantités de toutes les couleurs du même produit dans le panier avant mise à jour (`409` si dépassement de stock).
  - `createOrder()` filtre `null`/non-objets dans `body.items` pour renvoyer `400` (jamais `500`).

---

## 4. Protections backend vérifiées

- **Propriété panier, adresses et commandes** : `getCustomerAuth` / `requireCustomer` ; requêtes filtrées par `cart.id`, `customer_id = ?` (`addresses` et `orders`).
- **Création de commande (`POST /api/orders`)** : CSRF (`verifyCsrf`), validation nom/téléphone DZ/wilaya/adresse, prix unitaires et frais de livraison lus exclusivement depuis SQLite, transaction `BEGIN IMMEDIATE`, vérification agrégée du stock, vidage atomique du panier, statut initial forcé à `'Nouvelle'`.

---

## 5. Tests exécutés et résultats

1. **Vérification syntaxique (`node --check`)** : `public/js/cart.js`, `src/services/cart.service.js`, `src/services/order.service.js`, `scripts/security-test.js` → code `0`.
2. **Suite fonctionnelle ([scripts/test.js](file:///c:/Users/PC/Desktop/mehdi/scripts/test.js))** → `Tous les tests ont réussi (26/26).` (`TEST_EXIT=0`).
3. **Suite de sécurité ([scripts/security-test.js](file:///c:/Users/PC/Desktop/mehdi/scripts/security-test.js))** → `Suite de sécurité terminée : 21/21 contrôles réussis.` (`SEC_EXIT=0`), incluant le contrôle n°21 `CART-01..06`.
4. **Vérification navigateur Edge CDP (instance temporaire isolée)** → sélection de l'onglet `type === 'page'` (`http://127.0.0.1:58371/`), `cartFrozen: true`, `wlOptions: 58`, ajout `window.LHCart.add('p1', 0, 2)` → `cn: "2"`, `cartItemRows: 1`, `tot: "10 400,00 DA"`, `errors: []`, `csp: []`.

## 6. Tests non exécutés et risques résiduels

- **OWASP ZAP** : non installé dans l'environnement (`zap.bat` / `zaproxy` / `docker` absents).
- **Portée** : cet audit couvre `public/js/cart.js` et les routes panier/adresses/commandes associées et ne constitue pas une garantie globale d'absence de vulnérabilités ni une certification complète de mise en production à lui seul.
