# OWASP ZAP Security Scan & Passive Assessment — BBH Linge de Maison

**Assessment Date:** 2026-12-06  
**Target:** Local BBH – Linge de Maison server (`http://127.0.0.1:3000`) & isolated temporary verification server  
**Scan Type Requested:** Safe OWASP ZAP Baseline (passive spider + HTTP header/cookie/configuration analysis; no destructive active scans)  
**OWASP ZAP Execution Status:** **NOT TESTED** *(OWASP ZAP is not installed on this host)*

---

## 1. Phase 1 — Installation & Availability Audit

| Tool / Runtime | Local Host Status | Details |
|---|---|---|
| **OWASP ZAP CLI / Desktop** (`zap.bat`, `zap.sh`, `zaproxy`, `owasp-zap`) | **Not Installed** | Absent from PATH, `C:\Program Files\ZAP`, `C:\Program Files\OWASP`, and `%LOCALAPPDATA%\Programs\ZAP`. |
| **Docker Engine / Desktop** (`docker`) | **Not Installed** | Containerized `ghcr.io/zaproxy/zaproxy:stable` baseline scan could not run locally. |
| **Windows Package Manager** (`winget`) | **Available** | Catalogs `ZAP.ZAP` (**Zed Attack Proxy v2.17.1**, publisher `ZAP`, dependency `EclipseAdoptium.Temurin.17.JRE`, official installer `ZAP_2_17_1_windows.exe`). |
| **Java Runtime** (`java.exe`) | **Available** | Oracle Java SE `25+37-LTS-3491` installed. |

Because installing system-wide security tools (`ZAP_2_17_1_windows.exe` + `Temurin 17 JRE`) modifies the host OS and can trigger Windows UAC elevation, user permission was requested; per user instruction (`Option 1`), ZAP installation was skipped and this report documents official installation instructions alongside the direct passive HTTP verification executed against the live local server.

### Official Installation & Execution Instructions (<https://www.zaproxy.org/docs/>)

1. **Option A — Windows Installer / `winget`:**
   ```powershell
   winget install --id ZAP.ZAP
   ```
   Or download the official Windows installer from <https://www.zaproxy.org/download/>. Once installed, open ZAP Desktop (or `zap.bat -daemon`), spider `http://127.0.0.1:3000`, review passive alerts only, and export the report without running destructive active attacks.

2. **Option B — Official Docker Baseline Scan (Recommended for CI/Staging):**
   ```powershell
   docker pull ghcr.io/zaproxy/zaproxy:stable
   docker run --rm -v "${PWD}:/zap/wrk/:rw" -t ghcr.io/zaproxy/zaproxy:stable `
     zap-baseline.py -t http://host.docker.internal:3000 -r zap-baseline-report.html -J zap-baseline-report.json
   ```
   *(When scanning Linux staging on the same host, use `--network host` and `-t http://127.0.0.1:3000`.)*

---

## 2. Phase 2 & Phase 5 — Passive HTTP Header, Cookie & Exposure Verification (Executed Directly)

Because OWASP ZAP itself was **NOT TESTED**, no synthetic ZAP alert IDs or scores are claimed below. Instead, every public route and API endpoint on the running local server (`http://127.0.0.1:3000`) plus an isolated `NODE_ENV=production` instance was inspected directly via non-destructive HTTP requests to verify the exact passive security posture.

### 2.1 Observed Live HTTP Headers (`http://127.0.0.1:3000`)

| Endpoint | Status | Key Security Headers Observed | Assessment |
|---|---|---|---|
| `GET /`, `/login`, `/register`, `/account`, `/admin` | `200` | `Content-Type: text/html; charset=utf-8`; unique 24-char `nonce-...` per request; `script-src 'self' 'nonce-...'`; `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`; `frame-ancestors 'self'`; `X-Content-Type-Options: nosniff`; `X-Frame-Options: SAMEORIGIN`; `Cache-Control: no-store`; no `X-Powered-By`; no CORS `*` | **Verified** *(Note `IND-02` on `style-src 'unsafe-inline'`)* |
| `GET /api/products`, `/api/products/p1`, `/api/cart`, `/api/wilayas`, `/api/content/public`, `/api/settings/public` | `200` | `Content-Type: application/json; charset=utf-8`; `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`; `X-Content-Type-Options: nosniff`; `X-Frame-Options: SAMEORIGIN`; `Cache-Control: no-store` | **Verified** |
| `GET /css/style.css`, `/js/api.js` | `200` | `X-Content-Type-Options: nosniff`; `X-Frame-Options: SAMEORIGIN`; `Cache-Control: no-cache` | **Verified** |
| `GET /database/store.db`, `/.env` | `403` | Explicit forbidden file block (`FORBIDDEN_FILE_PROBE` logged) | **Verified** |
| Isolated `NODE_ENV=production` (`/` & `/api/cart/wilaya`) | `200` | Adds `Strict-Transport-Security: max-age=31536000; includeSubDomains` and `Set-Cookie` flags `Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure` | **Verified** |

### 2.2 Expected Passive Findings Validation Matrix

| Passive Check Area | Current Observed Evidence | Classification & Realistic Impact |
|---|---|---|
| **CSP `style-src 'unsafe-inline'`** (`/`, `/login`, `/register`, `/account`, `/admin`) | Confirmed present in live `Content-Security-Policy` header | **Real Finding (`IND-02`, Medium / Defense-in-Depth)** — Required for **218** inline `style=` / DOM `.style` attributes across `public/`. Does not permit JS execution (`script-src` is strictly nonce-only without `'unsafe-inline'` or `'unsafe-eval'`), but reduces CSS injection defense-in-depth. |
| **CSP `script-src` Wildcards / `unsafe-eval`** | Not present (`script-src 'self' 'nonce-<random>'`, unique per response) | **Pass / Safe** |
| **Anti-Clickjacking & MIME Sniffing** | `X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`, `X-Content-Type-Options: nosniff` | **Pass / Safe** |
| **HSTS & `Secure` Cookies on HTTP Localhost** | Omitted only when `NODE_ENV=development` (`127.0.0.1` HTTP); automatically enabled when `NODE_ENV=production` | **Informational in Local Dev / Verified Safe in Production Mode** |
| **Cross-Origin Resource Policy & Upload Sandbox** (`/uploads/*`) | Verified in `scripts/security-test.js` #8: `default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'; sandbox` + `CORP: same-origin` | **Pass / Safe** |
| **CORS Overly Permissive (`*`) & Server Leak** | No `Access-Control-Allow-Origin` header; `X-Powered-By` stripped | **Pass / Safe** |
| **OWASP ZAP Baseline Spider & Automated Passive Ruleset** | OWASP ZAP binary unavailable on host | **NOT TESTED** — Must be run once on staging using the commands in Section 1 before public launch. |
