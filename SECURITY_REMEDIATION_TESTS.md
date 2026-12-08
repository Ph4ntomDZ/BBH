# Security Remediation Verification Tests — BBH Linge de Maison

**Verification Date:** 2026-12-06  
**Isolation Guarantee:** Both `scripts/test.js` and `scripts/security-test.js` run against temporary SQLite databases created under `os.tmpdir()` and ephemeral `127.0.0.1` ports (`server.listen(0)`). Production data in `database/store.db` and existing visual assets in `uploads/` were left untouched.

---

## 1. Commands Executed & Observed Results

| Verification Check | Exact Command | Observed Result | Scope & Conditions |
|---|---|---|---|
| **Database Schema Migration** | `node scripts/migrate.js` | Exit `0` (`Migration SQLite terminée avec succès.`) | Migrated `database/store.db` idempotently adding `carts.expires_at` + `idx_carts_expires`; preserved existing products, wilayas, CMS slots, and records. |
| **Functional Regression Suite** | `node scripts/test.js` | Exit `0` (**26/26** `[OK]`) | Ran after final code edits on isolated temp DB covering HTML pages, catalog, 58 wilayas, cart persistence/merge, auth, checkout, IDOR, admin CRUD, stock lifecycle, delete safeguards, CMS, SQLi, logout. |
| **Expanded Security Suite** | `node scripts/security-test.js` | Exit `0` (**19/19** `[PASS]`) | Ran after final edit on isolated temp DB + isolated `ind01Script` subprocess covering all 14 prior tests plus 5 new remediation/DOM escaping tests (`IND-01`, `IND-03`, `IND-04`, `IND-05`, `IND-06`, `IND-07`). |
| **Dependency Supply-Chain Audit** | `cmd /c "npm audit --json"` | Exit `0` (**0** vulnerabilities across `2` prod dependencies) | Verified `package.json` (`bcryptjs@^2.4.3`) and `package-lock.json` (`total: 0`). |
| **Live Localhost Verification** | `fetch` against `http://127.0.0.1:3000` | Exit `0` (all assertions passed) | Verified `200` on `/`, `/login`, `/register`, `/account`, `/admin` with unique 24-char CSP nonces matching inline `<script nonce="...">`, `nosniff`, `SAMEORIGIN`, `no-store`; `/database/store.db -> 403`; `/.env -> 403`; `/api/products` returns `10` products. |
| **Production Mode Verification** | Isolated `NODE_ENV=production` `createAppServer` probe | Exit `0` (verified headers & cookies) | Verified `Strict-Transport-Security: max-age=31536000; includeSubDomains` and `Set-Cookie` flags `Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure`. Test #12 also verifies weak `APP_SECRET` fails startup in `NODE_ENV=production`. |
| **Post-Edit Live Browser UI/DOM Test** | `browser` subagent (`Model: "flash"`) | **NOT PERFORMED** (`429 RESOURCE_EXHAUSTED`) | Post-remediation browser subagent execution failed due to model quota exhaustion; client escaping was tested via `node:vm` sandbox (`scripts/security-test.js` #19) + live HTTP/HTML probes. |
| **OWASP ZAP Baseline / Active Scan** | Host binary check (`zap.bat` / `zaproxy`) | **NOT TESTED** | OWASP ZAP is not installed on this Windows host. |

---

## 2. Detailed Coverage of New & Updated Security Tests (`scripts/security-test.js`)

| Test # | Mapping | Exact Assertions Verified | Observed Output |
|---|---|---|---|
| **1–7, 9–14** | Baseline Security Controls | Forged/expired tokens (`401`), customer->admin isolation (`401`), mass assignment blocked, SQLi (`0` rows / safe errors), CSRF (`Origin`, `null`, `Sec-Fetch-Site`, `Referer`, missing/bad token -> `403`, mutating `GET -> 404`), IDOR (`404`), HMAC token storage, fixation rotation, password-change revocation across sessions, server-enforced checkout pricing/fees/status, XSS CSP + `javascript:` sanitization, traversal + `.db`/`.env` + bad `Host` + `TRACE`, IP brute-force `429`, `NODE_ENV=production` `APP_SECRET` guard, `413` on >256KB JSON & >5MB upload, `BEGIN IMMEDIATE` parallel confirmation race `[200, 409]` | `[PASS] 1` – `[PASS] 14` |
| **8** | **IND-04** & **IND-07** | Tests **both** `/api/admin/uploads` and `/api/admin/content/upload` with `evil.png`, `xss.svg`, `shell.php.png`, MIME polyglot, truncated PNG, `99999x99999` PNG bomb, `dummy-vp8x.webp` (30B stub without bitstream), `no-sof.jpg`, `truncated.jpg` -> all return `400`. Uploads valid JPEG (`buildValidJpeg`) & valid `VP8X+VP8L` / `VP8L` WebP -> `201`, and asserts `GET /uploads/...` emits `nosniff`, `Cross-Origin-Resource-Policy: same-origin`, and `Content-Security-Policy` containing `default-src 'none'` & `sandbox`. Cleans up test files afterward. | `[PASS] 8` |
| **15** | **IND-01** | Runs isolated subprocess (`RATE_LIMIT_WINDOW_MS=7000`, `TRUST_PROXY=true`, `TRUSTED_PROXIES=127.0.0.1`): (a) distributed IP attempts (`X-Forwarded-For: 198.51.100.1..15`) against one customer email trigger `429`; (b) waits `7100ms` -> valid login returns `200`; (c) distributed IP attempts (`203.0.113.1..12`) against `rladmin` trigger `429`; (d) waits `7100ms` -> valid admin login returns `200`. On main suite (`TRUST_PROXY=false`): verifies multi-account spray from one IP + malformed `X-Forwarded-For` (`bad<ip>, 999.999.1.1`) triggers `429`, and spoofed `X-Forwarded-For` headers cannot bypass IP throttling when `TRUST_PROXY=false`. | `[PASS] 15` |
| **16** | **IND-03** | Creates visitor cart (`200`), creates authenticated `custA` cart and verifies `expires_at === null`, expires visitor cart row (`expires_at < now`), triggers cleanup via anonymous `GET /api/cart` -> `0` anonymous carts remain while `custA` cart keeps `item_count = 1`; verifies active visitor with valid `lh_cart_token` succeeds for `32` consecutive `PUT /api/cart/wilaya` requests without throttling; verifies flood of fresh cookie-less `PUT /api/cart/wilaya` requests triggers `429`. | `[PASS] 16` |
| **17** | **IND-05** | Raw HTTP requests verify `/api/products/%ZZ -> 400`, `/api/products/%E0%A4%A -> 400`, `/api/products/%25ZZ -> 404` (single decode without double-decode error), `/%252e%252e/database/store.db -> 403`, `/%255c.env -> 403`, `/index.html%2500.jpg -> 403`, and `/api/products/p1 -> 200`. | `[PASS] 17` |
| **18** | **IND-06** | Creates product with `stock = 3` and two colors (`#111111`, `#222222`), inserts a synthetic `Nouvelle` order containing two lines for that product (`2 + 2 = 4`), verifies `PUT /api/admin/orders/:id/status` (`Confirmée`) rejects with `409 Conflict` and leaves `stock = 3`. | `[PASS] 18` |
| **19** | **IND-07** | Executes `public/js/api.js` inside `node:vm` and verifies `esc()`, `safeColor()`, `safeHref()`, and `safeImgUrl()` against `<script>`, quote/onerror attributes, CSS injection strings, `javascript:` and `data:text/html` schemes; inserts promo banner with `</script><script>alert(9)</script>` and verifies `GET /` escapes `<` to `\u003c` inside `window.__BBH_CMS__`, then deletes the test promo. | `[PASS] 19` |

---

## 3. Functional Regression & Asset Cleanliness Check

- Verified `uploads/products/` and `uploads/cms/` contain only `.gitkeep` after running both `scripts/test.js` and `scripts/security-test.js` (no leftover test images).
- Confirmed all 26 functional end-to-end checks pass cleanly after every security change (`Tous les tests ont réussi (26/26).`).
- Confirmed live `127.0.0.1:3000` serves all storefront and admin pages with nonces and blocks direct `store.db` / `.env` probes (`403`).
