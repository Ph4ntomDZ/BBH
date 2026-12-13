# BBH – Linge de Maison : Production Readiness Report

**Assessment Date:** 2026-12-10  
**Target Stack:** Node.js `>= 22.5.0` (verified `v26.13.1`), native `node:http` + `node:sqlite` (`database/store.db` WAL), `bcryptjs@2.4.3`, behind Nginx or Caddy TLS reverse proxy.

---

## 1. Readiness Matrix by Domain

| Domain | Verification Basis | Readiness Status | Summary & Blockers |
|---|---|---|---|
| **Frontend Security (`public/`)** | Source inspection + `vm` XSS probes + Live Chrome CDP (`0` CSP violations, `0` console errors) | **READY** | Strict nonce CSP (`style-src 'self'`, no `'unsafe-inline'`), `esc()`/`safeImgUrl()`/`safeHref()`/`safeColor()`, `FRONT-002` numeric/ID escaping fixed, `rel="noopener noreferrer"` enforced on external links. |
| **Backend & Node.js Runtime (`src/`)** | Source inspection + `26/26` functional + `23/23` security tests | **READY** | Slowloris timeouts, body caps, `Host` validation, safe JSON parsing (`stripProtoKeys`, `safeStr`), bounded `RateLimiter`, parameterized SQLite. |
| **API Security (`/api/*`)** | Route-by-route inspection + automated BOLA/BFLA/tampering tests | **READY** | Strict role isolation, IDOR checks, server-computed totals/fees/stock, type-confusion `400` handling (`BBH-AUD-01`). |
| **Auth, Cookies & Sessions** | Source inspection + isolated `NODE_ENV=production` & Chrome CDP checks | **READY** | `bcryptjs` cost 12 constant-time verification, 256-bit HMAC-SHA256 sessions, `HttpOnly`, `SameSite=Lax`, host-only scope, `12h` admin TTL / `168h` customer TTL, rotation + global password-change revocation. *(Note: no native admin TOTP MFA; mitigate via proxy MFA/IP allowlist).* |
| **Cryptography & Secrets** | Source inspection + `.env` key check (redacted) + `crypto.js` | **READY (Code)** / **ACTION REQUIRED (Prod `.env`)** | Production boot refuses placeholder/short `APP_SECRET`. Operator must generate a fresh 96-hex prod `APP_SECRET` and rotate admin credentials before launch. |
| **SQLite Database (`database/`)** | Live `PRAGMA integrity_check` (`ok`), `foreign_key_check` (`[]`), WAL + `BEGIN IMMEDIATE` concurrency test | **READY (Schema/Engine)** / **ACTION REQUIRED (Backups)** | Handles concurrent confirmations without overselling. Requires persistent writable disk on host (incompatible with ephemeral serverless containers) and scheduled `VACUUM INTO` encrypted off-site backups. |
| **File Uploads (`uploads/`)** | Magic-byte & structure parser + polyglot/SVG/bomb rejection tests | **READY** | Max 5 MB, JPG/PNG/WebP structural validation (`<= 8192×8192`), PNG trailing polyglot limit, sandbox CSP + `CORP: same-origin` on delivery. Requires persistent writable volume. |
| **Network, TLS & HTTP Headers** | Source inspection + local HTTP & `NODE_ENV=production` header checks | **CONDITIONAL / REQUIRES INFRA** | App emits `HSTS`, `nosniff`, `SAMEORIGIN`, `COOP`, `Permissions-Policy`, nonce CSP. HTTPS/TLS 1.2+, `:80->:443` redirect, and edge `X-Forwarded-For` overwriting require Nginx/Caddy provisioning. |
| **Hosting & Server Compatibility** | Evaluated against [PRODUCTION_DEPLOYMENT_GUIDE.md](file:///c:/Users/PC/Desktop/mehdi/PRODUCTION_DEPLOYMENT_GUIDE.md) & `package.json` | **NOT VERIFIED LIVE** | Requires Linux VPS or PaaS supporting persistent Node `>= 22.5.0`, long-lived daemon (`systemd`/PM2), writable persistent storage for SQLite WAL & `uploads/`, and loopback reverse proxy (`HOST=127.0.0.1`). Standard PHP-only shared hosting without persistent Node.js >=22.5 is **not compatible**. |
| **Backup & Recovery** | Strategy documented in [SQLITE_BACKUP_AND_RECOVERY.md](file:///c:/Users/PC/Desktop/mehdi/SQLITE_BACKUP_AND_RECOVERY.md) | **NOT CONFIGURED IN PROD** | Online `VACUUM INTO` snapshot verified conceptually; cron job, encryption passphrase, off-site sync, and restore drills must be deployed on the target host. |
| **Monitoring & Operations** | Structured `[SECURITY]` JSON logs verified in stdout/stderr | **CONDITIONAL** | App logs masked security events without leaking tokens/passwords; external log aggregation, uptime monitoring, and disk usage alerts (>=80%) must be configured on server. |
| **Privacy & E-Commerce Scope** | Schema, APIs, and Algerian COD flow audited | **CONDITIONAL** | COD-only (no payment card data). Recommend adding privacy/terms review under Algerian Law 18-07 and a future self-service account deletion/export workflow if legally required. |

---

## 2. Final Deployment Blockers (`MUST RESOLVE BEFORE PUBLIC TRAFFIC`)

1. **Provision Compatible Hosting:** VPS or Node-capable PaaS running Node.js `>= 22.5.0` with persistent writable storage (`database/` + `uploads/`) and Layer 3/4 DDoS/firewall protection (ports `80`/`443` public, `3000` blocked externally).
2. **Production `.env` Separation:** Replace dev `.env` (`HOST=0.0.0.0`, `NODE_ENV=development`, empty `APP_ORIGIN`) with `HOST=127.0.0.1`, `NODE_ENV=production`, fresh `APP_SECRET` (`>= 48` random bytes), `APP_ORIGIN=https://<exact-domain>`, `TRUST_PROXY=true`, `TRUSTED_PROXIES=127.0.0.1,::1,::ffff:127.0.0.1`.
3. **HTTPS Reverse Proxy & Edge Rate Limits:** Deploy Nginx or Caddy (`TLS 1.2/1.3`, Let's Encrypt auto-renewal, `client_max_body_size 6m`, overwriting `X-Forwarded-For`, blocking dotfiles/`.db`/`.env`).
4. **Admin Access Hardening:** Rotate initial admin password (`npm run create-admin`) and restrict `/admin` & `/api/admin/*` at Nginx/Zero-Trust/VPN (or MFA proxy) since native TOTP MFA is not built into the Node app.
5. **Automated Encrypted Off-Site SQLite Backups:** Configure daily `VACUUM INTO` backup + AES-256 encryption + off-server storage + tested non-destructive restore drill.
6. **DNS & Domain Hygiene:** Enable DNSSEC, CAA (`letsencrypt.org`), SPF/DMARC (`v=spf1 -all` + `p=reject` if domain does not send email), and registrar 2FA + transfer lock.
