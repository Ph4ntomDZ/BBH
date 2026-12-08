# Production Deployment Guide — BBH Linge de Maison

**Target Stack:** Pure Node.js (`>= 22.5.0`, verified on `v26.13.1`) + SQLite (`database/store.db`, WAL mode) + Nginx or Caddy Reverse Proxy on HTTPS.  
**Notice:** Do not deploy publicly until all steps below and [PRODUCTION_SECURITY_CHECKLIST.md](file:///c:/Users/PC/Desktop/mehdi/PRODUCTION_SECURITY_CHECKLIST.md) are completed.

---

## 1. Architecture Overview

```text
Public Client (HTTPS 443)
        │
        ▼
[ Cloud/Provider Firewall + DDoS Protection ]  (Ports 80, 443 only)
        │
        ▼
[ Reverse Proxy: Nginx or Caddy ]  (TLS 1.2/1.3, limit_req, max body 6M, HTTP->HTTPS)
        │  http://127.0.0.1:3000 (X-Forwarded-For = $remote_addr)
        ▼
[ Node.js Service (unprivileged user `bbh`) ]  (HOST=127.0.0.1, NODE_ENV=production)
        │
        ├── database/store.db (+ -wal, -shm, chmod 600)
        └── uploads/{products,cms}/ (verified images only, served with sandbox CSP)
```

---

## 2. Production `.env` Separation (`REQUIRES_USER_ACTION`)

Never copy the local development `.env` directly (`HOST=0.0.0.0`, `NODE_ENV=development`, empty `APP_ORIGIN`). Create a fresh `/opt/bbh/.env` with `chmod 600`:

```ini
PORT=3000
HOST=127.0.0.1
NODE_ENV=production

DB_PATH=./database/store.db
SESSION_TTL_HOURS=168
ANONYMOUS_CART_TTL_HOURS=720

# Generate with: node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
APP_SECRET=<REPLACE_WITH_96_HEX_CHAR_RANDOM_SECRET>

# Exact public origin (scheme + host, no trailing slash)
APP_ORIGIN=https://your-domain.example

# Reverse proxy trust (must match Nginx/Caddy loopback IP)
TRUST_PROXY=true
TRUSTED_PROXIES=127.0.0.1,::1,::ffff:127.0.0.1

ADMIN_USERNAME=admin
ADMIN_EMAIL=admin@your-domain.example
# Do NOT store ADMIN_PASSWORD inside .env; pass it interactively to npm run create-admin
```

---

## 3. Linux Host, Network & Firewall Design (`REQUIRES_USER_ACTION` / `REQUIRES_HOSTING_PROVIDER`)

### 3.1 Dedicated Service Account & File Permissions
```bash
sudo adduser --system --group --home /opt/bbh bbh
sudo chown -R bbh:bbh /opt/bbh
chmod 750 /opt/bbh /opt/bbh/database /opt/bbh/uploads /opt/bbh/uploads/products /opt/bbh/uploads/cms
chmod 600 /opt/bbh/.env /opt/bbh/database/store.db*
```

### 3.2 Host Firewall (UFW Example — Do Not Run on Local Windows Dev Host)
```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 80/tcp     # HTTP (strictly for ACME challenge & 301 redirect to HTTPS)
sudo ufw allow 443/tcp    # HTTPS public storefront
sudo ufw allow from <ADMIN_STATIC_IP>/32 to any port 22 proto tcp   # Key-only SSH (avoid open 0.0.0.0/0 if possible)
sudo ufw deny 3000/tcp    # Explicitly block direct Node.js port access
sudo ufw enable
```
*(In your hosting provider's Security Group / Cloud Firewall, mirror these exact rules: allow inbound `80`/`443` from `0.0.0.0/0`, restrict `22` to admin IP/VPN, and never open `3000`.)*

### 3.3 Service Supervision (`systemd` Unit `/etc/systemd/system/bbh.service`)
```ini
[Unit]
Description=BBH Linge de Maison E-Commerce Node Server
After=network.target

[Service]
Type=simple
User=bbh
Group=bbh
WorkingDirectory=/opt/bbh
EnvironmentFile=/opt/bbh/.env
ExecStart=/usr/bin/node /opt/bbh/src/server.js
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/opt/bbh/database /opt/bbh/uploads
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

---

## 4. TLS, HSTS & Mixed Content (`IMPLEMENTED` + `REQUIRES_USER_ACTION`)

- **TLS Versions:** Require **TLS 1.2 minimum**, **TLS 1.3 preferred** (configured in Nginx/Caddy — see [NGINX_OR_CADDY_CONFIG.md](file:///c:/Users/PC/Desktop/mehdi/NGINX_OR_CADDY_CONFIG.md)).
- **HTTP -> HTTPS Redirection:** All `:80` traffic redirects permanently (`301`/`308`) to `https://` except ACME renewal challenges.
- **Certificate Renewal:** Automated via Certbot (`certbot renew --dry-run` + systemd timer) for Nginx, or automatic built-in ACME for Caddy. Verify `443` remains reachable and reload Nginx smoothly after renewal.
- **HSTS Policy:** In `NODE_ENV=production`, `src/server.js` emits `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
  - **Why `preload` is NOT enabled by default:** Adding `; preload` and submitting to `hstspreload.org` hardcodes HTTPS enforcement into browser binaries globally. If TLS ever breaks, expires, or any future subdomain (`sub.domain`) needs plain HTTP, browsers will block all access cleanly with no user bypass option, and removal from preload lists can take months. Enable `preload` **only** after verifying long-term HTTPS stability across every subdomain.
- **Mixed Content:** Zero `http://` assets exist in `public/`. Note that admin-uploaded product/CMS images use relative `/uploads/...` URLs (served over HTTPS automatically). Keep `CMS` and product image uploads local rather than pasting untrusted third-party HTTP links.

---

## 5. Administrator Hardening & MFA Considerations (`REQUIRES_USER_ACTION`)

1. **Rotate Credentials Before Launch:**
   ```bash
   sudo -u bbh bash -c 'cd /opt/bbh && npm run create-admin'
   ```
   Use a unique 16+ character passphrase stored in a password manager (distinct from dev/test passwords).
2. **Admin Interface Access Protection & MFA Strategy:**
   - BBH's built-in `/admin` uses hardened `bcrypt` (`12`) + dual-key rate limiting + HMAC-SHA256 `HttpOnly` sessions (`lh_admin_session`), **without built-in TOTP MFA**.
   - **Recommended Production Mitigation (Zero Code Change Required):** Place `/admin` and `/api/admin/*` behind **one** of:
     - **IP Allowlist / VPN / WireGuard** at Nginx/Firewall level, **or**
     - **Zero-Trust Identity Proxy / MFA** (e.g., Cloudflare Zero Trust Access, Authelia, or mTLS client certificates configured in Nginx) before requests reach `/admin` or `/api/admin/*`.

---

## 6. Domain, DNS & Email Security (`REQUIRES_HOSTING_PROVIDER` / `REQUIRES_USER_ACTION`)

BBH does **not** currently send outbound SMTP emails directly from Node.js, making strict anti-spoofing records easy and high-value:

| Control | Recommendation | Status |
|---|---|---|
| **DNS A / AAAA** | Point root (`@`) and `www` to reverse proxy/CDN IP; never expose origin IP if using CDN/WAF. | `REQUIRES_HOSTING_PROVIDER` |
| **CAA Record** | `0 issue "letsencrypt.org"` (restricts which CAs can issue certificates for your domain). | `REQUIRES_USER_ACTION` |
| **DNSSEC** | Enable DNSSEC at registrar + DNS host to protect DNS records against cache poisoning. | `REQUIRES_HOSTING_PROVIDER` |
| **SPF Record** | If BBH sends no domain email: `v=spf1 -all`. If using a mail host (e.g., Google Workspace / Zoho), include only that provider's SPF mechanism ending in `-all`. | `REQUIRES_USER_ACTION` |
| **DKIM** | Enable 2048-bit DKIM signing if transactional/support email is sent from your domain. | `REQUIRES_HOSTING_PROVIDER` |
| **DMARC Record** | Start with `v=DMARC1; p=quarantine; rua=mailto:dmarc@your-domain.example` and advance to `p=reject` (especially effective alongside `v=spf1 -all` if not sending email). | `REQUIRES_USER_ACTION` |
| **Registrar Security** | Hardware/TOTP MFA on registrar account, registrar transfer lock (`clientTransferProhibited`), auto-renewal enabled with secondary billing alert. | `REQUIRES_USER_ACTION` |

---

## 7. DDoS Protection Architecture (`REQUIRES_HOSTING_PROVIDER`)

- **Application-level rate limiting does NOT stop volumetric Layer 3/4 DDoS floods** (UDP/SYN floods saturate host bandwidth or TCP state tables before Node.js or Nginx sees an HTTP request).
- **Layer 3/4 Volumetric & Network DDoS:** Must be mitigated by the **hosting provider / upstream ISP** (network scrubbing, SYN cookies, provider firewall) or **CDN/WAF** (e.g., Cloudflare proxying DNS if enabled by the operator).
- **Layer 7 Slowloris & App Exhaustion:** Mitigated jointly by **Nginx/Caddy** (`limit_req`, `limit_conn`, `client_body_timeout`) + Node HTTP server bounds (`requestTimeout=30s`, `headersTimeout=10s`, `maxHeadersCount=64`) + BBH dual-key rate limiting (`IND-01`, `IND-03`).

---

## 8. Monitoring, Disk Health & Incident Response (`REQUIRES_USER_ACTION`)

- **Security Log Forwarding:** Capture `journalctl -u bbh` (structured `[SECURITY]` JSON events contain masked emails and zero passwords/tokens/CSRF secrets) + Nginx access/error logs.
- **Key Alert Triggers:**
  - Repeated `RATE_LIMIT_TRIGGERED`, `ADMIN_LOGIN_FAIL`, or `CSRF_*_BLOCK` bursts.
  - Unexpected `401`/`403` admin probes or `FORBIDDEN_FILE_PROBE` patterns.
  - Disk usage >= **80%** on `/opt/bbh` (`database/` + `uploads/`).
  - SQLite backup exit code != `0` or `PRAGMA integrity_check` != `ok`.
- **Incident Response Playbook (Summary):**
  1. **Suspected Admin Compromise:** Temporarily block `/admin` at Nginx/firewall (`return 403;`), run `DELETE FROM sessions WHERE user_type = 'admin';` on SQLite, rotate password via `npm run create-admin`, inspect Nginx logs + recent `orders`/`products`/`site_images` edits, restore clean backup if needed.
  2. **Suspected `APP_SECRET` Exposure:** Generate a new `APP_SECRET` in `.env`, run `DELETE FROM sessions;` + clear stale visitor tokens if required, restart `bbh.service`.
  3. **Database Corruption / Ransomware:** Stop `bbh.service`, preserve corrupted files for forensics, restore verified encrypted off-site snapshot per [SQLITE_BACKUP_AND_RECOVERY.md](file:///c:/Users/PC/Desktop/mehdi/SQLITE_BACKUP_AND_RECOVERY.md).
