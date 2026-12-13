# BBH – Linge de Maison : Complete End-to-End Security Audit

**Audit Date:** 2026-12-10  
**Scope:** Full-stack source code, frontend DOM/JS/HTML/CSS, Node.js runtime & HTTP server, APIs, authentication, cookies/sessions, cryptography, SQLite database & transactions, file uploads, dependencies, network/HTTP security headers, hosting compatibility, and e-commerce business logic.  
**Repository:** `c:\Users\PC\Desktop\mehdi` (Node.js `v26.13.1`, pure `node:http` + `node:sqlite` + `bcryptjs@2.4.3`).  
**Important Disclaimer:** Zero vulnerabilities cannot be guaranteed, and passing automated or local dynamic tests does not prove complete security. Production hosting, TLS termination, DNS, and off-site backups remain external to the local workspace and are clearly disclosed as unverified live infrastructure.

---

## 1. Executive Summary

- **Verdict:** **CONDITIONALLY READY FOR PRODUCTION** *(Application code, frontend escaping, session/CSRF controls, SQLite transactions, and upload parsing are verified and hardened locally; production launch remains gated on server/reverse-proxy provisioning, production `.env` separation, credential rotation, TLS/DNS configuration, and automated off-site SQLite backups.)*
- **New Issues Discovered & Remediated in This Audit (`BBH-AUD-01` .. `BBH-AUD-06` + `FRONT-002`):**
  - `BBH-AUD-01` (`Medium`): Unhandled `TypeError: Cannot convert object to primitive value` -> `HTTP 500` on malformed JSON payloads (`{ "toString": null }`) across `cleanText`, `normalizePhone`, `maskEmail`, and password handlers; plus missing prototype-key stripping (`__proto__`, `constructor`, `prototype`) in `readJsonBody()`. **Fixed & Retested.**
  - `BBH-AUD-02` (`Medium`): CSRF origin protocol downgrade (`http://` allowed even when `APP_ORIGIN` is `https://`) and arbitrary `Host` match when `APP_ORIGIN` is set in `isAllowedOriginUrl()`. **Fixed & Retested.**
  - `BBH-AUD-03` / `FRONT-002` (`Low`): Unescaped numeric/ID interpolations inside `innerHTML` in `public/js/products.js`, `public/js/account.js`, and `public/js/admin.js` (confirmed via `vm` with `"><img src=x onerror=alert(1)>`). **Fixed & Retested.**
  - `BBH-AUD-04` (`Low`): Unbounded in-memory `RateLimiter` `Map` growth + per-request O(N) pruning scan above 4,000 entries within a window; missing rate limiter on authenticated admin upload routes. **Fixed & Retested.**
  - `BBH-AUD-05` (`Low`): Admin session TTL identical to customer 7-day TTL (`168h` -> reduced to `12h` via `ADMIN_SESSION_TTL_HOURS`), missing startup HTTPS/`NODE_ENV` mismatch warning, PNG trailing polyglot data >64B after `IEND`, missing `PRODUCT_ID_RE` validation on admin `PUT`/`DELETE`, missing `noreferrer` on 7 `target="_blank"` anchors in `public/index.html`, and missing `try/catch` on admin logout handler. **Fixed & Retested.**
  - `BBH-AUD-06` (`Low / Reliability`): Every anonymous `GET /api/cart` acquired a SQLite write lock (`DELETE` + `UPDATE`) even when no carts were expired and the visitor cart TTL was fresh. **Fixed & Retested.**
- **Verification After Final Edits:**
  - `node --check` on all 33 JS files: `0` errors.
  - `node scripts/test.js`: **26/26 passed** (`TEST_EXIT=0`).
  - `node scripts/security-test.js`: **23/23 security test groups passed** (`SEC_EXIT=0`).
  - Live Headless Chrome CDP verification: **0 CSP violations**, **0 console errors**, `HttpOnly` verified (`document.cookie === ''` after customer & admin login).
  - `npm audit --json`: **0 known vulnerabilities** (`bcryptjs@2.4.3` only).

---

## 2. Architecture Map & Data Flow

