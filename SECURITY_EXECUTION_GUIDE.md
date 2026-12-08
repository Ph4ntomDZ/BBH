# Security Execution & Verification Guide — BBH Linge de Maison

This guide provides reproducible commands to execute every automated security test, functional regression suite, dependency audit, Content Security Policy (CSP) browser verification, OWASP ZAP scan, and production deployment check for **BBH – Linge de Maison**.

---

## 1. Automated Security & Functional Test Suites

All test suites run against **isolated temporary SQLite databases** (`os.tmpdir()`) and ephemeral `127.0.0.1` ports — they never alter `database/store.db` or live visual assets in `uploads/`.

```powershell
# 1. Functional & end-to-end integration tests (26 checks)
node scripts/test.js

# 2. Adversarial security & intrusion regression tests (19 checks)
node scripts/security-test.js

# 3. Dependency vulnerability scan (npm audit)
cmd /c "npm audit --json"
# (Or `npm audit` on Linux/macOS shells)
```

---

## 2. Database Schema & Online WAL Backup Verification

```powershell
# Verify SQLite schema migration idempotently
node scripts/migrate.js

# Read-only integrity & foreign-key check (live server or cold copy)
node -e "const {openSqlite}=require('./database/database');const db=openSqlite('./database/store.db');console.log(db.prepare('PRAGMA integrity_check').get(),db.prepare('PRAGMA foreign_key_check').all());db.close();"

# Safe online WAL snapshot (run against a temporary test target when verifying)
node -e "const {openSqlite}=require('./database/database');const db=openSqlite('./database/store.db');db.exec(\"VACUUM INTO './database/backup-verify.db'\");db.close();"
```

*(Delete temporary verification snapshot files after verifying `PRAGMA integrity_check`.)*

---

## 3. OWASP ZAP Verification (Not Installed Locally — Staging/Pre-Production Steps)

Install **OWASP ZAP** via [https://www.zaproxy.org/docs/](https://www.zaproxy.org/docs/):

- **Windows (`winget`):** `winget install --id ZAP.ZAP` *(installs Temurin 17 JRE + ZAP 2.17.1; may prompt UAC)*.
- **Docker Baseline Passive Scan (safe, non-destructive):**
  ```powershell
  docker pull ghcr.io/zaproxy/zaproxy:stable
  docker run --rm -v "${PWD}:/zap/wrk/:rw" -t ghcr.io/zaproxy/zaproxy:stable `
    zap-baseline.py -t http://host.docker.internal:3000 -r zap-baseline-report.html -J zap-baseline-report.json
  ```
- **Isolated Active Scan (staging/isolated test DB only, never production):**
  Run against a staging URL populated solely with synthetic products/accounts (`zap-full-scan.py` or ZAP Desktop active policy with DoS rules disabled).

---

## 4. Browser CSP & UI Verification (Headless Chrome CDP)

After updating CSS/JS or headers, verify strict CSP (`default-src 'self'`, `script-src 'self' 'nonce-...'`, `style-src 'self' https://fonts.googleapis.com` with **zero `'unsafe-inline'`**):

1. **Automated HTTP CSP Check (`PowerShell`):**
   ```powershell
   @('/', '/login', '/register', '/account', '/admin') | ForEach-Object {
     $csp = (Invoke-WebRequest -Uri "http://127.0.0.1:3000$_" -UseBasicParsing).Headers['Content-Security-Policy']
     Write-Output "$_ -> $csp"
   }
   ```
   Confirm `'unsafe-inline'` does **not** appear in `script-src` or `style-src`, and every request generates a distinct `nonce-...` matching the inline SSR hydration `<script nonce="...">`.

2. **Interactive Desktop & Mobile Browser Check:**
   - Open `/`, `/login`, `/register`, `/account`, `/admin` in Chrome/Edge DevTools (`1440×900` desktop and `390×844` mobile emulation).
   - Confirm **0** Console CSP violation errors when:
     - Rendering product cards and color swatches (`data-swatch` -> CSSOM `backgroundColor`).
     - Opening product quick-view modal (`#pd`), switching colors/thumbnails, adding to cart, opening cart drawer (`#cart`), and checking out.
     - Logging into `/account`, switching tabs (`orders`, `profile`, `addresses`, `password`), opening order detail modal, and triggering confirmation dialogs.
     - Logging into `/admin`, opening Product Editor, adding/removing swatches, uploading JPG/PNG/WebP images, inspecting Orders/Customers/Newsletter/Content/Settings.

---

## 5. Production / Shared Hosting Deployment Verification

Before opening public traffic on the hosting platform:

1. Confirm `node -v` (`>= 22.5.0` required for native `node:sqlite`, or ensure `better-sqlite3` compiles cleanly if older Node LTS is used).
2. Confirm persistent writable disk storage supports SQLite WAL (`store.db`, `store.db-wal`, `store.db-shm`) and persistent `uploads/{products,cms}/`.
3. Verify `.env` has `NODE_ENV=production`, `APP_SECRET` (`>= 64` random chars), exact `APP_ORIGIN=https://<domain>`, `HOST=127.0.0.1` (if behind a reverse proxy), and `TRUST_PROXY=true` only with exact `TRUSTED_PROXIES`.
4. Rotate admin credentials via `npm run create-admin`.
5. Verify live HTTPS responses over TLS (`curl -I https://<domain>/`):
   - `Strict-Transport-Security: max-age=31536000; includeSubDomains` present.
   - `Set-Cookie` on `lh_session`, `lh_admin_session`, `lh_cart_token` includes `HttpOnly; SameSite=Lax; Secure`.
   - `https://<domain>/database/store.db` and `https://<domain>/.env` return `403`.
