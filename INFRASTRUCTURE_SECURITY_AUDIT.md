# Infrastructure Security Audit — BBH Linge de Maison

**Audit Date:** 2026-12-06  
**Scope:** Local codebase, runtime configuration, filesystem layout, network binding, database persistence, logging, and deployment artifacts for **BBH – Linge de Maison** (`c:\Users\PC\Desktop\mehdi`).  
**Constraints Respected:** Zero public deployment, zero DNS/registrar/firewall edits, zero service purchases, zero secrets printed, real database intact.

---

## 1. Classification Legend

- `IMPLEMENTED`: Security control implemented and verified in application source code.
- `CONFIGURED`: Setting actively configured in local workspace files.
- `REQUIRES_HOSTING_PROVIDER`: Infrastructure capability supplied or enforced by VPS/cloud/DNS provider.
- `REQUIRES_USER_ACTION`: Operational or deployment configuration the operator must apply at deployment time.
- `NOT TESTED`: Not executed locally due to missing external host/tool or environment scope.
- `NOT APPLICABLE`: Control does not apply to this single-node native Node.js + SQLite architecture locally.

---

## 2. Phase 1 — Infrastructure Discovery Findings (Actual Observed State)

| Component | Observed State | Finding / Risk | Status |
|---|---|---|---|
| **Runtime & Architecture** | Node.js `v26.13.1`, pure `node:http` (`src/server.js`), SQLite (`better-sqlite3` or `node:sqlite`), `1` dependency (`bcryptjs@^2.4.3`, `0` audit vulns). | Minimal attack surface; zero Express/Fastify or unused framework dependencies. | `IMPLEMENTED` |
| **Network Binding (`.env` vs `.env.example`)** | Local `.env` sets `HOST=0.0.0.0`, `PORT=3000`, `NODE_ENV=development`; `.env.example` specifies `HOST=127.0.0.1`. | **Localhost dev `.env` binds all interfaces (`0.0.0.0:3000`)**. Acceptable only behind local LAN firewall; **must** be `HOST=127.0.0.1` in production behind a reverse proxy. | `REQUIRES_USER_ACTION` |
| **HTTPS / TLS & Reverse Proxy** | No Nginx, Caddy, Apache, Docker, systemd, or TLS certificate files exist in the project. App speaks plain HTTP on `127.0.0.1:3000` locally. | No reverse proxy or TLS exists yet. Public deployment must place Nginx or Caddy in front of Node.js (`127.0.0.1:3000`). | `REQUIRES_USER_ACTION` |
| **Production Environment Guards (`src/config.js`)** | `IS_PROD = (NODE_ENV === 'production')`; startup aborts if `APP_SECRET` is empty, `< 32` chars, or matches the example placeholder. Local `.env` defines a 44-char `APP_SECRET` (`[REDACTED]`) and `APP_ORIGIN=` (empty). | Secret validation exists in code; production deployment still requires setting `NODE_ENV=production`, a fresh 64+ char `APP_SECRET`, and `APP_ORIGIN=https://<domain>`. | `IMPLEMENTED` / `REQUIRES_USER_ACTION` |
| **Proxy Trust (`TRUST_PROXY` / `TRUSTED_PROXIES`)** | Local `.env` omits them (safe fallback `TRUST_PROXY=false`); `src/utils/http.js` validates socket peer against `TRUSTED_PROXIES` and walks `X-Forwarded-For` right-to-left. | Prevents client-side IP spoofing until reverse proxy is enabled (`TRUST_PROXY=true`, `TRUSTED_PROXIES=127.0.0.1`). | `IMPLEMENTED` / `REQUIRES_USER_ACTION` |
| **Cookies & HSTS (`src/server.js`, `src/utils/http.js`)** | `HttpOnly` + `SameSite=Lax` always set; `Secure` cookie flag and `Strict-Transport-Security: max-age=31536000; includeSubDomains` auto-enable when `NODE_ENV=production`. | Verified in isolated `NODE_ENV=production` probe; local HTTP dev intentionally runs without `Secure`/HSTS so localhost functions cleanly. | `IMPLEMENTED` |
| **Mixed Content (`public/`)** | Searched `public/*.html`, `public/css/*.css`, `public/js/*.js` for `http://` URLs: **0 matches**. | Zero hardcoded insecure `http://` external resources; `safeImgUrl()` enforces `https:`, `/`, or `blob:`. | `IMPLEMENTED` |
| **Database & File Storage** | SQLite `database/store.db` + `-wal` + `-shm` (`PRAGMA foreign_keys = ON`, `WAL`, `busy_timeout = 5000`); local uploads under `uploads/products/` and `uploads/cms/` served safely via regex allowlist + sandbox CSP. | Direct HTTP access to `/.env`, `/database/store.db*`, `.git`, dotfiles returns `403`. No offsite encrypted backup job exists yet. | `IMPLEMENTED` / `REQUIRES_USER_ACTION` |
| **Git & Secret Hygiene** | No `.git` repository initialized locally (`Test-Path .git = False`). `.gitignore` excludes `.env`, `node_modules/`, `database/*.db*`, `uploads/products/*`, `uploads/cms/*`. | `.gitignore` protects secrets/DB if Git is initialized later; confirm `.env` and `store.db*` are never added when setting up remote repositories. | `CONFIGURED` |
| **Security Logging (`src/utils/securityLog.js`)** | Emits JSON `[SECURITY]` events to stderr/stdout (`maskEmail()` masks emails; strips keys matching `pass|secret|token|cookie|hash|csrf`). | Structured logs avoid credential leaks; external log aggregation, disk alerts, and brute-force alerting require server setup. | `IMPLEMENTED` / `REQUIRES_USER_ACTION` |
| **Admin Credentials & Auth** | `scripts/create-admin.js` hashes passwords with `bcryptjs` (rounds `12`); `.env` does **not** store `ADMIN_PASSWORD`. | Password must be rotated before public launch; admin login currently uses single-factor credentials (no built-in TOTP MFA). | `IMPLEMENTED` / `REQUIRES_USER_ACTION` |
| **External DDoS & DNS/Email Controls** | None configured locally (`BBH` has no hosting provider or public domain attached yet). | Volumetric DDoS mitigation, firewall perimeter, DNSSEC, SPF/DKIM/DMARC, and registrar MFA require hosting/domain providers. | `REQUIRES_HOSTING_PROVIDER` |

