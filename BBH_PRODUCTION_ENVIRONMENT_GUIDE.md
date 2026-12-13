# BBH – Production Environment & Startup Validation Guide

**Status:** `IMPLEMENTED` (Startup Validation Hardened in `src/config.js` + `.env.production.example` Created) / `NOT TESTED` (Live Prod `.env` Awaits Target Server)

## 1. Environment Variables Reference
See safe template [`.env.production.example`](file:///c:/Users/PC/Desktop/mehdi/.env.production.example) (zero real secrets; local `.env` remains untouched).

| Variable | Production Requirement | Validation in `src/config.js` |
|---|---|---|
| `NODE_ENV` | `production` | Enables `Secure` cookies (`src/utils/http.js:39`), `HSTS` (`src/server.js:57`), strict `APP_ORIGIN` check. |
| `HOST` | `127.0.0.1` | Warns if `0.0.0.0` with `TRUST_PROXY=true` in production (`src/config.js:137`). |
| `PORT` | `3000` | Parsed integer HTTP port. |
| `APP_SECRET` | Fresh random `>= 32` chars (`48` bytes hex recommended) | Startup aborts if missing, `< 32` chars, or matches `.env.example` placeholder (`src/config.js:41-45`). |
| `APP_ORIGIN` | Exact canonical `https://YOUR_DOMAIN` (no `/`, path, query, `#`) | **Startup aborts in `production`** if missing, malformed, non-HTTPS, trailing `/`, path/query/hash, or credentials (`validateAppOrigin`). |
| `TRUST_PROXY` | `true` (behind Nginx/Caddy) or `false` | Startup aborts if value is not `'true'` or `'false'` (`validateProxyConfig`). |
| `TRUSTED_PROXIES` | Comma-separated verified proxy IPs (e.g., `127.0.0.1,::1,::ffff:127.0.0.1`) | Startup aborts when `TRUST_PROXY=true` if empty, `*`, CIDR `/`, or invalid IP (`net.isIP`). |
| `SESSION_TTL_HOURS` | `168` (customer) | `>= 1` hour. |
| `ADMIN_SESSION_TTL_HOURS` | `12` (or lower, admin) | `>= 1` hour (`src/middleware/auth.js`). |
| `ADMIN_PASSWORD` | Leave **blank** in `.env` | Set/rotated interactively via `npm run create-admin`. |

## 2. Verification Evidence
- `scripts/security-test.js` `#12` and `#24` execute isolated `node -e "require('./src/config')"` checks confirming startup fails on weak `APP_SECRET`, empty/malformed/HTTP/trailing-slash/path/query/fragment `APP_ORIGIN`, invalid `TRUST_PROXY`, and empty/wildcard/CIDR `TRUSTED_PROXIES`, while valid production settings boot cleanly (`exit 0`).

## 3. External Actions Required
- Create `/opt/bbh/.env` on the production host (`chmod 600`), generate a fresh `APP_SECRET`, insert the real `https://` domain, and run `npm run create-admin`.
