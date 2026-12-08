window.LH = (() => {
  let csrfToken = null;

  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const safeColor = (c) => {
    const val = String(c ?? '').trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(val) ? val : '#d9cdb6';
  };

  function applySwatches(root = document) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    root.querySelectorAll('[data-swatch]').forEach((el) => {
      el.style.backgroundColor = safeColor(el.dataset.swatch);
    });
  }

  const stripCtrl = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  const isRelativeSafePath = (val) => /^\/(?![/\\])/.test(val) && !val.includes('\\');
  const ALLOWED_IMG_HOSTS = new Set(['images.unsplash.com']);

  const safeHref = (u) => {
    const val = stripCtrl(u);
    if (!val || val.includes('\\')) return '#shop';
    if (val.startsWith('#') || isRelativeSafePath(val)) return val;
    try {
      const p = new URL(val);
      if (p.username || p.password) return '#shop';
      return p.protocol === 'https:' || p.protocol === 'http:' ? p.href : '#shop';
    } catch {
      return '#shop';
    }
  };

  const safeImgUrl = (u) => {
    const val = stripCtrl(u);
    if (!val || val.includes('\\')) return '';
    if (isRelativeSafePath(val)) {
      return /^\/(?:uploads|images)\//.test(val) && !val.includes('..') ? val : '';
    }
    if (typeof window !== 'undefined' && window.location?.origin && val.startsWith(`blob:${window.location.origin}/`)) {
      return val;
    }
    try {
      const p = new URL(val);
      if (p.username || p.password || p.protocol !== 'https:') return '';
      const host = p.hostname.toLowerCase();
      const sameHost = typeof window !== 'undefined' && window.location?.hostname && host === window.location.hostname.toLowerCase();
      return sameHost || ALLOWED_IMG_HOSTS.has(host) ? p.href : '';
    } catch {
      return '';
    }
  };

  const fmt = (n) => Number(n || 0).toLocaleString('fr-FR') + ',00 DA';

  const fmtDate = (iso) => {
    if (!iso) return '—';
    const str = String(iso);
    const d = new Date(str.includes('T') ? str : str.replace(' ', 'T') + 'Z');
    if (Number.isNaN(d.getTime())) return esc(str);
    return d.toLocaleDateString('fr-FR', { year: 'numeric', month: 'short', day: 'numeric' });
  };

  const fmtDateTime = (iso) => {
    if (!iso) return '—';
    const str = String(iso);
    const d = new Date(str.includes('T') ? str : str.replace(' ', 'T') + 'Z');
    if (Number.isNaN(d.getTime())) return esc(str);
    return d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  };

  function setCsrfToken(token) {
    csrfToken = token || null;
  }

  function getCsrfToken() {
    return csrfToken;
  }

  function showToast(message, type = 'info') {
    const safeType = type === 'ok' || type === 'err' ? type : 'info';
    let stack = document.querySelector('.toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.className = 'toast-stack';
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    const el = document.createElement('div');
    el.className = `toast ${safeType}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 4000);
  }

  async function api(url, opts = {}) {
    const targetUrl = stripCtrl(url);
    if (!isRelativeSafePath(targetUrl)) {
      throw new Error('Destination API non autorisée.');
    }

    const method = (opts.method || 'GET').toUpperCase();
    const headers = { ...(opts.headers || {}) };
    if (csrfToken && method !== 'GET' && method !== 'HEAD') {
      headers['X-CSRF-Token'] = csrfToken;
    }

    let body = opts.body;
    if (body && !(body instanceof FormData) && typeof body !== 'string') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 25000;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    let res;
    try {
      res = await fetch(targetUrl, {
        method,
        headers,
        body,
        credentials: 'same-origin',
        redirect: 'error',
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Délai d’attente dépassé. Veuillez réessayer.');
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }

    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }

    if (!res.ok) {
      const err = new Error(data.error || `Erreur serveur (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    if (data && data.csrfToken) {
      csrfToken = data.csrfToken;
    }
    return data;
  }

  function confirmDialog(message, confirmLabel = 'Confirmer', opts = {}) {
    return new Promise((resolve) => {
      const ov = document.createElement('div');
      ov.className = 'ov mid open confirm-ov';
      const title = opts.title || 'Confirmation';
      const cancelLabel = opts.cancelLabel || 'Fermer';
      const btnClass = opts.danger ? 'auth-pill danger-fill' : 'auth-pill primary';
      ov.innerHTML = `
        <div class="panel confirm-panel">
          <h3 class="confirm-title">${esc(title)}</h3>
          <p class="confirm-msg">${esc(message)}</p>
          <div class="flex-end-gap10">
            <button type="button" class="auth-pill" data-act="cancel">${esc(cancelLabel)}</button>
            <button type="button" class="${btnClass}" data-act="ok">${esc(confirmLabel)}</button>
          </div>
        </div>
      `;
      const cleanup = (val) => {
        document.removeEventListener('keydown', onKey);
        ov.remove();
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') cleanup(false);
      };
      document.addEventListener('keydown', onKey);
      ov.addEventListener('click', (e) => {
        if (e.target === ov) cleanup(false);
      });
      ov.querySelector('[data-act="cancel"]').onclick = () => cleanup(false);
      ov.querySelector('[data-act="ok"]').onclick = () => cleanup(true);
      document.body.appendChild(ov);
    });
  }

  function applyCmsBranding(cms) {
    if (!cms || typeof cms !== 'object' || Array.isArray(cms)) return;
    if (!cms.images || typeof cms.images !== 'object' || Array.isArray(cms.images)) return;
    if (typeof cms.images.site_logo !== 'string') return;
    const logoUrl = safeImgUrl(cms.images.site_logo);
    if (!logoUrl || !/^\/(?:uploads\/cms\/[a-f0-9]{6,64}\.(?:jpg|jpeg|png|webp)|images\/[a-z0-9._-]+\.(?:jpg|jpeg|png|webp|ico))$/i.test(logoUrl)) {
      return;
    }
    document.querySelectorAll('.logo-emblem, .f-logo-img, .story-seal img, [data-cms-slot="site_logo"]').forEach((img) => {
      if (img.getAttribute('src') !== logoUrl) img.setAttribute('src', logoUrl);
    });
    const icon = document.querySelector('link[rel="icon"]');
    if (icon && icon.getAttribute('href') !== logoUrl) {
      icon.setAttribute('href', logoUrl);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (window.__BBH_CMS__) applyCmsBranding(window.__BBH_CMS__);
  });

  return Object.freeze({ esc, safeColor, applySwatches, safeHref, safeImgUrl, fmt, fmtDate, fmtDateTime, setCsrfToken, getCsrfToken, showToast, api, confirmDialog, applyCmsBranding });
})();
