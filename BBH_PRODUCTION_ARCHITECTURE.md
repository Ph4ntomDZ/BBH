# BBH – Production Architecture

**Status:** `IMPLEMENTED` (Application & Reverse Proxy / Systemd Templates Ready) / `NOT VERIFIED LIVE` (External Server Not Yet Provisioned)

## 1. Network & Process Topology

```text
Internet Client (HTTPS :443 / HTTP :80)
   │
   ▼
[ Cloud / OS Firewall ] (Inbound 80, 443 public; 22 admin/VPN; 3000 BLOCKED externally)
   │
   ▼
[ Nginx or Caddy Reverse Proxy ] (TLS 1.2/1.3, HTTP->HTTPS 301, limit_req/limit_conn, max_body 6MB)
   │  HTTP over Loopback: http://127.0.0.1:3000
   │  X-Forwarded-For = $remote_addr (overwritten) | Host = $http_host
   ▼
[ Node.js >= 22.5.0 Single Persistent Worker (`systemd` user `bbh:bbh`, HOST=127.0.0.1) ]
   ├── [Security Pipeline] setSecurityHeaders + per-response nonce CSP + Host check + RateLimiter
   ├── [Static Assets]     public/* & /uploads/{products,cms}/* (sandbox CSP + CORP same-origin)
   ├── [API + Auth + CSRF] src/middleware/{auth,csrf,rateLimit} + src/routes/*
   └── [Data & Files]      SQLite WAL (`database/store.db*`, chmod 600) + `uploads/` (chmod 750)
```

## 2. Evidence & Rationale
- **Single Persistent Node Process:** Required because `RateLimiter` (`src/middleware/rateLimit.js`) stores counters in-memory and SQLite WAL runs single-host file locking (`PRAGMA busy_timeout = 5000`). Edge rate limiting (`deploy/nginx-bbh-zones.conf` + `deploy/nginx-bbh.conf`) protects Node/bcrypt before request dispatch. Note: `src/server.js` does not install a custom `SIGTERM` shutdown hook (`TimeoutStopSec=15` in `deploy/bbh.service`); SQLite WAL recovers committed transactions on restart.
- **Templates Provided:** [nginx-bbh-zones.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/nginx-bbh-zones.conf), [nginx-bbh.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/nginx-bbh.conf), [bbh-proxy-params.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/bbh-proxy-params.conf), [Caddyfile](file:///c:/Users/PC/Desktop/mehdi/deploy/Caddyfile), [bbh.service](file:///c:/Users/PC/Desktop/mehdi/deploy/bbh.service), and [.env.production.example](file:///c:/Users/PC/Desktop/mehdi/.env.production.example).

## 3. Nginx Template Installation Steps (Ubuntu / Debian)
Do **not** place `limit_req_zone` directives directly inside `sites-enabled/`:
```bash
sudo cp deploy/nginx-bbh-zones.conf /etc/nginx/conf.d/bbh-zones.conf
sudo cp deploy/bbh-proxy-params.conf /etc/nginx/snippets/bbh-proxy-params.conf
sudo cp deploy/nginx-bbh.conf /etc/nginx/sites-available/bbh.conf
# Replace YOUR_DOMAIN in /etc/nginx/sites-available/bbh.conf, then enable:
sudo ln -sf /etc/nginx/sites-available/bbh.conf /etc/nginx/sites-enabled/bbh.conf
sudo nginx -t && sudo systemctl reload nginx
```
*(If running Nginx `< 1.25.1`, replace `http2 on;` with `listen 443 ssl http2;` / `listen [::]:443 ssl http2;`. On the app host, confirm `command -v node` matches `PATH` or set an explicit binary path in `deploy/bbh.service`.)*

## 4. Remaining Work / External Actions
- Provision Linux VPS / compatible Node host, install Nginx or Caddy, issue TLS certificates, configure DNS, and verify live end-to-end traffic.
