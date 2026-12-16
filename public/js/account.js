(() => {
  const { esc, safeColor, applySwatches, fmt, fmtDateTime, api, setCsrfToken, showToast, confirmDialog } = window.LH;

  let customer = null;
  let wilayas = [];
  let orders = [];
  let addresses = [];

  const toInt = (v, fallback = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
  };

  function showBox(id, msg, ok = false) {
    const el = document.getElementById(id);
    if (!el) return;
    if (!msg) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = `<div class="notice-box ${ok ? 'ok' : 'err'}">${esc(msg)}</div>`;
  }

  function switchTab(tabName) {
    document.querySelectorAll('#accountTabs .chip').forEach((b) => {
      b.classList.toggle('on', b.dataset.tab === tabName);
    });
    ['orders', 'profile', 'addresses', 'password'].forEach((t) => {
      const sec = document.getElementById(`tab-${t}`);
      if (sec) {
        sec.classList.toggle('is-hidden', t !== tabName);
        sec.style.display = t === tabName ? 'block' : 'none';
      }
    });
  }

  function renderProfile() {
    document.getElementById('welcomeName').textContent = `Bonjour, ${customer.full_name}`;
    document.getElementById('accountEmail').textContent = `${customer.email} · ${customer.phone}`;
    document.getElementById('profName').value = customer.full_name || '';
    document.getElementById('profEmail').value = customer.email || '';
    document.getElementById('profPhone').value = customer.phone || '';
  }

  function renderOrders() {
    const listEl = document.getElementById('ordersList');
    if (!orders.length) {
      listEl.innerHTML = `
        <div class="empty-state">
          <p>Vous n’avez pas encore passé de commande.</p>
          <a href="/#shop" class="auth-pill primary mt-12">Découvrir la boutique</a>
        </div>`;
      return;
    }

    listEl.innerHTML = orders
      .map(
        (o) => {
          const oid = toInt(o.id);
          return `
        <div class="order-card">
          <div>
            <div><b>${esc(o.order_number)}</b> <span class="status-badge st-${esc(o.status)}">${esc(o.status)}</span></div>
            <div class="acct-row-meta">${fmtDateTime(o.created_at)} · ${esc(o.wilaya)}</div>
            <div class="acct-row-items">${(o.items || []).map((i) => `${esc(i.product_name)} ×${toInt(i.quantity, 1)}`).join(', ')}</div>
          </div>
          <div class="txt-right">
            <div class="fs-16"><b>${fmt(o.total)}</b></div>
            <button type="button" class="auth-pill mt-8" data-view-order="${oid}">Détails</button>
          </div>
        </div>`;
        }
      )
      .join('');

    listEl.querySelectorAll('[data-view-order]').forEach((btn) => {
      btn.onclick = () => {
        const oid = toInt(btn.dataset.viewOrder);
        if (oid > 0) openOrderDetail(oid);
      };
    });
  }

  async function openOrderDetail(id) {
    try {
      const data = await api(`/api/orders/${id}`);
      const o = data.order;
      const body = document.getElementById('orderModalBody');
      body.innerHTML = `
        <button class="x" id="closeOrderModal" aria-label="Fermer">×</button>
        <p class="acct-order-eyebrow">DÉTAIL COMMANDE</p>
        <h3 class="acct-order-num">${esc(o.order_number)}</h3>
        <p class="acct-order-meta"><span class="status-badge st-${esc(o.status)}">${esc(o.status)}</span> · ${fmtDateTime(o.created_at)}</p>
        <div class="acct-order-addr">
          <b>Livraison :</b> ${esc(o.customer_name)} · ${esc(o.customer_phone)}<br>
          ${esc(o.wilaya)}${o.city ? ' — ' + esc(o.city) : ''}<br>
          ${esc(o.delivery_address)}
          ${o.delivery_instructions ? `<br><i>Note : ${esc(o.delivery_instructions)}</i>` : ''}
        </div>
        ${(o.items || [])
          .map(
            (i) => `
          <div class="row">
            <span>
              ${esc(i.product_name)} × ${toInt(i.quantity, 1)}
              ${i.selected_color ? `<span class="swatch-dot-acc" data-swatch="${safeColor(i.selected_color)}"></span>` : ''}
              <br><small class="txt-muted">${fmt(i.unit_price)} / u</small>
            </span>
            <b>${fmt(i.line_total)}</b>
          </div>`
          )
          .join('')}
        <div class="row"><span>Sous-total</span><span>${fmt(o.subtotal)}</span></div>
        <div class="row"><span>Livraison</span><span>${fmt(o.delivery_fee)}</span></div>
        <div class="row"><b>Total (Paiement à la livraison)</b><b>${fmt(o.total)}</b></div>
      `;
      applySwatches(body);
      document.getElementById('closeOrderModal').onclick = () =>
        document.getElementById('orderModal').classList.remove('open');
      document.getElementById('orderModal').classList.add('open');
    } catch (err) {
      showToast(err.message, 'err');
    }
  }

  function resetAddressForm() {
    document.getElementById('addrId').value = '';
    document.getElementById('addrFormTitle').textContent = 'Ajouter une adresse';
    document.getElementById('addrName').value = customer?.full_name || '';
    document.getElementById('addrPhone').value = customer?.phone || '';
    document.getElementById('addrWilaya').value = '16';
    document.getElementById('addrCity').value = '';
    document.getElementById('addrStreet').value = '';
    document.getElementById('addrInstr').value = '';
    document.getElementById('addrDefault').checked = addresses.length === 0;
    const cancelBtn = document.getElementById('cancelAddrBtn');
    cancelBtn.classList.add('is-hidden');
    cancelBtn.style.display = 'none';
  }

  function renderAddresses() {
    const el = document.getElementById('addressesList');
    if (!addresses.length) {
      el.innerHTML = '<p class="txt-muted mb-12">Aucune adresse enregistrée.</p>';
      return;
    }

    el.innerHTML = addresses
      .map(
        (a) => {
          const aid = toInt(a.id);
          return `
        <div class="addr-card">
          <div>
            <b>${esc(a.full_name)}</b> · ${esc(a.phone)}
            ${a.is_default ? '<span class="addr-default">Par défaut</span>' : ''}
            <div class="acct-row-meta">
              ${esc(a.wilaya)}${a.city ? ' — ' + esc(a.city) : ''}<br>
              ${esc(a.address)}
              ${a.instructions ? `<br><i>${esc(a.instructions)}</i>` : ''}
            </div>
          </div>
          <div class="flex-row-gap8">
            ${!a.is_default ? `<button type="button" class="auth-pill" data-def-addr="${aid}">Définir par défaut</button>` : ''}
            <button type="button" class="auth-pill" data-edit-addr="${aid}">Modifier</button>
            <button type="button" class="auth-pill txt-danger" data-del-addr="${aid}">Supprimer</button>
          </div>
        </div>`;
        }
      )
      .join('');

    el.querySelectorAll('[data-edit-addr]').forEach((btn) => {
      btn.onclick = () => {
        const a = addresses.find((x) => x.id === Number(btn.dataset.editAddr));
        if (!a) return;
        document.getElementById('addrId').value = String(a.id);
        document.getElementById('addrFormTitle').textContent = 'Modifier l’adresse';
        document.getElementById('addrName').value = a.full_name;
        document.getElementById('addrPhone').value = a.phone;
        document.getElementById('addrWilaya').value = String(a.wilaya_code);
        document.getElementById('addrCity').value = a.city || '';
        document.getElementById('addrStreet').value = a.address;
        document.getElementById('addrInstr').value = a.instructions || '';
        document.getElementById('addrDefault').checked = Boolean(a.is_default);
        const cancelBtn = document.getElementById('cancelAddrBtn');
        cancelBtn.classList.remove('is-hidden');
        cancelBtn.style.display = 'inline-flex';
      };
    });

    el.querySelectorAll('[data-def-addr]').forEach((btn) => {
      btn.onclick = async () => {
        const aid = toInt(btn.dataset.defAddr);
        if (aid <= 0) return;
        try {
          await api(`/api/addresses/${aid}`, {
            method: 'PUT',
            body: { is_default: true },
          });
          await reloadAddresses();
          showToast('Adresse par défaut mise à jour.', 'ok');
        } catch (err) {
          showToast(err.message, 'err');
        }
      };
    });

    el.querySelectorAll('[data-del-addr]').forEach((btn) => {
      btn.onclick = async () => {
        const aid = toInt(btn.dataset.delAddr);
        if (aid <= 0) return;
        const ok = await confirmDialog('Supprimer cette adresse de livraison ?', 'Supprimer');
        if (!ok) return;
        try {
          await api(`/api/addresses/${aid}`, { method: 'DELETE' });
          await reloadAddresses();
          showToast('Adresse supprimée.', 'ok');
        } catch (err) {
          showToast(err.message, 'err');
        }
      };
    });
  }

  async function reloadAddresses() {
    const data = await api('/api/addresses');
    addresses = data.addresses || [];
    renderAddresses();
  }

  function bindEvents() {
    document.querySelectorAll('#accountTabs .chip').forEach((btn) => {
      btn.onclick = () => switchTab(btn.dataset.tab);
    });

    document.getElementById('orderModal').addEventListener('click', (e) => {
      if (e.target.id === 'orderModal') e.target.classList.remove('open');
    });

    document.getElementById('logoutBtn').onclick = async () => {
      try {
        await api('/api/auth/logout', { method: 'POST' });
        setCsrfToken(null);
        window.location.href = '/';
      } catch (err) {
        showToast(err.message, 'err');
      }
    };

    document.getElementById('profileForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      showBox('profileMsg', '');
      const btn = document.getElementById('saveProfileBtn');
      btn.disabled = true;
      try {
        const data = await api('/api/account', {
          method: 'PUT',
          body: {
            full_name: document.getElementById('profName').value.trim(),
            email: document.getElementById('profEmail').value.trim(),
            phone: document.getElementById('profPhone').value.trim(),
          },
        });
        customer = data.customer;
        renderProfile();
        showBox('profileMsg', 'Profil mis à jour avec succès.', true);
      } catch (err) {
        showBox('profileMsg', err.message, false);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('addressForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      showBox('addrMsg', '');
      const id = document.getElementById('addrId').value;
      const btn = document.getElementById('saveAddrBtn');
      btn.disabled = true;
      const payload = {
        full_name: document.getElementById('addrName').value.trim(),
        phone: document.getElementById('addrPhone').value.trim(),
        wilaya_code: Number(document.getElementById('addrWilaya').value),
        city: document.getElementById('addrCity').value.trim(),
        address: document.getElementById('addrStreet').value.trim(),
        instructions: document.getElementById('addrInstr').value.trim(),
        is_default: document.getElementById('addrDefault').checked,
      };
      try {
        if (id) {
          await api(`/api/addresses/${id}`, { method: 'PUT', body: payload });
          showBox('addrMsg', 'Adresse modifiée.', true);
        } else {
          await api('/api/addresses', { method: 'POST', body: payload });
          showBox('addrMsg', 'Adresse ajoutée.', true);
        }
        await reloadAddresses();
        resetAddressForm();
      } catch (err) {
        showBox('addrMsg', err.message, false);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('cancelAddrBtn').onclick = () => resetAddressForm();

    document.getElementById('passwordForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      showBox('pwMsg', '');
      const btn = document.getElementById('savePwBtn');
      btn.disabled = true;
      try {
        const data = await api('/api/account/password', {
          method: 'PUT',
          body: {
            current_password: document.getElementById('curPw').value,
            new_password: document.getElementById('newPw').value,
            confirm_password: document.getElementById('confPw').value,
          },
        });
        document.getElementById('passwordForm').reset();
        showBox('pwMsg', data.message || 'Mot de passe mis à jour.', true);
      } catch (err) {
        showBox('pwMsg', err.message, false);
      } finally {
        btn.disabled = false;
      }
    });
  }

  function showInitError(message) {
    const listEl = document.getElementById('ordersList');
    if (!listEl) return;
    listEl.innerHTML = `
      <div class="notice-box err">
        ${esc(message || 'Impossible de charger vos données pour le moment.')}
        <div class="mt-12"><button type="button" class="auth-pill primary" id="retryAccountInit">Réessayer</button></div>
      </div>`;
    const retryBtn = document.getElementById('retryAccountInit');
    if (retryBtn) retryBtn.onclick = () => init();
  }

  async function init() {
    let me;
    try {
      me = await api('/api/auth/me');
    } catch (err) {
      if (err && err.status === 401) {
        window.location.replace('/login?redirect=account');
        return;
      }
      showInitError(err?.message || 'Erreur de connexion au serveur.');
      return;
    }

    if (!me || !me.authenticated || !me.customer) {
      window.location.replace('/login?redirect=account');
      return;
    }

    customer = me.customer;
    setCsrfToken(me.csrfToken);

    try {
      const [wilData, ordData, addrData] = await Promise.all([
        api('/api/wilayas'),
        api('/api/orders'),
        api('/api/addresses'),
      ]);

      wilayas = wilData.wilayas || [];
      orders = ordData.orders || [];
      addresses = addrData.addresses || [];

      const wlSel = document.getElementById('addrWilaya');
      wlSel.innerHTML = wilayas
        .map((w) => `<option value="${toInt(w.code)}">${esc(w.label)} (${fmt(w.fee)})</option>`)
        .join('');

      renderProfile();
      renderOrders();
      renderAddresses();
      resetAddressForm();
      bindEvents();
    } catch (err) {
      if (err && err.status === 401) {
        window.location.replace('/login?redirect=account');
        return;
      }
      renderProfile();
      showInitError(err?.message || 'Erreur lors du chargement de votre compte.');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