```text
[Browser: Chrome / Mobile]
   │  HTTPS (Prod via Nginx/Caddy) / HTTP localhost:3000 (Dev)
   │  Pages: / (index.html), /login, /register, /account, /admin
   │  Frontend JS: api.js -> { products.js, cart.js, app.js | auth.js | account.js | admin.js }
   ▼
[HTTP Server: src/server.js]
   │  Security Headers + Per-Response Nonce CSP + Host Validation + Path Traversal Guard
   ├── Static Assets: public/{css,js,images} & /uploads/{products,cms} (sandbox CSP + CORP)
   └── /api/* Router (CSP: default-src 'none'; frame-ancestors 'none')
         ├── src/middleware/csrf.js       (verifyOrigin + constant-time X-CSRF-Token)
         ├── src/middleware/rateLimit.js  (Dual-key IP + account/email limiters, bounded Map)
         ├── src/middleware/auth.js       (lh_session, lh_admin_session, HMAC-SHA256 DB lookup)
         └── Routes:
               ├── src/routes/auth.routes.js     (/api/auth/*)
               ├── src/routes/product.routes.js  (/api/products*, /api/wilayas, /api/settings/public, /api/content/public, /api/newsletter)
               ├── src/routes/cart.routes.js     (/api/cart*)
               ├── src/routes/order.routes.js    (/api/orders*)
               ├── src/routes/account.routes.js  (/api/account*, /api/addresses*)
               └── src/routes/admin.routes.js    (/api/admin/*)
                     │
                     ▼
               [Services: cart, content, order, product, upload]
                     │
                     ▼
               [SQLite WAL: database/database.js -> database/store.db]
                 + Local Disk: uploads/products/, uploads/cms/
   └── External Browser-Side Integrations Only:
         ├── Google Fonts CSS/WOFF2 (fonts.googleapis.com / fonts.gstatic.com via CSP)
         ├── Unsplash CDN images (images.unsplash.com allowlisted in CSP & CMS)
         ├── Instagram profile outbound links (https://*.instagram.com, noopener noreferrer)
         └── WhatsApp Click-to-Chat link (https://wa.me/<sanitized_digits>)
```

*No server-to-external-API outbound network calls, payment gateways, or SMTP clients exist in the backend.*

---

## 3. Project Inventory (Phase 0)

- **Backend Entry & Core (`src/`):** `src/server.js`, `src/config.js`, `src/middleware/{auth,csrf,rateLimit}.js`, `src/routes/{auth,product,cart,order,account,admin}.routes.js`, `src/services/{cart,content,order,product,upload}.service.js`, `src/utils/{crypto,http,securityLog,validate,wilayas}.js`.
- **Database (`database/`):** `database/database.js`, `database/schema.sql`, `database/store.db` (`151,552 B`), `-wal`, `-shm`.
- **Frontend (`public/`):** `index.html`, `login.html`, `register.html`, `account.html`, `admin.html`, `css/{style,auth,account,admin}.css`, `js/{api,products,cart,app,auth,account,admin}.js`, `images/bbh-logo.jpg`.
- **Scripts (`scripts/`):** `migrate.js`, `create-admin.js`, `test.js`, `security-test.js`.
- **Config & Metadata:** `package.json`, `package-lock.json`, `.env` (untracked), `.env.example`, `.gitignore`, `README.md`.
- **Dead / Legacy Observation:** `public/css/account.css` is marked legacy compatibility and is not referenced by `public/account.html` (which loads `style.css` + `auth.css`); only `public/admin.html` still loads `account.css`.

---

## 4. Detailed Audit Findings Across All Examined Domains

### 4.1 Frontend Audit (Phase 1)
- **Verified Controls:**
  - Central escaping (`esc()` escaping `& < > " '`), CSS hex color sanitization (`safeColor()` + CSSOM `applySwatches()`), URL validation (`safeHref()`, `safeImgUrl()`, `safeInstagramUrl()`, `safePromoHref()`), strict relative `/api/*` restriction + `redirect: 'error'` + 25s `AbortController` timeout in `window.LH.api()`.
  - Zero `eval`, `new Function`, `document.write`, `outerHTML`, `insertAdjacentHTML`, `localStorage`, `sessionStorage`, source maps, or `http://` external references in `public/`.
  - `carts` / checkout confirmation in `public/js/cart.js` builds DOM via `document.createElement` + `textContent` and sanitizes `whatsapp_number` digits.
  - Auth UI hides/shows panels purely for UX while backend enforces `401` / `403` on every protected API endpoint.
