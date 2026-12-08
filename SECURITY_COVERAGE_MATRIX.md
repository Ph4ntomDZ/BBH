# Security Verification Coverage & Authorization Matrix — BBH Linge de Maison

**Audit Date:** 2026-12-01  
**Legend:** `VERIFIED` | `FAILED` | `NOT TESTED` | `NOT APPLICABLE`

---

## 1. Endpoint-by-Endpoint Authorization Matrix

| Method & Endpoint | Anonymous | Customer | Admin | Auth / CSRF Enforcement Verified | Status |
|---|---|---|---|---|---|
| `GET /`, `/login`, `/register`, `/account`, `/admin` | Allowed (`200`) | Allowed (`200`) | Allowed (`200`) | CSP nonce + security headers (`no-store`); client pages verify session via API | **VERIFIED** |
| `GET /api/products`, `/api/products/:id` | Allowed (`200`/`404`) | Allowed | Allowed | Active products only (`is_active = 1`) | **VERIFIED** |
| `GET /api/wilayas`, `/api/settings/public`, `/api/content/public` | Allowed (`200`) | Allowed | Allowed | Whitelisted public keys only; zero secrets/hashes | **VERIFIED** |
| `POST /api/newsletter` | Allowed (`201`/`200`) | Allowed | Allowed | `verifyOrigin` + `newsletterLimiter` + email validation | **VERIFIED** |
| `GET /api/auth/me` | `{authenticated:false}` | `{customer, csrfToken}` | N/A | Returns customer DTO only (no `password_hash`) | **VERIFIED** |
| `POST /api/auth/register`, `POST /api/auth/login` | Allowed | Allowed (rotates session) | N/A | `verifyOrigin`, `registerLimiter`/`loginLimiter`, `rotateSession`, constant-time password check | **VERIFIED** |
| `POST /api/auth/logout` | `verifyOrigin` + `200` | `verifyCsrf` + `200` | N/A | Deletes session hash in SQLite & clears `lh_session` | **VERIFIED** |
| `GET /api/cart` | Own `lh_cart_token` | Own `customer_id` cart | N/A | Isolated per visitor token hash or authenticated `customer_id` | **VERIFIED** |
| `POST /api/cart/items`, `PUT/DELETE /api/cart/items/:id`, `PUT /api/cart/wilaya` | `verifyOrigin` + own cart | `verifyCsrf` + own cart | N/A | Server validates stock, active flag, bounds (`1..100`) & cart ownership (`cart_id`) | **VERIFIED** |
| `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders` | Rejected (`401`) | Own orders only (`404` other) | N/A | `requireCustomer` + `verifyCsrf` + `orderLimiter` + server price/fee calc | **VERIFIED** |
| `GET/PUT /api/account`, `PUT /api/account/password` | Rejected (`401`) | Own account (`200`) | N/A | `requireCustomer` + `verifyCsrf` + `passwordChangeLimiter` + revokes all sessions on PW change | **VERIFIED** |
| `GET/POST/PUT/DELETE /api/addresses*` | Rejected (`401`) | Own addresses (`404` other) | N/A | `requireCustomer` + `verifyCsrf` + `AND customer_id = ?` on every query | **VERIFIED** |
| `GET /api/admin/me` | `{authenticated:false}` | `{authenticated:false}` | `{admin, csrfToken}` | Separate `lh_admin_session` cookie & `user_type = 'admin'` | **VERIFIED** |
| `POST /api/admin/login` | Allowed | Allowed | Allowed (rotates) | `verifyOrigin`, `adminLoginLimiter`, `rotateSession`, constant-time check | **VERIFIED** |
| `POST /api/admin/logout` | `verifyOrigin` + `200` | `verifyOrigin` + `200` | `verifyCsrf` + `200` | Deletes admin session hash & clears `lh_admin_session` | **VERIFIED** |
| `GET /api/admin/dashboard` | Rejected (`401`) | Rejected (`401`) | Allowed (`200`) | `requireAdmin` enforced | **VERIFIED** |
| `GET/POST/PUT/DELETE /api/admin/products*` | Rejected (`401`) | Rejected (`401`) | Allowed | `requireAdmin` + `verifyCsrf` | **VERIFIED** |
| `POST /api/admin/uploads` | Rejected (`401`) | Rejected (`401`) | Allowed (`201`) | `requireAdmin` + `verifyCsrf` + MIME/ext/magic-byte/dimension validation | **VERIFIED** |
| `GET/PUT/DELETE /api/admin/orders*` | Rejected (`401`) | Rejected (`401`) | Allowed | `requireAdmin` + `verifyCsrf` + `BEGIN IMMEDIATE` stock & cancel-before-delete guard | **VERIFIED** |
| `GET/DELETE /api/admin/customers*` | Rejected (`401`) | Rejected (`401`) | Allowed | `requireAdmin` + `verifyCsrf` + `409` protection if orders > 0 + session cleanup | **VERIFIED** |
| `GET/DELETE /api/admin/newsletter*` | Rejected (`401`) | Rejected (`401`) | Allowed | `requireAdmin` + `verifyCsrf` | **VERIFIED** |
| `GET /api/admin/content`, `POST /api/admin/content/upload`, `PUT/DELETE /api/admin/content/*` | Rejected (`401`) | Rejected (`401`) | Allowed | `requireAdmin` + `verifyCsrf` + Base64 `data:` rejection + upload validation | **VERIFIED** |
| `GET/PUT /api/admin/settings` | Rejected (`401`) | Rejected (`401`) | Allowed | `requireAdmin` + `verifyCsrf` + integer fee validation (`0..50000`) | **VERIFIED** |
| `GET /uploads/products/*`, `GET /uploads/cms/*` | Allowed (`200`) | Allowed | Allowed | Strict hex filename regex + `serveFileSafe` + `nosniff` *(no CSP header — IND-04)* | **VERIFIED** |
| `GET /database/store.db*`, `/.env`, `/.git*`, `/../...` | Blocked (`403`/`404`) | Blocked | Blocked | `FORBIDDEN_PATH_RE` + `hasUnsafePathChars` + `path.resolve` containment | **VERIFIED** |

