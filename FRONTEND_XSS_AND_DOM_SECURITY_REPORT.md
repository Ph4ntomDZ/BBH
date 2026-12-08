# Frontend XSS, URL & DOM Security Report — BBH Linge de Maison

**Audit Date:** 2026-12-06  
**Files Audited:** `public/js/api.js`, `public/js/products.js`, `public/js/cart.js`, `public/js/app.js`

---

## 1. Dangerous Execution & DOM Sink Audit

| Sink / Pattern | Occurrences in Target 4 Files | Safety Assessment |
|---|---|---|
| `eval()`, `new Function()`, `document.write()`, `outerHTML`, `insertAdjacentHTML()` | **0** | Not used anywhere. |
| `setTimeout("...")` / `setInterval("...")` string execution | **0** | `api.js:79`, `app.js:201` pass callback functions only. |
| `innerHTML` | Present in `api.js` (`confirmDialog`), `products.js` (`renderChips`, `renderGrid`, `loadProducts`, `openProductModal`), `cart.js` (`loadWilayas`, `renderCheckoutPanel`, `renderCart`, `showOrderConfirmation`), `app.js` (`renderAuthHeader`, `applyCmsContent`, `bindGlobalEvents`) | Every dynamic text interpolation passes through `esc()` (`& < > " '`), colors pass through `safeColor()` (`/^#[0-9a-fA-F]{3,8}$/`) + CSSOM `applySwatches()`, links through `safeHref()`, and images through `safeImgUrl()`. Notifications (`showToast`, `#nlm`) use `.textContent`. |
| Event handler injection (`onclick=` in HTML strings) | **0** | All event listeners are bound programmatically via `addEventListener` / `.onclick = fn` using `data-*` attributes. |
| Prototype pollution | **0** | No deep merge / recursive bracket assignment on user-controlled JSON keys. |

---

## 2. Context-Aware Escaping & URL Security Fixes (`FE-01`, `FE-02`, `FE-04`)

- **HTML & Attribute Text (`esc` in `api.js:4-5`):** Escapes `&`, `<`, `>`, `"`, `'` across HTML body and quoted attributes.
- **CSS Swatch Context (`safeColor` + `applySwatches` in `api.js:7-17`):**
  - Strictly validates `/^#[0-9a-fA-F]{3,8}$/`, falling back to `#d9cdb6`.
  - Sets `el.style.backgroundColor` via CSSOM from `data-swatch="..."` (zero `style="..."` HTML attributes).
  - Verified in Headless Chrome 158: product color `"javascript:alert(1)"` rendered fallback `rgb(217, 205, 182)` with zero CSS/XSS injection.
- **URL Navigation & Image Context (`FE-01` & `FE-02` Fixes in `api.js`, `app.js`, `products.js`, `cart.js`):**
  - `isRelativeSafePath(val)` (`/ ^\/(?![/\\]) /`) blocks protocol-relative URLs (`//evil.example`, `/\evil.example`), `javascript:`, `vbscript:`, and `data:` in both `safeHref()` and `safeImgUrl()` (as well as backend `sanitizeLinkUrl()`).
  - `safeImgUrl()` restricts `blob:` URLs strictly to `blob:${window.location.origin}/` and allows only `https:` or safe relative `/...` paths.
  - All URL DOM sinks (`igLink.href`, `applyCmsBranding`, `[data-cms-slot]`, `products.js` thumbnails/gallery, `cart.js` item thumbs) now pass through `safeHref()` / `safeImgUrl()`.
- **Deep-Link Hash Hygiene (`FE-04` in `products.js`):**
  - `openProductModal(id)` validates the product exists before updating `history.replaceState(null, '', '#produit-' + encodeURIComponent(p.id))` (using canonical `p.id`, never unvalidated hash input).

---

## 3. Content Security Policy (CSP) Compatibility (Phase 8)

- **Inline `style="..."` HTML Attributes in Target 4 Files:** **0** (`api.js`, `products.js`, `cart.js`, `app.js` contain zero `style="..."` HTML attributes).
- **Remaining `.style.*` Usages:** Only CSP-compliant CSSOM property updates exist (`api.js:15` `el.style.backgroundColor`, `cart.js` `style.display`, `app.js` `wrap.style.display` & `msgEl.style.color`).
- **CSP Enforcement:** Compatible with `default-src 'self'; script-src 'self' 'nonce-...' ; style-src 'self' https://fonts.googleapis.com; object-src 'none'` (zero `'unsafe-inline'`, zero `'unsafe-eval'`), confirmed with **0 `securitypolicyviolation` events** across desktop and mobile in Google Chrome 158.