- **Confirmed Issues Fixed:**
  - **`BBH-AUD-03` (`FRONT-002`, Low):** `public/js/products.js`, `public/js/account.js`, `public/js/admin.js` interpolated numeric IDs, counts, stocks, fees, and wilaya codes directly into `innerHTML`. Remediated via `toInt()` numeric coercion and `esc()`.
  - **`BBH-AUD-05` (Frontend subset, Low):** 7 `target="_blank"` anchors in `public/index.html` lacked `noreferrer`, `app.js` only updated `#igLink` instead of all Instagram anchors, and `admin.js` `admLogoutBtn.onclick` lacked `try/catch`. Fixed.

### 4.2 Backend, Node.js, HTTP Server & API Audit (Phases 2 & 3)
- **Verified Controls:**
  - Pure `node:http` with `ALLOWED_METHODS = Set(['GET','HEAD','POST','PUT','DELETE'])`, `isValidHostHeader`, single `decodeURIComponent`, `hasUnsafePathChars`, 256 KB JSON cap (`413`), 5 MB upload cap (`413`), and Slowloris socket timeouts (`requestTimeout=30s`, `headersTimeout=10s`, `keepAliveTimeout=5s`, `maxHeadersCount=64`).
  - All 6 route files enforce parameterized SQLite queries, explicit field allowlists (immune to mass assignment), BOLA/IDOR ownership filters (`customer_id = ?` on `/api/orders/:id`, `/api/addresses/:id`), and uniform `401`/`403`/`404` status handling.
  - Server computes all product prices, wilaya delivery fees, subtotals, totals, initial order statuses (`'Nouvelle'`), and ownership (`customer.id`), ignoring client-supplied totals/prices/discounts/IDs.
- **Confirmed Issues Fixed:**
  - **`BBH-AUD-01` (Medium):** JSON objects overriding `toString` (`{"toString": null}`) triggered unhandled `TypeError` -> `HTTP 500` in `cleanText`, `normalizePhone`, `maskEmail`, password checks, `sanitizeImages`, and `content.service.js`; `readJsonBody` now strips `__proto__`, `constructor`, `prototype` keys recursively.
  - **`BBH-AUD-04` (Low):** Bounded `RateLimiter` `Map` (`maxEntries = 10000`, throttled pruning + FIFO eviction) and added `adminUploadLimiter` (`max: 100`) on `/api/admin/uploads` and `/api/admin/content/upload`.
  - **`BBH-AUD-05` (API subset, Low):** Enforced `PRODUCT_ID_RE` on `PUT`/`DELETE /api/admin/products/:id`.

### 4.3 Authentication, Passwords, Sessions, Cookies & CSRF (Phase 4)
- **Verified Controls:**
  - `bcryptjs` (`BCRYPT_ROUNDS = 12`) with `verifyPasswordConstantTime()` (`DUMMY_BCRYPT_HASH`) resisting email enumeration timing oracles.
  - Cookies: `lh_session` (customer, `168h`), `lh_admin_session` (admin, now `12h` via `ADMIN_SESSION_TTL_HOURS`), `lh_cart_token` (anonymous visitor cart, `720h`). All emit `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain` (host-only), and `Secure` when `NODE_ENV=production`.
  - Session tokens are 256-bit CSPRNG hex strings (`generateToken(32)`) stored only as HMAC-SHA256 digests (`hashToken`), rotated on login/register (`rotateSession`), invalidated globally on password change (`invalidateAllUserSessions`), and purged on expiry or logout.
  - Dual-layer CSRF defense: `verifyOrigin` (`Sec-Fetch-Site`, `Origin`, `Referer`) + constant-time `X-CSRF-Token` tied to `session.csrf_token`.
- **Confirmed Issues Fixed:**
  - **`BBH-AUD-02` (Medium):** `isAllowedOriginUrl()` in `src/middleware/csrf.js` tightened so configured `https://` `APP_ORIGIN` rejects `http://` protocol-downgrade `Origin` headers even when `Host` matches, and in `IS_PROD` strictly enforces exact `APP_ORIGIN` match.
  - **`BBH-AUD-05` (Session/Config subset, Low):** Separated `ADMIN_SESSION_TTL_HOURS` (`12h` default) and added startup warning if `APP_ORIGIN` starts with `https://` while `NODE_ENV !== 'production'`.