---

## 2. Attack Vector & Security Control Coverage Matrix

| Security Domain / Attack Vector | Verification Method | Result | Status | Notes |
|---|---|---|---|---|
| Authentication Bypass (forged/expired tokens) | Automated HTTP test (`security-test.js` #1) | Blocked (`401`) | **VERIFIED** | Raw token never stored in DB |
| Admin Privilege Escalation (customer cookie/CSRF) | Automated HTTP test (`security-test.js` #2) | Blocked (`401`) | **VERIFIED** | Tested across 8 admin endpoints |
| Mass Assignment (`role`, `is_admin`, `id`, `customer_id`) | Automated HTTP test (`security-test.js` #2, #7) | Ignored/Enforced | **VERIFIED** | Strict field whitelisting |
| SQL Injection | Automated HTTP test (`security-test.js` #3) + full code review | Blocked / Safe | **VERIFIED** | 100% parameterized statements |
| Cross-Customer IDOR (orders, addresses, cart) | Automated HTTP test (`security-test.js` #5) + code review | Blocked (`404`) | **VERIFIED** | Ownership scoped in SQL `WHERE` |
| CSRF (`Origin`, `null`, `Sec-Fetch-Site`, `Referer`, CSRF token) | Automated HTTP test (`security-test.js` #4) | Blocked (`403`) | **VERIFIED** | Reused CSRF after PW change rejected |
| Session Fixation & Rotation on Login/PW Change | Automated HTTP test (`security-test.js` #6) | Rotated & Revoked | **VERIFIED** | Multi-device session invalidated |
| Password Hashing & Timing Enumeration | Code inspection (`crypto.js`, `auth.routes.js`, `admin.routes.js`) | `bcrypt` rounds=12 + dummy pad | **VERIFIED** | — |
| Brute-Force Protection (IP-based) | Automated HTTP test (`security-test.js` #11) | `429` + `Retry-After` | **VERIFIED** | **Gap:** no per-account bucket (IND-01) |
| Stored / Reflected / DOM XSS | Code inspection (`api.js`..`admin.js`) + automated CSP/link check (`#9`) | Escaped + `javascript:` blocked | **VERIFIED** | End-to-end browser DOM execution with payload strings not automated (IND-07) |
| Content-Security-Policy (`script-src` nonce) | Live HTTP header check + browser verification | Strict `nonce` per response | **VERIFIED** | `style-src` retains `'unsafe-inline'` (IND-02) |
| HSTS & `Secure` Cookies in Production | Isolated `NODE_ENV=production` runtime probe | `HSTS` + `Secure` present | **VERIFIED** | Requires TLS proxy in real deployment |
| Open Redirects | Code review (`auth.js`, `content.service.js`, `server.js`) + `//evil.com` probe | No redirect sink | **VERIFIED** | `auth.js` restricts `redirect` to `checkout`/`account` |
| HTTP Parameter Pollution | Code review (`URLSearchParams.get`) | Single string extracted | **VERIFIED** | — |
| Path Traversal & DB/Env Exposure | Automated probes (`security-test.js` #10) + live `127.0.0.1:3000` probes | `400`/`403`/`404` | **VERIFIED** | — |
| Host Header Injection & Unsupported Methods | Raw HTTP probes (`security-test.js` #10) | `400` / `405` | **VERIFIED** | — |
| File Upload Exploitation (PNG/SVG/HTML/`shell.php.png`/Bomb/Base64) | Automated tests (`security-test.js` #8) + `/api/admin/uploads` probe | Rejected (`400`) | **VERIFIED** | `VP8X` container gap & missing upload CSP noted (IND-04) |
| Real JPEG Upload End-to-End Test | Code inspection (`inspectJpeg`) | Validated in code | **NOT TESTED** | No JPEG fixture in automated suite (IND-07) |
| E-Commerce Price, Discount, Stock & Confirmation Concurrency | Automated tests (`security-test.js` #7, #14) | Server-calculated / `BEGIN IMMEDIATE` | **VERIFIED** | Pending `Nouvelle` orders don't pre-reserve stock (IND-06) |
| Payload Size DoS (`>256KB` JSON, `>5MB` upload) | Automated test (`security-test.js` #13) | Clean HTTP `413` | **VERIFIED** | — |
| Dependency Audit (`npm audit`) | `cmd /c "npm audit --json"` | `0` vulnerabilities | **VERIFIED** | Only `bcryptjs@^2.4.3` |
| OWASP ZAP Automated Baseline Scan | Host binary check (`zap.bat`, `zaproxy`, etc.) | Unavailable on host | **NOT TESTED** | Install & run instructions in Audit §3 |
| Real Hosting TLS / OS File Permissions | Not in local dev scope | — | **NOT APPLICABLE** | Verified only via pre-deploy checklist |
