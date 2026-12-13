# BBH – DNS, TLS, DDoS & Email Security Plan

**Status:** `IMPLEMENTED` (App HSTS/CSP/Rate-Limit) / `BLOCKED` (Requires Selected Domain, Registrar & Hosting Provider)

## 1. DNS & Domain Security Checklist
*Exact DNS records will be generated only after your domain name, DNS host, and server/CDN IP are confirmed.*
- **Registrar Security:** Enable hardware/TOTP MFA and domain transfer lock (`clientTransferProhibited`).
- **A / AAAA Records:** Point root (`@`) and `www` to the reverse proxy IP (or CDN/WAF edge IP, never exposing origin IP if behind CDN/WAF).
- **DNSSEC:** Enable at both domain registrar and authoritative DNS host.
- **CAA Record:** Restrict issuance strictly to your ACME CA (e.g., `0 issue "letsencrypt.org"`).

## 2. TLS & HTTP Security (Nginx / Caddy)
- **Protocols:** `TLSv1.2` minimum, `TLSv1.3` preferred; `ssl_session_tickets off;` ([deploy/nginx-bbh.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/nginx-bbh.conf)).
- **HTTPS Enforcement:** HTTP `:80` redirects `301` to `https://YOUR_DOMAIN` (except `/.well-known/acme-challenge/`).
- **Certificate Renewal:** Automated via Certbot systemd timer (`certbot renew --dry-run`) or Caddy built-in ACME.
- **HSTS:** Automatically emitted by Node.js in `NODE_ENV=production`: `Strict-Transport-Security: max-age=31536000; includeSubDomains` (`src/server.js:57`). Enable `; preload` only after sustained multi-month HTTPS stability.

## 3. Multi-Layer DDoS & Edge Rate Limiting
- **Layer 3/4 Volumetric Floods:** Mitigated at hosting provider / ISP scrubbing / Cloudflare WAF proxy (cannot be mitigated inside Node.js).
- **Layer 7 Edge Limits:** Nginx `limit_req` (`bbh_auth` 10r/m, `bbh_admin` 30r/m, `bbh_general` 20r/s) + `limit_conn 30` + `client_max_body_size 6m` ([deploy/nginx-bbh-zones.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/nginx-bbh-zones.conf), [deploy/nginx-bbh.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/nginx-bbh.conf)). *(Built-in Caddy does not include per-IP rate limiting without a plugin or upstream CDN/WAF.)*
- **Layer 7 App Limits:** Bounded `RateLimiter` (`maxEntries=10000`) + `TRUST_PROXY=true` right-to-left `X-Forwarded-For` validation.

## 4. Email Authentication Guidance (SPF, DKIM, DMARC)
BBH currently does **not** send outbound SMTP mail from Node.js:
- **Case A — No mail sent from your domain:** Publish `SPF` `v=spf1 -all` and `DMARC` `v=DMARC1; p=reject; rua=mailto:...` (blocks domain spoofing immediately).
- **Case B — Using a mail provider (e.g., Google Workspace, Zoho, OVH):**
  1. Authorize **only** the mail provider in `SPF` (`v=spf1 include:<provider> -all`), align `Return-Path`/sending domain, and enable 2048-bit `DKIM`.
  2. Roll out `DMARC` safely in phases: `p=none` (monitor aggregate `rua` reports 2–4 weeks) -> `p=quarantine; pct=25..100` -> `p=reject`.
