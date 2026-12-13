# BBH – Production Deployment Security Checklist

Complete every check below in order before pointing public DNS or accepting real customer orders.

---

## 1. Domain & DNS
- [ ] Register/verify production domain under a registrar protected by **hardware/TOTP MFA** and **transfer lock** (`clientTransferProhibited`).
- [ ] Configure DNS `A` / `AAAA` records pointing to the reverse proxy (or CDN/WAF proxy). Do not expose the origin server IP directly if using a CDN/WAF.
- [ ] Add `CAA` record restricting certificate issuance (e.g., `0 issue "letsencrypt.org"`).
- [ ] Enable **DNSSEC** at registrar and DNS provider.
- [ ] Configure email anti-spoofing records: `SPF` (`v=spf1 -all` if BBH sends no mail from this domain), `DKIM` (if mail is used), and `DMARC` (`v=DMARC1; p=reject; rua=...`).

## 2. Hosting & OS Hardening
- [ ] Confirm hosting supports a **persistent Node.js `>= 22.5.0` daemon** and **persistent writable disk** for `database/` and `uploads/` (do **not** use ephemeral serverless filesystems or PHP-only shared hosts).
- [ ] Run Node under an unprivileged system account (`bbh:bbh`), never `root`.
- [ ] Set restrictive permissions: `chmod 750` on `/opt/bbh`, `database/`, `uploads/`; `chmod 600` on `.env` and `database/store.db*`.
- [ ] Configure host firewall (`ufw`/Security Group): allow inbound `80/tcp` and `443/tcp`; restrict SSH (`22/tcp`) to admin IPs/VPN; **explicitly block `3000/tcp` externally**.
- [ ] Verify Layer 3/4 DDoS mitigation (host provider scrubbing / Cloudflare proxy).

## 3. HTTPS & Reverse Proxy (Nginx or Caddy)
- [ ] Deploy Nginx or Caddy per [NGINX_OR_CADDY_CONFIG.md](file:///c:/Users/PC/Desktop/mehdi/NGINX_OR_CADDY_CONFIG.md).
- [ ] Enable **TLS 1.2 minimum, TLS 1.3 preferred** with valid automated ACME/Let's Encrypt renewal (`certbot renew --dry-run` verified).
- [ ] Enforce `:80` -> `https://` (`301`) permanent redirect.
- [ ] Set `client_max_body_size 6m` (allows 5 MB image uploads while dropping oversized requests at edge).
- [ ] Overwrite `X-Forwarded-For` with `$remote_addr` (do not append `$proxy_add_x_forwarded_for`).
- [ ] Block dotfiles (`/.env`, `/.git`) and DB files (`*.db*`, `*.sql`) at the proxy edge (`403`).
- [ ] Configure edge `limit_req` / `limit_conn` zones matching `/api/auth/*`, `/api/admin/*`, and `/`.
- [ ] *(Recommended)* Protect `/admin` and `/api/admin/*` with IP allowlist/VPN or Zero-Trust/MFA proxy.

## 4. Application Environment (`.env`) & Secrets
- [ ] Never copy dev `.env` (`HOST=0.0.0.0`, `NODE_ENV=development`) to production.
- [ ] Set `HOST=127.0.0.1` and `PORT=3000`.
- [ ] Set `NODE_ENV=production` (activates `Secure` cookies and `Strict-Transport-Security: max-age=31536000; includeSubDomains`).
- [ ] Generate a fresh 48-byte hex `APP_SECRET` (`node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`).
- [ ] Set exact `APP_ORIGIN=https://<your-domain>` (no trailing slash).
- [ ] Set `TRUST_PROXY=true` and `TRUSTED_PROXIES=127.0.0.1,::1,::ffff:127.0.0.1`.
- [ ] Set `ADMIN_SESSION_TTL_HOURS=12` (or lower) and `SESSION_TTL_HOURS=168`.
- [ ] Ensure `ADMIN_PASSWORD` is **blank** in `.env`; create/rotate the production admin account interactively via `npm run create-admin` with a 16+ char unique passphrase.

## 5. Persistence, Backups & Recovery
- [ ] Initialize/verify production DB cleanly with `npm run migrate` and verify `PRAGMA integrity_check = ok`.
- [ ] Verify uploaded images (`uploads/products/`, `uploads/cms/`) survive service restarts and deployments.
- [ ] Configure automated daily online SQLite snapshots using `VACUUM INTO` (never raw `cp` while running in WAL mode) + `uploads/` archive + AES-256 encryption + off-site sync per [SQLITE_BACKUP_AND_RECOVERY.md](file:///c:/Users/PC/Desktop/mehdi/SQLITE_BACKUP_AND_RECOVERY.md).
- [ ] Execute an isolated non-destructive restore drill before go-live and document RTO/RPO.

## 6. Monitoring, Restart & Rollback
- [ ] Run Node under `systemd` (`Restart=on-failure`, `NoNewPrivileges=true`, `ProtectSystem=strict`, `ReadWritePaths=/opt/bbh/database /opt/bbh/uploads`).
- [ ] Forward `journalctl -u bbh` (`[SECURITY]` JSON logs) and Nginx/Caddy logs to central storage.
- [ ] Configure alerts on: HTTP `5xx` spikes, repeated `ADMIN_LOGIN_FAIL` / `CSRF_*_BLOCK` / `RATE_LIMIT_TRIGGERED`, disk usage `>= 80%`, and failed backup jobs.
- [ ] Verify rollback playbook: keep previous release artifact + pre-deployment `VACUUM INTO` snapshot so bad deploys can revert cleanly without DB corruption.
- [ ] Post-deploy read-only smoke test over HTTPS: verify `GET /`, `GET /api/products`, `Strict-Transport-Security`, `Content-Security-Policy`, `Set-Cookie` (`HttpOnly; SameSite=Lax; Secure`), and `403` on `/.env` and `/database/store.db`.
