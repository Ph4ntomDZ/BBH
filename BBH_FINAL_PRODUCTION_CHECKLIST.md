# BBH – Final Production Readiness & Launch Checklist

| Category | Requirement / Gate | Status | Evidence / Reference |
|---|---|---|---|
| **App Security** | `safeStr`/`safeNum` type confusion, strict `APP_ORIGIN` + proxy validation, `ADMIN_ACTION` audit logs, `FRONT-001` & `FRONT-002` | `IMPLEMENTED` / `VERIFIED` | `scripts/test.js` (`26/26`, exit `0`) & `scripts/security-test.js` (`24/24`, exit `0`) |
| **Cookies & Auth** | `bcrypt` cost 12, HMAC-SHA256 `HttpOnly` sessions, `12h` admin TTL, CSRF origin + token | `VERIFIED` | `src/middleware/{auth,csrf}.js`, `document.cookie` session check |
| **Database & Backups** | SQLite WAL, `BEGIN IMMEDIATE`, `VACUUM INTO` (`node:sqlite`), `age` AEAD encryption, guarded retention (`MIN_KEEP_BACKUPS=7`) | `VERIFIED` (Local) | [BBH_BACKUP_AND_RESTORE_PLAN.md](file:///c:/Users/PC/Desktop/mehdi/BBH_BACKUP_AND_RESTORE_PLAN.md), [deploy/backup-bbh.sh](file:///c:/Users/PC/Desktop/mehdi/deploy/backup-bbh.sh) (`bash -n` exit `0`) |
| **Prod Env & Secrets** | Separate `.env` (`NODE_ENV=production`, `HOST=127.0.0.1`, fresh `APP_SECRET`, exact `https://` `APP_ORIGIN`, `TRUST_PROXY=true`) | `NOT IMPLEMENTED` (Prod Host) | [.env.production.example](file:///c:/Users/PC/Desktop/mehdi/.env.production.example) |
| **Hosting & Firewall** | Persistent Node `>= 22.5` + SSD disk (`database/`, `uploads/`), user `bbh`, ports `80`/`443` only, `3000` blocked | `BLOCKED` (`REQUIRES_HOSTING_PROVIDER`) | [BBH_HOSTING_REQUIREMENTS.md](file:///c:/Users/PC/Desktop/mehdi/BBH_HOSTING_REQUIREMENTS.md), [deploy/bbh.service](file:///c:/Users/PC/Desktop/mehdi/deploy/bbh.service) |
| **HTTPS / Reverse Proxy** | Nginx or Caddy TLS 1.2/1.3, ACME renewal, `:80->:443`, `6m` body, `X-Forwarded-For` overwrite, split Caddy matchers & `/api/admin/login` precedence fixed | `NOT IMPLEMENTED` (Prod Host) | [deploy/nginx-bbh-zones.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/nginx-bbh-zones.conf), [deploy/nginx-bbh.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/nginx-bbh.conf), [deploy/Caddyfile](file:///c:/Users/PC/Desktop/mehdi/deploy/Caddyfile) |
| **Admin Perimeter & Logs** | Rotate admin password (`npm run create-admin`), confirm Zero-Trust MFA/WireGuard/IP allowlist, and apply `journald`/`logrotate` retention (`MaxRetentionSec=90day`) | `REQUIRES_USER_ACTION` | [BBH_ADMIN_SECURITY_PLAN.md](file:///c:/Users/PC/Desktop/mehdi/BBH_ADMIN_SECURITY_PLAN.md) |
| **DNS / DDoS / Email** | Registrar MFA + lock, DNSSEC, CAA, `SPF`/`DKIM`/`DMARC`, provider/CDN Layer 3/4 DDoS | `BLOCKED` (`REQUIRES_HOSTING_PROVIDER`) | [BBH_DNS_TLS_EMAIL_SECURITY.md](file:///c:/Users/PC/Desktop/mehdi/BBH_DNS_TLS_EMAIL_SECURITY.md) |
| **OWASP ZAP & Live Test** | ZAP passive/active scan on staging + full [BBH_REAL_SERVER_VALIDATION.md](file:///c:/Users/PC/Desktop/mehdi/BBH_REAL_SERVER_VALIDATION.md) | `NOT TESTED` | [BBH_OWASP_ZAP_TEST_PLAN.md](file:///c:/Users/PC/Desktop/mehdi/BBH_OWASP_ZAP_TEST_PLAN.md) |

## Overall Launch Gate
- **Verdict:** **CONDITIONALLY READY FOR PRODUCTION** — Do **not** route public customer traffic until all `NOT IMPLEMENTED` / `BLOCKED` / `NOT TESTED` rows above are executed and verified against the real staging/production server.