### 4.4 Cryptography, Secrets & Privacy (Phases 5 & 13)
- **Verified Controls:**
  - `APP_SECRET` enforced `>= 32` chars and rejected if placeholder in `NODE_ENV=production`. `.env` contains a 44-char non-placeholder `APP_SECRET`, is ignored by `.gitignore`, and never committed to Git.
  - Security logger (`src/utils/securityLog.js`) masks emails and drops keys matching `/pass|secret|token|cookie|hash|csrf/i`.
  - Admin and customer APIs never expose `password_hash`, raw `session_token_hash`, or `csrf_token` across unauthorized contexts.
- **Privacy & Compliance Notes (Algeria Law 18-07 / General):**
  - Collects name, email, Algerian phone, delivery address, orders, and optional newsletter email. No payment card numbers or third-party ad trackers are stored.
  - **Missing Self-Service Privacy Flows:** No customer self-service account deletion or data-export endpoint currently exists (admin can delete orderless customers via `DELETE /api/admin/customers/:id`, while accounts with orders are intentionally preserved for sales/accounting integrity). Legal review by qualified Algerian privacy counsel is recommended prior to public launch.

### 4.5 Database & SQLite Layer (Phase 6)
- **Verified Controls:**
  - 13 application tables in `database/schema.sql`, `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, `PRAGMA busy_timeout = 5000`.
  - Live `store.db` passed `PRAGMA integrity_check = ok` and `PRAGMA foreign_key_check = []`.
  - All SQL statements use prepared parameters; `createOrder`, `updateOrderStatus`, `deleteOrder`, `changePassword`, and `deleteCustomer` run inside atomic transactions (`BEGIN IMMEDIATE` for order/stock concurrency).
- **Confirmed Issue Fixed:**
  - **`BBH-AUD-06` (Low):** `cleanupExpiredAnonymousCarts` and rolling `expires_at` refresh in `src/services/cart.service.js` avoided unnecessary write transactions on read-only `GET /api/cart`.

### 4.6 File Uploads & Dependencies (Phases 7 & 8)
- **Verified Controls:**
  - `src/services/upload.service.js` validates 5 MB max size, declared MIME, strict extension + double-extension rejection (`DANGEROUS_EXT_RE`), full binary JPEG/PNG/WebP container parsing (`<= 8192×8192`, `<= 36 MP`), randomized 128-bit hex filenames, and serves `/uploads/*` with `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`, and `default-src 'none'; sandbox` CSP.
  - **Dependency Supply Chain:** Single runtime dependency `bcryptjs@^2.4.3` (`MIT`, locked with SHA-512 integrity in `package-lock.json`), `0` vulnerabilities via `npm audit`.
- **Confirmed Issue Fixed:**
  - **`BBH-AUD-05` (Upload subset):** `inspectPng()` now checks `IEND` chunk length `=== 0` and rejects >64 trailing polyglot bytes.
- **Residual Operational Note:** Unreferenced uploaded files from abandoned product/promo modals remain on disk unless pruned periodically (no orphan-upload GC cron exists yet).

### 4.7 E-Commerce Fraud, Abuse & Missing Payment Scope (Phase 12)
- **Cash-on-Delivery (COD) Model:** BBH currently operates **strictly Payment on Delivery**. No credit card, CIB/Edahabia, or third-party payment gateway integration exists — introducing online payment later would require a dedicated PCI/payment gateway security audit, signed webhook verification, and idempotency keys.
- **Residual E-Commerce Abuse Risks (Operational):** Account registration and newsletter do not verify email ownership (OTP/confirmation link); `Nouvelle` orders do not reserve stock until an admin confirms by phone (`Confirmée`), intentionally preserving COD inventory availability against fake unconfirmed orders while relying on phone confirmation + `orderLimiter` / `registerLimiter`.

### 4.8 Hosting, Network, TLS & Unverified Live Areas (Phases 9, 10, 11)
- **Local Workspace State:** `.env` currently has `HOST=0.0.0.0`, `NODE_ENV=development`, `APP_ORIGIN=` (empty). **Must not be copied to production.**
- **Unverified / External Scope (Impossible Without Live Hosting):**
  - Actual hosting provider (shared vs VPS), OS hardening, Node >= 22.5 persistent process supervision (`systemd`/PM2), firewall (`80`/`443` only; `3000` blocked), TLS 1.2/1.3 certificates, HTTP->HTTPS redirects, Nginx/Caddy reverse proxy setup, DNS/DNSSEC/SPF/DKIM/DMARC, volumetric Layer 3/4 DDoS scrubbing, and automated off-site encrypted `VACUUM INTO` SQLite backups + restore drills.
