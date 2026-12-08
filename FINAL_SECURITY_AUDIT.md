# Final Security Audit Report — BBH Linge de Maison

**Audit & Hardening Date:** 2026-12-06  
**Scope:** Complete source-code audit, remediation, browser CSP testing, regression testing, and shared-hosting readiness evaluation of **BBH – Linge de Maison** (`c:\Users\PC\Desktop\mehdi`).  
**Architecture Preserved:** Pure Node.js v`26.13.1` (`node:http`, `node:fs`, `node:path`, `node:url`, `node:crypto`), SQLite (`database/store.db` with `WAL` + `PRAGMA foreign_keys = ON` via `node:sqlite` / `better-sqlite3`), zero frameworks, single production dependency (`bcryptjs@^2.4.3`).  
**Honesty Statement:** No software system can be guaranteed "100% secure". All verified controls, fixed findings, remaining architectural trade-offs, and untested external environments are reported strictly based on observed code and test execution.

---

## 1. Complete Architecture & Attack Surface Inspected

- **HTTP Server & Static Assets:** [src/server.js](file:///c:/Users/PC/Desktop/mehdi/src/server.js), [src/config.js](file:///c:/Users/PC/Desktop/mehdi/src/config.js), [src/utils/http.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/http.js), [src/utils/securityLog.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/securityLog.js).
- **Authentication, Sessions, CSRF & Rate Limiting:** [src/utils/crypto.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/crypto.js), [src/middleware/auth.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/auth.js), [src/middleware/csrf.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/csrf.js), [src/middleware/rateLimit.js](file:///c:/Users/PC/Desktop/mehdi/src/middleware/rateLimit.js).
- **Routes:** [auth.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/auth.routes.js), [product.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/product.routes.js), [cart.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/cart.routes.js), [order.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/order.routes.js), [account.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/account.routes.js), [admin.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/admin.routes.js).
- **Services & Validation:** [product.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/product.service.js), [cart.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/cart.service.js), [order.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/order.service.js), [upload.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/upload.service.js), [content.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/content.service.js), [validate.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/validate.js), [wilayas.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/wilayas.js).
- **Database & CLI:** [database.js](file:///c:/Users/PC/Desktop/mehdi/database/database.js), [schema.sql](file:///c:/Users/PC/Desktop/mehdi/database/schema.sql), [migrate.js](file:///c:/Users/PC/Desktop/mehdi/scripts/migrate.js), [create-admin.js](file:///c:/Users/PC/Desktop/mehdi/scripts/create-admin.js).
- **Frontend UI & Stylesheets:** [index.html](file:///c:/Users/PC/Desktop/mehdi/public/index.html), [login.html](file:///c:/Users/PC/Desktop/mehdi/public/login.html), [register.html](file:///c:/Users/PC/Desktop/mehdi/public/register.html), [account.html](file:///c:/Users/PC/Desktop/mehdi/public/account.html), [admin.html](file:///c:/Users/PC/Desktop/mehdi/public/admin.html), [style.css](file:///c:/Users/PC/Desktop/mehdi/public/css/style.css), [auth.css](file:///c:/Users/PC/Desktop/mehdi/public/css/auth.css), [account.css](file:///c:/Users/PC/Desktop/mehdi/public/css/account.css), [admin.css](file:///c:/Users/PC/Desktop/mehdi/public/css/admin.css), and all 7 scripts under `public/js/`.
- **Supply Chain:** [package.json](file:///c:/Users/PC/Desktop/mehdi/package.json), [package-lock.json](file:///c:/Users/PC/Desktop/mehdi/package-lock.json).

---

## 2. Verification of the 26 Baseline Security Controls (Phase 2)

All **26** controls requested in Phase 2 were inspected directly in code and verified:
1. **Password Hashing:** `bcryptjs` (`BCRYPT_ROUNDS = 12`) in [crypto.js](file:///c:/Users/PC/Desktop/mehdi/src/utils/crypto.js) (`VERIFIED`).
2. **Constant-Time Verification:** `verifyPasswordConstantTime` compares against `DUMMY_BCRYPT_HASH` when user record is absent (`VERIFIED`).
3. **Session Rotation:** `rotateSession()` deletes old token hash and issues new 32-byte random token + CSRF token on register/login (`VERIFIED`).
4. **Password-Change Revocation:** `PUT /api/account/password` calls `invalidateAllUserSessions(db, cid, 'customer')` inside `db.transaction()` before issuing a rotated session (`VERIFIED`).
5. **Expiration & Logout:** `getSessionFromCookie()` purges expired sessions; `/api/auth/logout` & `/api/admin/logout` verify origin/CSRF, delete session hash, and clear cookie (`VERIFIED`).
6. **Cookie Attributes:** `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` when `NODE_ENV=production` (`VERIFIED`).
7. **CSRF Protection:** `verifyOrigin` checks `Sec-Fetch-Site`, `Origin`, `Referer`; `verifyCsrf` enforces timing-safe `X-CSRF-Token` (`VERIFIED`).
8. **Dual-Key Login Throttling:** IP (`loginLimiter` 15, `adminLoginLimiter` 10) + normalized identifier (`loginAccountLimiter` 5, `adminAccountLimiter` 5) reset on valid login (`VERIFIED`).
9. **Trusted Proxy Validation:** `getClientIp()` ignores `X-Forwarded-For` unless `TRUST_PROXY=true` AND peer matches `TRUSTED_PROXIES`, walking right-to-left skipping malformed chains (`VERIFIED`).
10. **Host Header Validation:** `isValidHostHeader` blocks `@`, slashes, >255 chars, invalid hostnames (`VERIFIED`).
11. **CSP Nonce & Strict Policy:** Every HTML page emits a fresh 16-byte random base64 nonce on `script-src 'self' 'nonce-...'` and now **removes `'unsafe-inline'` from `style-src` cleanly** (`VERIFIED`).
12. **HTTP Security Headers:** `nosniff`, `SAMEORIGIN`, `strict-origin-when-cross-origin`, `COOP: same-origin`, `X-Permitted-Cross-Domain-Policies: none`, `Permissions-Policy`, zero `X-Powered-By`, zero `Access-Control-Allow-Origin: *` (`VERIFIED`).
13. **HSTS in Production:** `Strict-Transport-Security: max-age=31536000; includeSubDomains` emitted when `IS_PROD` (`VERIFIED`).
14–18. **Upload Security & Serving:** MIME allowlist, extension + dangerous double-extension regex, magic bytes + complete structural parsing (JPEG SOF/SOS/EOI, PNG IHDR/IDAT/IEND, WebP RIFF/`VP8X` bitstream check), max `8192×8192` / `36 MP`, `5 MB` cap (`413`), randomized hex names, `uploads/{products,cms}/` isolation with `default-src 'none'; sandbox` + `CORP: same-origin` (`VERIFIED`).
19–22. **SQLite & Stock Integrity:** 100% parameterized queries, `PRAGMA foreign_keys = ON`, `WAL`, `busy_timeout = 5000`, `BEGIN IMMEDIATE` on orders/stock/sessions, multi-variant aggregated stock deduction & cancel restoration (`VERIFIED`).
23. **Anonymous Cart Expiration:** `carts.expires_at`, transactional cleanup cascading `cart_items` without touching customer carts, `anonymousCartCreateLimiter` (`max: 30`) (`VERIFIED`).
24–26. **Files, `APP_SECRET` & Safe Logging:** Blocks `.env`, `.db*`, dotfiles (`403`), enforces `>= 32` non-placeholder `APP_SECRET` in prod, masks emails and omits secrets in `logSecurityEvent`, clean `413` close (`VERIFIED`).

---

## 3. Fixes Applied in This Final Phase

1. **`IND-02` — Strict CSP Elimination of `style-src 'unsafe-inline'` (`FIXED` & Browser-Verified):**
   - Refactored all **182** inline `style="..."` HTML attributes across all 5 HTML pages (`index.html`, `login.html`, `register.html`, `account.html`, `admin.html`) and 6 frontend scripts (`api.js`, `app.js`, `products.js`, `cart.js`, `account.js`, `admin.js`) into clean CSS classes inside `style.css`, `auth.css`, `account.css`, and `admin.css`.
   - Replaced dynamic `style="background:..."` attributes (including `admin.js:339` which previously used `esc(c)`) with `data-swatch="${safeColor(...)}"` hydrated via CSSOM `applySwatches()` (`element.style.backgroundColor = safeColor(...)`) in [api.js](file:///c:/Users/PC/Desktop/mehdi/public/js/api.js).
   - Removed `'unsafe-inline'` from `style-src` in [src/server.js](file:///c:/Users/PC/Desktop/mehdi/src/server.js) (`style-src 'self' https://fonts.googleapis.com`) and added regression assertions in [security-test.js](file:///c:/Users/PC/Desktop/mehdi/scripts/security-test.js) #9 & #19.
   - Verified in **Headless Google Chrome 158 (CDP)** across desktop (`1440×900`) and mobile (`390×844`) for `/`, `/login`, `/register`, `/account`, and `/admin` with **0 CSP violations** and **0 runtime errors**.
2. **`FINAL-01` — Product Deletion Shared-Image Guard (`FIXED`):**
   - Updated `deleteProduct` in [product.service.js](file:///c:/Users/PC/Desktop/mehdi/src/services/product.service.js) to verify no remaining product row references an image path before unlinking it from `uploads/products/`.
3. **`FINAL-02` — Register Rate-Limit Return Consistency (`FIXED`):**
   - Updated `registerLimiter` guard in [auth.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/auth.routes.js) to explicitly `return true`.

---

## 4. Dependency & Supply-Chain Audit (Phase 5)

- `package.json` declares **1** dependency (`bcryptjs@^2.4.3`), `0` devDependencies, `0` install scripts, MIT license, integrity-pinned in `package-lock.json`.
- `cmd /c "npm audit --json"` returned **0 vulnerabilities** (`total: 0`). No package update required.

---

## 5. Final Verdict: **B. CONDITIONALLY READY**

Application-level security controls (`26/26` functional, `19/19` security, Headless Chrome CSP + UI walkthrough, `0` npm CVEs, SQLite `ok` integrity) passed with **0 unresolved Critical, High, or Medium vulnerabilities**. The overall status remains **CONDITIONALLY READY** strictly due to the **NOT TESTED** external staging gates (`OWASP ZAP` scan and actual target shared-hosting runtime verification) and operational items documented in [SECURITY_REMAINING_RISKS.md](file:///c:/Users/PC/Desktop/mehdi/SECURITY_REMAINING_RISKS.md).
