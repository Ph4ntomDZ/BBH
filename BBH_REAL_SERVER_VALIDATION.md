# BBH – Real Server Post-Deployment Validation Procedure

**Status:** `NOT TESTED` *(No production server, domain, or reverse proxy is connected locally.)*

Run these non-destructive read-only checks against `https://YOUR_DOMAIN` immediately after deployment and before opening public traffic:

## 1. DNS, TLS & HTTP Header Verification
- [ ] **DNS:** `dig +short A YOUR_DOMAIN`, `dig +short CAA YOUR_DOMAIN`, `dig +dnssec YOUR_DOMAIN` (`ad` flag / DNSSEC valid), `dig +short TXT _dmarc.YOUR_DOMAIN`.
- [ ] **HTTP -> HTTPS Redirect:** `curl -I http://YOUR_DOMAIN/` returns `301` -> `https://YOUR_DOMAIN/`.
- [ ] **TLS 1.2/1.3 Only:** Verify TLS 1.0/1.1 fail (`openssl s_client -tls1_1` rejected) and TLS 1.2/1.3 succeed with valid Let's Encrypt chain.
- [ ] **Port 3000 Closed:** External scan (`nc -zv <SERVER_IP> 3000` or firewall verify) times out / refuses connection.
- [ ] **Security Headers:** `curl -sI https://YOUR_DOMAIN/` confirms `Strict-Transport-Security`, `Content-Security-Policy` (nonce, no `'unsafe-inline'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-store`, and no `X-Powered-By`.

## 2. Cookies, Rate Limiting & File Protection
- [ ] **Cookies:** Anonymous cart / test customer login `Set-Cookie` contains `HttpOnly; SameSite=Lax; Secure` and `Path=/` (no `Domain=`).
- [ ] **Sensitive Files Blocked (`403`):** `/.env`, `/.git/HEAD`, `/database/store.db`, `/database/store.db-wal` return `403` from Nginx (`nginx -t` clean) or Caddy (with separate `@forbiddenExt` / `@forbiddenHidden` matchers).
- [ ] **Admin Protection:** Unauthenticated `/api/admin/dashboard` returns `401` (or `403`/MFA challenge at proxy perimeter; if IP allowlist enabled, verify `/api/admin/login` is also restricted).
- [ ] **Edge + App Rate Limiting:** Repeated failed logins trigger `429` + `Retry-After` (with real client IP logged, not `127.0.0.1` loopback!).

## 3. Persistence Across Restart, Backup & Log Controls
- [ ] Upload a test product/CMS image + insert a synthetic test product, run `sudo systemctl restart bbh`, confirm both SQLite data and `/uploads/...` image return `200` after restart, then delete the test artifact.
- [ ] Execute one full `age`-encrypted `backup-bbh.sh` run (including `rclone` off-site transfer), decrypt in `/tmp/bbh-drill-*` with the offline `age` key, and verify restore integrity (`PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`).
- [ ] Verify `journalctl -u bbh` shows `[SECURITY]` JSON logs with masked emails and zero secrets, and confirm log retention (`journald` `MaxRetentionSec=90day`, Nginx/Caddy `logrotate`) + directory permissions (`chmod 750`, `adm`/`systemd-journal` only).
