# BBH – Security Remediation Log

*Note: Prior remediations `FRONT-001` (`public/js/admin.js`, `src/utils/validate.js`) and earlier `SEC-01`..`FINAL-02` fixes were already present at audit start and verified intact. Below are the additional vulnerabilities and hardening fixes discovered, implemented, and regression-tested during this audit.*

---

## `BBH-AUD-01` — JSON Type Confusion (`HTTP 500`) & Prototype-Key Stripping
- **Severity:** Medium
- **Original Problem:** `cleanText()`, `normalizePhone()`, `maskEmail()`, password checks, `sanitizeImages()`, and `content.service.js` called `String(val || '')` directly on JSON request properties. Sending `{"toString": null}` triggered an uncaught `TypeError: Cannot convert object to primitive value`, returning `500 Erreur interne du serveur` and writing `[SERVER ERROR]` logs. Additionally, `readJsonBody()` returned raw `JSON.parse()` objects containing own `__proto__`/`constructor`/`prototype` keys.
- **Files Changed:** [validate.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/validate.js), [http.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/http.js), [securityLog.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/securityLog.js), [auth.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/auth.routes.js), [account.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/account.routes.js), [admin.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/admin.routes.js), [product.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/product.service.js), [content.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/content.service.js).
- **Exact Correction:** Added `safeStr(val)` (only coerces `string`/`number`/`boolean`; returns `''` for objects/symbols), guarded password/image string checks with `typeof ... === 'string'`, and added recursive `stripProtoKeys()` in `readJsonBody()`.
- **Regression Test:** `scripts/security-test.js` `#23` verifies `{ toString: null }` returns clean `400` on `/api/auth/login`, `/api/auth/register`, and `/api/admin/login`, and verifies `__proto__`/`constructor` payloads do not pollute `Object.prototype`.
- **Result:** PASS (`23/23`).

---

