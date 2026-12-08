# Frontend Secret Exposure Report — BBH Linge de Maison

**Audit Date:** 2026-12-06  
**Scope:** `public/js/api.js`, `public/js/products.js`, `public/js/cart.js`, `public/js/app.js` (and sibling `auth.js`, `account.js`, `admin.js` + 5 HTML pages).  
**Secrets Found:** **0**

---

## 1. Secret Search Results (`SELECT-STRING` & Manual Line-by-Line Review)

| Pattern Searched | Matches Found | Classification |
|---|---|---|
| `APP_SECRET`, `JWT_SECRET`, `SESSION_SECRET` | **0** | Not present |
| `DATABASE_URL`, `DATABASE_PASSWORD`, `.db` credentials | **0** | Not present |
| `API_SECRET`, `PRIVATE_KEY`, cloud credentials, `SMTP_PASSWORD` | **0** | Not present |
| `ADMIN_PASSWORD`, hardcoded login passwords | **0** | Not present |
| Internal host filesystem paths (`C:\...`, `/opt/...`) | **0** | Not present |
| Source maps (`.map`) / webpack debug bundles | **0** | Not present (vanilla unbundled JS) |

---

## 2. Classification of Public Items & Runtime Objects Observed

| Identifier / Artifact | Location | Classification | Security Assessment |
|---|---|---|---|
| `window.LH`, `window.LHProducts`, `window.LHCart`, `window.LHApp` | `api.js`, `products.js`, `cart.js`, `app.js` | **Public Frontend API Namespaces** | Normal modular client namespace; holds zero secrets, zero credentials, and zero privilege-bypass capabilities. |
| `window.__BBH_CMS__` | SSR injected in HTML (`server.js`) -> read in `api.js`, `app.js` | **Public CMS Configuration** | Contains only public `site_images` URLs/alt texts and active `promo_banners` (`<` escaped as `\u003c` under nonce CSP). Zero user/admin data. |
| `csrfToken` closure variable (`setCsrfToken` / `getCsrfToken`) | `public/js/api.js:2,59-65` | **Session-Bound CSRF Token** | Not a server secret. Stored **only in JS closure memory** (never `localStorage`, `sessionStorage`, `IndexedDB`, or `document.cookie`), obtained per authenticated session from `/api/auth/me` or `/api/admin/me` and bound server-side to an `HttpOnly` session cookie. |
| `/api/products`, `/api/cart*`, `/api/orders`, `/api/wilayas`, `/api/content/public`, `/api/settings/public`, `/api/newsletter`, `/api/auth/*`, `/api/addresses` | `products.js`, `cart.js`, `app.js` | **Public API Endpoints** | Normal route paths. Protected endpoints enforce `requireCustomer`/`requireAdmin`, `verifyOrigin`, `verifyCsrf`, and rate limits independently on the server. |
| Public WhatsApp fallback `'213560651917'` & fallback Unsplash image URLs | `cart.js:225`, `products.js:11-28` | **Public Business Contact & Stock Photo URLs** | Intentional public store contact number (also shown in storefront UI) and public HTTPS Unsplash URLs. |

---

## 3. Browser Storage Audit

- `localStorage`: **0 usages** across all 7 JS files.
- `sessionStorage`: **0 usages** across all 7 JS files.
- `indexedDB`: **0 usages** across all 7 JS files.
- `document.cookie`: **0 usages** across all 7 JS files (`lh_session`, `lh_admin_session`, `lh_cart_token` are all `HttpOnly` server cookies inaccessible to JavaScript).
- Password fields (`auth.js`, `account.js`, `admin.js`): read directly on submit without client storage/caching and cleared on reset/navigation.
