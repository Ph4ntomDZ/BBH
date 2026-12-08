# Security Remediation Report — BBH Linge de Maison

**Remediation Date:** 2026-12-06  
**Scope:** Remediation and verification of independent audit findings `IND-01` through `IND-08` across the native Node.js HTTP backend (`src/`), SQLite schema/migrations (`database/`, `scripts/`), frontend assets (`public/`), configuration (`.env.example`), and automated security regression suite (`scripts/security-test.js`).  
**Architecture Preserved:** Pure Node.js v26.13.1 (`node:http`, `node:fs`, `node:path`, `node:url`, `node:crypto`), SQLite (`database/store.db` with WAL + `PRAGMA foreign_keys = ON` + `node:sqlite` / `better-sqlite3`), single dependency (`bcryptjs@^2.4.3`), and all existing BBH storefront/admin functionality intact.  
**Pre-Modification Backups:** Saved outside the web root prior to applying remediation edits.

---

## 1. Executive Summary of Findings (`IND-01` – `IND-08`)

| Finding ID | Severity | Topic | Final Status | Summary |
|---|---|---|---|---|
| **IND-01** | Medium | Login rate limiting & trusted proxy validation | **FIXED** | Added normalized per-account login throttling alongside IP throttling for both customers and admins, hardened right-to-left `X-Forwarded-For` parsing gated by `TRUST_PROXY` + `TRUSTED_PROXIES`, and verified recovery after window expiration. |
| **IND-02** | Medium | `style-src 'unsafe-inline'` in Content Security Policy | **NOT FIXED** *(Documented Risk Acceptance)* | Audited `public/` HTML and JS templates: **184** inline `style="..."` / `style.cssText` occurrences (including dynamic product color swatches) would break if `'unsafe-inline'` were dropped from `style-src`. Strict nonce `script-src 'self' 'nonce-...'` and `object-src 'none'` are preserved; CSP is **not** claimed fully strict while `style-src 'unsafe-inline'` remains. |
| **IND-03** | Medium | Anonymous cart expiration, cleanup & flood protection | **FIXED** | Added `carts.expires_at` + `idx_carts_expires`, automatic transactional cleanup of expired anonymous carts (cascading `cart_items`, never touching customer carts), rolling visitor TTL refresh, and `anonymousCartCreateLimiter` (`max: 30`) on cookie-less cart creation. |
| **IND-04** | Medium | WebP `VP8X` bitstream validation & upload CSP headers | **FIXED** | Enforced complete RIFF chunk traversal in `inspectWebp` requiring an actual `VP8 `, `VP8L`, or `VP8X` + `ANMF` image stream (plus `inspectJpeg` SOF/SOS/EOI check) and added `Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'; sandbox` + `Cross-Origin-Resource-Policy: same-origin` on served `/uploads/*`. |
| **IND-05** | Low | Double URL decoding in route parameters | **FIXED** | Kept single `decodeURIComponent` at router entry (`src/server.js`), removed redundant `decodeURIComponent` calls in `product.routes.js` and `admin.routes.js`, and blocked double-encoded traversal probes (`%252e`, `%255c`, `%2500`). |
| **IND-06** | Low | Pending order reservation & multi-variant stock integrity | **PARTIALLY FIXED** *(Design Preserved)* | Preserved Cash-on-Delivery (COD) workflow where `Nouvelle` orders deduct stock upon admin `Confirmée` transition; fixed `updateOrderStatus` (`src/services/order.service.js`) to aggregate required quantities per `product_id` across all `order_items` lines inside `BEGIN IMMEDIATE` before deducting stock. |
| **IND-07** | Low | Automated security test coverage gaps | **FIXED** | Expanded `scripts/security-test.js` from **14** to **19** verified test groups covering JPEG + `VP8X` upload validation, `/api/admin/uploads`, upload CSP/CORP headers, `IND-01`..`IND-06`, and DOM escaping + SSR script-breakout checks *(live post-edit browser execution noted separately as not performed)*. |
| **IND-08** | Informational | Single-process in-memory rate limiter & `.env` dev defaults | **NOT APPLICABLE** *(Operational Boundary)* | Retained zero-dependency in-memory `RateLimiter` appropriate for single-process Node.js deployment; documented required production `.env` hardening and Nginx/Caddy proxy-level rate limiting for multi-worker scaling. |

---

## 2. Detailed Remediation by Finding

### IND-01 — Login Rate Limiting & Trusted Proxy Validation (`FIXED`)

