# Independent Security Verification & Adversarial Audit — BBH Linge de Maison

**Audit Date:** 2026-12-01  
**Scope:** Full independent verification of the BBH Node.js + SQLite e-commerce codebase (`src/`, `database/`, `public/`, `scripts/`, `.env.example`, `package.json`, `package-lock.json`), test suite quality review (`scripts/test.js`, `scripts/security-test.js`), dependency verification, and live isolated adversarial probing without modifying application code.  
**Previous Audit Claims Tested:** Independently verified line-by-line rather than assumed accurate.

---

## 1. Executive Summary & Honest Production Readiness Assessment

**Assessment:** **Conditionally Ready for Production — Not Yet Ready for Immediate Public Launch Without Pre-Deployment Actions & Minor Hardening Follow-ups.**

- **Critical Findings:** **0**
- **High Findings:** **0**
- **Medium Findings:** **4** (rate-limiter bypass / IP-only login throttling + proxy IP spoofing risk; `style-src 'unsafe-inline'` in CSP; unauthenticated visitor cart SQLite bloat; `VP8X` WebP bitstream incomplete check & missing CSP on directly served uploads)
- **Low / Informational Findings:** **4** (double URL decoding in route params; pending `Nouvelle` orders do not reserve stock; CSP `nonce` + `img-src` external host `images.unsplash.com`; `security-test.js` coverage gaps)

The core security architecture is strong: parameterized SQLite queries throughout, `bcrypt` (cost 12) + constant-time login comparison, HMAC-SHA256 hashed server-side sessions with fixation rotation and password-change revocation, strict admin/customer isolation, `BEGIN IMMEDIATE` stock deduction transactions, strict per-request nonce `script-src` CSP, and verified database/secret file blocking. However, an independent audit surfaced real residual weaknesses and operational prerequisites that must be understood and addressed before public exposure.

---

## 2. Independent Findings (Issues Missed or Understated Previously)

### Finding IND-01 (Medium) — IP-Only Login Rate Limiting & `X-Forwarded-For` Spoofing Risk When `TRUST_PROXY=true`
- **Affected Files & Locations:** `src/middleware/rateLimit.js:21-22`, `src/utils/http.js:119-127`, `src/routes/auth.routes.js:80`, `src/routes/admin.routes.js:51`
- **Root Cause:** `loginLimiter` and `adminLoginLimiter` bucket keys use only `${bucket}:${ip}` without a per-account (`identifier`/`email`) throttle. Additionally, when `TRUST_PROXY=true`, `getClientIp(req)` reads the leftmost IP from `req.headers['x-forwarded-for']`, which can be spoofed by clients if the reverse proxy appends rather than overwrites `X-Forwarded-For`.
- **Reproduction Steps:**
  1. Send login attempts to `POST /api/admin/login` or `POST /api/auth/login` from rotating source IPs (or with forged `X-Forwarded-For` headers when `TRUST_PROXY=true` behind an appending proxy).
  2. Each IP receives an independent `10` or `15` attempt quota for the same target account.
- **Evidence:** Inspected `src/middleware/rateLimit.js:21-22` (`const key = subKey ? ... : ${bucket}:${ip}`) and `src/routes/admin.routes.js:51` (`adminLoginLimiter.check(req, res, 'admin_login')` — no `subKey`).
- **Realistic Impact:** Distributed credential stuffing or brute-force attempts against `/admin` or customer accounts bypass per-IP throttling.
- **Recommended Remediation:** Add a secondary per-identifier rate-limit bucket (e.g., `admin_login_id` / `customer_login_id` keyed by normalized email/username) and document proxy configuration so only the right-most untrusted hop (or `X-Real-IP` overwritten by Nginx) is trusted.

