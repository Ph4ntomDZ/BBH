# Frontend API & Business-Logic Security Report — BBH Linge de Maison

**Audit Date:** 2026-12-06  
**Scope:** API client (`public/js/api.js`) and client callers (`products.js`, `cart.js`, `app.js`) paired with backend enforcement (`src/routes/`, `src/services/`, `src/middleware/`).

---

## 1. `api.js` Request & Transport Security (`FE-03`)

| Control | Implementation (`public/js/api.js`) | Verification |
|---|---|---|
| **Same-Origin Path Restriction (`FE-03` Fix)** | `isRelativeSafePath(targetUrl)` rejects external `https://...`, `http://...`, and protocol-relative `//...` URLs before calling `fetch()`, preventing accidental `X-CSRF-Token` or request leakage to third-party domains. | `security-test.js` #19 |
| **Credentials & Redirect Policy** | `credentials: 'same-origin'`, `redirect: 'error'` prevents cross-origin credential leakage and blocks unexpected 30x redirects on API calls. | Inspected & tested |
| **CSRF Token Handling** | Sends `X-CSRF-Token` automatically on state-changing methods (`POST`, `PUT`, `DELETE`) from JS closure memory; backend `verifyCsrf` enforces `verifyOrigin` + timing-safe token validation. | `test.js` #11, `security-test.js` #4 |
| **Timeout & Safe Error Parsing** | `AbortController` (`25000ms` default) prevents hung requests; JSON parsing safely falls back to `{}` on non-JSON errors and throws `err.message` cleanly without exposing stack traces. | Inspected + syntax check |

---

## 2. `products.js` & `cart.js` Business-Logic & Authorization Boundaries

| Flow | Frontend Behavior (`products.js` / `cart.js`) | Authoritative Server Enforcement | Verified By |
|---|---|---|---|
| **Catalog Pricing & Product IDs** | Reads `/api/products` and `/api/products/:id`; `encodeURIComponent(id)` on lookup; ignores untrusted `#produit-` hashes if absent. | `cart.service.js` and `order.service.js` fetch unit prices, active flag (`is_active = 1`), and product titles exclusively from SQLite. Client `price`/`subtotal`/`total`/`discount` payload fields are ignored. | `test.js` #12, `security-test.js` #7 |
| **Cart Quantities (`<= 0`, `> stock`, `> 100`)** | `cart.js` caps `+` increments at `Math.min(100, item.stock)` (`FE-05`) and sends `0` when `-` removes a single-unit item. | `addItemToCart` & `updateCartItem` enforce integer `1..100` (`0` deletes), `is_active = 1`, `stock > 0`, max 50 cart lines, and stock cap (`409` on insufficient stock). | `test.js` #5, `security-test.js` #7 |
| **Cart Isolation & Anonymous Carts** | Browser sends `HttpOnly` `lh_cart_token` (anonymous) or `lh_session` (customer). No client `cart_id` parameter exists. | `cart.service.js` scopes queries by `hashToken(cookie)` or `customer_id = ?`; expires anonymous carts (`expires_at`), rate-limits new cookie-less creations (`max: 30`), and merges on login/register inside `db.transaction()`. | `test.js` #6/#10, `security-test.js` #16 |
| **Checkout & Race Conditions** | `cart.js` disables `#order` button during submission and redirects anonymous shoppers to `/login?redirect=checkout`. | `POST /api/orders` requires `requireCustomer` + `verifyCsrf` + `orderLimiter`; runs `BEGIN IMMEDIATE` transaction, re-aggregates multi-color quantities, computes wilaya fee from DB, empties cart atomically (`400` on replay), and prevents negative stock (`[200, 409]`). | `test.js` #7/#12/#13, `security-test.js` #14/#18 |

---

## 3. `app.js` Initialization, Events, CMS & Newsletter

- **Global Delegation & Modals:** `bindGlobalEvents()` validates legal modal keys (`conf`, `ret`, `liv`, `cgv`) against fixed `LEG` dictionary and safely escapes via `esc()`.
- **CMS Content (`applyCmsContent` / `applyCmsBranding`):** Validates promo link URLs via `safeHref()`, promo images + CMS slots + logo via `safeImgUrl()` (`FE-02`), and text fields via `esc()`.
- **Newsletter (`#nl`):** Submits via `api('/api/newsletter', { method: 'POST', body: { email } })`, protected server-side by `verifyOrigin` + `newsletterLimiter` + `isValidEmail()`.