---

## 3. Clear Separation of Responsibilities

### 3.1 Secured in Application Code (`IMPLEMENTED`)
- Loopback-ready Node HTTP server (`requestTimeout = 30s`, `headersTimeout = 10s`, `keepAliveTimeout = 5s`, `maxHeadersCount = 64`).
- Production fail-closed guard on weak/missing `APP_SECRET` (`NODE_ENV=production`).
- Production automatic `Secure` cookies and `HSTS` (`max-age=31536000; includeSubDomains`, without premature `preload`).
- Trusted-proxy-aware IP extraction, dual-key login rate limiting, anonymous cart TTL + flood protection, strict upload validation + sandbox CSP, parameterized SQLite WAL storage with `BEGIN IMMEDIATE` transactions, and sanitized security event logging.

### 3.2 Operator & Hosting Provider Responsibilities
- Provisioning Linux VPS / PaaS, hardening SSH + OS user permissions (`chmod 600 .env database/store.db*`), and restricting external firewall ports (`80`, `443` public; `3000` loopback only).
- Deploying Nginx or Caddy with TLS 1.2/1.3, HTTP->HTTPS redirects, edge rate/connection limits (`limit_req`, `limit_conn`), and clean `X-Forwarded-For` overwriting.
- Rotating admin credentials (`npm run create-admin`), adding edge MFA/IP allowlisting for `/admin` if needed, scheduling encrypted off-site SQLite `VACUUM INTO` backups + restore drills, configuring DNSSEC/SPF/DKIM/DMARC, and configuring provider/CDN Layer 3/4/7 DDoS protection.