### Finding IND-02 (Medium) — `style-src 'unsafe-inline'` in Content-Security-Policy
- **Affected File & Location:** `src/server.js:64`
- **Root Cause:** `buildHtmlCsp(nonce)` enforces `script-src 'self' 'nonce-...'` without `'unsafe-inline'`, **but** keeps `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` to accommodate inline `style="..."` attributes in HTML/JS templates.
- **Reproduction Steps:** Inspect `GET http://127.0.0.1:3000/` response header `Content-Security-Policy`.
- **Evidence:** Observed live header: `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`.
- **Realistic Impact:** Inline style attributes do not execute JavaScript in modern browsers, so XSS script execution remains blocked by `script-src`, **but** `'unsafe-inline'` weakens CSS injection defense-in-depth if any future HTML attribute sink were introduced without `safeColor()`/`esc()`.
- **Recommended Remediation:** Gradually move static inline `style="..."` attributes into CSS classes and tighten `style-src` with nonces/hashes.

### Finding IND-03 (Medium) — Unbounded Visitor Cart Creation & Lack of Cart Cleanup (`carts` Table Bloat)
- **Affected Files & Locations:** `src/services/cart.service.js:29-42`, `src/routes/cart.routes.js:51-56`, `database/schema.sql:80-87`
- **Root Cause:** Visitor carts created on `POST /api/cart/items` or `PUT /api/cart/wilaya` have no expiration column (`expires_at`) in `carts`, no automatic pruning (unlike `sessions`), and no rate limiter on `/api/cart/*`.
- **Reproduction Steps:** Send repeated `PUT /api/cart/wilaya` requests `{ "wilaya_code": 16 }` without sending back the `lh_cart_token` cookie; each request inserts a new `carts` row in SQLite.
- **Evidence:** Inspected `database/schema.sql:80-87` (only `updated_at`, no TTL purge) and `src/routes/cart.routes.js` (no rate limiter).
- **Realistic Impact:** Automated bots can steadily grow `store.db` with abandoned visitor cart rows.
- **Recommended Remediation:** Add a lightweight rate limiter on visitor cart creation and periodically prune anonymous `carts` (`customer_id IS NULL`) older than `30` days.

### Finding IND-04 (Medium) — WebP `VP8X` Incomplete Validation & Missing CSP on Directly Served Uploads
- **Affected Files & Locations:** `src/services/upload.service.js:118-120`, `src/server.js:126-135`
- **Root Cause:**
  1. `inspectWebp` validates canvas width/height inside a 30-byte `VP8X` extended header without verifying that a `VP8 ` or `VP8L` image bitstream chunk actually exists.
  2. `serveUploadedImage` -> `serveFileSafe` sets `X-Content-Type-Options: nosniff` and `X-Frame-Options: SAMEORIGIN`, **but** omits a `Content-Security-Policy: default-src 'none'; sandbox` header on direct `/uploads/products/*` and `/uploads/cms/*` responses.
- **Reproduction Steps:**
  1. Upload a 30-byte buffer starting with `RIFF....WEBPVP8X` and valid 10×10 canvas dimensions to `/api/admin/uploads`.
  2. Fetch the returned `/uploads/products/<hex>.webp` URL directly and inspect headers.
- **Evidence:** Observed during independent probe on isolated server:
  - `Upload dummy 30B VP8X to /api/admin/uploads -> 201`
  - `GET uploaded image CSP: null XCTO: nosniff`
- **Realistic Impact:** Very low risk of script execution (modern browsers obey `Content-Type: image/webp` + `X-Content-Type-Options: nosniff`), yet broken/corrupt WebP images can be accepted and uploaded assets lack defense-in-depth CSP sandboxing when opened directly.
- **Recommended Remediation:** Require a valid `VP8 ` or `VP8L` sub-chunk after `VP8X`, and add `Content-Security-Policy: default-src 'none'; sandbox` when serving `/uploads/products/*` and `/uploads/cms/*`.

