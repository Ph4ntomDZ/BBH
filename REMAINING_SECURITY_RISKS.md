# Remaining Security Risks & Pre-Deployment Roadmap — BBH Linge de Maison

**Audit Date:** 2026-12-01  
**Target State:** Local hardened codebase (no application code modified during this independent verification phase).

---

## 1. Remaining Technical Risks (Prioritized)

| Priority | ID | Risk Summary | Why It Matters | Concrete Mitigation Before/Shortly After Launch |
|---|---|---|---|---|
| **1 (Medium)** | **IND-01** | **IP-only rate limiting on login & `X-Forwarded-For` leftmost IP trust (`TRUST_PROXY=true`)** | Distributed brute-force across IPs or an improperly configured appending proxy can bypass login rate limits against `admin` or customer emails. | Add secondary per-identifier buckets (`bucket:identifier`) in `auth.routes.js` & `admin.routes.js`; configure Nginx `proxy_set_header X-Real-IP $remote_addr;` + strict proxy rate limiting (`limit_req_zone`). |
| **2 (Medium)** | **IND-03** | **Abandoned anonymous `carts` rows have no TTL cleanup or cart-creation rate limit** | Repeated unauthenticated `PUT /api/cart/wilaya` or `POST /api/cart/items` without cookies can accumulate orphaned `carts` rows in SQLite. | Add rate limiting on anonymous cart creation and prune `carts WHERE customer_id IS NULL AND updated_at <= datetime('now', '-30 days')`. |
| **3 (Medium)** | **IND-04** | **`VP8X` WebP container lacks `VP8`/`VP8L` chunk check & `/uploads/*` omits `Content-Security-Policy`** | A crafted 30-byte `VP8X` stub returns `201` on upload; directly opened uploaded images rely on `nosniff` + MIME without a sandbox CSP header. | Verify a valid `VP8 ` or `VP8L` chunk exists inside `VP8X` containers and emit `Content-Security-Policy: default-src 'none'; sandbox` on `/uploads/*`. |
| **4 (Medium)** | **IND-02** | **`style-src 'unsafe-inline'` present in HTML CSP** | Needed for current inline `style=""` attributes; weakens CSS-level defense-in-depth if any raw HTML/attribute sink were ever introduced. | Migrate inline `style=""` attributes to CSS classes and remove `'unsafe-inline'` from `style-src`. |
| **5 (Low)** | **IND-05** | **Double `decodeURIComponent` in route ID handlers** | Causes `400 URIError` for valid URL-encoded `%` sequences in product/slot IDs (`%25ZZ`). | Remove redundant `decodeURIComponent` calls in `product.routes.js` and `admin.routes.js`. |
| **6 (Low)** | **IND-06** | **Stock deducted on `Confirmée`, not `Nouvelle`** | Two simultaneous `Nouvelle` orders for the last `1` unit both return `201` (second fails at `Confirmée` with `409`). | Intentional COD workflow; keep operator awareness or add soft reservation if needed at higher order volume. |
| **7 (Low)** | **IND-07** | **Test suite gaps (no real JPEG fixture, no browser-executed XSS string test)** | JPEG validation and DOM escaping are verified by code inspection rather than automated runtime execution. | Add a valid minimal JPEG fixture and headless DOM XSS render assertion to `scripts/security-test.js`. |

---

## 2. Unverified / External Environmental Dependencies

1. **OWASP ZAP Baseline Scan (`NOT TESTED`):** External scanner not installed in the local workspace; run against staging prior to go-live.
2. **TLS / Reverse Proxy & OS Hardening (`NOT APPLICABLE` locally):** HTTPS termination, firewalling port `3000` from direct public access (`HOST=127.0.0.1`), POSIX file permissions (`chmod 600 .env database/store.db*`), and off-site encrypted SQLite backups (`sqlite3 .backup`) must be verified on the production host.
3. **In-Memory Rate Limiter & Multi-Worker Limitation:** Moving to multiple Node workers or containers in the future will require moving rate-limit state to Redis or the upstream reverse proxy.

---

## 3. Go-Live Sign-Off Criteria

Before switching DNS / opening public traffic:
- [ ] Apply **IND-01** (per-account rate limit) and **IND-04** (`VP8X` check + upload CSP) or enforce equivalent reverse-proxy controls.
- [ ] Configure `.env` for production (`NODE_ENV=production`, random 64+ char `APP_SECRET`, exact `APP_ORIGIN=https://...`, `HOST=127.0.0.1`).
- [ ] Rotate administrator password via `npm run create-admin` (distinct from any development/test credential).
- [ ] Enable HTTPS/TLS + reverse-proxy rate limiting + daily `.backup` snapshots of `database/store.db` + `uploads/`.
- [ ] Re-run `node scripts/test.js`, `node scripts/security-test.js`, `npm audit`, and OWASP ZAP baseline scan on staging.
