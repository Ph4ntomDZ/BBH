(() => {
  const { esc, safeColor, applySwatches, safeImgUrl, fmt, fmtDate, fmtDateTime, api, setCsrfToken, showToast, confirmDialog } = window.LH;
  const toInt = (v, fallback = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
  };
  const ORDER_STATUSES = ['Nouvelle', 'Confirmée', 'Expédiée', 'Livrée', 'Annulée'];
  const CATEGORIES = ['Bain', 'Lit', 'Déco', 'Kids'];

  const FALLBACK_BY_ID = {
    p1:  'https://images.unsplash.com/photo-1759722667762-6ca081ea1844?w=300&q=75',
    p2:  'https://images.unsplash.com/photo-1576909023157-8cfea9e53818?w=300&q=75',
    p3:  'https://images.unsplash.com/photo-1583847268964-b28dc8f51f92?w=300&q=75',
    p4:  'https://images.unsplash.com/photo-1508882626481-75955d087f59?w=300&q=75',
    p5:  'https://images.unsplash.com/photo-1779209219001-c71bb71f6410?w=300&q=75',
    p6:  'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?w=300&q=75',
    p7:  'https://images.unsplash.com/photo-1566665797739-1674de7a421a?w=300&q=75',
    p8:  'https://images.unsplash.com/photo-1540518614846-7eded433c457?w=300&q=75',
    p9:  'https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?w=300&q=75',
    p10: 'https://images.unsplash.com/photo-1519710164239-da123dc03ef4?w=300&q=75',
  };
  const FALLBACK_BY_CAT = {
    Bain: 'https://images.unsplash.com/photo-1779209219001-c71bb71f6410?w=300&q=75',
    Lit:  'https://images.unsplash.com/photo-1578683010236-d716f9a3f461?w=300&q=75',
    Déco: 'https://images.unsplash.com/photo-1583847268964-b28dc8f51f92?w=300&q=75',
    Kids: 'https://images.unsplash.com/photo-1508882626481-75955d087f59?w=300&q=75',
  };

  function getThumbUrl(p) {
    if (p.img) return safeImgUrl(p.img);
    if (Array.isArray(p.images) && p.images.length) return safeImgUrl(p.images[0]);
    return FALLBACK_BY_ID[p.id] || FALLBACK_BY_CAT[p.category] || 'https://images.unsplash.com/photo-1616594039964-ae9021a400a0?w=300&q=75';
  }

  const TAB_META = {
    dashboard:  { eyebrow: "Vue d’ensemble", title: 'Tableau de bord' },
    products:   { eyebrow: 'Catalogue', title: 'Articles & Stock' },
    orders:     { eyebrow: 'Suivi client', title: 'Commandes' },
    customers:  { eyebrow: 'Base clients', title: 'Clients' },
    newsletter: { eyebrow: 'Communication', title: 'Abonnés Newsletter' },
    content:    { eyebrow: 'CMS · Visuels', title: 'Gestion du contenu' },
    settings:   { eyebrow: 'Boutique & Livraison', title: 'Paramètres & Wilayas' },
  };

  let currentAdmin = null;
  let activeTab = 'dashboard';
  let prodSearch = '';
  let prodCat = '';
  let prodStock = '';
  let orderSearch = '';
  let orderStatus = '';
  let custSearch = '';
  let nlSearch = '';
  let wilayaSearch = '';
  let cmsSubTab = 'all';
  const cmsPending = new Map();

  function openModal(html) {
    const body = document.getElementById('admModalBody');
    body.innerHTML = html;
    applySwatches(body);
    document.getElementById('admModal').classList.add('open');
  }

  function closeModal() {
    document.getElementById('admModal').classList.remove('open');
  }

  function renderHeader(admin) {
    const el = document.getElementById('admHeaderActions');
    if (!admin) {
      el.innerHTML = '<a class="auth-pill" href="/">Voir la boutique</a>';
      return;
    }
    el.innerHTML = `
      <a class="auth-pill" href="/">Voir la boutique</a>
      <button type="button" class="auth-pill primary" id="admLogoutBtn">Déconnexion</button>
    `;
    document.getElementById('admLogoutBtn').onclick = async () => {
      try {
        await api('/api/admin/logout', { method: 'POST' });
        setCsrfToken(null);
        currentAdmin = null;
        showLoginView();
      } catch (err) {
        showToast(err?.message || 'Erreur lors de la déconnexion.', 'err');
      }
    };
  }

  function showLoginView() {
    renderHeader(null);
    const lv = document.getElementById('admLoginView');
    const av = document.getElementById('admAppView');
    lv.classList.remove('is-hidden');
    lv.style.display = 'flex';
    av.classList.add('is-hidden');
    av.style.display = 'none';
  }

  function showAppView(admin) {
    currentAdmin = admin;
    renderHeader(admin);
    document.getElementById('admWho').textContent = `${admin.username} · ${admin.email}`;
    const lv = document.getElementById('admLoginView');
    const av = document.getElementById('admAppView');
    lv.classList.add('is-hidden');
    lv.style.display = 'none';
    av.classList.remove('is-hidden');
    av.style.display = 'grid';
    switchTab(activeTab);
  }

  function setPageAction(html = '') {
    const el = document.getElementById('admPageAction');
    if (el) el.innerHTML = html;
  }

  function switchTab(tab) {
    activeTab = tab;
    const meta = TAB_META[tab] || TAB_META.dashboard;
    document.getElementById('admPageEyebrow').textContent = meta.eyebrow;
    document.getElementById('admPageTitle').textContent = meta.title;
    setPageAction('');

    document.querySelectorAll('#admTabs [data-tab]').forEach((b) => {
      b.classList.toggle('on', b.dataset.tab === tab);
    });
    ['dashboard', 'products', 'orders', 'customers', 'newsletter', 'content', 'settings'].forEach((t) => {
      const s = document.getElementById(`sec-${t}`);
      if (s) {
        s.classList.toggle('is-hidden', t !== tab);
        s.style.display = t === tab ? 'block' : 'none';
      }
    });
    loadTab(tab);
  }

  async function loadTab(tab) {
    if (tab === 'dashboard') await loadDashboard();
    else if (tab === 'products') await loadProducts();
    else if (tab === 'orders') await loadOrders();
    else if (tab === 'customers') await loadCustomers();
    else if (tab === 'newsletter') await loadNewsletter();
    else if (tab === 'content') await loadContentManager();
    else if (tab === 'settings') await loadSettings();
  }

  /* ---------------- DASHBOARD (UNCLUTTERED LUXURY OVERVIEW) ---------------- */
  async function loadDashboard() {
    const sec = document.getElementById('sec-dashboard');
    sec.innerHTML = '<div class="adm-card">Chargement des données…</div>';
    setPageAction('<button type="button" class="auth-pill primary" id="dashNewProd">+ Nouvel article</button>');
    document.getElementById('dashNewProd').onclick = async () => {
      switchTab('products');
      setTimeout(() => openProductEditor(null), 150);
    };

    try {
      const [dashData, prodData] = await Promise.all([
        api('/api/admin/dashboard'),
        api('/api/admin/products'),
      ]);
      const s = dashData.stats;
      const allProducts = prodData.products || [];

      sec.innerHTML = `
        <!-- 4 focused KPI cards -->
        <div class="kpi-grid">
          <div class="kpi">
            <small>Chiffre d’affaires</small>
            <strong>${fmt(s.total_sales)}</strong>
            <div class="kpi-meta">Dont livrées : <b>${fmt(s.delivered_sales)}</b></div>
          </div>
          <div class="kpi">
            <small>Commandes</small>
            <strong>${toInt(s.total_orders)}</strong>
            <div class="kpi-meta"><b>${toInt(s.new_orders)}</b> nouvelle(s) à traiter</div>
          </div>
          <div class="kpi">
            <small>Articles en boutique</small>
            <strong>${toInt(s.active_products)} / ${toInt(s.total_products)}</strong>
            <div class="kpi-meta">${
              toInt(s.low_stock_products) > 0
                ? `<b class="txt-danger">${toInt(s.low_stock_products)} alerte(s) stock</b>`
                : 'Stock global sain'
            }</div>
          </div>
          <div class="kpi">
            <small>Clients inscrits</small>
            <strong>${toInt(s.total_customers)}</strong>
            <div class="kpi-meta"><button type="button" class="text-link adm-kpi-nl-btn" data-jump-tab="newsletter"><b>${toInt(s.total_subscribers)}</b> abonné(s) newsletter →</button></div>
          </div>
        </div>

        <!-- Compact 5-status bar (clickable filters) -->
        <div class="adm-status-strip">
          ${[
            ['Nouvelle', s.new_orders],
            ['Confirmée', s.confirmed_orders],
            ['Expédiée', s.shipped_orders],
            ['Livrée', s.delivered_orders],
            ['Annulée', s.cancelled_orders],
          ]
            .map(
              ([st, count]) => `
            <button type="button" class="adm-status-tile" data-jump-status="${esc(st)}">
              <small>${esc(st)}</small>
              <strong>${toInt(count)}</strong>
            </button>`
            )
            .join('')}
        </div>

        <div class="adm-dash-grid">
          <!-- Recent orders -->
          <div class="adm-card">
            <div class="adm-card-head">
              <h2>Dernières commandes</h2>
              <button type="button" class="auth-pill" data-jump-tab="orders">Toutes →</button>
            </div>
            ${
              dashData.recent_orders.length
                ? `<div class="adm-table-wrap"><table class="adm-table">
                    <thead><tr><th>Commande</th><th>Client</th><th>Total</th><th>Statut</th></tr></thead>
                    <tbody>${dashData.recent_orders
                      .slice(0, 6)
                      .map(
                        (o) => `<tr class="adm-table-row-click" data-dash-order="${toInt(o.id)}">
                          <td><b>${esc(o.order_number)}</b><br><small class="txt-muted">${fmtDate(o.created_at)}</small></td>
                          <td>${esc(o.customer_name)}<br><small class="txt-muted">${esc(o.wilaya)}</small></td>
                          <td><b>${fmt(o.total)}</b></td>
                          <td><span class="status-badge st-${esc(o.status)}">${esc(o.status)}</span></td>
                        </tr>`
                      )
                      .join('')}</tbody>
                  </table></div>`
                : '<p class="txt-muted fs-14">Aucune commande enregistrée pour le moment.</p>'
            }
          </div>

          <!-- Low stock + live catalog preview -->
          <div class="adm-card">
            <div class="adm-card-head">
              <h2>${dashData.low_stock_items.length ? 'Alertes de stock (≤ 5)' : 'Catalogue actif'}</h2>
              <button type="button" class="auth-pill" data-jump-tab="products">Gérer (${allProducts.length}) →</button>
            </div>
            ${
              dashData.low_stock_items.length
                ? `<div class="adm-table-wrap"><table class="adm-table">
                    <thead><tr><th>Article</th><th>Stock</th><th></th></tr></thead>
                    <tbody>${dashData.low_stock_items
                      .map((p) => {
                        const full = allProducts.find((x) => x.id === p.id) || p;
                        const st = toInt(p.stock);
                        return `<tr>
                          <td class="adm-item-cell">
                            <img class="thumb-sm adm-thumb-xs" src="${esc(getThumbUrl(full))}" alt="">
                            <div><b>${esc(p.name)}</b><br><small class="txt-muted">${esc(p.category)} · ${fmt(p.price)}</small></div>
                          </td>
                          <td><b class="${st <= 0 ? 'txt-danger' : 'txt-gold2'}">${st}</b></td>
                          <td><button type="button" class="auth-pill" data-dash-edit="${esc(p.id)}">Éditer</button></td>
                        </tr>`;
                      })
                      .join('')}</tbody>
                  </table></div>`
                : `<div class="adm-table-wrap"><table class="adm-table">
                    <tbody>${allProducts
                      .slice(0, 5)
                      .map(
                        (p) => `<tr>
                          <td class="adm-item-cell">
                            <img class="thumb-sm adm-thumb-xs" src="${esc(getThumbUrl(p))}" alt="">
                            <div><b>${esc(p.name)}</b><br><small class="txt-muted">${esc(p.category)}</small></div>
                          </td>
                          <td><b>${fmt(p.price)}</b></td>
                          <td>${toInt(p.stock)} u.</td>
                        </tr>`
                      )
                      .join('')}</tbody>
                  </table></div>`
            }
          </div>
        </div>
      `;

      sec.querySelectorAll('[data-jump-tab]').forEach((b) => {
        b.onclick = () => switchTab(b.dataset.jumpTab);
      });
      sec.querySelectorAll('[data-jump-status]').forEach((b) => {
        b.onclick = () => {
          orderStatus = b.dataset.jumpStatus;
          switchTab('orders');
        };
      });
      sec.querySelectorAll('[data-dash-order]').forEach((tr) => {
        tr.onclick = () => openOrderModal(Number(tr.dataset.dashOrder));
      });
      sec.querySelectorAll('[data-dash-edit]').forEach((b) => {
        b.onclick = () => {
          const prod = allProducts.find((x) => x.id === b.dataset.dashEdit);
          if (prod) openProductEditor(prod);
        };
      });
    } catch (err) {
      sec.innerHTML = `<div class="notice-box err">${esc(err.message)}</div>`;
    }
  }

  /* ---------------- PRODUCTS ---------------- */
  async function loadProducts() {
    const sec = document.getElementById('sec-products');
    setPageAction('<button type="button" class="auth-pill primary" id="addProdBtn">+ Ajouter un article</button>');

    const qs = new URLSearchParams();
    if (prodSearch) qs.set('search', prodSearch);
    if (prodCat) qs.set('category', prodCat);
    if (prodStock) qs.set('stock', prodStock);

    try {
      const data = await api('/api/admin/products?' + qs.toString());
      const list = data.products || [];
      sec.innerHTML = `
        <div class="adm-card">
          <div class="adm-toolbar">
            <input id="pSearch" class="flex-1-min200" placeholder="Rechercher un article…" value="${esc(prodSearch)}">
            <select id="pCat">
              <option value="">Toutes catégories</option>
              ${CATEGORIES.map((c) => `<option ${prodCat === c ? 'selected' : ''}>${c}</option>`).join('')}
            </select>
            <select id="pStock">
              <option value="">Tous stocks</option>
              <option value="low" ${prodStock === 'low' ? 'selected' : ''}>Stock faible (1–5)</option>
              <option value="out" ${prodStock === 'out' ? 'selected' : ''}>Épuisés (0)</option>
              <option value="inactive" ${prodStock === 'inactive' ? 'selected' : ''}>Masqués / inactifs</option>
            </select>
          </div>

          <div class="adm-table-wrap">
            <table class="adm-table">
              <thead>
                <tr>
                  <th>Photo</th><th>Article</th><th>Catégorie</th><th>Prix</th><th>Stock</th><th>Couleurs</th><th>État</th><th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${
                  list
                    .map(
                      (p) => `
                  <tr>
                    <td><img class="thumb-sm" src="${esc(getThumbUrl(p))}" alt="${esc(p.name)}"></td>
                    <td>
                      <b>${esc(p.name)}</b>
                      ${p.is_new ? '<span class="status-badge st-Nouvelle ml-6">Nouveau</span>' : ''}
                      <br><small class="txt-muted">ID : ${esc(p.id)}${p.img ? '' : ' · Photo éditoriale'}</small>
                    </td>
                    <td>${esc(p.category)}</td>
                    <td><b>${fmt(p.price)}</b></td>
                    <td><b class="${toInt(p.stock) <= 0 ? 'txt-danger' : toInt(p.stock) <= 5 ? 'txt-gold2' : ''}">${toInt(p.stock)}</b></td>
                    <td>${(p.colors || []).map((c) => `<span class="swatch-sm" data-swatch="${safeColor(c)}" title="${esc(c)}"></span>`).join('')}</td>
                    <td>${p.is_active ? '<span class="status-badge st-Confirmée">Actif</span>' : '<span class="status-badge st-Annulée">Masqué</span>'}</td>
                    <td class="nowrap">
                      <button type="button" class="auth-pill" data-edit-prod="${esc(p.id)}">Modifier</button>
                      <button type="button" class="auth-pill txt-danger" data-del-prod="${esc(p.id)}">Supprimer</button>
                    </td>
                  </tr>`
                    )
                    .join('') || '<tr><td colspan="8" class="txt-center txt-muted">Aucun article trouvé.</td></tr>'
                }
              </tbody>
            </table>
          </div>
        </div>
      `;
      applySwatches(sec);

      document.getElementById('pSearch').onchange = (e) => {
        prodSearch = e.target.value.trim();
        loadProducts();
      };
      document.getElementById('pCat').onchange = (e) => {
        prodCat = e.target.value;
        loadProducts();
      };
      document.getElementById('pStock').onchange = (e) => {
        prodStock = e.target.value;
        loadProducts();
      };
      document.getElementById('addProdBtn').onclick = () => openProductEditor(null);

      sec.querySelectorAll('[data-edit-prod]').forEach((b) => {
        b.onclick = () => {
          const p = list.find((x) => x.id === b.dataset.editProd);
          if (p) openProductEditor(p);
        };
      });
      sec.querySelectorAll('[data-del-prod]').forEach((b) => {
        b.onclick = async () => {
          const p = list.find((x) => x.id === b.dataset.delProd);
          const ok = await confirmDialog(`Supprimer définitivement « ${p?.name || b.dataset.delProd} » ?`, 'Supprimer');
          if (!ok) return;
          try {
            await api(`/api/admin/products/${encodeURIComponent(b.dataset.delProd)}`, { method: 'DELETE' });
            showToast('Article supprimé.', 'ok');
            loadProducts();
          } catch (err) {
            showToast(err.message, 'err');
          }
        };
      });
    } catch (err) {
      sec.innerHTML = `<div class="notice-box err">${esc(err.message)}</div>`;
    }
  }

  function openProductEditor(existing) {
    const isEdit = Boolean(existing);
    let colors = existing ? [...(existing.colors || [])] : ['#d9cdb6'];
    let images = existing ? [...(existing.images || [])] : [];

    openModal(`
      <button class="x" id="closeAdmModal" aria-label="Fermer">×</button>
      <span class="eyebrow eyebrow-block-sm">Catalogue</span>
      <h3 class="adm-modal-title">${isEdit ? 'Modifier l’article' : 'Nouvel article'}</h3>
      <div id="prodFormErr" class="notice-box err is-hidden"></div>
      <form class="adm-form" id="prodForm">
        <div class="adm-form-grid">
          <div class="full">
            <label for="pfName">Nom de l’article</label>
            <input id="pfName" required value="${esc(existing?.name || '')}">
          </div>
          <div>
            <label for="pfCat">Catégorie</label>
            <select id="pfCat">
              ${CATEGORIES.map((c) => `<option ${existing?.category === c ? 'selected' : ''}>${c}</option>`).join('')}
            </select>
          </div>
          <div>
            <label for="pfPrice">Prix (DA)</label>
            <input id="pfPrice" type="number" min="0" step="1" required value="${existing ? toInt(existing.price, 1000) : 1000}">
          </div>
          <div>
            <label for="pfStock">Stock disponible</label>
            <input id="pfStock" type="number" min="0" step="1" required value="${existing ? toInt(existing.stock, 0) : 10}">
          </div>
          <div class="adm-checks-row">
            <label class="adm-check-lbl">
              <input type="checkbox" id="pfNew" ${existing?.is_new ? 'checked' : ''}> Nouveauté
            </label>
            <label class="adm-check-lbl">
              <input type="checkbox" id="pfActive" ${!existing || existing.is_active ? 'checked' : ''}> Visible en boutique
            </label>
          </div>
          <div class="full">
            <label for="pfDesc">Description</label>
            <textarea id="pfDesc" rows="3">${esc(existing?.description || '')}</textarea>
          </div>
          <div class="full">
            <label>Couleurs disponibles</label>
            <div id="pfColors"></div>
            <div class="adm-color-picker-row">
              <input type="color" id="pfColorPick" value="#c9a96e" class="adm-color-input">
              <button type="button" class="auth-pill" id="pfAddColor">+ Ajouter couleur</button>
            </div>
          </div>
          <div class="full">
            <label>Photos personnalisées (JPEG, PNG, WebP · max 5 Mo)</label>
            <input type="file" id="pfFile" accept="image/jpeg,image/png,image/webp" multiple>
            <div id="pfUploadStatus" class="fs-12 txt-muted mt-4"></div>
            <div class="img-list" id="pfImages"></div>
          </div>
        </div>
        <button type="submit" class="go mt-20" id="pfSaveBtn">${isEdit ? 'Enregistrer les modifications' : 'Créer l’article'}</button>
      </form>
    `);

    const renderColors = () => {
      const pfColorsEl = document.getElementById('pfColors');
      pfColorsEl.innerHTML = colors
        .map(
          (c, i) => `
          <span class="color-chip">
            <span class="swatch-sm" data-swatch="${safeColor(c)}"></span>
            ${esc(c)}
            <button type="button" data-rm-c="${i}" class="adm-rm-color-btn" aria-label="Retirer">×</button>
          </span>`
        )
        .join('');
      applySwatches(pfColorsEl);
      document.querySelectorAll('[data-rm-c]').forEach((b) => {
        b.onclick = () => {
          colors.splice(+b.dataset.rmC, 1);
          renderColors();
        };
      });
    };

    const renderImages = () => {
      document.getElementById('pfImages').innerHTML =
        images
          .map(
            (url, i) => `
          <div class="img-chip">
            <img src="${esc(safeImgUrl(url))}" alt="">
            <div class="adm-img-chip-actions">
              ${i > 0 ? `<button type="button" data-main-img="${i}">Principale</button>` : '<small class="txt-ok">Principale</small>'}
              <button type="button" data-rm-img="${i}" class="txt-danger">×</button>
            </div>
          </div>`
          )
          .join('') || '<p class="fs-12 txt-muted">Aucune photo personnalisée (la photo éditoriale par défaut reste affichée).</p>';

      document.querySelectorAll('[data-main-img]').forEach((b) => {
        b.onclick = () => {
          const idx = +b.dataset.mainImg;
          const [picked] = images.splice(idx, 1);
          images.unshift(picked);
          renderImages();
        };
      });
      document.querySelectorAll('[data-rm-img]').forEach((b) => {
        b.onclick = () => {
          images.splice(+b.dataset.rmImg, 1);
          renderImages();
        };
      });
    };

    renderColors();
    renderImages();

    document.getElementById('closeAdmModal').onclick = closeModal;
    document.getElementById('pfAddColor').onclick = () => {
      const hex = document.getElementById('pfColorPick').value;
      if (!colors.includes(hex)) colors.push(hex);
      renderColors();
    };

    document.getElementById('pfFile').onchange = async (e) => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      const statusEl = document.getElementById('pfUploadStatus');
      statusEl.textContent = 'Envoi en cours…';
      try {
        for (const file of files) {
          if (images.length >= 6) {
            showToast('Maximum 6 images par article.', 'err');
            break;
          }
          const fd = new FormData();
          fd.append('image', file);
          const res = await api('/api/admin/uploads', { method: 'POST', body: fd });
          images.push(res.url);
        }
        statusEl.textContent = 'Photo(s) ajoutée(s). Enregistrez pour appliquer.';
        renderImages();
      } catch (err) {
        statusEl.textContent = '';
        showToast(err.message, 'err');
      } finally {
        e.target.value = '';
      }
    };

    document.getElementById('prodForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('prodFormErr');
      errEl.classList.add('is-hidden');
      errEl.style.display = 'none';
      const btn = document.getElementById('pfSaveBtn');
      btn.disabled = true;

      const payload = {
        name: document.getElementById('pfName').value.trim(),
        description: document.getElementById('pfDesc').value.trim(),
        category: document.getElementById('pfCat').value,
        price: Number(document.getElementById('pfPrice').value),
        stock: Number(document.getElementById('pfStock').value),
        is_new: document.getElementById('pfNew').checked,
        is_active: document.getElementById('pfActive').checked,
        colors,
        images,
      };

      try {
        if (isEdit) {
          await api(`/api/admin/products/${encodeURIComponent(existing.id)}`, { method: 'PUT', body: payload });
          showToast('Article mis à jour.', 'ok');
        } else {
          await api('/api/admin/products', { method: 'POST', body: payload });
          showToast('Article créé.', 'ok');
        }
        closeModal();
        loadTab(activeTab);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('is-hidden');
        errEl.style.display = 'block';
        btn.disabled = false;
      }
    });
  }

  /* ---------------- ORDERS ---------------- */
  async function updateOrderStatusAction(orderId, nextStatus, onSuccess) {
    try {
      await api(`/api/admin/orders/${orderId}/status`, {
        method: 'PUT',
        body: { status: nextStatus },
      });
      showToast(`Statut mis à jour : ${nextStatus}`, 'ok');
      if (onSuccess) onSuccess();
    } catch (err) {
      showToast(err.message, 'err');
      if (onSuccess) onSuccess();
    }
  }

  async function cancelOrderAction(orderId, orderNumber, onSuccess) {
    const ok = await confirmDialog(
      `Voulez-vous vraiment annuler la commande ${orderNumber} ? L’historique et les données de suivi seront conservés, et le stock éventuellement déduit sera automatiquement restauré.`,
      'Annuler la commande',
      { title: 'Annulation de commande', cancelLabel: 'Retour', danger: true }
    );
    if (!ok) return;
    try {
      await api(`/api/admin/orders/${orderId}/status`, {
        method: 'PUT',
        body: { status: 'Annulée' },
      });
      showToast(`Commande ${orderNumber} annulée et stock restauré.`, 'ok');
      if (onSuccess) onSuccess();
    } catch (err) {
      showToast(err.message, 'err');
    }
  }

  async function deleteOrderAction(orderId, orderNumber, status, onSuccess) {
    const msg =
      status === 'Annulée'
        ? `Supprimer définitivement la commande annulée ${orderNumber} ? Cette action est irréversible.`
        : `La commande ${orderNumber} a le statut « ${status} ». La suppression définitive n’est autorisée que pour les commandes annulées afin de préserver l’historique des ventes. Continuer quand même ?`;
    const ok = await confirmDialog(msg, 'Supprimer la commande', {
      title: 'Suppression de commande',
      cancelLabel: 'Annuler',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/admin/orders/${orderId}`, { method: 'DELETE' });
      showToast(`Commande ${orderNumber} supprimée.`, 'ok');
      if (onSuccess) onSuccess();
    } catch (err) {
      showToast(err.message, 'err');
    }
  }

  async function deleteCustomerAction(custId, fullName, orderCount, onSuccess) {
    const msg =
      orderCount > 0
        ? `Ce client (« ${fullName} ») possède ${orderCount} commande(s) enregistrée(s). Tenter la suppression ?`
        : `Supprimer définitivement le client « ${fullName} » ainsi que ses adresses et son panier ? Cette action est irréversible.`;
    const ok = await confirmDialog(msg, 'Supprimer le client', {
      title: 'Suppression de client',
      cancelLabel: 'Annuler',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/admin/customers/${custId}`, { method: 'DELETE' });
      showToast(`Client « ${fullName} » supprimé.`, 'ok');
      if (onSuccess) onSuccess();
    } catch (err) {
      showToast(err.message, 'err');
    }
  }

  async function loadOrders() {
    const sec = document.getElementById('sec-orders');
    const qs = new URLSearchParams();
    if (orderSearch) qs.set('search', orderSearch);
    if (orderStatus) qs.set('status', orderStatus);

    try {
      const data = await api('/api/admin/orders?' + qs.toString());
      const orders = data.orders || [];
      sec.innerHTML = `
        <div class="adm-card">
          <div class="adm-toolbar">
            <input id="oSearch" class="flex-1-min200" placeholder="N°, client, téléphone, wilaya…" value="${esc(orderSearch)}">
            <select id="oStatus">
              <option value="">Tous les statuts</option>
              ${ORDER_STATUSES.map((s) => `<option ${orderStatus === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
          <p class="fs-12 txt-muted mb-14">
            Politique de stock &amp; d’historique : utilisez <b>« Annuler la commande »</b> pour conserver l’historique et restaurer le stock automatiquement. Seules les commandes annulées peuvent être supprimées définitivement.
          </p>
          <div class="adm-table-wrap">
            <table class="adm-table">
              <thead>
                <tr><th>N°</th><th>Date</th><th>Client</th><th>Wilaya</th><th>Articles</th><th>Total</th><th>Statut</th><th>Actions</th></tr>
              </thead>
              <tbody>
                ${
                  orders
                    .map(
                      (o) => {
                        const oid = toInt(o.id);
                        return `
                  <tr>
                    <td><b>${esc(o.order_number)}</b></td>
                    <td>${fmtDateTime(o.created_at)}</td>
                    <td>${esc(o.customer_name)}<br><small class="txt-muted">${esc(o.customer_phone)}</small></td>
                    <td>${esc(o.wilaya)}</td>
                    <td>${(o.items || []).map((i) => `${esc(i.product_name)} ×${toInt(i.quantity, 1)}`).join('<br>')}</td>
                    <td><b>${fmt(o.total)}</b></td>
                    <td>
                      <select class="adm-select-sm" data-ost="${oid}">
                        ${ORDER_STATUSES.map((s) => `<option ${o.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
                      </select>
                    </td>
                    <td>
                      <div class="adm-row-actions">
                        <button type="button" class="auth-pill" data-odet="${oid}">Détails</button>
                        ${
                          o.status !== 'Annulée'
                            ? `<button type="button" class="auth-pill warn" data-ocancel="${oid}" data-onum="${esc(o.order_number)}">Annuler la commande</button>`
                            : ''
                        }
                        <button type="button" class="auth-pill danger" data-odel="${oid}" data-onum="${esc(o.order_number)}" data-ostatus="${esc(o.status)}">Supprimer</button>
                      </div>
                    </td>
                  </tr>`;
                      }
                    )
                    .join('') || '<tr><td colspan="8" class="txt-center txt-muted">Aucune commande.</td></tr>'
                }
              </tbody>
            </table>
          </div>
        </div>
      `;

      document.getElementById('oSearch').onchange = (e) => {
        orderSearch = e.target.value.trim();
        loadOrders();
      };
      document.getElementById('oStatus').onchange = (e) => {
        orderStatus = e.target.value;
        loadOrders();
      };

      sec.querySelectorAll('[data-ost]').forEach((sel) => {
        sel.onchange = () => updateOrderStatusAction(Number(sel.dataset.ost), sel.value, loadOrders);
      });

      sec.querySelectorAll('[data-odet]').forEach((btn) => {
        btn.onclick = () => openOrderModal(Number(btn.dataset.odet));
      });

      sec.querySelectorAll('[data-ocancel]').forEach((btn) => {
        btn.onclick = () => cancelOrderAction(Number(btn.dataset.ocancel), btn.dataset.onum, loadOrders);
      });

      sec.querySelectorAll('[data-odel]').forEach((btn) => {
        btn.onclick = () => deleteOrderAction(Number(btn.dataset.odel), btn.dataset.onum, btn.dataset.ostatus, loadOrders);
      });
    } catch (err) {
      sec.innerHTML = `<div class="notice-box err">${esc(err.message)}</div>`;
    }
  }

  async function openOrderModal(orderId) {
    try {
      const data = await api(`/api/admin/orders/${orderId}`);
      const o = data.order;
      const refreshAfterModal = () => {
        if (activeTab === 'orders') loadOrders();
        else if (activeTab === 'dashboard') loadDashboard();
      };

      openModal(`
        <button class="x" id="closeAdmModal" aria-label="Fermer">×</button>
        <span class="eyebrow eyebrow-block-sm">Commande</span>
        <h3 class="adm-modal-title-tight">${esc(o.order_number)}</h3>
        <p class="mt-8 mb-16"><span class="status-badge st-${esc(o.status)}">${esc(o.status)}</span> · ${fmtDateTime(o.created_at)} · Stock déduit : <b>${o.stock_deducted ? 'Oui' : 'Non'}</b></p>
        <div class="adm-order-summary">
          <b>Client :</b> ${esc(o.customer_name)} · ${esc(o.customer_phone)} ${o.customer_email ? `(${esc(o.customer_email)})` : ''}<br>
          <b>Destination :</b> ${esc(o.wilaya)}${o.city ? ' — ' + esc(o.city) : ''}<br>
          <b>Adresse :</b> ${esc(o.delivery_address)}
          ${o.delivery_instructions ? `<br><i>Instructions : ${esc(o.delivery_instructions)}</i>` : ''}
        </div>
        ${(o.items || [])
          .map(
            (i) => `
          <div class="adm-line-row">
            <span>${esc(i.product_name)} × ${toInt(i.quantity, 1)} ${i.selected_color ? `<span class="swatch-sm" data-swatch="${safeColor(i.selected_color)}"></span>` : ''}<br><small class="txt-muted">${fmt(i.unit_price)} / u</small></span>
            <b>${fmt(i.line_total)}</b>
          </div>`
          )
          .join('')}
        <div class="adm-line-row"><span>Sous-total</span><span>${fmt(o.subtotal)}</span></div>
        <div class="adm-line-row"><span>Livraison</span><span>${fmt(o.delivery_fee)}</span></div>
        <div class="adm-line-row fs-16"><b>Total à encaisser</b><b>${fmt(o.total)}</b></div>

        <div class="adm-modal-actions">
          <div class="flex-center-gap8">
            <label for="admModalStatus" class="adm-order-status-lbl">Statut</label>
            <select id="admModalStatus" class="adm-select-sm">
              ${ORDER_STATUSES.map((s) => `<option ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
          <div class="flex-row-gap8">
            ${
              o.status !== 'Annulée'
                ? `<button type="button" class="auth-pill warn" id="admModalCancelOrder">Annuler la commande</button>`
                : ''
            }
            <button type="button" class="auth-pill danger" id="admModalDeleteOrder">Supprimer</button>
          </div>
        </div>
      `);
      document.getElementById('closeAdmModal').onclick = closeModal;
      document.getElementById('admModalStatus').onchange = (e) => {
        updateOrderStatusAction(o.id, e.target.value, () => {
          refreshAfterModal();
          openOrderModal(o.id);
        });
      };
      const cancelBtn = document.getElementById('admModalCancelOrder');
      if (cancelBtn) {
        cancelBtn.onclick = () =>
          cancelOrderAction(o.id, o.order_number, () => {
            refreshAfterModal();
            openOrderModal(o.id);
          });
      }
      document.getElementById('admModalDeleteOrder').onclick = () =>
        deleteOrderAction(o.id, o.order_number, o.status, () => {
          closeModal();
          refreshAfterModal();
        });
    } catch (err) {
      showToast(err.message, 'err');
    }
  }

  /* ---------------- CUSTOMERS ---------------- */
  async function loadCustomers() {
    const sec = document.getElementById('sec-customers');
    const qs = new URLSearchParams();
    if (custSearch) qs.set('search', custSearch);

    try {
      const data = await api('/api/admin/customers?' + qs.toString());
      const customers = data.customers || [];
      sec.innerHTML = `
        <div class="adm-card">
          <div class="adm-toolbar">
            <input id="cSearch" class="flex-1-min220" placeholder="Rechercher par nom, e-mail ou téléphone…" value="${esc(custSearch)}">
          </div>
          <div class="adm-table-wrap">
            <table class="adm-table">
              <thead>
                <tr><th>Client</th><th>E-mail</th><th>Téléphone</th><th>Inscrit le</th><th>Commandes</th><th>Total dépensé</th><th>Actions</th></tr>
              </thead>
              <tbody>
                ${
                  customers
                    .map(
                      (c) => {
                        const cid = toInt(c.id);
                        const ordCount = toInt(c.order_count);
                        return `
                  <tr>
                    <td><b>${esc(c.full_name)}</b></td>
                    <td>${esc(c.email)}</td>
                    <td>${esc(c.phone)}</td>
                    <td>${fmtDate(c.created_at)}</td>
                    <td>${ordCount}${ordCount > 0 ? '<span class="adm-protected-tag" title="Client protégé par son historique de commandes">Protégé</span>' : ''}</td>
                    <td><b>${fmt(c.total_spent)}</b></td>
                    <td>
                      <div class="adm-row-actions">
                        <button type="button" class="auth-pill" data-cdet="${cid}">Voir fiche</button>
                        <button type="button" class="auth-pill danger" data-cdel="${cid}" data-cname="${esc(c.full_name)}" data-corders="${ordCount}">Supprimer</button>
                      </div>
                    </td>
                  </tr>`;
                      }
                    )
                    .join('') || '<tr><td colspan="7" class="txt-center txt-muted">Aucun client trouvé.</td></tr>'
                }
              </tbody>
            </table>
          </div>
        </div>
      `;
      document.getElementById('cSearch').onchange = (e) => {
        custSearch = e.target.value.trim();
        loadCustomers();
      };
      sec.querySelectorAll('[data-cdet]').forEach((b) => {
        b.onclick = () => openCustomerModal(Number(b.dataset.cdet));
      });
      sec.querySelectorAll('[data-cdel]').forEach((b) => {
        b.onclick = () =>
          deleteCustomerAction(Number(b.dataset.cdel), b.dataset.cname, Number(b.dataset.corders || 0), loadCustomers);
      });
    } catch (err) {
      sec.innerHTML = `<div class="notice-box err">${esc(err.message)}</div>`;
    }
  }

  async function openCustomerModal(custId) {
    try {
      const data = await api(`/api/admin/customers/${custId}`);
      const { customer, addresses, orders } = data;
      openModal(`
        <button class="x" id="closeAdmModal" aria-label="Fermer">×</button>
        <span class="eyebrow eyebrow-block-sm">Fiche client</span>
        <h3 class="adm-modal-title-tight">${esc(customer.full_name)}</h3>
        <p class="txt-muted fs-13-5 mt-4">${esc(customer.email)} · ${esc(customer.phone)} · Inscrit le ${fmtDate(customer.created_at)}</p>

        <h4 class="adm-modal-sub">Adresses enregistrées (${toInt(addresses.length)})</h4>
        ${
          addresses
            .map(
              (a) => `<div class="adm-cust-addr-card">
                <b>${esc(a.full_name)}</b> · ${esc(a.phone)} ${a.is_default ? '<span class="addr-default">Par défaut</span>' : ''}<br>
                ${esc(a.wilaya)}${a.city ? ' — ' + esc(a.city) : ''} · ${esc(a.address)}
              </div>`
            )
            .join('') || '<p class="fs-13 txt-muted">Aucune adresse enregistrée.</p>'
        }

        <h4 class="adm-modal-sub">Historique des commandes (${toInt(orders.length)})</h4>
        ${
          orders
            .map(
              (o) => `<div class="adm-line-row">
                <span>
                  <b>${esc(o.order_number)}</b> <span class="status-badge st-${esc(o.status)}">${esc(o.status)}</span><br>
                  <small class="txt-muted">${fmtDateTime(o.created_at)} · ${(o.items || []).map((i) => `${esc(i.product_name)} ×${toInt(i.quantity, 1)}`).join(', ')}</small>
                </span>
                <span><b>${fmt(o.total)}</b> <button type="button" class="auth-pill ml-8" data-c-ord="${toInt(o.id)}">Détails</button></span>
              </div>`
            )
            .join('') || '<p class="fs-13 txt-muted">Aucune commande passée.</p>'
        }

        <div class="adm-modal-actions">
          <span class="fs-12 txt-muted">
            ${orders.length > 0 ? 'Client protégé : historique de commandes existant.' : 'Aucune commande associée : suppression autorisée.'}
          </span>
          <button type="button" class="auth-pill danger" id="admModalDeleteCust">Supprimer ce client</button>
        </div>
      `);
      document.getElementById('closeAdmModal').onclick = closeModal;
      document.querySelectorAll('[data-c-ord]').forEach((b) => {
        b.onclick = () => openOrderModal(Number(b.dataset.cOrd));
      });
      document.getElementById('admModalDeleteCust').onclick = () =>
        deleteCustomerAction(customer.id, customer.full_name, orders.length, () => {
          closeModal();
          loadCustomers();
        });
    } catch (err) {
      showToast(err.message, 'err');
    }
  }

  /* ---------------- NEWSLETTER ---------------- */
  async function loadNewsletter() {
    const sec = document.getElementById('sec-newsletter');
    const qs = new URLSearchParams();
    if (nlSearch) qs.set('search', nlSearch);

    try {
      const data = await api('/api/admin/newsletter?' + qs.toString());
      const subscribers = data.subscribers || [];

      setPageAction(
        subscribers.length
          ? `<div class="flex-row-gap8">
               <button type="button" class="auth-pill" id="nlCopyBtn">Copier les e-mails</button>
               <button type="button" class="auth-pill primary" id="nlCsvBtn">Exporter CSV</button>
             </div>`
          : ''
      );

      sec.innerHTML = `
        <div class="adm-card">
          <div class="adm-toolbar">
            <input id="nlSearch" class="flex-1-min220" placeholder="Rechercher une adresse e-mail…" value="${esc(nlSearch)}">
            <span class="fs-13 txt-muted adm-status-count"><b>${toInt(subscribers.length)}</b> abonné(s)</span>
          </div>
          <div class="adm-table-wrap">
            <table class="adm-table">
              <thead>
                <tr><th>Adresse e-mail</th><th>Date d’inscription</th><th></th></tr>
              </thead>
              <tbody>
                ${
                  subscribers
                    .map(
                      (sub) => `
                  <tr>
                    <td><b>${esc(sub.email)}</b></td>
                    <td>${fmtDateTime(sub.created_at)}</td>
                    <td class="txt-right">
                      <button type="button" class="auth-pill danger" data-nldel="${toInt(sub.id)}" data-nlemail="${esc(sub.email)}">Supprimer</button>
                    </td>
                  </tr>`
                    )
                    .join('') || '<tr><td colspan="3" class="txt-center txt-muted">Aucun abonné newsletter pour le moment.</td></tr>'
                }
              </tbody>
            </table>
          </div>
        </div>
      `;

      document.getElementById('nlSearch').onchange = (e) => {
        nlSearch = e.target.value.trim();
        loadNewsletter();
      };

      const copyBtn = document.getElementById('nlCopyBtn');
      if (copyBtn) {
        copyBtn.onclick = async () => {
          const list = subscribers.map((s) => s.email).join('\n');
          try {
            await navigator.clipboard.writeText(list);
            showToast(`${subscribers.length} adresse(s) copiée(s) dans le presse-papiers.`, 'ok');
          } catch {
            showToast('Impossible de copier automatiquement. Utilisez Exporter CSV.', 'info');
          }
        };
      }

      const csvCell = (value) => {
        const raw = value === null || value === undefined ? '' : String(value);
        const cleaned = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
        const trimmedLead = cleaned.replace(/^[\s\u0000-\u001f\u007f]+/, '');
        const isFormulaRisk = /^[=+\-@\t\r]/.test(cleaned) || /^[=+\-@]/.test(trimmedLead);
        const neutralized = isFormulaRisk ? `'${cleaned}` : cleaned;
        return `"${neutralized.replace(/"/g, '""')}"`;
      };

      const csvBtn = document.getElementById('nlCsvBtn');
      if (csvBtn) {
        csvBtn.onclick = () => {
          const rows = [
            [csvCell('email'), csvCell('created_at')].join(','),
            ...subscribers.map((s) => [csvCell(s?.email), csvCell(s?.created_at)].join(',')),
          ];
          const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'newsletter-bbh.csv';
          a.click();
          URL.revokeObjectURL(url);
        };
      }

      sec.querySelectorAll('[data-nldel]').forEach((b) => {
        b.onclick = async () => {
          const ok = await confirmDialog(`Supprimer « ${b.dataset.nlemail} » de la newsletter ?`, 'Supprimer');
          if (!ok) return;
          try {
            await api(`/api/admin/newsletter/${b.dataset.nldel}`, { method: 'DELETE' });
            showToast('Abonné supprimé.', 'ok');
            loadNewsletter();
          } catch (err) {
            showToast(err.message, 'err');
          }
        };
      });
    } catch (err) {
      sec.innerHTML = `<div class="notice-box err">${esc(err.message)}</div>`;
    }
  }

  /* ---------------- CONTENT MANAGEMENT (CMS) ---------------- */
  const CMS_SECTIONS = [
    { key: 'branding',   title: 'Branding du site',       sub: 'Logo affiché dans l’en-tête, le pied de page, les comptes et l’onglet du navigateur.' },
    { key: 'homepage',   title: 'Page d’accueil',         sub: 'Bannière principale (Hero) et galerie d’inspiration sur la page d’accueil.' },
    { key: 'categories', title: 'Catégories',             sub: 'Vignettes visuelles des collections (Linge de bain, Linge de lit, Tapis & déco, Couvertures, Kids).' },
    { key: 'about',      title: 'Section À propos',       sub: 'Image éditoriale affichée dans la section Notre Histoire.' },
  ];

  function validateCmsImageFile(file) {
    if (!file) return 'Aucun fichier sélectionné.';
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const extOk = /\.(jpe?g|png|webp)$/i.test(file.name || '');
    if (!allowed.has(file.type) && !extOk) {
      return 'Format non supporté. Utilisez JPG, JPEG, PNG ou WebP.';
    }
    if (file.size > 5 * 1024 * 1024) {
      return 'Le fichier dépasse la limite maximale de 5 Mo.';
    }
    return null;
  }

  async function uploadCmsImageFile(file) {
    const fd = new FormData();
    fd.append('image', file);
    const res = await api('/api/admin/content/upload', { method: 'POST', body: fd });
    return res.url;
  }

  function clearPendingSlot(slotKey) {
    const pending = cmsPending.get(slotKey);
    if (pending && pending.previewUrl) {
      URL.revokeObjectURL(pending.previewUrl);
    }
    cmsPending.delete(slotKey);
  }

  function renderSlotCard(slot) {
    const pending = cmsPending.get(slot.slot_key);
    const previewSrc = pending ? pending.previewUrl : slot.image_url;
    const isLogo = slot.slot_key === 'site_logo';
    const badge = pending
      ? '<span class="cms-badge pend">Aperçu non enregistré</span>'
      : slot.is_custom
        ? '<span class="cms-badge cust">Personnalisée</span>'
        : '<span class="cms-badge def">Par défaut</span>';

    return `
      <article class="cms-card" data-cms-card="${esc(slot.slot_key)}">
        <div class="cms-card-head">
          <div>
            <div class="cms-card-title">${esc(slot.label)}</div>
            <div class="cms-card-desc">${esc(slot.description)}</div>
          </div>
          ${badge}
        </div>
        <div class="cms-preview-box${isLogo ? ' is-logo' : ''}">
          <img src="${esc(safeImgUrl(previewSrc))}" alt="${esc(slot.alt_text || slot.label)}">
          <span class="cms-preview-tag">${pending ? 'Nouvel aperçu' : 'Image actuelle'}</span>
        </div>
        <div class="cms-actions">
          <label class="auth-pill cms-upload-lbl">
            <input type="file" class="cms-file-input" accept="image/jpeg,image/png,image/webp" data-cms-file="${esc(slot.slot_key)}">
            ${pending || slot.is_custom ? 'Remplacer' : 'Téléverser'}
          </label>
          <button type="button" class="auth-pill primary" data-cms-save="${esc(slot.slot_key)}" ${pending ? '' : 'disabled'}>
            Enregistrer
          </button>
          ${
            pending
              ? `<button type="button" class="auth-pill" data-cms-cancel="${esc(slot.slot_key)}">Annuler</button>`
              : ''
          }
          ${
            slot.is_custom
              ? `<button type="button" class="auth-pill danger" data-cms-reset="${esc(slot.slot_key)}" data-cms-label="${esc(slot.label)}">Supprimer</button>`
              : ''
          }
        </div>
      </article>
    `;
  }

  function renderPromoCard(p) {
    const pid = toInt(p.id);
    return `
      <article class="cms-card">
        <div class="cms-card-head">
          <div>
            <div class="cms-card-title">${esc(p.title || 'Bannière promotionnelle')}</div>
            <div class="cms-card-desc">${esc(p.subtitle || `Lien : ${p.link_url || '#shop'}`)}</div>
          </div>
          <span class="cms-badge ${p.is_active ? 'cust' : 'def'}">${p.is_active ? 'Active' : 'Masquée'}</span>
        </div>
        <div class="cms-preview-box">
          <img src="${esc(safeImgUrl(p.image_url))}" alt="${esc(p.title || 'Bannière promo')}">
          <span class="cms-preview-tag">Ordre : ${toInt(p.sort_order)}</span>
        </div>
        <div class="cms-actions">
          <button type="button" class="auth-pill" data-promo-edit="${pid}">Modifier / Remplacer</button>
          <button type="button" class="auth-pill danger" data-promo-del="${pid}" data-promo-title="${esc(p.title || 'cette bannière')}">Supprimer</button>
        </div>
      </article>
    `;
  }

  async function loadContentManager() {
    const sec = document.getElementById('sec-content');
    setPageAction('<button type="button" class="auth-pill primary" id="cmsAddPromoBtn">+ Nouvelle bannière promo</button>');
    document.getElementById('cmsAddPromoBtn').onclick = () => openPromoModal(null);

    try {
      const data = await api('/api/admin/content');
      const slots = data.slots || [];
      const promos = data.promos || [];

      const tabs = [
        { key: 'all', label: 'Tout' },
        { key: 'homepage', label: 'Accueil' },
        { key: 'categories', label: 'Catégories' },
        { key: 'branding', label: 'Logo & Branding' },
        { key: 'about', label: 'À propos' },
        { key: 'promos', label: `Promotions (${promos.length})` },
      ];

      const visibleSections = CMS_SECTIONS.filter((s) => cmsSubTab === 'all' || cmsSubTab === s.key);
      const showPromos = cmsSubTab === 'all' || cmsSubTab === 'promos';

      sec.innerHTML = `
        <div class="cms-subtabs" id="cmsSubTabs">
          ${tabs.map((t) => `<button type="button" class="cms-subtab ${cmsSubTab === t.key ? 'on' : ''}" data-cms-sub="${t.key}">${esc(t.label)}</button>`).join('')}
        </div>

        ${visibleSections
          .map((section) => {
            const list = slots.filter((x) => x.section === section.key);
            if (!list.length) return '';
            return `
              <div class="cms-section-group">
                <h2 class="cms-section-title">${esc(section.title)}</h2>
                <p class="cms-section-sub">${esc(section.sub)}</p>
                <div class="cms-grid">
                  ${list.map(renderSlotCard).join('')}
                </div>
              </div>
            `;
          })
          .join('')}

        ${
          showPromos
            ? `<div class="cms-section-group">
                <div class="adm-card-head mb-4">
                  <h2 class="cms-section-title no-margin">Contenu promotionnel (bannières secondaires)</h2>
                  <button type="button" class="auth-pill primary" id="cmsAddPromoInline">+ Ajouter une bannière</button>
                </div>
                <p class="cms-section-sub">Ajoutez, modifiez ou supprimez des bannières promotionnelles affichées sur la page d’accueil. Formats acceptés : JPG, PNG, WebP (5 Mo max).</p>
                ${
                  promos.length
                    ? `<div class="cms-grid">${promos.map(renderPromoCard).join('')}</div>`
                    : `<div class="adm-card txt-center txt-muted">Aucune bannière promotionnelle ajoutée pour le moment. Cliquez sur <b>« + Ajouter une bannière »</b> pour publier une offre.</div>`
                }
              </div>`
            : ''
        }
      `;

      sec.querySelectorAll('[data-cms-sub]').forEach((b) => {
        b.onclick = () => {
          cmsSubTab = b.dataset.cmsSub;
          loadContentManager();
        };
      });

      const inlineBtn = document.getElementById('cmsAddPromoInline');
      if (inlineBtn) inlineBtn.onclick = () => openPromoModal(null);

      sec.querySelectorAll('[data-cms-file]').forEach((inp) => {
        inp.onchange = (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const err = validateCmsImageFile(file);
          if (err) {
            showToast(err, 'err');
            e.target.value = '';
            return;
          }
          const slotKey = inp.dataset.cmsFile;
          clearPendingSlot(slotKey);
          cmsPending.set(slotKey, { file, previewUrl: URL.createObjectURL(file) });
          loadContentManager();
        };
      });

      sec.querySelectorAll('[data-cms-cancel]').forEach((btn) => {
        btn.onclick = () => {
          clearPendingSlot(btn.dataset.cmsCancel);
          loadContentManager();
        };
      });

      sec.querySelectorAll('[data-cms-save]').forEach((btn) => {
        btn.onclick = async () => {
          const slotKey = btn.dataset.cmsSave;
          const pending = cmsPending.get(slotKey);
          if (!pending) return;
          btn.disabled = true;
          btn.textContent = 'Envoi…';
          try {
            const url = await uploadCmsImageFile(pending.file);
            const res = await api(`/api/admin/content/images/${encodeURIComponent(slotKey)}`, {
              method: 'PUT',
              body: { image_url: url },
            });
            clearPendingSlot(slotKey);
            if (slotKey === 'site_logo' && window.LH.applyCmsBranding) {
              window.LH.applyCmsBranding({ images: { site_logo: res.slot.image_url } });
            }
            showToast('Image enregistrée et publiée sur la boutique.', 'ok');
            loadContentManager();
          } catch (err) {
            btn.disabled = false;
            btn.textContent = 'Enregistrer';
            showToast(err.message, 'err');
          }
        };
      });

      sec.querySelectorAll('[data-cms-reset]').forEach((btn) => {
        btn.onclick = async () => {
          const slotKey = btn.dataset.cmsReset;
          const ok = await confirmDialog(
            `Supprimer l’image personnalisée de « ${btn.dataset.cmsLabel} » et restaurer l’image par défaut ?`,
            'Supprimer'
          );
          if (!ok) return;
          try {
            clearPendingSlot(slotKey);
            const res = await api(`/api/admin/content/images/${encodeURIComponent(slotKey)}`, { method: 'DELETE' });
            if (slotKey === 'site_logo' && window.LH.applyCmsBranding) {
              window.LH.applyCmsBranding({ images: { site_logo: res.slot.image_url } });
            }
            showToast('Image personnalisée supprimée (image par défaut restaurée).', 'ok');
            loadContentManager();
          } catch (err) {
            showToast(err.message, 'err');
          }
        };
      });

      sec.querySelectorAll('[data-promo-edit]').forEach((btn) => {
        btn.onclick = () => {
          const p = promos.find((x) => x.id === Number(btn.dataset.promoEdit));
          if (p) openPromoModal(p);
        };
      });

      sec.querySelectorAll('[data-promo-del]').forEach((btn) => {
        btn.onclick = async () => {
          const ok = await confirmDialog(`Supprimer définitivement « ${btn.dataset.promoTitle} » ?`, 'Supprimer');
          if (!ok) return;
          try {
            await api(`/api/admin/content/promos/${btn.dataset.promoDel}`, { method: 'DELETE' });
            showToast('Bannière promotionnelle supprimée.', 'ok');
            loadContentManager();
          } catch (err) {
            showToast(err.message, 'err');
          }
        };
      });
    } catch (err) {
      sec.innerHTML = `<div class="notice-box err">${esc(err.message)}</div>`;
    }
  }

  function openPromoModal(existing) {
    const isEdit = Boolean(existing);
    let pendingFile = null;
    let pendingPreview = '';

    openModal(`
      <button class="x" id="closeAdmModal" aria-label="Fermer">×</button>
      <span class="eyebrow eyebrow-block-sm">Contenu promotionnel</span>
      <h3 class="adm-modal-title-lg">${isEdit ? 'Modifier la bannière promo' : 'Nouvelle bannière promotionnelle'}</h3>
      <form class="adm-form" id="promoForm">
        <div id="promoFormErr" class="notice-box err is-hidden"></div>
        <div class="adm-form-grid">
          <div class="full">
            <label>Image de la bannière (JPG, PNG, WebP · 5 Mo max)</label>
            <div class="cms-preview-box adm-promo-preview" id="pmPreviewBox">
              <img id="pmPreviewImg" src="${esc(safeImgUrl(existing?.image_url || ''))}" alt="Aperçu bannière" class="${existing?.image_url ? '' : 'is-hidden'}">
              <span id="pmEmptyText" class="txt-muted fs-13${existing?.image_url ? ' is-hidden' : ''}">Aucune image sélectionnée</span>
              <span class="cms-preview-tag${existing?.image_url ? '' : ' is-hidden'}" id="pmPreviewTag">Image actuelle</span>
            </div>
            <label class="auth-pill cms-upload-lbl">
              <input type="file" id="pmFile" class="cms-file-input" accept="image/jpeg,image/png,image/webp">
              ${isEdit ? 'Remplacer l’image' : 'Choisir une image'}
            </label>
          </div>
          <div>
            <label for="pmTitle">Titre (optionnel)</label>
            <input id="pmTitle" value="${esc(existing?.title || '')}" placeholder="Ex : Nouvelle Collection Hiver">
          </div>
          <div>
            <label for="pmLink">Lien de destination</label>
            <input id="pmLink" value="${esc(existing?.link_url || '#shop')}" placeholder="#shop">
          </div>
          <div class="full">
            <label for="pmSubtitle">Sous-titre / Texte (optionnel)</label>
            <input id="pmSubtitle" value="${esc(existing?.subtitle || '')}" placeholder="Ex : Découvrez nos plaids et couvertures en édition limitée.">
          </div>
          <div>
            <label for="pmOrder">Ordre d’affichage</label>
            <input id="pmOrder" type="number" value="${existing ? toInt(existing.sort_order) : 0}">
          </div>
          <div class="adm-promo-check-wrap">
            <label class="adm-promo-check-lbl">
              <input id="pmActive" type="checkbox" ${!existing || existing.is_active ? 'checked' : ''}>
              Afficher sur le site public
            </label>
          </div>
        </div>
        <button type="submit" class="go mt-20" id="pmSaveBtn">${isEdit ? 'Enregistrer les modifications' : 'Publier la bannière'}</button>
      </form>
    `);

    const cleanupPreview = () => {
      if (pendingPreview) {
        URL.revokeObjectURL(pendingPreview);
        pendingPreview = '';
      }
    };

    document.getElementById('closeAdmModal').onclick = () => {
      cleanupPreview();
      closeModal();
    };

    document.getElementById('pmFile').onchange = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const err = validateCmsImageFile(file);
      if (err) {
        showToast(err, 'err');
        e.target.value = '';
        return;
      }
      cleanupPreview();
      pendingFile = file;
      pendingPreview = URL.createObjectURL(file);
      const img = document.getElementById('pmPreviewImg');
      img.src = pendingPreview;
      img.classList.remove('is-hidden');
      img.style.display = 'block';
      const emp = document.getElementById('pmEmptyText');
      emp.classList.add('is-hidden');
      emp.style.display = 'none';
      const tag = document.getElementById('pmPreviewTag');
      tag.textContent = 'Aperçu avant enregistrement';
      tag.classList.remove('is-hidden');
      tag.style.display = 'block';
    };

    document.getElementById('promoForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('promoFormErr');
      errEl.classList.add('is-hidden');
      errEl.style.display = 'none';
      if (!isEdit && !pendingFile) {
        errEl.textContent = 'Veuillez sélectionner une image pour la bannière promotionnelle.';
        errEl.classList.remove('is-hidden');
        errEl.style.display = 'block';
        return;
      }

      const btn = document.getElementById('pmSaveBtn');
      btn.disabled = true;
      try {
        let imageUrl = existing?.image_url || '';
        if (pendingFile) {
          imageUrl = await uploadCmsImageFile(pendingFile);
        }
        const payload = {
          title: document.getElementById('pmTitle').value.trim(),
          subtitle: document.getElementById('pmSubtitle').value.trim(),
          link_url: document.getElementById('pmLink').value.trim() || '#shop',
          sort_order: Number(document.getElementById('pmOrder').value || 0),
          is_active: document.getElementById('pmActive').checked,
          image_url: imageUrl,
        };
        if (isEdit) {
          await api(`/api/admin/content/promos/${existing.id}`, { method: 'PUT', body: payload });
          showToast('Bannière promotionnelle mise à jour.', 'ok');
        } else {
          await api('/api/admin/content/promos', { method: 'POST', body: payload });
          showToast('Bannière promotionnelle publiée.', 'ok');
        }
        cleanupPreview();
        closeModal();
        loadContentManager();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('is-hidden');
        errEl.style.display = 'block';
      } finally {
        btn.disabled = false;
      }
    });
  }

  /* ---------------- SETTINGS ---------------- */
  async function loadSettings() {
    const sec = document.getElementById('sec-settings');
    try {
      const data = await api('/api/admin/settings');
      const s = data.settings || {};
      const wilayas = data.wilayas || [];

      sec.innerHTML = `
        <form class="adm-form" id="settingsForm">
          <div class="adm-card">
            <h2 class="mb-16">Coordonnées de la boutique</h2>
            <div id="setMsg"></div>
            <div class="adm-form-grid">
              <div>
                <label for="stPhone">Téléphone affiché</label>
                <input id="stPhone" value="${esc(s.contact_phone || '')}">
              </div>
              <div>
                <label for="stWa">Numéro WhatsApp (sans +)</label>
                <input id="stWa" value="${esc(s.whatsapp_number || '')}">
              </div>
              <div>
                <label for="stAddr">Adresse boutique</label>
                <input id="stAddr" value="${esc(s.store_address || '')}">
              </div>
              <div>
                <label for="stHours">Horaires</label>
                <input id="stHours" value="${esc(s.store_hours || '')}">
              </div>
              <div>
                <label for="stIgH">Instagram (@handle)</label>
                <input id="stIgH" value="${esc(s.instagram_handle || '')}">
              </div>
              <div>
                <label for="stIgU">Lien Instagram</label>
                <input id="stIgU" value="${esc(s.instagram_url || '')}">
              </div>
            </div>
          </div>

          <div class="adm-card">
            <div class="adm-card-head flex-wrap">
              <h2>Tarifs de livraison — 58 wilayas (DA)</h2>
              <input id="wSearch" class="adm-wilaya-search" placeholder="Filtrer une wilaya…" value="${esc(wilayaSearch)}">
            </div>
            <div class="wilaya-grid" id="wGrid">
              ${wilayas
                .map(
                  (w) => `<div class="wilaya-row" data-wlabel="${esc(w.label.toLowerCase())}">
                    <span>${esc(w.label)}</span>
                    <input type="number" min="0" step="50" data-wfee="${toInt(w.code)}" value="${toInt(w.fee)}">
                  </div>`
                )
                .join('')}
            </div>
            <button type="submit" class="go adm-save-btn" id="saveSetBtn">Enregistrer les paramètres</button>
          </div>
        </form>
      `;

      document.getElementById('wSearch').addEventListener('input', (e) => {
        wilayaSearch = e.target.value.trim().toLowerCase();
        sec.querySelectorAll('.wilaya-row').forEach((row) => {
          row.style.display = !wilayaSearch || row.dataset.wlabel.includes(wilayaSearch) ? 'flex' : 'none';
        });
      });

      document.getElementById('settingsForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('saveSetBtn');
        btn.disabled = true;
        const wilayaFees = {};
        sec.querySelectorAll('[data-wfee]').forEach((inp) => {
          wilayaFees[inp.dataset.wfee] = Number(inp.value);
        });
        try {
          await api('/api/admin/settings', {
            method: 'PUT',
            body: {
              contact_phone: document.getElementById('stPhone').value.trim(),
              whatsapp_number: document.getElementById('stWa').value.trim(),
              store_address: document.getElementById('stAddr').value.trim(),
              store_hours: document.getElementById('stHours').value.trim(),
              instagram_handle: document.getElementById('stIgH').value.trim(),
              instagram_url: document.getElementById('stIgU').value.trim(),
              wilaya_fees: wilayaFees,
            },
          });
          showToast('Paramètres enregistrés.', 'ok');
          document.getElementById('setMsg').innerHTML =
            '<div class="notice-box ok">Paramètres et tarifs de livraison enregistrés.</div>';
        } catch (err) {
          document.getElementById('setMsg').innerHTML =
            `<div class="notice-box err">${esc(err.message)}</div>`;
        } finally {
          btn.disabled = false;
        }
      });
    } catch (err) {
      sec.innerHTML = `<div class="notice-box err">${esc(err.message)}</div>`;
    }
  }

  function bindStaticEvents() {
    document.querySelectorAll('#admTabs [data-tab]').forEach((b) => {
      b.onclick = () => switchTab(b.dataset.tab);
    });

    document.getElementById('admModal').addEventListener('click', (e) => {
      if (e.target.id === 'admModal') closeModal();
    });

    document.getElementById('admPwToggle').onclick = () => {
      const inp = document.getElementById('admPassword');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      document.getElementById('admPwToggle').textContent = show ? 'Masquer' : 'Afficher';
    };

    document.getElementById('admLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('admLoginErr');
      errEl.classList.add('is-hidden');
      errEl.style.display = 'none';
      const btn = document.getElementById('admLoginBtn');
      btn.disabled = true;
      try {
        const data = await api('/api/admin/login', {
          method: 'POST',
          body: {
            identifier: document.getElementById('admIdentifier').value.trim(),
            password: document.getElementById('admPassword').value,
          },
        });
        setCsrfToken(data.csrfToken);
        showAppView(data.admin);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('is-hidden');
        errEl.style.display = 'block';
      } finally {
        btn.disabled = false;
      }
    });
  }

  async function init() {
    bindStaticEvents();
    try {
      const me = await api('/api/admin/me');
      if (me.authenticated && me.admin) {
        setCsrfToken(me.csrfToken);
        showAppView(me.admin);
      } else {
        showLoginView();
      }
    } catch {
      showLoginView();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
