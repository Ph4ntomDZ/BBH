# Reverse Proxy Configuration (Nginx & Caddy) — BBH Linge de Maison

**Status:** `REQUIRES_USER_ACTION` *(Templates ready for deployment; neither Nginx nor Caddy is currently installed or configured in the local project.)*

---

## 1. Compatibility & Design Rationale

Both configurations preserve all legitimate BBH storefront & admin flows:
- **Image Uploads (`<= 5 MB`):** Allows `6 MB` request body (`client_max_body_size 6m` / `max_size 6MB`) so valid 5 MB PNG/JPG/WebP multipart uploads succeed cleanly while oversized payloads are dropped cleanly at the edge.
- **Proxy Rate Limiting Complements App Rate Limiting:** Proxy-level throttling absorbs floods *before* Node.js/SQLite/bcrypt consumes CPU, and guarantees shared enforcement even if Node.js later scales to multiple workers (`IND-08`), while Node.js continues enforcing per-account identifier buckets (`IND-01`) and cookie-less anonymous cart caps (`IND-03`).
- **Safe Forwarded Headers:** `X-Forwarded-For` is explicitly overwritten with `$remote_addr` (Nginx) so clients cannot spoof proxy chains, matching `TRUST_PROXY=true` and `TRUSTED_PROXIES=127.0.0.1` in Node `.env`.

---

## 2. Production Nginx Configuration (`/etc/nginx/sites-available/bbh.conf`)

```nginx
# Place inside http { } block in /etc/nginx/nginx.conf:
limit_req_zone $binary_remote_addr zone=bbh_general:10m rate=20r/s;
limit_req_zone $binary_remote_addr zone=bbh_auth:10m rate=10r/m;
limit_req_zone $binary_remote_addr zone=bbh_admin:10m rate=30r/m;
limit_conn_zone $binary_remote_addr zone=bbh_conn:10m;

server {
    listen 80;
    listen [::]:80;
    server_name your-domain.example www.your-domain.example;

    # Allow Let's Encrypt ACME HTTP-01 renewal
    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
    }

    # Force HTTPS for all other traffic
    location / {
        return 301 https://your-domain.example$request_uri;
    }
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name your-domain.example;

    # TLS 1.2 minimum, TLS 1.3 preferred (managed by Certbot / Let's Encrypt)
    ssl_certificate /etc/letsencrypt/live/your-domain.example/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/your-domain.example/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers off;
    ssl_session_timeout 1d;
    ssl_session_cache shared:SSL:10m;
    ssl_session_tickets off;

    # Security hardening limits
    server_tokens off;
    client_max_body_size 6m;
    client_body_timeout 15s;
    client_header_timeout 10s;
    send_timeout 15s;
    limit_conn bbh_conn 30;
    limit_req_status 429;

    # Block hidden files & backup artifacts directly at edge as defense-in-depth
    location ~* /\.(?!well-known) {
        return 403;
    }
    location ~* \.(?:db|db-wal|db-shm|sqlite|sqlite3|sql|bak|env|log)$ {
        return 403;
    }

    # Strict rate limit on authentication endpoints
    location ~ ^/api/(?:auth/(?:login|register)|admin/login)$ {
        limit_req zone=bbh_auth burst=5 nodelay;
        include /etc/nginx/snippets/bbh-proxy-params.conf;
        proxy_pass http://127.0.0.1:3000;
    }

    # Rate limit (and optional IP allowlist) on admin interface & admin API
    location ~ ^/(?:admin(?:\.html)?|api/admin/) {
        # Optional strict IP restriction:
        # allow 203.0.113.10;
        # deny all;
        limit_req zone=bbh_admin burst=20 nodelay;
        include /etc/nginx/snippets/bbh-proxy-params.conf;
        proxy_pass http://127.0.0.1:3000;
    }

    # Default storefront, checkout, cart & uploads
    location / {
        limit_req zone=bbh_general burst=40 nodelay;
        include /etc/nginx/snippets/bbh-proxy-params.conf;
        proxy_pass http://127.0.0.1:3000;
    }
}
```

Create `/etc/nginx/snippets/bbh-proxy-params.conf`:

```nginx
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_set_header Host $http_host;
proxy_set_header X-Real-IP $remote_addr;
# Overwrite (do NOT use $proxy_add_x_forwarded_for) so external clients cannot spoof IP chains
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto https;
proxy_connect_timeout 5s;
proxy_send_timeout 30s;
proxy_read_timeout 30s;
```

*(Note: HSTS and CSP headers are already emitted by Node.js in `NODE_ENV=production`; avoid duplicating conflicting `Content-Security-Policy` headers in Nginx.)*

---

## 3. Alternative Production Caddy Configuration (`/etc/caddy/Caddyfile`)

Caddy automatically obtains and renews Let's Encrypt TLS certificates (TLS 1.2/1.3) and redirects HTTP `:80` to HTTPS `:443`:

```caddyfile
{
    servers {
        timeouts {
            read_header 10s
            read_body 15s
            write 30s
            idle 60s
        }
    }
}

your-domain.example {
    # Enforce 6 MB max body size for <= 5 MB image uploads
    request_body {
        max_size 6MB
    }

    # Optional edge block for sensitive extensions
    @forbidden {
        path_regexp \.(?:db|db-wal|db-shm|sqlite|sqlite3|sql|bak|env|log)$
        path /.*
    }
    respond @forbidden 403

    # Optional IP allowlist for /admin & /api/admin/*:
    # @adminBlocked {
    #     path /admin* /api/admin*
    #     not remote_ip 203.0.113.10
    # }
    # respond @adminBlocked 403

    reverse_proxy 127.0.0.1:3000 {
        # Strip client-forged X-Forwarded-For and supply verified peer IP
        header_up -X-Forwarded-For
        header_up X-Forwarded-For {remote_host}
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-Proto {scheme}
    }

    log {
        output file /var/log/caddy/bbh-access.log {
            roll_size 50MiB
            roll_keep 10
        }
    }
}
```
*(Note: Standard Caddy core does not include `limit_req` without the third-party `caddy-ratelimit` module; if edge rate limiting is required without plugins, prefer the Nginx configuration above.)*