- **Original Vulnerability:** Login throttling in `auth.routes.js` and `admin.routes.js` only keyed `RateLimiter` by client IP (`${bucket}:${ip}`). When `TRUST_PROXY=true`, `getClientIp(req)` trusted the leftmost `X-Forwarded-For` entry without verifying the socket peer address, enabling IP spoofing or distributed credential stuffing across multiple IPs.
- **Modified Files:**
  - `src/config.js` — Added `TRUST_PROXY` (`=== 'true'`), `TRUSTED_PROXIES` (`Set` parsed from CSV, defaulting to `127.0.0.1,::1,::ffff:127.0.0.1`), and configurable `RATE_LIMIT_WINDOW_MS` (default `900000`, minimum `100` ms).
  - `.env.example` — Documented `APP_ORIGIN`, `TRUST_PROXY`, and `TRUSTED_PROXIES`.
  - `src/utils/http.js` — Added `normalizeIp` (`net.isIP`, stripping `::ffff:` IPv4-mapped prefix) and `isTrustedProxy`. Rewrote `getClientIp(req)` to return `remoteAddress` directly unless `TRUST_PROXY=true` **and** `remoteAddress` matches `TRUSTED_PROXIES`. When trusted, walks `X-Forwarded-For` right-to-left (max 16 hops), ignores malformed IP chains, and selects the first right-most non-trusted client IP.
  - `src/middleware/rateLimit.js` — Added `checkIdentifier` / `resetIdentifier` (normalized lowercase identifier truncated to 160 chars), `loginAccountLimiter` (`max: 5`), and `adminAccountLimiter` (`max: 5`).
  - `src/routes/auth.routes.js` & `src/routes/admin.routes.js` — Applied both IP-based limiters (`15` customer / `10` admin) and normalized account-identifier limiters (`5` per window) after input validation, resetting both buckets upon successful authentication. No account existence is disclosed (`401` uniform error + constant-time `verifyPasswordConstantTime`; `429` returns temporary `Retry-After` rather than permanent account lockout).
- **Tests Performed & Evidence:** `scripts/security-test.js` Test #15 executed distributed IP spoofing against one customer email (`429`), window expiration recovery (`200`), distributed IP spoofing against one admin username (`429`) + recovery (`200`), multi-account spray from one IP (`429`), malformed `X-Forwarded-For` header handling, and `TRUST_PROXY=false` spoofed `X-Forwarded-For` rejection.

---

### IND-02 — Content Security Policy `style-src 'unsafe-inline'` (`NOT FIXED` — Documented Rationale)

- **Original Vulnerability:** `buildHtmlCsp(nonce)` in `src/server.js:66` emits:
  `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`.
- **Audit & Assessment:**
  - Inspected `public/*.html` and `public/js/*.js`: found **47** inline `style="..."` attributes across static HTML files and **137** inline `style="..."` / `style.cssText` usages across frontend JavaScript (`public/js/api.js`, `app.js`, `products.js`, `cart.js`, `account.js`, `admin.js`), including dynamic product color swatch rendering (`style="background:${safeColor(c)}"`) and modal/panel inline layouts.
  - Under CSP Level 2/3, nonces apply to `<style nonce="...">` elements rather than inline `style="..."` attributes, and CSS `unsafe-hashes` does not cover dynamic per-product hex swatches without disabling inline style attributes across 180+ templates.
  - Removing `'unsafe-inline'` from `style-src` without a broad UI CSS refactor would break product swatches, modals, and admin/storefront layouts.
- **Safety Posture Maintained:**
  - `script-src 'self' 'nonce-${nonce}'` remains strictly nonce-protected on every HTML response (unique 16-byte random cryptographic nonce per response, verified `no-store`, zero `'unsafe-inline'` in `script-src`, zero `'unsafe-eval'`).
  - `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'self'` remain enforced.
  - Dynamic CSS color values passed into inline styles are constrained by `safeColor()` (`/^#[0-9a-fA-F]{3,8}$/`) and DOM text is escaped by `esc()`.
- **Important Disclosure:** Content Security Policy **must not** be described as fully strict while `style-src 'unsafe-inline'` remains present. Removing it in a future release requires migrating the 184 inline style attributes to external stylesheets in `public/css/` and setting swatch colors via CSSOM properties (`element.style.setProperty`) or CSS rules.

---

### IND-03 — Anonymous Cart Expiration, Cleanup & Creation Flood Protection (`FIXED`)

