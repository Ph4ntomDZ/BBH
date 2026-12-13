# BBH – Admin Panel Security Plan (`/admin` & `/api/admin/*`)

**Status:** `IMPLEMENTED` (App Controls + `ADMIN_ACTION` Audit Logging) / `REQUIRES_USER_ACTION` (Perimeter MFA/VPN & Credential Rotation)

## 1. Application-Layer Controls (Implemented & Verified)
- **Password Policy & Hashing:** `bcryptjs` cost `12`, constant-time `verifyPasswordConstantTime`, minimum 8 chars (letter + digit), 16+ char unique passphrase recommended for production admin via `npm run create-admin`.
- **Short Session Lifetime & Cookie Scope:** Dedicated `lh_admin_session` cookie (`HttpOnly`, `SameSite=Lax`, `Secure` in prod, host-only, `ADMIN_SESSION_TTL_HOURS=12` -> `Max-Age=43200`).
- **Session Rotation & Revocation:** `rotateSession()` on login (`admin.routes.js:84`); `POST /api/admin/logout` deletes DB session + sets `Max-Age=0`. Global admin revocation SQL command documented in incident runbook (`DELETE FROM sessions WHERE user_type = 'admin';`).
- **Rate Limiting & Anti-Enumeration:** IP limiter (`10/15m`), per-identifier limiter (`5/15m`), uniform `401` on wrong credentials, `adminUploadLimiter` (`100/15m`), plus CSRF origin + `X-CSRF-Token`.
- **Structured Audit Logging (`ADMIN_ACTION`):** Every admin mutation in [admin.routes.js](file:///c:/Users/PC/Desktop/mehdi/src/routes/admin.routes.js) emits `logSecurityEvent('ADMIN_ACTION', ...)` recording `adminId`, `action`, `targetType`, `targetId`, and `ip` — zero passwords, tokens, session IDs, emails, or customer PII (`scripts/security-test.js` `#24`).
- **Password Recovery:** No unauthenticated web password-reset form exists (prevents email/reset-token attack surface); recovery uses SSH/CLI `npm run create-admin`.

## 2. Perimeter Protection Comparison (MFA vs. VPN vs. IP Allowlisting)

| Approach | Pros | Cons | Lockout Risk |
|---|---|---|---|
| **Static IP Allowlist** (Nginx `allow`/`deny`) | Zero external cost; blocks internet scanners completely. | Breaks if admin uses dynamic mobile/home ISP IPs. | **High** if IP changes without fallback SSH access. |
| **WireGuard VPN** | Works from anywhere (mobile/office) while keeping `/admin` unreachable on public IP. | Requires WireGuard client setup on admin device. | Low once configured with backup SSH key. |
| **Zero-Trust Identity Proxy MFA** (Cloudflare Access / Authelia) | Adds real TOTP/passkey MFA in front of `/admin` & `/api/admin/*` from any location with zero Node changes. | Adds Cloudflare/Authelia dependency & login step. | Low (email/TOTP recovery). |

## 3. Recommendation & Operator Approval Gate
- **Recommended:** **Cloudflare Zero Trust Access (MFA)** *or* **WireGuard VPN**, avoiding hard IP lockouts unless admin has a dedicated static IP. Do **not** uncomment IP `allow`/`deny` in `deploy/nginx-bbh.conf` / `deploy/Caddyfile` until the operator confirms their exact access method.
- If enabling Nginx IP allowlisting in [deploy/nginx-bbh.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/nginx-bbh.conf), uncomment the same `allow`/`deny` rules in **both** `location = /api/admin/login` and `location ~ ^/(?:admin(?:\.html)?|api/admin/)` so the admin login endpoint is not left publicly reachable.

## 4. Log Retention, Privacy & IP Address Access Controls
- **What Is Logged:** `ADMIN_ACTION` records `adminId`, `action`, `targetType`, `targetId`, and `ip`; `[SECURITY]` events log masked emails and client IP; reverse-proxy access logs record client IP and request metadata. Passwords, CSRF tokens, cookie values, phones, and street addresses are **never** written to security audit logs.
- **Retention Limits:**
  - **Systemd `journald` (`/etc/systemd/journald.conf.d/bbh.conf`):** Set `MaxRetentionSec=90day` and `SystemMaxUse=1G` so security audit events remain queryable for incident investigation while bounding PII IP retention.
  - **Reverse Proxy Logs:** Configure Nginx `logrotate` (`/etc/logrotate.d/nginx`) for `daily`, `rotate 30`, `compress`, `create 0640 www-data adm`; [deploy/Caddyfile](file:///c:/Users/PC/Desktop/mehdi/deploy/Caddyfile) enforces `roll_size 50MiB` and `roll_keep 10`.
- **Access Controls:** Restrict `journalctl -u bbh` and `/var/log/{nginx,caddy}` (`chmod 750`, group `adm` / `systemd-journal`) strictly to privileged host administrators; never serve log files under web root (`deploy/nginx-bbh.conf` and `deploy/Caddyfile` return `403` for `*.log`).
