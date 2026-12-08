# Security Remaining Risks & Hosting Limitations — BBH Linge de Maison

**Assessment Date:** 2026-12-06  
**Scope:** Transparent disclosure of remaining architectural trade-offs, shared-hosting constraints, and unexecuted external tests.

---

## 1. Unresolved or Partially Fixed Application Findings

| ID | Severity | Status | Description & Realistic Impact | Recommended Mitigation |
|---|---|---|---|---|
| **IND-06** | Low | **PARTIALLY FIXED** | Multi-color `order_items` stock aggregation inside `BEGIN IMMEDIATE` is fixed and verified. However, Cash-on-Delivery orders intentionally stay at `Nouvelle` without reserving inventory until an admin sets `Confirmée`; two simultaneous checkout requests for the last 1 unit both return `201` (second fails cleanly with `409` when confirmed). Inventory cannot go negative. | Intentional COD workflow; monitor if high-demand flash sales ever require soft reservation at checkout. |
| **IND-08** | Informational | **NOT FIXED** *(Architectural Boundary)* | 1. **Process-local rate limiting:** `RateLimiter` keeps hit maps in Node memory (resets on process restart and does not synchronize across multiple worker processes).<br>2. **Single-factor admin login:** `/admin` uses hardened `bcrypt` (cost 12) + dual-key rate limits + HMAC session, without native TOTP MFA.<br>3. **Local `.env` dev defaults:** Current local `.env` has `HOST=0.0.0.0`, `NODE_ENV=development`, empty `APP_ORIGIN`. | Replace `.env` values for production; add host/proxy/CDN rate limiting + admin edge MFA/IP protection if supported by hosting. |

---

## 2. Shared-Hosting Deployment Risks & Provider Requirements (Phase 8)

Because **BBH** targets **shared hosting** (where VPS root access, Docker, custom Nginx config, or `systemd` are **not guaranteed**), every item below **must be verified** with the chosen hosting provider prior to launch:

1. **Node.js Version (`>= 22.5.0`) vs Native `node:sqlite` (`CRITICAL HOSTING CHECK`):**
   - Verified locally: `better-sqlite3` is **not** installed (`betterSqliteAvailable: false`); BBH runs via Node's native `node:sqlite` (`DatabaseSync`, added in Node `22.5.0`, running on `v26.13.1`).
   - Many shared hosts (cPanel / Phusion Passenger / CloudLinux) only provide Node `18` or `20`. If Node `>= 22.5.0` is unavailable, you **must** either select a host offering Node `22.5+` / `24` LTS or install `better-sqlite3` on the host build environment.
2. **Persistent Node.js Process vs CGI / Short-Lived Workers:**
   - BBH requires a long-lived persistent Node process (`Passenger` / `PM2` / Node App Manager). If the shared host restarts or spins down idle workers aggressively, in-memory `RateLimiter` counters reset.
3. **SQLite WAL Mode on Shared Storage:**
   - SQLite `WAL` (`store.db-wal`, `store.db-shm`) requires a local POSIX filesystem with working byte-range file locking. **Never host SQLite WAL on NFS or networked shared storage** (risk of DB corruption); verify local SSD/NVMe storage or switch `journal_mode` if unsupported.
4. **Public Access Protection (`store.db*`, `.env`, `uploads/`):**
   - Ensure Apache `.htaccess` / host web-server document root does **not** serve the app root directly as static files! Point web traffic **only** through Node.js (`src/server.js`), or explicitly deny `store.db*`, `.env`, `src/`, `database/`, and `scripts/` at `.htaccess`/proxy level.
5. **Trusted Proxy Headers & `HOST=127.0.0.1`:**
   - Verify what IP `req.socket.remoteAddress` sees behind the shared host's reverse proxy before enabling `TRUST_PROXY=true`; set `TRUSTED_PROXIES` strictly to that proxy IP and avoid binding `0.0.0.0` publicly if loopback binding is supported.
6. **Scheduled Backups Without Root/Cron:**
   - If shell cron is restricted on shared hosting, verify cPanel Cron Jobs or an external job mechanism to snapshot `database/store.db` safely using `VACUUM INTO` (never raw `cp`) and download encrypted off-site copies.

---

## 3. Untested Areas (`NOT TESTED`)

1. **OWASP ZAP Baseline & Active Staging Scans (`NOT TESTED`):** OWASP ZAP and Docker are unavailable on the local Windows machine; run `zap-baseline.py` against staging before launch.
2. **Real Shared-Hosting Production Verification (`NOT TESTED`):** Target provider's TLS termination, HTTP->HTTPS redirect, `Strict-Transport-Security` + `Secure` cookies over HTTPS, reverse-proxy `X-Forwarded-For` handling, disk backups, and OS permissions cannot be tested until a staging/production host is provisioned.