- **Original Vulnerability:** Unauthenticated visitor carts (`carts.customer_id IS NULL`) had no expiration timestamp, no automated pruning, and no rate limit on cart creation, enabling unbounded SQLite table growth.
- **Modified Files:**
  - `src/config.js` & `.env.example` — Added `ANONYMOUS_CART_TTL_HOURS` (default `720` hours = 30 days).
  - `database/schema.sql` & `scripts/migrate.js` — Added `expires_at TEXT` to `carts` and `CREATE INDEX IF NOT EXISTS idx_carts_expires ON carts(expires_at)` (applied safely after `ALTER TABLE carts ADD COLUMN` for existing databases).
  - `src/middleware/rateLimit.js` — Added `anonymousCartCreateLimiter` (`max: 30` creations per window per IP).
  - `src/services/cart.service.js` — Added `VISITOR_TOKEN_RE` format validation, `cleanupExpiredAnonymousCarts(db)` executing inside `db.transaction()` deleting only expired rows where `customer_id IS NULL` (`cart_items` removed via `ON DELETE CASCADE`, customer carts keep `expires_at = NULL` and are untouched), `hasValidVisitorCart(db, req)`, and rolling `expires_at` renewal on active visitor carts.
  - `src/routes/cart.routes.js` — Enforced `anonymousCartCreateLimiter` on `POST /api/cart/items` and `PUT /api/cart/wilaya` **only** when `!customerId && !hasValidVisitorCart(db, req)` so existing shoppers are never throttled when updating their active cart.
- **Tests Performed & Evidence:** `scripts/security-test.js` Test #16 verified visitor cart creation + expiry cleanup, confirmed customer carts (`expires_at IS NULL`) and customer items survive anonymous cleanup untouched, verified >30 `PUT /api/cart/wilaya` updates succeed on an existing visitor cart cookie, and confirmed 35 cookie-less creation requests trigger HTTP `429`.

---

### IND-04 — WebP `VP8X` Validation, JPEG Structure Check & Upload Serving CSP (`FIXED`)

- **Original Vulnerability:**
  1. `inspectWebp` accepted a 30-byte `VP8X` header without checking that a `VP8 `, `VP8L`, or animated `ANMF` image bitstream chunk actually existed inside the RIFF container.
  2. Directly served `/uploads/products/*` and `/uploads/cms/*` responses omitted `Content-Security-Policy` sandboxing and `Cross-Origin-Resource-Policy`.
- **Modified Files:**
  - `src/services/upload.service.js` — Updated `inspectWebp(buf)` to verify exact `riffSize` bounds, traverse RIFF sub-chunks cleanly, validate `VP8 ` (`>=10` bytes + keyframe marker `9d 01 2a`), `VP8L` (`>=5` bytes + `0x2f` marker), `VP8X` (`=== 10` bytes), and `ANMF` (`>=16` bytes), and require `hasBitstream || (hasVp8x && hasAnimFrame)`. Updated `inspectJpeg(buf)` to require `SOF`, `SOS` (`0xDA`), and trailing `EOI` (`FF D9`).
  - `src/server.js` — Updated `serveUploadedImage` to set `Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'; sandbox` and `Cross-Origin-Resource-Policy: same-origin` (alongside `X-Content-Type-Options: nosniff`).
- **Tests Performed & Evidence:** `scripts/security-test.js` Test #8 confirmed rejection (`400`) of dummy `VP8X` (`dummy-vp8x.webp`), JPEG without SOF (`no-sof.jpg`), truncated JPEG (`truncated.jpg`), `shell.php.png`, SVG XSS, polyglots, and PNG image bombs across **both** `/api/admin/uploads` and `/api/admin/content/upload`; verified acceptance (`201`) and strict response headers (`nosniff`, `same-origin` CORP, `sandbox` CSP) for valid JPEG (`image/jpeg`) and valid `VP8X+VP8L` / `VP8L` WebP files.

---

### IND-05 — Single URL Decoding & Double-Encoded Traversal Blocking (`FIXED`)

- **Original Vulnerability:** Route handlers in `product.routes.js` and `admin.routes.js` invoked `decodeURIComponent` a second time after `server.js` had already decoded `pathname`.
- **Modified Files:**
  - `src/server.js` — Kept single `decodeURIComponent(parsedUrl.pathname)` in request routing (`URIError -> 400`) and expanded `hasUnsafePathChars` to block `%252e`, `%255c`, and `%2500`.
  - `src/routes/product.routes.js` — Removed second `decodeURIComponent` on `/api/products/:id`.
  - `src/routes/admin.routes.js` — Removed redundant `decodeURIComponent` on `/api/admin/products/:id` and `/api/admin/content/images/:slotKey`.
