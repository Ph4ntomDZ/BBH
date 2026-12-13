# BBH – OWASP ZAP Security Test Plan

**Status:** `NOT TESTED` *(OWASP ZAP and Docker are `NOT_FOUND` on the local Windows audit host; legacy `OWASP_ZAP_RESULTS.md` predates current security hardening and is not valid for the current revision.)*

## 1. Pre-Conditions & Safety Rules
- Target **only** an isolated staging server (`DB_PATH` = synthetic test DB, never live customer data or production).
- Require explicit operator authorization before scanning any remote/staging URL.

## 2. Two-Stage Execution Plan
1. **Stage 1 — Baseline Passive Scan (Non-Destructive):**
   ```bash
   docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py \
     -t https://staging.YOUR_DOMAIN -r zap-baseline-report.html
   ```
   - Verifies headers (`CSP`, `HSTS`, `nosniff`, `X-Frame-Options`, `COOP`), cookie flags (`HttpOnly`, `SameSite=Lax`, `Secure`), info disclosure, and passive XSS/mixed-content rules.
2. **Stage 2 — Authenticated Full Scan on Staging Only:**
   - Dedicated synthetic test customer + synthetic test admin accounts.
   - Configure ZAP Anti-CSRF token handling (`X-CSRF-Token`) and Context authentication for `lh_session` & `lh_admin_session`.
   - Test XSS, SQLi, CSRF, auth/session handling, IDOR/access control, and file upload rejections (`/api/admin/uploads`).

## 3. Triage & Evidence Template (To Populate After Execution)

| Field | To Record During Staging Execution |
|---|---|
| **ZAP Version & Mode** | e.g., `ZAP 2.15.x` (`zap-baseline.py` / `zap-full-scan.py`) |
| **Target Environment** | Staging URL + isolated test DB commit SHA |
| **Manual Verification** | Separate false positives from confirmed findings (`XSS`, `SQLi`, `CSRF`, `Auth`, `Headers`) |
| **Remediation & Retest** | Exact fix + re-scan output showing alert cleared |
