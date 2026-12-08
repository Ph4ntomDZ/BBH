# BBH – Linge de Maison : Audit de sécurité dédié de `window.LH`

## 1. Périmètre et réutilisation de l'audit précédent

Cet audit cible spécifiquement la bibliothèque partagée `window.LH` ([public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js)), ses fonctions internes et publiques, ainsi que l'ensemble de ses points d'appel dans les **7** fichiers JavaScript du front-end :

- [public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js) (définition de `window.LH` + écouteur `DOMContentLoaded` sur `applyCmsBranding`)
- [public/js/app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js) (`esc`, `safeHref`, `safeImgUrl`, `api`, `setCsrfToken`, `showToast`, `applyCmsBranding`)
- [public/js/products.js](file:///c:/Users/PC/Desktop/mehdi/public/js/products.js) (`esc`, `safeColor`, `applySwatches`, `safeImgUrl`, `fmt`, `fmtDate`, `api`, `showToast`)
- [public/js/cart.js](file:///c:/Users/PC/Desktop/mehdi/public/js/cart.js) (`esc`, `safeColor`, `applySwatches`, `safeImgUrl`, `fmt`, `api`, `showToast`)
- [public/js/auth.js](file:///c:/Users/PC/Desktop/mehdi/public/js/auth.js) (`api`)
- [public/js/account.js](file:///c:/Users/PC/Desktop/mehdi/public/js/account.js) (`esc`, `safeColor`, `applySwatches`, `fmt`, `fmtDateTime`, `api`, `setCsrfToken`, `showToast`, `confirmDialog`)
- [public/js/admin.js](file:///c:/Users/PC/Desktop/mehdi/public/js/admin.js) (`esc`, `safeColor`, `applySwatches`, `safeImgUrl`, `fmt`, `fmtDate`, `fmtDateTime`, `api`, `setCsrfToken`, `showToast`, `confirmDialog`, `window.LH.applyCmsBranding`)

Les contrôles déjà audités et corrigés dans le cadre des précédents livrables (`FE-01` à `FE-05`) n'ont pas été dupliqués ni annulés ; leurs résultats restent acquis en complément du présent document :
- [FRONTEND_JAVASCRIPT_SECURITY_AUDIT.md](file:///c:/Users/PC/Desktop/mehdi/FRONTEND_JAVASCRIPT_SECURITY_AUDIT.md)
- [FRONTEND_SECRET_EXPOSURE_REPORT.md](file:///c:/Users/PC/Desktop/mehdi/FRONTEND_SECRET_EXPOSURE_REPORT.md)
- [FRONTEND_XSS_AND_DOM_SECURITY_REPORT.md](file:///c:/Users/PC/Desktop/mehdi/FRONTEND_XSS_AND_DOM_SECURITY_REPORT.md)
- [FRONTEND_API_SECURITY_REPORT.md](file:///c:/Users/PC/Desktop/mehdi/FRONTEND_API_SECURITY_REPORT.md)
- [FRONTEND_SECURITY_TEST_RESULTS.md](file:///c:/Users/PC/Desktop/mehdi/FRONTEND_SECURITY_TEST_RESULTS.md)

---

## 2. Inventaire de l'API `window.LH`

`window.LH` expose **14** propriétés publiques encapsulées dans une IIFE avec la variable privée de fermeture `csrfToken` (jamais stockée dans `localStorage`, `sessionStorage`, `IndexedDB` ni `document.cookie`), et **2** helpers internes (`stripCtrl`, `isRelativeSafePath`) :

| Symbole | Visibilité | Rôle de sécurité |
| --- | --- | --- |
| `stripCtrl` | Interne (`api.js`) | Supprime les caractères de contrôle ASCII `[\u0000-\u001f\u007f]+` avant validation d'URL |
| `isRelativeSafePath` | Interne (`api.js`) | Autorise uniquement un chemin relatif débutant par `/` sans second `/` ni `\` ni caractères de contrôle |
| `esc` | Public | Échappement HTML (`&`, `<`, `>`, `"`, `'`) pour les injections dans des gabarits DOM |
| `safeColor` | Public | Filtrage strict des couleurs CSS de pastilles/variantes |
| `applySwatches` | Public | Application sécurisée des couleurs via CSSOM (`style.background`) sans attribut `style=` inline (conforme CSP strict sans `'unsafe-inline'`) |
| `safeHref` | Public | Validation de liens (`#` ancre, chemin relatif sûr, ou `http:` / `https:`) |
| `safeImgUrl` | Public | Validation d'URL d'image (chemin relatif sûr ou `http:` / `https:`) |
| `fmt` | Public | Formatage numérique de prix |
| `fmtDate` | Public | Formatage de date avec repli échappé |
| `fmtDateTime` | Public | Formatage date/heure avec repli échappé |
| `setCsrfToken` | Public | Stockage du jeton CSRF en mémoire de fermeture uniquement |
| `getCsrfToken` | Public | Lecture du jeton CSRF en mémoire (`0` appelant externe identifié ; conservé pour compatibilité d'API) |
| `showToast` | Public | Notification toast sécurisée |
| `api` | Public | Enveloppe `fetch` same-origin uniquement, garde URL, `AbortController` timeout, `redirect: 'error'`, injection automatique de l'en-tête CSRF |
| `confirmDialog` | Public | Boîte de dialogue de confirmation sans `innerHTML` non échappé |
| `applyCmsBranding` | Public | Application du branding CMS côté client et via `DOMContentLoaded` |

---

## 3. Constats spécifiques à `window.LH` et corrections appliquées

| ID | Gravité | Fichier(s) concerné(s) | Description et remédiation | Statut |
| --- | --- | --- | --- | --- |
| `LH-01` | Moyenne | [public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js#L19-L46), [public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js#L91), [src/services/content.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/content.service.js#L18-L21) | **Contournement de validation d'URL par caractères de contrôle :** une chaîne telle que `/\n/evil.example` ou `/\t/evil.example` passait le test `/^\/(?![/\\])/` avant que le parseur HTML du navigateur ne supprime les caractères de contrôle, créant une URL protocol-relative (`//evil.example`). Ajout de `stripCtrl = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, '').trim()` avant `isRelativeSafePath` dans `safeHref`, `safeImgUrl`, `api`, et dans `sanitizeLinkUrl` côté serveur. | **FIXED & VERIFIED** |
| `LH-02` | Faible (Défense en profondeur) | [public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js#L50-L62) | **Repli non échappé sur dates invalides :** lorsque `new Date(iso)` produisait `NaN` (`Number.isNaN(d.getTime())`), `fmtDate` et `fmtDateTime` renvoyaient la valeur brute au lieu d'une chaîne échappée. Désormais coercition par `String(iso)` puis retour via `esc(str)`. | **FIXED & VERIFIED** |
| `LH-03` | Moyenne | [public/js/api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js#L204) | **Altération d'exécution (gadget tampering / monkey-patching) sur `window.LH` :** l'espace de noms `window.LH` était mutable après chargement. L'export final est désormais figé par `Object.freeze({ esc, safeColor, applySwatches, safeHref, safeImgUrl, fmt, fmtDate, fmtDateTime, setCsrfToken, getCsrfToken, showToast, api, confirmDialog, applyCmsBranding })`. | **FIXED & VERIFIED** |
| `LH-04` | Faible | [public/js/admin.js](file:///c:/Users/PC/Desktop/mehdi/public/js/admin.js#L2), [public/js/admin.js](file:///c:/Users/PC/Desktop/mehdi/public/js/admin.js#L25-L29), [public/js/admin.js](file:///c:/Users/PC/Desktop/mehdi/public/js/admin.js#L493), [public/js/admin.js](file:///c:/Users/PC/Desktop/mehdi/public/js/admin.js#L1114), [public/js/admin.js](file:///c:/Users/PC/Desktop/mehdi/public/js/admin.js#L1151), [public/js/admin.js](file:///c:/Users/PC/Desktop/mehdi/public/js/admin.js#L1347), [public/js/account.js](file:///c:/Users/PC/Desktop/mehdi/public/js/account.js#L223-L229) | **Durcissement des appelants frères (`admin.js` et `account.js`) :** passage par `safeImgUrl()` sur les rendus d'images restants dans `admin.js` (`getThumbUrl`, `renderImages`, `renderSlotCard`, `renderPromoCard`, `openPromoModal`), et encadrement de la déconnexion dans `account.js` par `try/catch` avec réinitialisation explicite `setCsrfToken(null)` avant redirection. | **FIXED & VERIFIED** |

---

## 4. Vérifications et preuves d'exécution (après la dernière modification)

1. **Vérification syntaxique JavaScript (`node --check`)** sur `public/js/*.js` et `src/services/content.service.js` :
   - Résultat : `Syntax check OK on all JS files` (code de sortie `0`).
2. **Suite de tests fonctionnels (`node scripts/test.js`)** :
   - Résultat : `Tous les tests ont réussi (26/26).` (code de sortie `0`).
3. **Suite de tests de sécurité (`node scripts/security-test.js`)** :
   - Résultat : `Suite de sécurité terminée : 19/19 contrôles réussis.` (code de sortie `0`).
   - Inclut le contrôle n°19 (`[PASS] 19. IND-07 & FE-01..05 Échappement DOM, anti //evil.com, garde URL API & SSR </script>`), couvrant `esc`, `safeColor`, `applySwatches`, `safeHref`, `safeImgUrl`, `fmtDate('<script>alert(1)</script>') === '&lt;script&gt;alert(1)&lt;/script&gt;'`, `fmtDateTime('<img src=x>') === '&lt;img src=x&gt;'`, `safeHref('/\n/evil.example') === '#shop'`, `safeImgUrl('/\t/evil.example/a.png') === ''`, `api`, et `Object.isFrozen(vmWindow.LH) === true`.
4. **Vérification navigateur réel (Headless Chrome 158 via CDP sur base SQLite temporaire isolée)** :
   - Résultat : `{"lhBrowserVerify":"PASSED","frozen":true,"immutabilityEnforced":true,"adminCmsCards":13,"cspViolations":0}` (code de sortie `0`).

> [!NOTE]
> Les résultats ci-dessus valident précisément le périmètre testé (`window.LH` et ses points d'appel dans les 7 scripts front-end et `content.service.js`) et ne constituent pas une garantie absolue de sécurité hors de ce périmètre.