- **Tests Performed & Evidence:** `scripts/security-test.js` Test #17 confirmed `/api/products/%ZZ -> 400`, `/api/products/%E0%A4%A -> 400`, `/api/products/%25ZZ -> 404` (decoded once to `%ZZ` without `URIError`), double-encoded traversal paths -> `403`, and normal product lookup `/api/products/p1 -> 200`.

---

### IND-06 — Order & Multi-Variant Stock Consistency (`PARTIALLY FIXED` — Design Preserved)

- **Original Vulnerability / Behavior:**
  1. Pending (`Nouvelle`) orders deduct stock when an admin transitions the order to `Confirmée` / `Expédiée` / `Livrée`, rather than reserving inventory at checkout (`Nouvelle`).
  2. When confirming an order via `updateOrderStatus`, stock was checked line-by-line per `order_items` row; if an order contained two color variants of the same `product_id`, individual line checks could pass before aggregated stock went insufficient mid-loop.
- **Modified Files:**
  - `src/services/order.service.js` — Updated `updateOrderStatus` (`runImmediate` / `BEGIN IMMEDIATE`) to aggregate total requested quantity per `product_id` across all `order_items` lines (`requiredByProduct` `Map`), validate `prod.stock >= neededQty` for every product first, and only then deduct stock atomically.
- **Tests Performed & Evidence:** `scripts/security-test.js` Test #18 inserted a synthetic multi-color order (2 lines × qty 2 = 4 units) on a product with `stock = 3` and confirmed `PUT /api/admin/orders/:id/status` (`Confirmée`) rejects with `409 Conflict` while stock remains `3`. Parallel order confirmation race condition (Test #14) continues to pass (`[200, 409]`, final stock `0`). COD non-reservation of `Nouvelle` orders remains intentional business behavior.

---

### IND-07 — Expanded Automated Security & DOM Escaping Verification (`FIXED`)

- **Original Gap:** Missing automated fixtures for `/api/admin/uploads` exploits, JPEG files, `VP8X` containers, upload CSP headers, `IND-01`..`IND-06` regression scenarios, and runtime DOM escaping verification.
- **Modified Files:**
  - `scripts/security-test.js` — Added deterministic fixtures (`buildValidJpeg`, `buildValidVp8xWebp`, `buildDummyVp8xWebp`) and Tests #15–#19 verifying `IND-01`, `IND-03`, `IND-04`, `IND-05`, `IND-06`, and `IND-07` (`node:vm` sandbox verification of `public/js/api.js` `esc`, `safeColor`, `safeHref`, `safeImgUrl`, plus SSR hydration `</script>` -> `\u003c/script>` check on `GET /`).
- **Scope Limitation:** Automated runtime browser DOM execution in headless Chrome/WebView could not be re-run after remediation due to browser subagent model quota exhaustion (`429 RESOURCE_EXHAUSTED` on `flash`), so browser-level post-remediation verification is reported accurately as not performed.

---

### IND-08 — In-Memory Rate Limiter & Development Defaults (`NOT APPLICABLE` — Documented Operations)

- **Assessment:** `RateLimiter` in `src/middleware/rateLimit.js` is intentionally in-memory for the single-process zero-dependency Node.js architecture. Development `.env` retains localhost development defaults, while `.env.example` documents `TRUST_PROXY`, `TRUSTED_PROXIES`, `ANONYMOUS_CART_TTL_HOURS`, and `APP_ORIGIN`, and `src/config.js` rejects weak/placeholder `APP_SECRET` when `NODE_ENV=production`.
- **Production Proxy Configuration Guidance (Nginx example):**
  ```nginx
  # 1. Overwrite X-Forwarded-For with real peer IP at edge proxy, or pass trusted proxy IP
  proxy_set_header Host $http_host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $remote_addr;
  proxy_set_header X-Forwarded-Proto $scheme;

  # 2. Enforce proxy-level rate limiting on auth & admin endpoints
  # limit_req_zone $binary_remote_addr zone=bbh_auth:10m rate=10r/m;
  ```
  In `.env` on production: set `NODE_ENV=production`, `HOST=127.0.0.1`, `TRUST_PROXY=true`, `TRUSTED_PROXIES=127.0.0.1` (exact local Nginx/Caddy IP), `APP_ORIGIN=https://your-domain`, and a random 64+ character `APP_SECRET`.