### Finding IND-05 (Low) — Double URL Decoding on Product and CMS Slot Route Parameters
- **Affected Files & Locations:** `src/server.js:172`, `src/routes/product.routes.js:17`, `src/routes/admin.routes.js:181,189,373,381`
- **Root Cause:** `server.js` already decodes `pathname = decodeURIComponent(parsedUrl.pathname)`. Route handlers subsequently call `decodeURIComponent(...)` a second time on `pathname.slice(...)`.
- **Reproduction Steps:** Request `GET /api/products/%25ZZ`.
- **Evidence:** Observed `Probe /api/products/%25ZZ -> 400` (caught cleanly as `URIError` in `server.js:218`).
- **Realistic Impact:** Harmless `400` error today (no crash or bypass), but breaks any future ID containing literal `%` characters.
- **Recommended Remediation:** Remove redundant `decodeURIComponent` calls in route handlers since `pathname` is already decoded once in `server.js`.

### Finding IND-06 (Low) — Pending (`Nouvelle`) Orders Do Not Reserve Stock Until Admin Confirmation
- **Affected Files & Locations:** `src/services/order.service.js:93-103,189-245`, `scripts/security-test.js:505-525`
- **Root Cause:** Intentional store workflow deducts stock once when status changes from `Nouvelle` to `Confirmée` / `Expédiée` / `Livrée`. Two concurrent customers can therefore both submit `Nouvelle` orders for a product with `stock = 1`; the second fails with `409` only when an admin attempts to confirm both.
- **Evidence:** Observed in `scripts/security-test.js:505-525` (`o1.status === 201`, `o2.status === 201`, then `[c1.status, c2.status]` = `[200, 409]`).
- **Realistic Impact:** No negative stock or oversold confirmed order occurs, but admin may receive two unconfirmed orders for 1 remaining unit.
- **Recommended Remediation:** Acceptable for cash-on-delivery manual confirmation if documented for operators; optionally reserve stock at checkout if automatic reservation is desired later.

### Finding IND-07 (Low) — Direct Testing Coverage Gaps in `scripts/security-test.js`
- **Affected File:** `scripts/security-test.js`
- **Root Cause:**
  1. Upload exploit tests (`shell.php.png`, SVG, `99999×99999` bomb) were run against `/api/admin/content/upload` rather than `/api/admin/uploads` (verified independently in this audit: `Upload shell.php.png to /api/admin/uploads -> 400`).
  2. Stored XSS tests verify backend persistence/sanitization (`javascript:` -> `#shop`) and CSP headers, while frontend HTML escaping (`esc()`, `safeColor()`, `safeHref()`) was verified via code inspection rather than executing malicious strings inside a headless browser DOM.
  3. Real JPEG file upload was verified by inspection/regex rather than an end-to-end test fixture in `security-test.js` (only PNG and WebP had automated upload fixtures).
- **Realistic Impact:** Code paths share `saveImageUpload` and `esc()`, so controls are effective, but automated regression coverage can be made even more complete.

### Finding IND-08 (Informational) — Single-Process In-Memory `RateLimiter` & Development Defaults in `.env`
- **Affected Files:** `src/middleware/rateLimit.js`, `.env`, `database/store.db`
- **Evidence:** `.env` has `NODE_ENV=development` and `APP_ORIGIN=` empty (appropriate for localhost development; production enforcement in `src/config.js` was verified to reject weak `APP_SECRET` and enable `Secure` cookies + `HSTS` when `NODE_ENV=production`).
- **Recommended Remediation:** Ensure production deployment sets `NODE_ENV=production`, strong `APP_SECRET`, explicit `APP_ORIGIN`, rotated admin credentials (`npm run create-admin`), and proxy-level rate limiting.

---

## 3. OWASP ZAP Verification (Phase 6)