## `BBH-AUD-02` — CSRF Origin Protocol Downgrade & Host Bypass When `APP_ORIGIN` Is Configured
- **Severity:** Medium
- **Original Problem:** In `isAllowedOriginUrl(rawUrl, host)`, `if (host && parsed.host === host) return true;` allowed `Origin: http://bbh.example` even when `APP_ORIGIN=https://bbh.example` was set, and allowed arbitrary `Host`-matched origins even in `NODE_ENV=production`.
- **Files Changed:** [csrf.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/csrf.js#L8-L27).
- **Exact Correction:** When `APP_ORIGIN` is configured: in `IS_PROD`, strictly require `parsed.origin === APP_ORIGIN`; in non-production, reject mismatched scheme on the `APP_ORIGIN` hostname (blocking `http://` downgrade while preserving loopback test harnesses).
- **Regression Test:** `scripts/security-test.js` `#23` subprocess checks `verifyOrigin` with `NODE_ENV=production` & `APP_ORIGIN=https://bbh.example` against `https://bbh.example` (`true`), `http://bbh.example` (`false`), and `https://evil.example` (`false`).
- **Result:** PASS (`23/23`).

---

## `BBH-AUD-03` (`FRONT-002`) — Unescaped Numeric & ID Interpolations in `innerHTML`
- **Severity:** Low (Defense-in-Depth DOM Hardening)
- **Original Problem:** `public/js/products.js`, `public/js/account.js`, and `public/js/admin.js` interpolated numeric/ID API properties directly into `innerHTML` templates. Testing simulated API payloads containing `"><img src=x onerror=alert(1)>` injected executable HTML tags into `account.js` (`ordersList`, `addressesList`, `addrWilaya`), `admin.js` (`sec-dashboard`, etc.), and `products.js` (`pdc` stock).
- **Files Changed:** [products.js](file:///c:/Users/PC/Desktop/mehdi/public/js/products.js), [account.js](file:///c:/Users/PC/Desktop/mehdi/public/js/account.js), [admin.js](file:///c:/Users/PC/Desktop/mehdi/public/js/admin.js).
- **Exact Correction:** Added local `toInt(v, fallback = 0)` coercion on every interpolated numeric ID, quantity, stock, count, fee, and sort order across `innerHTML` templates, plus positive-integer validation before building `/api/orders/:id` and `/api/addresses/:id` requests in `account.js` and `esc()` on status strings.
- **Regression Test:** `scripts/security-test.js` `#23` injects `"><img src=x onerror=alert(1)>` via `vm` mocks into `products.js`, `account.js`, and `admin.js` and asserts zero `<img` injection.
- **Result:** PASS (`23/23`).

---

## `BBH-AUD-04` — Bounded `RateLimiter` Map & Admin Upload Rate Limiting
- **Severity:** Low (DoS Resilience)
- **Original Problem:** `RateLimiter._consumeKey` scanned the entire `Map` on every call past 4,000 keys without capping total entries if keys were created inside a single 15-min window; authenticated upload endpoints had no rate limit.
- **Files Changed:** [rateLimit.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/rateLimit.js), [admin.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/admin.routes.js).
- **Exact Correction:** Added `maxEntries = 10000`, throttled full `_prune()` scans to at most every 30s (unless at capacity), added oldest-key eviction at `maxEntries`, and added `adminUploadLimiter` (`max: 100`) on `/api/admin/uploads` and `/api/admin/content/upload`.
- **Regression Test:** `scripts/security-test.js` `#23` inserts 25 unique keys into a `RateLimiter({ maxEntries: 10 })` instance and asserts `hits.size <= 10`.
- **Result:** PASS (`23/23`).

---

## `BBH-AUD-05` — Admin Session TTL (`12h`), Config Warning, PNG `IEND` Trailing Cap, Product ID Regex & Link/Logout Hardening
- **Severity:** Low
- **Original Problem:** Admin sessions shared the 7-day (`168h`) customer TTL; `NODE_ENV !== 'production'` with `https://` `APP_ORIGIN` emitted no warning; PNG parser ignored arbitrarily large trailing payloads after `IEND`; `PUT`/`DELETE /api/admin/products/:id` lacked `PRODUCT_ID_RE`; 7 `target="_blank"` anchors in `public/index.html` lacked `noreferrer` and `app.js` didn't sync Instagram tile/footer URLs; `admin.js` logout lacked `try/catch`.
- **Files Changed:** [config.js](file:///c:/Users/PC/Desktop/mehdi/src/config.js), [auth.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/auth.js), [upload.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/upload.service.js), [admin.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/admin.routes.js), [index.html](file:///c:/Users/PC/Desktop/mehdi/public/index.html), [app.js](file:///c:/Users/PC/Desktop/mehdi/public/js/app.js), [admin.js](file:///c:/Users/PC/Desktop/mehdi/public/js/admin.js).
- **Exact Correction:** Added `ADMIN_SESSION_TTL_HOURS=12` (`43200s`), `config.js` HTTPS warning, `IEND` `chunkLen === 0` + `<= 64B` trailing check, `PRODUCT_ID_RE` on admin product routes, `rel="noopener noreferrer"` on all `target="_blank"` links + footer/tile Instagram URL sync, and `try/catch` in `admLogoutBtn.onclick`.
- **Regression Test:** `scripts/security-test.js` `#23` verifies `Max-Age=43200` on `/api/admin/login`, `400` on PNG with >64B trailing data, `404` on invalid admin product ID, and `noreferrer` across `public/index.html`.
- **Result:** PASS (`23/23`) + Chrome CDP `0` errors.

---

## `BBH-AUD-06` — Eliminate Unnecessary SQLite Write Locks on Anonymous `GET /api/cart`
- **Severity:** Low (Availability / Concurrency)
- **Original Problem:** Every anonymous `GET /api/cart` executed a `BEGIN IMMEDIATE` `DELETE` transaction and, when a cookie existed, an `UPDATE` on `carts.expires_at`.
- **Files Changed:** [cart.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/cart.service.js).
- **Exact Correction:** Added a read-only `SELECT 1 ... LIMIT 1` existence check before running the `DELETE` transaction in `cleanupExpiredAnonymousCarts()`, and skipped `UPDATE carts SET expires_at = ?` unless the existing TTL is >1h stale.
- **Regression Test:** `scripts/security-test.js` `#16` (expired cart cleanup) + `#23` (consecutive `GET /api/cart` keeps `expires_at` unchanged without write-lock).
- **Result:** PASS (`23/23`).

---

## Remaining Non-Code Operational Risks
- No built-in admin TOTP MFA (use reverse-proxy MFA / IP allowlisting on `/admin*` & `/api/admin/*`).
- No orphan uploaded image GC job for abandoned admin upload sessions.
- Single-process in-memory `RateLimiter` (keep single Node worker behind Nginx/Caddy `limit_req` + `limit_conn`).
- Hosting, TLS, backups, DNS, and production `.env` are external operator prerequisites.
