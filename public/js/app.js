window.LHApp = (() => {
  const { esc, safeHref, safeImgUrl, api, setCsrfToken, showToast, applyCmsBranding } = window.LH;

  const MAX_CMS_PROMOS = 20;
  const PRODUCT_ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;
  const EMAIL_INPUT_RE = /^(?!.*\.\.)[^\s@\u0000-\u001f\u007f]{1,64}@[^\s@\u0000-\u001f\u007f.-]+(?:\.[^\s@\u0000-\u001f\u007f.-]+)*\.[a-zA-Z]{2,24}$/;

  function extractValidProductId(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 80) return '';
    let decoded;
    try {
      decoded = decodeURIComponent(trimmed);
    } catch {
      return '';
    }
    return PRODUCT_ID_RE.test(decoded) ? decoded : '';
  }

  function isInstagramHost(hostname) {
    const h = String(hostname || '').toLowerCase();
    return h === 'instagram.com' || h.endsWith('.instagram.com');
  }

  function safeInstagramUrl(raw) {
    if (typeof raw !== 'string') return '';
    const candidate = safeHref(raw);
    if (!/^https:\/\//i.test(candidate)) return '';
    try {
      const u = new URL(candidate);
      if (u.protocol !== 'https:' || u.username || u.password) return '';
      return isInstagramHost(u.hostname) ? u.href : '';
    } catch {
      return '';
    }
  }

  function safeCmsImgUrl(raw) {
    if (typeof raw !== 'string') return '';
    const safe = safeImgUrl(raw);
    if (!safe || /^blob:/i.test(safe)) return '';
    return safe;
  }

  function safePromoHref(raw) {
    if (typeof raw !== 'string') return '#shop';
    const candidate = safeHref(raw);
    if (candidate === '#shop') return '#shop';
    if (candidate.startsWith('#')) {
      return /^#[A-Za-z0-9_:-]{1,80}$/.test(candidate) ? candidate : '#shop';
    }
    if (candidate.startsWith('/')) {
      return !candidate.includes('..') && !candidate.includes('\\') ? candidate : '#shop';
    }
    try {
      const u = new URL(candidate);
      if (u.protocol !== 'https:' || u.username || u.password) return '#shop';
      const h = u.hostname.toLowerCase();
      const sameOriginHost = typeof location !== 'undefined' && location.hostname && h === location.hostname.toLowerCase();
      if (sameOriginHost || isInstagramHost(h) || h === 'wa.me' || h === 'api.whatsapp.com') {
        return u.href;
      }
    } catch {
      return '#shop';
    }
    return '#shop';
  }

  const LEG = {
    conf: ["Politique de confidentialité", "Nous collectons uniquement votre nom, adresse e-mail, téléphone et adresse pour traiter et livrer votre commande. Ces données ne sont jamais vendues à des tiers."],
    ret:  ["Retours & échanges", "Échange possible sous 7 jours après réception, produit non utilisé et dans son emballage d’origine. Contactez-nous sur WhatsApp pour organiser l’échange."],
    liv:  ["Livraison", "Livraison nationale dans les 58 wilayas. Le tarif dépend de la wilaya et s’affiche dans le panier. Paiement à la livraison."],
    cgv:  ["Conditions de vente", "Les prix sont en dinars algériens. Une commande est confirmée par téléphone ou WhatsApp. Le paiement se fait à la réception du colis."],
  };

  /* ── Close all overlays ── */
  function closeAll() {
    document.querySelectorAll('.ov').forEach(o => o.classList.remove('open'));
    closeMobileNav();
    if (location.hash.startsWith('#produit-')) {
      history.replaceState(null, '', location.pathname + location.search);
      document.title = 'BBH LINGE DE MAISON · Birkhadem, Alger';
    }
  }

  /* ── Mobile nav ── */
  function openMobileNav() {
    const nav = document.getElementById('mobileNav');
    if (nav) { nav.classList.add('open'); nav.setAttribute('aria-hidden', 'false'); }
  }
  function closeMobileNav() {
    const nav = document.getElementById('mobileNav');
    if (nav) { nav.classList.remove('open'); nav.setAttribute('aria-hidden', 'true'); }
  }

  /* ── Sticky header on scroll ── */
  function bindScroll() {
    const header = document.getElementById('siteHeader');
    if (!header) return;
    const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 20);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* ── Auth header ── */
  function renderAuthHeader(customer) {
    const el = document.getElementById('authArea');
    const mob = document.getElementById('mobileAuth');
    if (!el) return;
    if (customer) {
      const html = `
        <a class="auth-pill primary" href="/account">${esc(customer.full_name)}</a>
        <button type="button" class="auth-pill" data-logout="1">Déconnexion</button>`;
      el.innerHTML = html;
      if (mob) mob.innerHTML = html;
      document.querySelectorAll('[data-logout]').forEach(btn => {
        btn.addEventListener('click', async () => {
          try {
            await api('/api/auth/logout', { method: 'POST' });
            setCsrfToken(null);
            renderAuthHeader(null);
            window.LHCart.setCustomer(null);
            await window.LHCart.loadCart();
            showToast('Vous êtes déconnecté(e).', 'info');
          } catch (err) { showToast(err.message, 'err'); }
        });
      });
    } else {
      const html = `
        <a class="auth-pill" href="/login">Connexion</a>
        <a class="auth-pill primary" href="/register">Créer un compte</a>`;
      el.innerHTML = html;
      if (mob) mob.innerHTML = html;
    }
  }

  /* ── Session ── */
  async function loadSession() {
    try {
      const data = await api('/api/auth/me');
      if (data.authenticated && data.customer) {
        setCsrfToken(data.csrfToken);
        renderAuthHeader(data.customer);
        window.LHCart.setCustomer(data.customer);
        await window.LHCart.loadAddresses();
      } else {
        renderAuthHeader(null);
        window.LHCart.setCustomer(null);
      }
    } catch { renderAuthHeader(null); }
  }

  /* ── Public settings ── */
  async function loadPublicSettings() {
    try {
      const data = await api('/api/settings/public');
      const s = data.settings || {};
      window.LHCart.setPublicSettings(s);
      const igLink    = document.getElementById('igLink');
      const igHandle  = document.getElementById('igHandle');
      const footerAddr  = document.getElementById('footerAddr');
      const footerHours = document.getElementById('footerHours');
      const footerPhone = document.getElementById('footerPhone');
      const trustPhone  = document.getElementById('trustPhone');
      if (s.instagram_url) {
        const safeIg = safeInstagramUrl(s.instagram_url);
        if (safeIg) {
          if (igLink) {
            igLink.href = safeIg;
            igLink.setAttribute('rel', 'noopener noreferrer');
          }
          document.querySelectorAll('.ig-tile, .footer-social a').forEach((a) => {
            a.setAttribute('href', safeIg);
            a.setAttribute('rel', 'noopener noreferrer');
          });
        }
      }
      if (igHandle && s.instagram_handle) igHandle.textContent = s.instagram_handle;
      if (footerAddr  && s.store_address) footerAddr.textContent  = s.store_address;
      if (footerHours && s.store_hours)   footerHours.textContent = s.store_hours;
      if (footerPhone && s.contact_phone) footerPhone.textContent = 'Tél : ' + s.contact_phone;
      if (trustPhone  && s.contact_phone) trustPhone.textContent  = s.contact_phone;
    } catch { /* Defaults remain rendered in HTML */ }
  }

  /* ── Dynamic CMS images & promotional banners ── */
  function applyCmsContent(cms) {
    if (!cms || typeof cms !== 'object' || Array.isArray(cms)) return;
    if (applyCmsBranding) applyCmsBranding(cms);

    const images = cms.images && typeof cms.images === 'object' && !Array.isArray(cms.images) ? cms.images : {};
    document.querySelectorAll('[data-cms-slot]').forEach((img) => {
      const slot = img.dataset.cmsSlot;
      const safeUrl = slot ? safeCmsImgUrl(images[slot]) : '';
      if (safeUrl && img.getAttribute('src') !== safeUrl) {
        img.setAttribute('src', safeUrl);
      }
    });

    const wrap = document.getElementById('promoBannersWrap');
    if (wrap) {
      const rawPromos = Array.isArray(cms.promos) ? cms.promos.slice(0, MAX_CMS_PROMOS) : [];
      const promos = rawPromos
        .filter((p) => p && typeof p === 'object' && !Array.isArray(p))
        .map((p) => ({
          href: safePromoHref(p.link_url),
          imgSrc: safeCmsImgUrl(p.image_url),
          title: typeof p.title === 'string' ? p.title.slice(0, 120) : '',
          subtitle: typeof p.subtitle === 'string' ? p.subtitle.slice(0, 220) : '',
        }))
        .filter((p) => Boolean(p.imgSrc));

      if (!promos.length) {
        wrap.classList.add('is-hidden');
        wrap.style.display = 'none';
        wrap.innerHTML = '';
      } else {
        wrap.classList.remove('is-hidden');
        wrap.style.display = 'block';
        wrap.innerHTML = `
          <div class="wrap">
            <div class="promo-strip-grid${promos.length === 1 ? ' single' : ''}">
              ${promos
                .map((p) => {
                  const ext = /^https:\/\//i.test(p.href) && !p.href.startsWith(location.origin + '/');
                  const hasText = Boolean(p.title || p.subtitle);
                  return `
                    <a class="promo-banner-card" href="${esc(p.href)}"${ext ? ' target="_blank" rel="noopener noreferrer"' : ''}>
                      <img src="${esc(p.imgSrc)}" alt="${esc(p.title || 'Offre BBH Linge de Maison')}" loading="lazy">
                      ${
                        hasText
                          ? `<div class="promo-banner-overlay"></div>
                             <div class="promo-banner-body">
                               ${p.title ? `<h3>${esc(p.title)}</h3>` : ''}
                               ${p.subtitle ? `<p>${esc(p.subtitle)}</p>` : ''}
                               <span class="promo-banner-cta">Découvrir →</span>
                             </div>`
                          : ''
                      }
                    </a>`;
                })
                .join('')}
            </div>
          </div>
        `;
      }
    }
  }

  async function loadPublicContent() {
    try {
      const data = await api('/api/content/public');
      applyCmsContent(data);
    } catch { /* Defaults / SSR hydration remain rendered */ }
  }

  /* ── Global click delegation ── */
  function bindGlobalEvents() {
    document.addEventListener('click', e => {
      const t = e.target.closest('[data-c],[data-f],[data-i],[data-close],[data-leg]');
      if (!t) return;

      if (t.dataset.c)   { window.LHProducts.setFilter(t.dataset.c); scrollToShop(); }
      else if (t.dataset.f)   { window.LHProducts.setFilter(t.dataset.f); scrollToShop(); }
      else if (t.dataset.i)   {
        const pid = extractValidProductId(t.dataset.i);
        if (pid) window.LHProducts.openProductModal(pid);
      }
      else if (t.dataset.leg) {
        e.preventDefault();
        if (!Object.prototype.hasOwnProperty.call(LEG, t.dataset.leg)) return;
        const l = LEG[t.dataset.leg];
        document.getElementById('lgc').innerHTML = `
          <button class="modal-close" data-close aria-label="Fermer">×</button>
          <h2 class="legal-modal-title">${esc(l[0])}</h2>
          <p class="legal-modal-body">${esc(l[1])}</p>`;
        document.getElementById('lg').classList.add('open');
      } else { closeAll(); }
    });

    document.querySelectorAll('.ov').forEach(o => {
      o.addEventListener('click', e => { if (e.target === o) closeAll(); });
    });

    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAll(); });

    /* Mobile nav */
    document.getElementById('menuBtn')?.addEventListener('click', openMobileNav);
    document.getElementById('closeMenu')?.addEventListener('click', closeMobileNav);

    /* Mobile nav links close the drawer */
    document.querySelectorAll('.mobile-link').forEach(a => {
      a.addEventListener('click', () => setTimeout(closeMobileNav, 100));
    });

    /* Desktop search */
    document.getElementById('q')?.addEventListener('input', e => {
      window.LHProducts.setSearch(e.target.value);
    });

    /* Mobile search */
    document.getElementById('mq')?.addEventListener('input', e => {
      window.LHProducts.setSearch(e.target.value);
      scrollToShop();
    });

    /* Newsletter */
    document.getElementById('nl')?.addEventListener('submit', async e => {
      e.preventDefault();
      const form   = e.currentTarget;
      const input  = form.querySelector('input[type="email"]');
      const btn    = form.querySelector('button');
      const msgEl  = document.getElementById('nlm');
      if (!input || !btn || !msgEl) return;
      const email = input.value.trim().toLowerCase();
      if (!email || email.length > 160 || !EMAIL_INPUT_RE.test(email)) {
        msgEl.style.color = '#f88';
        msgEl.textContent = 'Veuillez saisir une adresse e-mail valide.';
        return;
      }
      btn.disabled = true;
      msgEl.textContent = '';
      try {
        const data = await api('/api/newsletter', { method: 'POST', body: { email } });
        const msg = data.message || 'Merci, vous êtes inscrit(e).';
        msgEl.style.color = 'var(--gold)';
        msgEl.textContent = msg;
        showToast(msg, 'ok');
        input.value = '';
      } catch (err) {
        msgEl.style.color = '#f88';
        msgEl.textContent = err.message;
        showToast(err.message, 'err');
      } finally { btn.disabled = false; }
    });
  }

  function scrollToShop() {
    const shop = document.getElementById('shop');
    if (shop) shop.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ── Init ── */
  async function init() {
    if (window.__BBH_CMS__) applyCmsContent(window.__BBH_CMS__);
    bindScroll();
    bindGlobalEvents();
    window.LHCart.bindEvents();
    await Promise.all([
      window.LHProducts.loadProducts(),
      window.LHCart.loadWilayas(),
      loadPublicSettings(),
      loadPublicContent(),
      loadSession(),
    ]);
    await window.LHCart.loadCart();

    const params = new URLSearchParams(location.search);
    const queryPid = extractValidProductId(params.get('produit') || '');
    if (queryPid) {
      window.LHProducts.openProductModal(queryPid);
    } else if (location.hash.startsWith('#produit-')) {
      const hashPid = extractValidProductId(location.hash.slice(9));
      if (hashPid) window.LHProducts.openProductModal(hashPid);
    }
    if (params.get('checkout') === '1') {
      document.getElementById('cart').classList.add('open');
      history.replaceState(null, '', location.pathname + location.hash);
    }
  }

  return { init, closeAll };
})();

document.addEventListener('DOMContentLoaded', () => window.LHApp.init());
