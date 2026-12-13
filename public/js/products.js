window.LHProducts = (() => {
  const { esc, safeColor, applySwatches, safeImgUrl, fmt, fmtDate, api, showToast } = window.LH;
  const cats = ['Tout', 'Bain', 'Lit', 'Déco', 'Kids'];

  let products = [];
  let activeFilter = '';
  let searchQuery = '';

  const getProduct = (id) => products.find((p) => p.id === id);

  const FALLBACK_BY_ID = {
    p1:  'https://images.unsplash.com/photo-1759722667762-6ca081ea1844?w=700&q=80',
    p2:  'https://images.unsplash.com/photo-1576909023157-8cfea9e53818?w=700&q=80',
    p3:  'https://images.unsplash.com/photo-1583847268964-b28dc8f51f92?w=700&q=80',
    p4:  'https://images.unsplash.com/photo-1508882626481-75955d087f59?w=700&q=80',
    p5:  'https://images.unsplash.com/photo-1779209219001-c71bb71f6410?w=700&q=80',
    p6:  'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?w=700&q=80',
    p7:  'https://images.unsplash.com/photo-1566665797739-1674de7a421a?w=700&q=80',
    p8:  'https://images.unsplash.com/photo-1540518614846-7eded433c457?w=700&q=80',
    p9:  'https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?w=700&q=80',
    p10: 'https://images.unsplash.com/photo-1519710164239-da123dc03ef4?w=700&q=80',
  };
  const FALLBACK_BY_CAT = {
    Bain: 'https://images.unsplash.com/photo-1779209219001-c71bb71f6410?w=700&q=80',
    Lit:  'https://images.unsplash.com/photo-1578683010236-d716f9a3f461?w=700&q=80',
    Déco: 'https://images.unsplash.com/photo-1583847268964-b28dc8f51f92?w=700&q=80',
    Kids: 'https://images.unsplash.com/photo-1508882626481-75955d087f59?w=700&q=80',
  };

  function mainImgSrc(p) {
    if (Array.isArray(p.images) && p.images.length) return p.images[0];
    if (p.img) return p.img;
    return FALLBACK_BY_ID[p.id] || FALLBACK_BY_CAT[p.category || p.cat] || 'https://images.unsplash.com/photo-1616594039964-ae9021a400a0?w=700&q=80';
  }

  const toInt = (v, fallback = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
  };

  function stockBadgeHtml(p) {
    const st = toInt(p.stock);
    if (st <= 0)  return '<span class="prod-badge out">Épuisé</span>';
    if (p.isNew)  return '<span class="prod-badge">Nouveau</span>';
    return '';
  }

  function stockInfoHtml(p) {
    const st = toInt(p.stock);
    if (st <= 0)  return '<span class="prod-stock-out">Épuisé</span>';
    if (st <= 5)  return `<span class="prod-stock-low">Plus que ${st}</span>`;
    return '';
  }

  function swatchesHtml(p) {
    if (!p.colors || !p.colors.length) return '';
    return '<div class="prod-swatch-row">' +
      p.colors.slice(0, 5).map(c =>
        `<span class="prod-swatch" data-swatch="${safeColor(c)}" title="${esc(c)}"></span>`
      ).join('') +
      '</div>';
  }

  /* ── Filter chips ── */
  function renderChips() {
    const el = document.getElementById('chips');
    if (!el) return;
    el.innerHTML = cats.map(c => {
      const isOn = activeFilter === 'new' ? false : (activeFilter || 'Tout') === c;
      return `<button class="filter-btn${isOn ? ' on' : ''}" data-c="${esc(c)}">${esc(c)}</button>`;
    }).join('') +
    (activeFilter === 'new' ? '<button class="filter-btn on" data-c="new">Nouveautés</button>' : '');
  }

  /* ── Product grid ── */
  function renderGrid() {
    const gridEl = document.getElementById('grid');
    if (!gridEl) return;

    const filtered = products.filter(p => {
      const catOk = activeFilter === 'new'
        ? p.isNew
        : !activeFilter || p.cat === activeFilter || p.category === activeFilter;
      const qOk = !searchQuery ||
        p.name.toLowerCase().includes(searchQuery) ||
        (p.description || '').toLowerCase().includes(searchQuery);
      return catOk && qOk;
    });

    if (!filtered.length) {
      gridEl.innerHTML = '<p class="empty-state">Aucun produit trouvé.</p>';
      renderChips();
      return;
    }

    gridEl.innerHTML = filtered.map(p => {
      const imgSrc = safeImgUrl(mainImgSrc(p));
      const imgHtml = imgSrc
        ? `<img src="${esc(imgSrc)}" alt="${esc(p.name)}" loading="lazy">`
        : `<div class="img-placeholder-bg"></div>`;

      return `
        <button class="prod-card" data-i="${esc(p.id)}" aria-label="${esc(p.name)}">
          <div class="prod-thumb">
            ${stockBadgeHtml(p)}
            ${imgHtml}
            ${swatchesHtml(p)}
            <div class="prod-quick">Voir le produit</div>
          </div>
          <div class="prod-info">
            <div class="prod-cat">${esc(p.category || p.cat || '')}</div>
            <div class="prod-name">${esc(p.name)}</div>
            <div class="prod-price">${fmt(p.price)}${stockInfoHtml(p)}</div>
          </div>
        </button>`;
    }).join('');

    applySwatches(gridEl);
    renderChips();
  }

  /* ── Load from API ── */
  async function loadProducts() {
    const gridEl = document.getElementById('grid');
    if (gridEl && !products.length) {
      gridEl.innerHTML = '<p class="empty-state">Chargement de la collection…</p>';
    }
    try {
      const data = await api('/api/products');
      products = data.products || [];
      renderGrid();
    } catch (err) {
      if (gridEl) gridEl.innerHTML = `<p class="empty-state">${esc(err.message)}</p>`;
    }
  }

  /* ── Product Detail Modal ── */
  async function openProductModal(id) {
    let p = getProduct(id);
    try {
      const fresh = await api(`/api/products/${encodeURIComponent(id)}`);
      if (fresh.product) {
        p = fresh.product;
        const idx = products.findIndex(x => x.id === id);
        if (idx >= 0) products[idx] = p;
      }
    } catch { /* fall back to cached */ }

    if (!p) { showToast('Ce produit est introuvable ou indisponible.', 'err'); return; }

    let selectedColorIdx = 0;
    let selectedImgIdx = 0;
    let qty = 1;
    const el = document.getElementById('pdc');
    history.replaceState(null, '', '#produit-' + encodeURIComponent(p.id));
    document.title = p.name + ' · BBH Linge de Maison';

    const draw = () => {
      const stockNum = toInt(p.stock);
      const out = stockNum <= 0;
      const images = Array.isArray(p.images) ? p.images.map(safeImgUrl).filter(Boolean) : [];
      const activeImg = safeImgUrl(images[selectedImgIdx] || mainImgSrc(p));

      const mainImgHtml = activeImg
        ? `<img src="${esc(activeImg)}" alt="${esc(p.name)}">`
        : `<div class="img-placeholder-lg"></div>`;

      const thumbsHtml = images.length > 1
        ? `<div class="pd-thumbs-row">${images.map((src, idx) =>
            `<img src="${esc(src)}" class="pd-thumb${idx === selectedImgIdx ? ' on' : ''}"
              data-img="${idx}" alt="Vue ${idx + 1}">`
          ).join('')}</div>`
        : '';

      const colorsHtml = (p.colors || []).map((x, k) =>
        `<button type="button" class="color-sw-btn${k === selectedColorIdx ? ' on' : ''}"
          data-k="${k}" data-swatch="${safeColor(x)}" aria-label="Couleur ${k + 1}"></button>`
      ).join('');

      el.innerHTML = `
        <div class="pd-img-col">
          ${p.isNew ? '<span class="prod-badge pd-badge-abs">Nouveau</span>' : ''}
          ${mainImgHtml}
          ${thumbsHtml}
        </div>
        <div class="pd-info-col">
          <button class="modal-close" data-close aria-label="Fermer">×</button>
          <div class="pd-cat">${esc(p.category || p.cat || '')}</div>
          <h2 class="pd-name">${esc(p.name)}</h2>
          <div class="pd-price">${fmt(p.price)}${stockInfoHtml(p)}</div>
          ${p.description ? `<p class="pd-desc">${esc(p.description)}</p>` : ''}

          ${colorsHtml ? `<div class="pd-label">Couleur</div><div class="color-sw">${colorsHtml}</div>` : ''}

          ${out
            ? '<div class="notice-box err"><b>Produit épuisé</b> — actuellement indisponible à la commande.</div>'
            : `<div class="pd-label">Quantité</div>
               <div class="qty-ctrl mb-20">
                 <button type="button" data-d="-1" aria-label="Diminuer">−</button>
                 <span>${toInt(qty, 1)}</span>
                 <button type="button" data-d="1" aria-label="Augmenter">+</button>
               </div>
               <div class="pd-actions">
                 <button type="button" class="btn-add" id="ad">Ajouter au panier</button>
                 <button type="button" class="btn-secondary-sm" id="by">Acheter →</button>
               </div>`
          }

          <button type="button" class="btn-secondary-sm btn-full-mt8" id="sh">Copier le lien du produit</button>

          <div class="pd-info-line">
            Livraison nationale · 58 wilayas. Échange sous 7 jours.<br>
            <span class="pd-meta-note">
              Stock : ${out ? '0 (indisponible)' : stockNum + ' disponible(s)'}
              · Ajouté le ${fmtDate(p.created_at)}
              · Mis à jour le ${fmtDate(p.updated_at)}
            </span>
          </div>
        </div>`;

      applySwatches(el);

      /* Bind thumbs */
      el.querySelectorAll('[data-img]').forEach(b => {
        b.onclick = () => { selectedImgIdx = +b.dataset.img; draw(); };
      });
      /* Bind colors */
      el.querySelectorAll('[data-k]').forEach(b => {
        b.onclick = () => { selectedColorIdx = +b.dataset.k; draw(); };
      });
      /* Bind qty */
      el.querySelectorAll('[data-d]').forEach(b => {
        b.onclick = () => { qty = Math.min(p.stock, Math.max(1, qty + +b.dataset.d)); draw(); };
      });

      if (!out) {
        const addBtn = document.getElementById('ad');
        const buyBtn = document.getElementById('by');
        addBtn.onclick = async () => {
          addBtn.disabled = true;
          try {
            await window.LHCart.add(p.id, selectedColorIdx, qty);
            window.LHApp.closeAll();
            showToast('Produit ajouté au panier.', 'ok');
          } catch (err) {
            showToast(err.message, 'err');
            addBtn.disabled = false;
          }
        };
        buyBtn.onclick = async () => {
          buyBtn.disabled = true;
          try {
            await window.LHCart.add(p.id, selectedColorIdx, qty);
            window.LHApp.closeAll();
            document.getElementById('cart').classList.add('open');
          } catch (err) {
            showToast(err.message, 'err');
            buyBtn.disabled = false;
          }
        };
      }

      document.getElementById('sh').onclick = () => {
        const link = location.href.split('#')[0] + '#produit-' + encodeURIComponent(p.id);
        navigator.clipboard?.writeText(link).catch?.(() => {});
        document.getElementById('sh').textContent = 'Lien copié ✓';
      };
    };

    draw();
    document.getElementById('pd').classList.add('open');
  }

  function setFilter(val) {
    activeFilter = val === 'Tout' ? '' : val;
    renderGrid();
  }

  function setSearch(val) {
    searchQuery = String(val || '').toLowerCase().trim();
    renderGrid();
  }

  return { loadProducts, renderGrid, openProductModal, setFilter, setSearch, getImgSrc: mainImgSrc, getAll: () => products };
})();