- **Status:** **NOT TESTED**
- **Verification Evidence:** Checked host for `zap.bat`, `zap.sh`, `owasp-zap`, `zaproxy`, `C:\Program Files\ZAP`, and `C:\Program Files\OWASP` — none are installed on this Windows host. Therefore, **no `OWASP_ZAP_RESULTS.md` file was generated**, and no ZAP scan is claimed.
- **How to Install and Run Locally / in Pre-Production:**
  1. Install OWASP ZAP from <https://www.zaproxy.org/download/> (or via Docker: `ghcr.io/zaproxy/zaproxy:stable`).
  2. With the local BBH server running on `http://127.0.0.1:3000`, run a safe **baseline passive scan** (never destructive active attacks against production):
     ```bash
     docker run --rm --network host -v "${PWD}:/zap/wrk:rw" ghcr.io/zaproxy/zaproxy:stable \
       zap-baseline.py -t http://127.0.0.1:3000 -r zap-baseline-report.html
     ```
  3. Review any alerts (e.g., `style-src 'unsafe-inline'` or informational headers) against the findings already documented in Section 2.

---

## 4. Test Quality & Verification Execution Results (Phase 8)

All suites and probes were re-executed independently during this audit on isolated temporary SQLite databases (`os.tmpdir()`):

| Check | Scope & Isolation | Observed Result | Status |
|---|---|---|---|
| `node scripts/test.js` | Isolated temp dir/DB, ephemeral port | **26/26** passed | **VERIFIED** |
| `node scripts/security-test.js` | Isolated temp dir/DB, ephemeral port | **14/14** passed | **VERIFIED** |
| `cmd /c "npm audit --json"` | `package.json` + `package-lock.json` (`bcryptjs@^2.4.3`) | **0** vulnerabilities (`total: 0`) | **VERIFIED** |
| Live HTTP header & nonce probe (`127.0.0.1:3000`) | Non-destructive read-only `GET /`, `/api/products`, file probes | Unique CSP nonces per request, `/database/store.db -> 403`, `/.env -> 403`, `/../database/store.db -> 403` | **VERIFIED** |
| `NODE_ENV=production` isolated probe | Ephemeral port, synthetic secret/admin | `Strict-Transport-Security: max-age=31536000; includeSubDomains`; cookie includes `HttpOnly; SameSite=Lax; Secure` | **VERIFIED** |
| Adversarial isolated probes | `/api/admin/uploads`, `//evil.com`, `%25ZZ`, `VP8X` dummy | `shell.php.png -> 400`, `//evil.com -> 200` (no redirect), `%25ZZ -> 400`, `30B VP8X -> 201` (Finding IND-04) | **VERIFIED** |
| OWASP ZAP Baseline Scan | Binary unavailable on host | Not executed | **NOT TESTED** |

### Test Suite Integrity Assessment (`scripts/security-test.js`)
- **Genuine HTTP verification:** Every check sends real HTTP/1.1 requests over TCP (`fetch` or `node:http`) against `createAppServer(db)` — not unit mocks.
- **Database isolation & cleanup:** Uses `fs.mkdtempSync(path.join(os.tmpdir(), 'bbh-sectest-'))` and removes `tmpDir` in `finally`; verified `uploads/cms/` contains no leftover test files.
- **Reproducibility:** Fully deterministic via `npm run test:security`.

---

## 5. Pre-Deployment Checklist (Required Actions Before Production)

1. Set `NODE_ENV=production`, `HOST=127.0.0.1`, `APP_ORIGIN=https://<your-domain>`, and a fresh 64+ char random `APP_SECRET` in `.env`.
2. Rotate the administrator account password using `npm run create-admin` (never use development/test credentials in production).
3. Terminate HTTPS/TLS via Nginx or Caddy in front of Node.js and add proxy-level rate limiting (`limit_req`) on `/api/auth/*` and `/api/admin/*`.
4. Fix **IND-01** (per-account login rate-limit bucket) and **IND-04** (`VP8`/`VP8L` sub-chunk check after `VP8X` + `Content-Security-Policy: default-src 'none'; sandbox` on `/uploads/*`).
5. Run OWASP ZAP baseline scan against staging (`NOT TESTED` locally) and verify automated encrypted SQLite `.backup` restores.
