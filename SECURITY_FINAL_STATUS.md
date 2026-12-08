# Final Security Status — BBH Linge de Maison

**Assessment Date:** 2026-12-06  
**Codebase State:** Prompt 3 remediation complete and verified against `database/store.db` schema migration, functional regression (`26/26`), expanded security suite (`19/19`), dependency audit (`0` vulnerabilities), and live HTTP probes.  
**Honesty & Scope Statement:** No application can be mathematically guaranteed 100% immune to all future bugs or operational misconfigurations. The statements below strictly separate verified controls, remaining application-level trade-offs, infrastructure prerequisites outside Node.js code, and tests not performed in this run.

---

## 1. Verified Application-Level Security (Implemented & Tested)

- **Authentication & Passwords:** `bcryptjs` cost factor `12`, constant-time password verification (`verifyPasswordConstantTime` with dummy compare on unknown users), uniform login error messages, zero `password_hash` exposure in APIs.
- **Account & IP Rate Limiting (`IND-01`):** Dual-key throttling on customer and admin logins (`loginLimiter` / `adminLoginLimiter` by IP + `loginAccountLimiter` / `adminAccountLimiter` `max: 5` by normalized identifier), plus limiters on registration, password change, newsletter, orders, and cookie-less anonymous cart creation (`IND-03`). Strict peer-checked `TRUST_PROXY` + `TRUSTED_PROXIES` right-to-left `X-Forwarded-For` resolution in `src/utils/http.js`.
- **Sessions & CSRF:** HMAC-SHA256 hashed server-side session tokens (`lh_session`, `lh_admin_session`) with `HttpOnly`, `SameSite=Lax`, `Secure` in `NODE_ENV=production`, session rotation on login/register/password change, revocation of all user sessions upon password change, `verifyOrigin` (`Origin`, `Referer`, `Sec-Fetch-Site`), and timing-safe `X-CSRF-Token`.
- **Authorization & IDOR Isolation:** Strict customer vs admin session separation; `requireAdmin` + `verifyCsrf` on all `/api/admin/*` endpoints; customer ownership enforced in SQL `WHERE` clauses (`customer_id = ?`) across orders, cart, and addresses; client deletion guarded (`409`) when orders exist; order deletion guarded (`409`) until `Annulée`.
- **Database & Concurrency Integrity:** 100% parameterized SQLite statements (`?` / `@param`), `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, `PRAGMA busy_timeout = 5000`, `BEGIN IMMEDIATE` transactions (`runImmediate`) on checkout, multi-variant aggregated stock deduction (`IND-06`), deletion, and session rotation.
- **Anonymous Cart Lifecycle (`IND-03`):** Configurable `ANONYMOUS_CART_TTL_HOURS` (`carts.expires_at`), transactional cleanup of expired anonymous carts without touching customer carts, rolling expiry refresh, and anti-flood throttling on new cookie-less cart creation.
- **File Uploads & Static Serving (`IND-04`):** Extension, MIME, dangerous-double-extension, magic-byte, structural chunk/marker parsing (JPEG `SOF`+`SOS`+`EOI`, PNG `IHDR`+`IDAT`+`IEND`, WebP complete RIFF chunk validation requiring real bitstream inside `VP8X`), dimension bounds (`<= 8192×8192`, `<= 36 MP`), `5 MB` upload limit (`413`), hex-randomized filenames, and `Content-Security-Policy: default-src 'none'; ...; sandbox` + `Cross-Origin-Resource-Policy: same-origin` on served uploads.
- **HTTP, Path & Script Hardening (`IND-05`, CSP Scripts):** Bounded Node HTTP timeouts (`requestTimeout`, `headersTimeout`, `keepAliveTimeout`), Host header validation, single URL decoding with double-encoded traversal rejection (`%252e`, `%255c`, `%2500`), blocking `.env`/`.db`/WAL/SHM/dotfile paths (`403`), unique per-response CSP nonce for inline SSR hydration `<script nonce="...">` (`script-src 'self' 'nonce-...'`, `object-src 'none'`, `frame-ancestors 'self'`), `\u003c` JSON escaping in SSR hydration, and `esc()` / `safeColor()` / `safeHref()` / `safeImgUrl()` DOM helpers.
- **Dependencies:** `npm audit --json` reports **0** vulnerabilities across `bcryptjs@^2.4.3` (only production dependency).

---

## 2. Remaining Application-Level Risks (Transparently Disclosed)

1. **`IND-02` — `style-src 'unsafe-inline'` in HTML CSP (`Medium`):**
   - `buildHtmlCsp(nonce)` keeps `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` because **184** inline `style="..."` / `style.cssText` attributes exist across `public/*.html` (47) and `public/js/*.js` (137), including dynamic color swatches.
   - `script-src` remains strictly nonce-protected without `'unsafe-inline'` or `'unsafe-eval'`, **but CSP is not fully strict for stylesheets** until those inline style attributes are refactored into external CSS rules/CSSOM properties.
2. **`IND-06` — Deferred Stock Reservation on `Nouvelle` Orders (`Low`):**
   - Stock is intentionally deducted only when an administrator confirms an order (`Confirmée`), not at checkout (`Nouvelle`). Multiple `Nouvelle` orders for the last unit can still be submitted before admin confirmation (`409` on second confirmation). Stock never becomes negative, including for multi-color variants of the same product.
3. **`IND-08` — Process-Local Rate Limiting (`Informational`):**
   - `RateLimiter` stores hit counters in Node.js process memory. Horizontal scaling across multiple processes/containers requires proxy-level or shared Redis rate limiting.

---

## 3. Infrastructure & Deployment Requirements (Outside Application Code)

Before exposing BBH publicly on the internet, the operator **must** configure and verify:
1. **Production Environment Variables (`.env`):**
   - `NODE_ENV=production` (enables `Strict-Transport-Security`, `Secure` cookies, and strict `APP_SECRET` validation).
   - `HOST=127.0.0.1` (bind behind reverse proxy only; do not expose Node directly on port `3000`).
   - `APP_SECRET=<64+ char cryptographically random secret>`.
   - `APP_ORIGIN=https://<your-production-domain>`.
   - `TRUST_PROXY=true` and `TRUSTED_PROXIES=127.0.0.1` (exact local Nginx/Caddy address), with proxy overwriting `X-Forwarded-For` / `X-Real-IP`.
2. **Administrator Credential Rotation:** Create/rotate a strong production admin password via `npm run create-admin` before launch.
3. **TLS Termination & Edge Protection:** Terminate TLS 1.2/1.3 in Nginx or Caddy, redirect HTTP → HTTPS, add upstream `limit_req` throttling on `/api/auth/*` and `/api/admin/*`, and keep firewall ports restricted (`80`/`443` only).
4. **OS Permissions & Backups:** Restrict `.env` and `database/store.db*` (`chmod 600`), schedule automated SQLite online backups (`VACUUM INTO` / `.backup`) plus `uploads/` backups stored off-host, and run periodic restore drills.

---

## 4. Tests & Checks Not Performed

1. **OWASP ZAP Scan (`NOT TESTED`):** OWASP ZAP is not installed on this Windows machine; run a passive/baseline scan (`zap-baseline.py`) against staging before go-live.
2. **Post-Remediation Headless Browser UI Execution (`NOT PERFORMED`):** Earlier storefront/admin UI & CSP checks passed in headless browser before Prompt 3 edits; attempting a post-remediation live browser run failed with `RESOURCE_EXHAUSTED (429)` on the `flash` browser model quota. Post-remediation frontend safety was verified via `node:vm` DOM helper execution (`scripts/security-test.js` #19) and live HTTP HTML/CSP/nonce probes instead.
3. **External Hosting / OS Hardening Verification (`NOT APPLICABLE` locally):** TLS certificates, firewall rules, reverse proxy headers in production, and host file permissions can only be verified on the target production server.
