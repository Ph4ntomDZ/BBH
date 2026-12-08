# Frontend JavaScript Security Audit — BBH Linge de Maison

**Audit Date:** 2026-12-06  
**Target Files:** `public/js/api.js`, `public/js/products.js` *(note: repository uses plural `products.js`, no `product.js` file exists)*, `public/js/cart.js`, `public/js/app.js`  
**Supporting Scope Inspected:** 3 sibling client scripts (`auth.js`, `account.js`, `admin.js`), 5 HTML pages (`index.html`, `login.html`, `register.html`, `account.html`, `admin.html`), 4 stylesheets (`style.css`, `auth.css`, `account.css`, `admin.css`), and 10 backend route/service/middleware modules (`server.js`, `auth.js`, `csrf.js`, `rateLimit.js`, `product.routes.js`, `cart.routes.js`, `order.routes.js`, `admin.routes.js`, `content.service.js`, `cart.service.js`, `order.service.js`).  
**Total Files Inspected:** **26** (`4` primary target JS files + `22` directly linked frontend/backend files)  
**Functions Inspected in Primary Target JS Files:** **52** named module functions (`15` in `api.js`, `12` in `products.js`, `13` in `cart.js`, `12` in `app.js`)  
**Final Classification:** **A. VERIFIED WITH NO KNOWN FRONTEND VULNERABILITIES IN THE TESTED SCOPE** *(within the tested frontend JavaScript scope; note overall application launch posture remains governed by hosting/ZAP deployment checks documented separately)*.

---

## 1. Executive Summary & Clarification on Public JS Visibility

All files in `public/js/` (`api.js`, `products.js`, `cart.js`, `app.js`) are normal browser-executed client assets. Their public downloadability is **not** a vulnerability. Security depends on ensuring zero server secrets are embedded, zero dangerous DOM/URL sinks exist, strict CSP holds, and every price, stock, cart, order, and authorization rule is enforced server-side.

- **Secrets Discovered:** **0**
- **Confirmed Findings Found & Fixed (`FE-01` – `FE-05`):** **5** (`2` Medium, `3` Low) — all **FIXED** and verified by automated regression tests and Headless Google Chrome 158 (CDP).
- **CSP Inline Style Compliance:** **0** inline `style="..."` HTML attributes remain in `api.js`, `products.js`, `cart.js`, or `app.js` (zero `'unsafe-inline'` in `style-src` or `script-src`).

---

## 2. Finding Summary Table (`FE-01` – `FE-05`)

| ID | File & Function | Severity | Classification | Description | Fix Applied | Regression Test | Retest Result |
|---|---|---|---|---|---|---|---|
| **FE-01** | `api.js` (`safeHref`, `safeImgUrl`), `content.service.js` (`sanitizeLinkUrl`) | Medium | Confirmed Vulnerability | `val.startsWith('/')` allowed protocol-relative URLs (`//evil.example/...`) and `/\evil.example` to pass URL validation, plus `blob:` accepted arbitrary origins in `safeImgUrl`. | Replaced `val.startsWith('/')` with `isRelativeSafePath(val)` (`/^\/(?![/\\])/`) in `api.js` and `content.service.js`, and restricted `blob:` to same-origin `blob:${window.location.origin}/`. | `security-test.js` #19 (`//evil.example`, `/\evil.example`, `blob:https://evil.example`, promo `link_url: '//evil.example/phish'`) | **FIXED / PASS** |
| **FE-02** | `app.js` (`loadPublicSettings`, `applyCmsContent`), `api.js` (`applyCmsBranding`), `products.js` (`renderGrid`, `openProductModal`), `cart.js` (`renderCart`), `admin.routes.js` | Medium | Confirmed Hardening Gap / Defense-in-Depth | `igLink.href = s.instagram_url`, `img.setAttribute('src', images[slot])`, and rendered product/cart image templates did not run through `safeHref()` / `safeImgUrl()`, and `PUT /api/admin/settings` did not enforce `https:`/`http:` on `instagram_url`. | Wrapped `instagram_url` in `safeHref()` (`https?://`), wrapped CMS/logo/product/cart image URLs in `safeImgUrl()`, and added server URL scheme validation for `instagram_url` in `admin.routes.js`. | `security-test.js` #19 (`PUT /api/admin/settings` with `javascript:alert(1)` returns `''`), Chrome CDP verification | **FIXED / PASS** |
| **FE-03** | `api.js` (`api`, `showToast`) | Low | Hardening Improvement | `api(url, opts)` did not restrict `url` to same-origin relative paths (risking `X-CSRF-Token` transmission if a caller ever passed an external URL), had no `AbortController` timeout, and did not reject `30x` redirects. | Added `isRelativeSafePath(targetUrl)` check, `25000ms` `AbortController` timeout, `redirect: 'error'`, and toast type normalization (`info`/`ok`/`err`). | `security-test.js` #19 (`assert.rejects(() => api('https://evil.example/steal'))` & `api('//evil.example/steal')`) | **FIXED / PASS** |
| **FE-04** | `products.js` (`renderChips`, `openProductModal`) | Low | Hardening Improvement | `history.replaceState` used raw hash parameter `id` instead of validated `p.id`, `renderChips()` interpolated `c` without `esc(c)`, and clipboard copy lacked `.catch()`. | Escaped chip values with `esc(c)`, updated `history.replaceState` & share link to `encodeURIComponent(p.id)`, and added `.catch?.(() => {})`. | `node --check`, Chrome CDP `#produit-p1` deep-link verification | **FIXED / PASS** |
| **FE-05** | `cart.js` (`renderCart` `+` handler) | Low | Hardening Improvement | Clicking `+` on a cart line sent requests exceeding `Math.min(100, item.stock)` (always rejected 400/409 by server, causing avoidable error responses). | Added client UX cap `Math.min(100, Number(item.stock || 0))` in `[data-cinc]` handler while keeping authoritative backend enforcement in `cart.service.js`. | `test.js` #5, `security-test.js` #7, Chrome CDP cart add | **FIXED / PASS** |
