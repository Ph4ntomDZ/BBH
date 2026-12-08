window.LHCart = (() => {
  const { safeColor, applySwatches, safeImgUrl, fmt, api, showToast } = window.LH;

  const MAX_CART_ITEMS = 50;
  const MAX_ORDER_ITEMS = 50;
  const MAX_ADDRESSES = 50;
  const MAX_WILAYAS = 100;
  const DEFAULT_WA_NUMBER = '213560651917';
  const PRODUCT_ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;

  const toPosInt = (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : 0;
  };
  const toNonNegInt = (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 ? n : 0;
  };
  const toNonNegNum = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const cleanStr = (v, maxLen = 300) => (typeof v === 'string' ? v.slice(0, maxLen) : '');

  function sanitizeWaPhone(raw) {
    const digits = String(raw ?? '').replace(/\D/g, '');
    return digits.length >= 8 && digits.length <= 15 ? digits : DEFAULT_WA_NUMBER;
  }

  function normalizeCartState(raw) {
    const base = {
      items: [],
      item_count: 0,
      subtotal: 0,
      wilaya_code: 16,
      wilaya: '16 - Alger',
      delivery_fee: 0,
      total: 0,
    };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

    const rawItems = Array.isArray(raw.items) ? raw.items.slice(0, MAX_CART_ITEMS) : [];
    const items = [];
    for (const x of rawItems) {
      if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
      const id = toPosInt(x.id);
      const quantity = toNonNegInt(x.quantity);
      if (!id || quantity < 1 || quantity > 100) continue;
      const pid = cleanStr(x.product_id, 40);
      items.push({
        id,
        product_id: PRODUCT_ID_RE.test(pid) ? pid : '',
        name: cleanStr(x.name, 160),
        category: cleanStr(x.category, 40),
        price: toNonNegNum(x.price),
        stock: Math.min(100000, toNonNegInt(x.stock)),
        img: typeof x.img === 'string' ? safeImgUrl(x.img) : '',
        selected_color: typeof x.selected_color === 'string' ? x.selected_color : '',
        quantity,
        line_total: toNonNegNum(x.line_total),
      });
    }

    const wCode = toPosInt(raw.wilaya_code);
    return {
      items,
      item_count: toNonNegInt(raw.item_count),
      subtotal: toNonNegNum(raw.subtotal),
      wilaya_code: wCode >= 1 && wCode <= 58 ? wCode : 16,
      wilaya: cleanStr(raw.wilaya, 100) || '16 - Alger',
      delivery_fee: toNonNegNum(raw.delivery_fee),
      total: toNonNegNum(raw.total),
    };
  }

  function mkEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  let cartState = normalizeCartState(null);
  let wilayas = [];
  let addresses = [];
  let currentCustomer = null;
  let publicSettings = {};
  let eventsBound = false;
  let orderSubmitting = false;

  function setCustomer(customer) {
    currentCustomer = customer && typeof customer === 'object' && !Array.isArray(customer) ? customer : null;
    renderCheckoutPanel();
  }

  function setPublicSettings(settings) {
    publicSettings = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
  }

  async function loadWilayas() {
    try {
      const data = await api('/api/wilayas');
      const rawList = Array.isArray(data?.wilayas) ? data.wilayas.slice(0, MAX_WILAYAS) : [];
      wilayas = rawList
        .filter((w) => w && typeof w === 'object' && !Array.isArray(w))
        .map((w) => ({
          code: toPosInt(w.code),
          label: cleanStr(w.label, 120),
          fee: toNonNegNum(w.fee),
        }))
        .filter((w) => w.code >= 1 && w.code <= 58 && w.label);

      const wlSelect = document.getElementById('wl');
      if (wlSelect) {
        const frag = document.createDocumentFragment();
        for (const w of wilayas) {
          const opt = document.createElement('option');
          opt.value = String(w.code);
          opt.textContent = `${w.label} (${fmt(w.fee)})`;
          frag.appendChild(opt);
        }
        wlSelect.replaceChildren(frag);
        wlSelect.value = String(cartState.wilaya_code || 16);
      }
    } catch {
      /* Preserve existing options on transient error */
    }
  }

  async function loadAddresses() {
    if (!currentCustomer) { addresses = []; renderCheckoutPanel(); return; }
    try {
      const data = await api('/api/addresses');
      const rawList = Array.isArray(data?.addresses) ? data.addresses.slice(0, MAX_ADDRESSES) : [];
      addresses = rawList.filter(
        (a) => a && typeof a === 'object' && !Array.isArray(a) && toPosInt(a.id) > 0
      );
      renderCheckoutPanel();
    } catch {
      addresses = [];
      renderCheckoutPanel();
    }
  }

  async function loadCart() {
    try {
      const data = await api('/api/cart');
      if (data && data.cart) {
        cartState = normalizeCartState(data.cart);
      }
      renderCart();
    } catch (err) {
      showToast(err?.message || 'Erreur lors du chargement du panier.', 'err');
    }
  }

  async function add(productId, colorIndex, quantity) {
    const pid = cleanStr(productId, 40).trim();
    if (!PRODUCT_ID_RE.test(pid)) {
      throw new Error('Identifiant de produit invalide.');
    }
    const cIdx = toNonNegInt(colorIndex);
    const qty = toPosInt(quantity);
    if (qty < 1 || qty > 100) {
      throw new Error('Quantité invalide (1 à 100).');
    }
    const data = await api('/api/cart/items', {
      method: 'POST',
      body: { product_id: pid, color_index: cIdx, quantity: qty },
    });
    cartState = normalizeCartState(data?.cart);
    renderCart();
  }

  async function updateQty(itemId, quantity) {
    const id = toPosInt(itemId);
    const qty = toNonNegInt(quantity);
    if (!id || qty > 100) {
      showToast('Requête de mise à jour invalide.', 'err');
      return;
    }
    try {
      const data = await api(`/api/cart/items/${id}`, { method: 'PUT', body: { quantity: qty } });
      cartState = normalizeCartState(data?.cart);
      renderCart();
    } catch (err) {
      showToast(err?.message || 'Erreur lors de la mise à jour.', 'err');
    }
  }

  async function setWilaya(wilayaCode) {
    const code = toPosInt(wilayaCode);
    if (code < 1 || code > 58) {
      showToast('Wilaya invalide.', 'err');
      return;
    }
    try {
      const data = await api('/api/cart/wilaya', { method: 'PUT', body: { wilaya_code: code } });
      cartState = normalizeCartState(data?.cart);
      renderCart();
    } catch (err) {
      showToast(err?.message || 'Erreur lors du changement de wilaya.', 'err');
    }
  }

  function applyAddressToForm(addr) {
    if (!addr || typeof addr !== 'object' || Array.isArray(addr)) return;
    const nm  = document.getElementById('nm');
    const ph  = document.getElementById('ph');
    const wl  = document.getElementById('wl');
    const ct  = document.getElementById('ct');
    const ad  = document.getElementById('ad2');
    const ins = document.getElementById('ins');
    if (nm)  nm.value  = cleanStr(addr.full_name, 120);
    if (ph)  ph.value  = cleanStr(addr.phone, 32);
    if (ct)  ct.value  = cleanStr(addr.city, 100);
    if (ad)  ad.value  = cleanStr(addr.address, 300);
    if (ins) ins.value = cleanStr(addr.instructions, 300);
    const wCode = toPosInt(addr.wilaya_code);
    if (wl && wCode >= 1 && wCode <= 58 && String(cartState.wilaya_code) !== String(wCode)) {
      wl.value = String(wCode);
      setWilaya(wCode);
    }
  }

  function renderCheckoutPanel() {
    const infoBox        = document.getElementById('checkoutAuthInfo');
    const addrWrap       = document.getElementById('savedAddrWrap');
    const addrSel        = document.getElementById('savedAddr');
    const deliveryFields = document.getElementById('deliveryFields');
    const orderBtn       = document.getElementById('order');

    if (!infoBox || !deliveryFields || !orderBtn) return;

    if (!currentCustomer) {
      const box = mkEl('div', 'notice-box');
      box.appendChild(document.createTextNode('Pour finaliser votre commande, veuillez vous '));
      const aLogin = mkEl('a', 'link-gold', 'connecter');
      aLogin.setAttribute('href', '/login');
      const aReg = mkEl('a', 'link-gold', 'créer un compte');
      aReg.setAttribute('href', '/register');
      box.append(aLogin, document.createTextNode(' ou '), aReg, document.createTextNode('.'));
      infoBox.replaceChildren(box);

      if (addrWrap) { addrWrap.classList.add('is-hidden'); addrWrap.style.display = 'none'; }
      deliveryFields.classList.add('is-hidden');
      deliveryFields.style.display = 'none';
      orderBtn.textContent = 'Commander · Se connecter pour valider';
    } else {
      const box = mkEl('div', 'notice-box ok');
      const nameEl = mkEl('b', '', cleanStr(currentCustomer.full_name, 120));
      box.append(
        document.createTextNode('Connecté(e) : '),
        nameEl,
        document.createTextNode(` (${cleanStr(currentCustomer.email, 160)})`)
      );
      infoBox.replaceChildren(box);

      deliveryFields.classList.remove('is-hidden');
      deliveryFields.style.display = 'block';
      orderBtn.textContent = 'Commander · paiement à la livraison';

      const nm = document.getElementById('nm');
      const ph = document.getElementById('ph');
      if (nm && !nm.value) nm.value = cleanStr(currentCustomer.full_name, 120);
      if (ph && !ph.value) ph.value = cleanStr(currentCustomer.phone, 32);

      if (addrWrap && addrSel) {
        if (addresses.length > 0) {
          addrWrap.classList.remove('is-hidden');
          addrWrap.style.display = 'block';
          const frag = document.createDocumentFragment();
          const blankOpt = document.createElement('option');
          blankOpt.value = '';
          blankOpt.textContent = '— Saisir une nouvelle adresse —';
          frag.appendChild(blankOpt);

          for (const a of addresses) {
            const addrId = toPosInt(a.id);
            if (!addrId) continue;
            const opt = document.createElement('option');
            opt.value = String(addrId);
            if (a.is_default) opt.selected = true;
            opt.textContent = `${cleanStr(a.wilaya, 100)} · ${cleanStr(a.address, 300)}${a.is_default ? ' (Par défaut)' : ''}`;
            frag.appendChild(opt);
          }
          addrSel.replaceChildren(frag);

          const def = addresses.find(a => a.is_default) || addresses[0];
          const ad2El = document.getElementById('ad2');
          if (def && (!ad2El || !ad2El.value)) applyAddressToForm(def);
        } else {
          addrWrap.classList.add('is-hidden');
          addrWrap.style.display = 'none';
        }
      }
    }
  }

  /* ── Render cart items ── */
  function renderCart() {
    const cn    = document.getElementById('cn');
    const items = document.getElementById('items');
    const sub   = document.getElementById('sub');
    const dl    = document.getElementById('dl');
    const tot   = document.getElementById('tot');
    const wlEl  = document.getElementById('wl');

    if (cn) cn.textContent = String(cartState.item_count || 0);
    if (wlEl && wilayas.length) wlEl.value = String(cartState.wilaya_code || 16);

    if (items) {
      const list = Array.isArray(cartState.items) ? cartState.items : [];
      if (!list.length) {
        items.innerHTML = `
          <div class="cart-empty-msg cart-empty-pad">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" class="cart-empty-icon"><path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 01-8 0"/></svg>
            <p>Votre panier est vide.</p>
            <a href="#shop" data-close class="btn-primary btn-sm-cta">Découvrir la boutique</a>
          </div>`;
      } else {
        const frag = document.createDocumentFragment();
        for (const x of list) {
          const itemId = toPosInt(x.id);
          if (!itemId) continue;

          const row = mkEl('div', 'cart-item');
          const imgWrap = mkEl('div', 'cart-item-img');
          const fallbackSrc = x.product_id && PRODUCT_ID_RE.test(x.product_id)
            ? window.LHProducts?.getImgSrc?.({ id: x.product_id, category: x.category }) || ''
            : '';
          const thumbSrc = safeImgUrl(x.img || fallbackSrc);
          if (thumbSrc) {
            const img = document.createElement('img');
            img.setAttribute('src', thumbSrc);
            img.setAttribute('alt', x.name || 'Article');
            imgWrap.appendChild(img);
          }

          const bodyCol = document.createElement('div');
          bodyCol.appendChild(mkEl('div', 'cart-item-name', x.name));

          const meta = mkEl('div', 'cart-item-meta');
          if (x.selected_color) {
            const sw = mkEl('span', 'swatch-dot-sm');
            sw.dataset.swatch = safeColor(x.selected_color);
            meta.appendChild(sw);
            meta.appendChild(document.createTextNode(' '));
          }
          meta.appendChild(document.createTextNode(`${fmt(x.price)} / u`));
          bodyCol.appendChild(meta);

          const qtyCtrl = mkEl('div', 'cart-item-qty');
          const decBtn = mkEl('button', '', '−');
          decBtn.type = 'button';
          decBtn.setAttribute('aria-label', 'Diminuer');
          decBtn.dataset.cdec = String(itemId);
          decBtn.onclick = () => updateQty(itemId, x.quantity - 1);

          const qtySpan = mkEl('span', '', String(x.quantity));

          const incBtn = mkEl('button', '', '+');
          incBtn.type = 'button';
          incBtn.setAttribute('aria-label', 'Augmenter');
          incBtn.dataset.cinc = String(itemId);
          incBtn.onclick = () => {
            const maxAllowed = Math.min(100, toNonNegInt(x.stock));
            if (x.quantity >= maxAllowed) {
              showToast(`Stock maximum atteint (${maxAllowed}).`, 'info');
              return;
            }
            updateQty(itemId, x.quantity + 1);
          };

          qtyCtrl.append(decBtn, qtySpan, incBtn);
          bodyCol.appendChild(qtyCtrl);

          const rmBtn = mkEl('button', 'cart-item-rm', 'Retirer');
          rmBtn.type = 'button';
          rmBtn.dataset.crm = String(itemId);
          rmBtn.onclick = () => updateQty(itemId, 0);
          bodyCol.appendChild(rmBtn);

          const priceCol = mkEl('div', 'cart-item-price', fmt(x.line_total));
          row.append(imgWrap, bodyCol, priceCol);
          frag.appendChild(row);
        }

        items.replaceChildren(frag);
        applySwatches(items);
      }
    }

    if (sub) sub.textContent = fmt(cartState.subtotal || 0);
    if (dl)  dl.textContent  = fmt(cartState.delivery_fee || 0);
    if (tot) tot.textContent = fmt(cartState.total || 0);
  }

  /* ── Order confirmation modal ── */
  function showOrderConfirmation(order) {
    if (!order || typeof order !== 'object' || Array.isArray(order)) return;
    const lgc = document.getElementById('lgc');
    const lg  = document.getElementById('lg');
    if (!lgc || !lg) return;

    const orderNumber = cleanStr(order.order_number, 64) || '—';
    const orderStatus = cleanStr(order.status, 40) || 'Nouvelle';
    const orderWilaya = cleanStr(order.wilaya, 100) || '—';
    const deliveryFee = toNonNegNum(order.delivery_fee);
    const total = toNonNegNum(order.total);
    const rawItems = Array.isArray(order.items) ? order.items.slice(0, MAX_ORDER_ITEMS) : [];

    const waNum  = sanitizeWaPhone(publicSettings.whatsapp_number);
    const waText = encodeURIComponent(
      `Bonjour BBH Linge de Maison, je viens de passer la commande ${orderNumber} (${fmt(total)}).`
    );

    const frag = document.createDocumentFragment();
    const closeBtn = mkEl('button', 'modal-close', '×');
    closeBtn.setAttribute('data-close', '');
    closeBtn.setAttribute('aria-label', 'Fermer');

    const eyebrow = mkEl('span', 'eyebrow eyebrow-ok-mb', 'Commande confirmée');
    const title = mkEl('h2', 'order-conf-title', 'Merci pour votre commande !');

    const notice = mkEl('div', 'notice-box ok mb-16');
    notice.append(
      document.createTextNode('Numéro de commande : '),
      mkEl('b', '', orderNumber),
      document.createElement('br'),
      document.createTextNode('Statut : '),
      mkEl('b', '', orderStatus),
      document.createTextNode(' · Paiement à la livraison')
    );

    const lines = mkEl('div', 'order-conf-lines');
    for (const i of rawItems) {
      if (!i || typeof i !== 'object' || Array.isArray(i)) continue;
      const qty = toNonNegInt(i.quantity);
      const row = mkEl('div', 'order-conf-row');
      row.append(
        mkEl('span', '', `${cleanStr(i.product_name, 160)} × ${qty}`),
        mkEl('span', '', fmt(toNonNegNum(i.line_total)))
      );
      lines.appendChild(row);
    }

    const delivRow = mkEl('div', 'order-conf-row');
    delivRow.append(mkEl('span', '', `Livraison (${orderWilaya})`), mkEl('span', '', fmt(deliveryFee)));
    lines.appendChild(delivRow);

    const totalRow = mkEl('div', 'order-conf-total');
    totalRow.append(mkEl('span', '', 'Total à payer à la livraison'), mkEl('span', '', fmt(total)));
    lines.appendChild(totalRow);

    const actions = mkEl('div', 'flex-row-gap10 mt-20');
    const accLink = mkEl('a', 'btn-primary btn-sm-cta2', 'Voir mes commandes');
    accLink.setAttribute('href', '/account');

    const waLink = mkEl('a', 'btn-outline btn-sm-cta3', 'WhatsApp');
    waLink.setAttribute('href', `https://wa.me/${waNum}?text=${waText}`);
    waLink.setAttribute('target', '_blank');
    waLink.setAttribute('rel', 'noopener noreferrer');

    actions.append(accLink, waLink);
    frag.append(closeBtn, eyebrow, title, notice, lines, actions);

    lgc.replaceChildren(frag);
    lg.classList.add('open');
  }

  /* ── Bind cart events ── */
  function bindEvents() {
    if (eventsBound) return;
    eventsBound = true;

    const cb       = document.getElementById('cb');
    const wl       = document.getElementById('wl');
    const addrSel  = document.getElementById('savedAddr');
    const orderBtn = document.getElementById('order');

    if (cb) cb.onclick = () => document.getElementById('cart')?.classList.add('open');
    if (wl) wl.onchange = () => setWilaya(wl.value);
    if (addrSel) {
      addrSel.onchange = () => {
        const selectedId = toPosInt(addrSel.value);
        if (!selectedId) return;
        const picked = addresses.find(a => toPosInt(a.id) === selectedId);
        if (picked) applyAddressToForm(picked);
      };
    }

    if (orderBtn) {
      orderBtn.onclick = async () => {
        if (orderSubmitting) return;
        const errBox = document.getElementById('checkoutErr');
        if (errBox) { errBox.classList.add('is-hidden'); errBox.style.display = 'none'; errBox.textContent = ''; }

        if (!cartState.items || !cartState.items.length) {
          showToast('Votre panier est vide.', 'err');
          return;
        }
        if (!currentCustomer) {
          window.location.href = '/login?redirect=checkout';
          return;
        }

        const customerName         = document.getElementById('nm')?.value?.trim() || '';
        const customerPhone        = document.getElementById('ph')?.value?.trim() || '';
        const wilayaCode           = toPosInt(document.getElementById('wl')?.value) || 16;
        const city                 = document.getElementById('ct')?.value?.trim() || '';
        const deliveryAddress      = document.getElementById('ad2')?.value?.trim() || '';
        const deliveryInstructions = document.getElementById('ins')?.value?.trim() || '';

        orderSubmitting = true;
        orderBtn.disabled = true;
        const prevText = orderBtn.textContent;
        orderBtn.textContent = 'Validation en cours…';

        try {
          const data = await api('/api/orders', {
            method: 'POST',
            body: { customer_name: customerName, customer_phone: customerPhone,
                    wilaya_code: wilayaCode, city, delivery_address: deliveryAddress,
                    delivery_instructions: deliveryInstructions },
          });
          await loadCart();
          await window.LHProducts?.loadProducts?.();
          window.LHApp?.closeAll?.();
          showOrderConfirmation(data?.order);
        } catch (err) {
          if (err && err.status === 401) { window.location.href = '/login?redirect=checkout'; return; }
          const msg = err?.message || 'Erreur lors de la commande.';
          if (errBox) { errBox.textContent = msg; errBox.classList.remove('is-hidden'); errBox.style.display = 'block'; }
          showToast(msg, 'err');
        } finally {
          orderSubmitting = false;
          orderBtn.disabled = false;
          orderBtn.textContent = prevText;
        }
      };
    }
  }

  return Object.freeze({ loadWilayas, loadCart, loadAddresses, setCustomer, setPublicSettings, add, bindEvents });
})();
