# Production Readiness Checklist — BBH Linge de Maison

**Target Verdict Before Public Launch:** `CONDITIONALLY READY` -> complete items below on staging/production before switching public DNS.

---

## 1. Mandatory Pre-Launch Configuration (Server & Environment)

- [ ] **Set `NODE_ENV=production` in `.env`:** Enables `Strict-Transport-Security`, `Secure` flag on `lh_session`, `lh_admin_session`, and `lh_cart_token`, and enforces strong secret validation at startup.
- [ ] **Generate a strong `APP_SECRET`:** At least 64 cryptographically random characters (`node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`). Never reuse example or dev secrets.
- [ ] **Bind Node.js privately:** Set `HOST=127.0.0.1` and `PORT=3000` so the Node.js process is not directly reachable from the public internet bypassing the reverse proxy.
- [ ] **Set exact `APP_ORIGIN`:** e.g., `APP_ORIGIN=https://bbh-lingedemaison.dz` (exact scheme + hostname, no trailing slash).
- [ ] **Configure trusted reverse proxy settings:**
  - Set `TRUST_PROXY=true` and `TRUSTED_PROXIES=127.0.0.1` (or exact proxy peer IP) **only** when running behind Nginx/Caddy.
  - Ensure the reverse proxy overwrites `X-Forwarded-For` / `X-Real-IP` with `$remote_addr` (do not blindly append client-supplied `X-Forwarded-For`).
- [ ] **Rotate Admin Credentials:** Run `npm run create-admin` (or update the admin password) with a unique strong password never used during local development/testing.
- [ ] **Set Anonymous Cart TTL:** Confirm `ANONYMOUS_CART_TTL_HOURS=720` (30 days) or adjust per business preference in `.env`.

---

## 2. Reverse Proxy, TLS & Infrastructure Hardening

- [ ] **HTTPS / TLS Termination:** Terminate TLS 1.2/1.3 via Nginx or Caddy (e.g., Let's Encrypt) and enforce 301 redirect from HTTP (`:80`) to HTTPS (`:443`).
- [ ] **Proxy-Level Rate Limiting & Body Limits:** Configure `limit_req_zone` / `limit_req` on `/api/auth/*` and `/api/admin/*` and `client_max_body_size 6m;` at the proxy layer (especially important if later scaling beyond 1 Node worker, since Node's built-in `RateLimiter` is process-local).
- [ ] **Firewall Rules:** Allow only ports `80`, `443`, and restricted SSH (`22`) externally; keep port `3000` blocked from external interfaces.
- [ ] **Host OS File Permissions (Linux/VPS):** Restrict `.env`, `database/store.db`, `database/store.db-wal`, and `database/store.db-shm` (`chmod 600` owned by the dedicated non-root service user).
- [ ] **Process Supervision:** Run Node.js via `systemd` / `pm2` under a dedicated unprivileged user with automatic restart and log rotation.

---

## 3. Data Integrity & Backup Operations

- [ ] **Automated SQLite Backups:** Schedule daily backups using online-safe snapshot (`VACUUM INTO` or `sqlite3 database/store.db ".backup ..."`), encrypted and copied off-host.
- [ ] **Uploads Backup:** Back up `uploads/products/` and `uploads/cms/` alongside the database snapshot.
- [ ] **Restore Drill:** Verify restoring a backup into an isolated test instance confirms catalog, orders, customer history, and CMS visuals load intact.

---

## 4. Final Staging Gates Required Before Go-Live (`NOT TESTED` Locally)

- [ ] **Run OWASP ZAP Baseline Scan against Staging:**
  ```bash
  docker run --rm -v "${PWD}:/zap/wrk/:rw" ghcr.io/zaproxy/zaproxy:stable \
    zap-baseline.py -t https://<staging-domain> -r zap-baseline-report.html
  ```
  Verify zero unexpected High/Medium alerts beyond documented `IND-02`.
- [ ] **Manual / Browser Desktop & Mobile Walkthrough:** Verify storefront (`/`), product detail modal, cart drawer, checkout, `/login`, `/register`, `/account`, `/admin` (client & order management, image upload, CMS) in a real desktop and mobile browser after any deployment.
- [ ] **Post-Deploy Smoke Test:** Confirm `npm test` (`26/26`) and `npm run test:security` (`19/19`) pass in staging CI, verify `/database/store.db` and `/.env` return `403`, and verify `Strict-Transport-Security` + `Secure` cookie attributes over HTTPS.

---

## 5. Tracked Future Security Hardening (Post-Launch Backlog)

- [ ] **IND-02 Cleanup:** Gradually refactor the 218 inline `style=` / DOM style attributes in `public/*.html` and `public/js/*.js` into external CSS classes (`public/css/`) and CSSOM property updates so `'unsafe-inline'` can be removed from `style-src` in [src/server.js](file:///c:/Users/PC/Desktop/mehdi/src/server.js).
- [ ] **IND-08 Scaling:** Move rate-limiter counters to Redis or upstream reverse-proxy throttling before deploying multi-worker Node clusters.
- [ ] **IND-06 Optional Soft Reservation:** Monitor high-demand flash-sale products; if simultaneous `Nouvelle` orders for single-unit items cause frequent admin `409` rejections, evaluate soft inventory reservation at checkout.
