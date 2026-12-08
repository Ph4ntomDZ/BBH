# Production Security Checklist — BBH Linge de Maison

**Updated Date:** 2026-12-06  
**Overall Readiness Status:** `CONDITIONALLY READY`

---

## 1. Application Security & Codebase (`VERIFIED` / `IMPLEMENTED`)

- [x] **Strict Content Security Policy (No `'unsafe-inline'` anywhere):** `script-src 'self' 'nonce-<random>'`, `style-src 'self' https://fonts.googleapis.com`, `object-src 'none'` verified with `0` violations in Headless Chrome 158 (Desktop & Mobile).
- [x] **Authentication & Password Storage:** `bcryptjs` (cost `12`), constant-time user lookup padding, `rotateSession`, password-change revocation across sessions, dual-key (IP + normalized identifier) login throttling (`VERIFIED`).
- [x] **CSRF & Origin Defense:** `Sec-Fetch-Site`, `Origin`, `Referer`, timing-safe `X-CSRF-Token`, logout origin verification (`VERIFIED`).
- [x] **SQLite Integrity & Stock Safeguards:** 100% parameterized queries, `foreign_keys = ON`, `WAL`, `BEGIN IMMEDIATE` stock/order/session transactions, multi-color stock aggregation, delete safeguards (`VERIFIED`).
- [x] **File Upload & Serving Security:** Extension/MIME/double-ext/magic-byte/structural JPG/PNG/WebP validation, max `5 MB` / `8192×8192`, `sandbox` CSP + `CORP: same-origin` on `/uploads/*` (`VERIFIED`).
- [x] **Anonymous Cart Lifecycle:** `carts.expires_at`, cascade cleanup preserving customer carts, `anonymousCartCreateLimiter` (`VERIFIED`).
- [x] **Supply Chain:** Single dependency (`bcryptjs@2.4.3`), `0` CVEs in `npm audit` (`VERIFIED`).

---

## 2. Secrets & `.env` Configuration (`REQUIRES_USER_ACTION`)

- [ ] Set `NODE_ENV=production` in production `.env`.
- [ ] Generate a fresh 64+ character cryptographically random `APP_SECRET` (never use example or local dev secrets).
- [ ] Set exact `APP_ORIGIN=https://<your-production-domain>`.
- [ ] Set `HOST=127.0.0.1` when the hosting provider terminates HTTP/HTTPS through a local reverse proxy.
- [ ] Set `TRUST_PROXY=true` and `TRUSTED_PROXIES=<exact-proxy-ip>` **only** after verifying the reverse proxy's peer IP and that it overwrites `X-Forwarded-For`.
- [ ] Rotate the admin account password via `npm run create-admin` (never store `ADMIN_PASSWORD` in `.env`).

---

## 3. Shared Hosting / Provider Verification (`REQUIRES_HOSTING_PROVIDER`)

- [ ] **Verify Node.js `>= 22.5.0`** (for native `node:sqlite`) — or compile/install `better-sqlite3` if restricted to Node 18/20.
- [ ] **Verify Persistent Node.js Process Support** (Passenger / Node App Manager) — avoid ephemeral serverless/CGI teardown.
- [ ] **Verify Local Non-NFS Writable Storage for SQLite WAL & `uploads/`** — WAL requires local POSIX locking.
- [ ] **Verify Web Server Isolation:** Ensure the HTTP server routes traffic exclusively to Node.js and blocks direct static downloads of `database/store.db*`, `.env`, `src/`, and `scripts/` (`.htaccess` / proxy rules).
- [ ] **Verify Upstream Edge Protections:** Provider DDoS mitigation, upstream rate limiting, firewall rules (no public port `3000`).

---

## 4. Domain, DNS & HTTPS (`REQUIRES_HOSTING_PROVIDER` / `REQUIRES_USER_ACTION`)

- [ ] Provision valid TLS 1.2/1.3 certificate (HTTPS only) and force HTTP -> HTTPS redirection.
- [ ] Confirm `Strict-Transport-Security` and `Secure` cookie flags (`lh_session`, `lh_admin_session`, `lh_cart_token`) over live HTTPS.
- [ ] Configure `CAA`, `DNSSEC`, `SPF` (`v=spf1 -all` if no domain mail), `DKIM`, `DMARC`, and registrar MFA + transfer lock.

---

## 5. Backups, Monitoring & Final Staging Gates (`NOT TESTED` Locally)

- [ ] Schedule automated online SQLite `VACUUM INTO` / `.backup` + `uploads/` snapshots (never `cp` live WAL files), AES-256 encrypted and stored off-host, with `chmod 600` and monthly isolated restore drills.
- [ ] Configure monitoring/alerts for `[SECURITY]` brute-force spikes, disk usage >= 80%, `PRAGMA integrity_check`, and backup failures.
- [ ] Run **OWASP ZAP Baseline Scan** against the live staging HTTPS URL (`NOT TESTED` locally).
- [ ] Perform final staging HTTPS smoke test (`curl -I`, `/database/store.db -> 403`, `/.env -> 403`).
