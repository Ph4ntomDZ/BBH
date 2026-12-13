# BBH – Node.js Production Hosting Requirements

**Status:** `IMPLEMENTED` (Requirements Evaluated Against Codebase) / `NOT TESTED` (Live Hosting Provider Not Selected)

## 1. Mandatory Technical Requirements (Verified from Codebase)

| Requirement | Observed Codebase Constraint | Shared Hosting / Serverless Compatibility |
|---|---|---|
| **Node.js Runtime** | `engines.node >= 22.5.0` (`package.json`), tested on `v26.13.1`, uses native `node:sqlite`. | **PHP-only shared hosting is NOT compatible.** Must run persistent Node `>= 22.5` (or install `better-sqlite3` build toolchain). |
| **Persistent Process** | `src/server.js` runs a long-lived `node:http` server; `RateLimiter` state lives in memory. | **Serverless functions (Vercel/Netlify/Lambda) are NOT compatible.** Requires `systemd` / PM2 / long-running container. |
| **SQLite WAL Persistence** | `database/store.db` + `-wal` + `-shm` require POSIX file locking and persistent writable disk (`database/`). | **Ephemeral containers / NFS network mounts without local disk persistence risk DB loss or WAL corruption.** |
| **Uploads Persistence** | `uploads/products/` and `uploads/cms/` store local uploaded images (`<= 5 MB` each). | Must live on persistent SSD storage and be included in backups. |
| **Loopback & Reverse Proxy** | `HOST=127.0.0.1`, `PORT=3000` behind Nginx/Caddy handling `:80/:443` TLS & `6 MB` bodies. | Managed PaaS must support TLS termination + forwarding `X-Forwarded-For` from trusted proxy IPs. |

## 2. Recommended Production Specifications & Options
- **Recommended Specs (Launch):** Ubuntu 24.04 LTS VPS (1–2 vCPU, 1–2 GB RAM, 20+ GB local NVMe/SSD, swap 1 GB, automated provider snapshots + off-site encrypted backup).
- **Compatible Options:** Dedicated Linux VPS (Hetzner, OVH, DigitalOcean, Scaleway, local Algerian VPS supporting Ubuntu/Debian), or Node PaaS with persistent block volume + persistent single-instance process (e.g., Render/Railway *only* if persistent volume + single worker + HTTPS proxy IP trust are configured).
- **Logs & Monitoring:** `systemd` `journald` (`[SECURITY]` JSON logs), Nginx/Caddy logs, disk usage alert (`>= 80%`), process restart on failure (`Restart=on-failure`, `RestartSec=3`).

## 3. External Actions Required
- Select and approve a hosting provider and confirm OS/Node 22.5+ availability before provisioning.
