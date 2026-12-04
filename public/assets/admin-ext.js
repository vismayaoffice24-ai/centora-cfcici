/**
 * CFCICI CENTORA - ADMIN MODULE EXTENSIONS (requirement 4.8)
 * Adds to the existing Agents screen: Stock, Pricing & Rates, Invoices & Reports,
 * Customer records and an Audit trail. Admin-only; mounted by AppController.showAdminPanel().
 */
class AdminExt {
  constructor() { this.mounted = false; this.tab = 'dashboard'; this.f = { from: '', to: '', agent: '', cat: '' }; this.custQ = ''; }
  get sm() { return window.stateManager; }
  inr(n) { return '₹' + Number(n || 0).toLocaleString('en-IN'); }
  esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  allItems() { return [...this.sm.products, ...this.sm.coins]; }

  mount() {
    if (!this.sm.adminPortalAccess()) return;
    const box = document.querySelector('.admin-content-container');
    if (!box) return;
    if (!this.mounted) {
      const agents = document.createElement('div');
      agents.id = 'adminTab-agents';
      while (box.firstChild) agents.appendChild(box.firstChild);
      box.appendChild(agents);
      const bar = document.createElement('nav');
      bar.className = 'admin-tabbar';
      bar.setAttribute('aria-label', 'Admin sections');
      const tabs = [['dashboard', 'Dashboard'], ['agents', 'User'], ['permissions', 'User Permission'], ['stock', 'Stock'], ['items', 'Item Master'], ['pricing', 'Prices & Rates'], ['invoices', 'Invoices'], ['reports', 'Reports'], ['customers', 'Customers'], ['audit', 'Audit Trail']];
      bar.innerHTML = tabs.map(([k, l]) => `<button type="button" class="admin-tab" data-tab="${k}" onclick="window.adminExt.show('${k}')">${l}</button>`).join('');
      box.insertBefore(bar, agents);
      tabs.filter(t => t[0] !== 'agents').forEach(([k]) => { const d = document.createElement('div'); d.id = 'adminTab-' + k; d.style.display = 'none'; box.appendChild(d); });
      this.mounted = true;
    }
    this.applyTabAccess();
    this.refreshBell();
    if (!this._bellTimer) {
      this._bellTimer = setInterval(() => {
        if (!this.sm.adminPortalAccess()) return;
        this.sm.initStock(); this.refreshBell();
        const a = document.activeElement;
        if (this.tab === 'stock' && !(a && a.closest && a.closest('#adminTab-stock input'))) this.renderStock();
      }, 10000);
      document.addEventListener('click', e => { const w = document.getElementById('adminBellWrap'); if (w && !w.contains(e.target)) this.closeBell(); });
      window.addEventListener('storage', () => { this.sm.initStock(); this.refreshBell(); if (this.tab === 'stock') this.renderStock(); });
    }
    this.show(this.tab);
  }

  tabMod(t) { return { agents: 'user', permissions: 'permission' }[t] || t; }
  applyTabAccess() {
    let first = null;
    document.querySelectorAll('.admin-tab').forEach(b => {
      const ok = this.sm.canDo(this.tabMod(b.dataset.tab), 'view');
      b.style.display = ok ? '' : 'none';
      if (ok && !first) first = b.dataset.tab;
    });
    if (!this.sm.canDo(this.tabMod(this.tab), 'view') && first) this.tab = first;
  }
  guard(mod, action) {
    if (this.sm.canDo(mod, action)) return true;
    alert('You do not have permission to ' + action + ' in this module. Ask the Admin to enable it in User Permission.');
    return false;
  }
  show(tab) {
    if (!this.sm.canDo(this.tabMod(tab), 'view')) { this.applyTabAccess(); tab = this.tab; }
    this.tab = tab;
    document.querySelectorAll('.admin-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    ['dashboard', 'agents', 'permissions', 'stock', 'items', 'pricing', 'invoices', 'reports', 'customers', 'audit'].forEach(k => {
      const d = document.getElementById('adminTab-' + k); if (d) d.style.display = k === tab ? 'block' : 'none';
    });
    this.render();
    if ((tab === 'reports' || tab === 'invoices' || tab === 'dashboard') && this.sm.syncInvoicesFromCloud) {
      this.sm.syncInvoicesFromCloud().then(changed => { if (changed && this.tab === tab) this.render(); });
    }
  }

  render() {
    const m = { dashboard: 'renderDashboard', permissions: 'renderPermissions', invoices: 'renderInvoices', stock: 'renderStock', items: 'renderItems', pricing: 'renderPricing', reports: 'renderReports', customers: 'renderCustomers', audit: 'renderAudit' }[this.tab];
    if (m) this[m]();
    else if (window.app) window.app.renderAdminStaffTable();
    this.refreshBell();
  }

  // ------------------------------- STOCK -------------------------------------
  thumb(p) {
    const src = p.image || '';
    return src ? `<img class="item-thumb" src="${this.esc(src)}" alt="${this.esc(p.name)}">` : '<span class="item-thumb item-thumb-empty">No image</span>';
  }
  stockStatus(st) {
    if (st.qty === 0) return '<span class="status-pill status-pill-inactive">Out of stock</span>';
    if (st.qty <= st.lowAt) return '<span class="status-pill status-pill-warn">Low stock</span>';
    return '<span class="status-pill status-pill-active">In stock</span>';
  }
  renderStock() {
    this.sm.initStock();   // always show the latest stock (it drops automatically with every invoice)
    const sm = this.sm, cap = sm.settings.weightCapGrams;
    const rows = this.allItems().map(p => {
      const st = sm.stock[p.id] || { qty: 0, total: 0, enabled: true, lowAt: 3 };
      const low = st.qty <= st.lowAt;
      return `<tr class="${low ? 'row-low-stock' : ''}">
        <td>${this.thumb(p)}</td>
        <td><span class="staff-code-pill">${this.esc(p.sku)}</span></td>
        <td><strong>${this.esc(p.name)}</strong><div class="sub-text">${this.esc(p.categoryLabel)} · ${p.weight} g · ${this.esc(p.purity)}</div></td>
        <td><input type="number" min="0" class="form-control tbl-input" value="${st.total}" onchange="window.adminExt.setTotal('${p.id}', this.value)" aria-label="Total stock for ${this.esc(p.sku)}"></td>
        <td><strong class="cur-stock">${st.qty}</strong><div class="sub-text">${st.total - st.qty} sold</div></td>
        <td><input type="number" min="0" class="form-control tbl-input" value="${st.lowAt}" onchange="window.adminExt.setMin('${p.id}', this.value)" aria-label="Minimum stock for ${this.esc(p.sku)}"></td>
        <td>${this.stockStatus(st)}</td>
        <td><label class="switch-row"><input type="checkbox" ${st.enabled ? 'checked' : ''} onchange="window.adminExt.setEnabled('${p.id}', this.checked)"> ${st.enabled ? 'Enabled' : 'Disabled'}</label></td>
      </tr>`;
    }).join('');
    const blocked = (sm.blockedProducts || []).map(p => `<tr class="row-blocked"><td></td><td><span class="staff-code-pill">${this.esc(p.sku)}</span></td><td colspan="6"><strong>${this.esc(p.name)}</strong> is blocked: ${p.weight} g is above the ${cap} g limit. It is hidden from agents.</td></tr>`).join('');
    const lowCount = sm.getLowStockItems().length;
    document.getElementById('adminTab-stock').innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header" style="justify-content:space-between;flex-wrap:wrap;gap:12px"><div><h2 class="admin-card-title">Stock</h2>
        <p class="admin-card-desc">${lowCount ? `<strong>${lowCount} item(s)</strong> have reached their minimum stock (see the bell at the top). ` : ''}<strong>Total stock</strong> is every unit received (change it when new stock arrives). <strong>Current stock</strong> is worked out automatically: total minus units sold, and it drops by one each time an invoice is raised. <strong>Minimum stock</strong> is the alert level: when current stock is equal to or below it, a Low stock message appears under the bell at the top.</p></div>
        <button type="button" class="btn-primary-luxury" style="width:auto;padding:10px 20px" onclick="window.adminExt.openItemForm()">➕ Add product</button></div>
        <div class="data-table-wrapper"><table class="admin-data-table"><thead><tr><th>Image</th><th>Design code</th><th>Item</th><th>Total stock</th><th>Current stock</th><th>Minimum stock</th><th>Status</th><th>Visibility</th></tr></thead><tbody>${rows}${blocked}</tbody></table></div>
      </div>`;
  }
  setTotal(id, v) {
    if (!this.guard('stock', 'edit')) { return; }
    const st = this.sm.stock[id] || { qty: 0, total: 0 };
    const sold = st.total - st.qty;
    let total = Math.max(0, parseInt(v, 10) || 0);
    if (total < sold) { total = sold; if (window.app) window.app.showNotification(`Total stock cannot be below the ${sold} already sold.`); }
    // current stock = total stock - sold, so new stock received is added to current automatically
    this.sm.setStock(id, { total, qty: total - sold });
    this.afterStockChange(id);
  }
  setMin(id, v) { this.sm.setStock(id, { lowAt: Math.max(0, parseInt(v, 10) || 0) }); this.afterStockChange(id); }
  setEnabled(id, on) { this.sm.setStock(id, { enabled: on }); this.renderStock(); this.refreshBell(); try { if (window.app && window.app.renderCurrentPage) window.app.renderCurrentPage(); } catch (e) {} }
  afterStockChange(id) {
    this.renderStock();
    this.refreshBell();
    const st = this.sm.stock[id], p = this.sm.getProductById(id);
    if (p && st && st.qty <= st.lowAt && window.app) window.app.showNotification(`⚠️ Low stock: ${p.name} has ${st.qty} left (minimum ${st.lowAt}).`);
  }

  // ---------------------------- NOTIFICATION BELL ----------------------------
  refreshBell() {
    const badge = document.getElementById('adminBellBadge');
    if (!badge) return;
    const n = this.sm.getLowStockItems().length;
    badge.textContent = n > 99 ? '99+' : n;
    badge.style.display = n ? 'flex' : 'none';
    const btn = document.getElementById('adminBellBtn');
    if (btn) btn.setAttribute('aria-label', n ? `Notifications, ${n} low stock` : 'Notifications');
    const panel = document.getElementById('adminBellPanel');
    if (panel && panel.style.display !== 'none') this.renderBellPanel();
  }
  renderBellPanel() {
    const panel = document.getElementById('adminBellPanel');
    if (!panel) return;
    const low = this.sm.getLowStockItems();
    panel.innerHTML = `<div class="bell-head">Notifications</div>` + (low.length
      ? low.map(x => `<button type="button" class="bell-item" onclick="window.adminExt.openLowStock()">
          <span class="bell-ico">⚠️</span>
          <span><strong>Low stock</strong><span class="bell-msg">${this.esc(x.name)} (${this.esc(x.sku)}): current stock ${x.current}, minimum stock ${x.minimum}${x.current === 0 ? ' - out of stock' : ''}.</span></span></button>`).join('')
      : '<div class="bell-empty">No notifications. Every item is above its minimum stock.</div>');
  }
  toggleBell(e) {
    if (e) e.stopPropagation();
    const panel = document.getElementById('adminBellPanel'), btn = document.getElementById('adminBellBtn');
    if (!panel) return;
    const open = panel.style.display === 'none';
    if (open) { this.sm.initStock(); this.renderBellPanel(); }
    panel.style.display = open ? 'block' : 'none';
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  closeBell() {
    const panel = document.getElementById('adminBellPanel'), btn = document.getElementById('adminBellBtn');
    if (panel) panel.style.display = 'none';
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  openLowStock() { this.closeBell(); this.show('stock'); }

  // ----------------------------- ITEM MASTER ---------------------------------
  renderItems() {
    const sm = this.sm;
    const rows = this.allItems().map(p => {
            return `<tr>
        <td>${this.thumb(p)}</td>
        <td><span class="staff-code-pill">${this.esc(p.sku)}</span></td>
        <td><strong>${this.esc(p.name)}</strong><div class="sub-text">${this.esc((p.description || '').slice(0, 80))}${(p.description || '').length > 80 ? '…' : ''}</div></td>
        <td>${this.esc(p.categoryLabel)}</td>
        <td>${p.weight} g<div class="sub-text">${this.esc(p.purity)}</div></td>
        <td>${p.makingChargePct}% / ${p.discountPct}%</td>
                <td><button type="button" class="btn-table-action btn-edit-staff" onclick="window.adminExt.openItemForm('${p.id}')">✏️ Edit</button> <button type="button" class="btn-table-action btn-del-staff" onclick="window.adminExt.deleteItem('${p.id}')">🗑️ Delete</button></td>
      </tr>`;
    }).join('') || '<tr><td colspan="7" style="padding:24px;text-align:center">No products yet. Use Add item to create the first one.</td></tr>';
    document.getElementById('adminTab-items').innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header" style="justify-content:space-between;flex-wrap:wrap;gap:12px"><div><h2 class="admin-card-title">Item master</h2>
        <p class="admin-card-desc">${this.allItems().length} item(s). Add a product with its image and details here; it appears in the showroom catalogue and in Stock straight away.</p></div>
        <button type="button" class="btn-primary-luxury" style="width:auto;padding:10px 20px" onclick="window.adminExt.openItemForm()">➕ Add item</button></div>
        <div class="data-table-wrapper"><table class="admin-data-table"><thead><tr><th>Image</th><th>Design code</th><th>Item</th><th>Category</th><th>Weight / purity</th><th>Making / discount</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>`;
  }

  openItemForm(id) {
    const sm = this.sm, cap = sm.settings.weightCapGrams;
    const cur = id ? sm.customItems.find(c => c.id === id) : null;
    this.editItemId = cur ? cur.id : null;
    this.pendingImage = cur ? cur.image : '';
    let m = document.getElementById('itemFormModal');
    if (!m) { m = document.createElement('div'); m.id = 'itemFormModal'; m.className = 'modal-overlay'; document.body.appendChild(m); }
    const v = (k, d) => this.esc(cur && cur[k] !== undefined ? cur[k] : d);
    const cats = [['ring', 'Ring'], ['earring', 'Earring'], ['chain', 'Chain'], ['locket', 'Locket'], ['coin', 'Gold coin']]
      .map(([k, l]) => `<option value="${k}" ${(cur ? cur.category : 'ring') === k ? 'selected' : ''}>${l}</option>`).join('');
    const pur = ['22K (916 BIS)', '24K (999.9 Pure)'].map(x => `<option ${(cur ? cur.purity : '22K (916 BIS)') === x ? 'selected' : ''}>${x}</option>`).join('');
    m.innerHTML = `<div class="modal-container modal-lg">
      <div class="modal-header"><h3>${cur ? '✏️ Edit item' : '➕ Add product'}</h3><button type="button" class="btn-close-modal" aria-label="Close" onclick="window.adminExt.closeItemForm()">&times;</button></div>
      <div class="modal-body">
        <form id="itemForm" onsubmit="window.adminExt.saveItem(event)">
          <div class="item-form-grid">
            <div class="item-img-col">
              <div class="item-img-preview" id="itemImgPreview">${this.pendingImage ? `<img src="${this.esc(this.pendingImage)}" alt="Product preview">` : '<span>Product image</span>'}</div>
              <label for="itemImgInput" class="btn-secondary-outline item-img-btn">Choose image</label>
              <input type="file" id="itemImgInput" accept="image/jpeg,image/png,image/webp" style="display:none" onchange="window.adminExt.pickImage(event)">
              <small class="field-hint">JPG, PNG or WebP. It is resized automatically. If you skip it, a sample picture is used.</small>
            </div>
            <div class="item-fields-col">
              <div class="form-grid-2">
                <div class="form-group"><label for="itName">Item name *</label><input id="itName" class="form-control" required value="${v('name', '')}" placeholder="e.g. Lotus Petal Ring"></div>
                <div class="form-group"><label for="itSku">Design code *</label><input id="itSku" class="form-control" required value="${v('sku', '')}" placeholder="e.g. CFC-RNG-005"></div>
              </div>
              <div class="form-grid-3">
                <div class="form-group"><label for="itCat">Category *</label><select id="itCat" class="form-control">${cats}</select></div>
                <div class="form-group"><label for="itWt">Net weight (g) *</label><input id="itWt" type="number" step="0.01" min="0.01" max="${cap}" class="form-control" required value="${v('weight', '')}" placeholder="up to ${cap}"></div>
                <div class="form-group"><label for="itPur">Purity</label><select id="itPur" class="form-control">${pur}</select></div>
              </div>
              <div class="form-grid-3">
                <div class="form-group"><label for="itMk">Making charge %</label><input id="itMk" type="number" step="0.1" min="0" class="form-control" value="${v('makingChargePct', 10)}"></div>
                <div class="form-group"><label for="itDs">Discount %</label><input id="itDs" type="number" step="0.1" min="0" class="form-control" value="${v('discountPct', 0)}"></div>
                ${cur ? '<div></div>' : `<div class="form-group"><label for="itTotal">Total stock *</label><input id="itTotal" type="number" min="0" class="form-control" required value="10"></div>`}
              </div>
              ${cur ? '' : `<div class="form-grid-3"><div class="form-group"><label for="itMin">Minimum stock</label><input id="itMin" type="number" min="0" class="form-control" value="3"><small class="field-hint">Low-stock alert starts when current stock reaches this number.</small></div></div>`}
              <div class="form-group"><label for="itDesc">Details / description</label><textarea id="itDesc" class="form-control" rows="3" placeholder="Design, finish, stones, size...">${v('description', '')}</textarea></div>
            </div>
          </div>
          <div id="itemFormErr" class="login-error-alert" style="display:none"></div>
          <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px">
            <button type="button" class="btn-secondary-outline" onclick="window.adminExt.closeItemForm()">Cancel</button>
            <button type="submit" class="btn-primary-luxury" style="width:auto;padding:10px 26px">${cur ? '💾 Save changes' : '➕ Add to item master'}</button>
          </div>
        </form>
      </div></div>`;
    m.classList.add('active');
  }
  closeItemForm() { const m = document.getElementById('itemFormModal'); if (m) m.classList.remove('active'); }
  itemErr(msg) { const e = document.getElementById('itemFormErr'); if (e) { e.textContent = msg; e.style.display = msg ? 'block' : 'none'; } }

  pickImage(e) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { this.itemErr('Please choose a JPG, PNG or WebP image.'); return; }
    if (f.size > 8 * 1024 * 1024) { this.itemErr('That image is over 8 MB. Please choose a smaller one.'); return; }
    this.itemErr('');
    const rd = new FileReader();
    rd.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 700, k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
        this.pendingImage = c.toDataURL('image/jpeg', 0.82);
        const box = document.getElementById('itemImgPreview');
        if (box) box.innerHTML = `<img src="${this.pendingImage}" alt="Product preview">`;
      };
      img.onerror = () => this.itemErr('That image could not be read. Try another file.');
      img.src = rd.result;
    };
    rd.readAsDataURL(f);
  }

  saveItem(e) {
    if (!this.guard('items', 'edit')) { if (e && e.preventDefault) e.preventDefault(); return; }
    e.preventDefault();
    const sm = this.sm, $ = id => document.getElementById(id), cap = sm.settings.weightCapGrams;
    const name = $('itName').value.trim(), sku = $('itSku').value.trim().toUpperCase();
    const weight = parseFloat($('itWt').value), category = $('itCat').value, purity = $('itPur').value;
    if (!name || !sku) { this.itemErr('Item name and design code are required.'); return; }
    if (!(weight > 0) || !(weight <= cap)) { this.itemErr(`Net weight must be above 0 and up to ${cap} g.`); return; }
    const lim = (sm.settings.categoryLimits || {})[category];
    if (lim !== undefined && lim !== '' && lim !== null) {
      const inCat = this.allItems().filter(x => x.category === category && x.id !== this.editItemId).length;
      if (inCat >= parseInt(lim, 10)) {
        const lbl = { ring: 'Ring', earring: 'Earring', chain: 'Chain', locket: 'Locket', coin: 'Gold coin' }[category] || category;
        this.itemErr(`${lbl} limit reached: only ${lim} item(s) are allowed. Increase the Item count for ${lbl} in Pricing to add more.`);
        return;
      }
    }
    const all = [...this.allItems(), ...(sm.blockedProducts || [])];
    if (all.some(x => String(x.sku).toUpperCase() === sku && x.id !== this.editItemId)) { this.itemErr(`Design code ${sku} is already used. Please use a different one.`); return; }
    const labels = { ring: 'Ring', earring: 'Earring', chain: 'Chain', locket: 'Locket', coin: 'Gold coin' };
    const sample = category === 'coin' ? 'coin-1g.svg' : `${category}-1.svg`;
    const data = {
      name, sku, category, categoryLabel: labels[category] || category, weight, purity,
      goldPurityKarat: (category === 'coin' || purity.includes('24K')) ? 24 : 22,
      makingChargePct: parseFloat($('itMk').value) || 0, discountPct: parseFloat($('itDs').value) || 0,
      image: this.pendingImage || sample, description: $('itDesc').value.trim(),
      productType: 'SVL', visible: true
    };
    const prev = JSON.stringify(sm.customItems);
    let id = this.editItemId;
    if (id) {
      const i = sm.customItems.findIndex(c => c.id === id);
      if (i < 0) return;
      sm.customItems[i] = Object.assign({}, sm.customItems[i], data);
    } else {
      id = 'cm-' + Date.now().toString(36);
      sm.customItems.push(Object.assign({ id, createdAt: new Date().toISOString() }, data));
    }
    if (!sm.saveCustomItems()) {
      sm.customItems = JSON.parse(prev);
      this.itemErr('Browser storage is full. Use a smaller image or delete some items.');
      return;
    }
    if (!this.editItemId) {
      const total = Math.max(0, parseInt($('itTotal').value, 10) || 0), min = Math.max(0, parseInt($('itMin').value, 10) || 0);
      sm.stock[id] = { qty: total, total, enabled: true, lowAt: min };
      sm.saveStock();
    }
    sm.logAudit(this.editItemId ? 'Item updated' : 'Item added', `${sku} ${name}`);
    sm.rebuildCatalog();
    this.closeItemForm();
    if (window.app && window.app.renderCurrentPage) window.app.renderCurrentPage();
    if (window.app) window.app.showNotification(this.editItemId ? `✅ ${name} updated.` : `✅ ${name} added to item master and stock.`);
    this.render();
  }

  deleteItem(id) {
    if (!this.guard('items', 'delete')) { return; }
    const sm = this.sm, it = sm.customItems.find(c => c.id === id);
    if (!it) return;
    if (!confirm(`Delete "${it.name}" (${it.sku}) from the item master? Invoices already raised are not changed.`)) return;
    sm.customItems = sm.customItems.filter(c => c.id !== id);
    sm.saveCustomItems();
    delete sm.stock[id];
    sm.reservations = sm.reservations.filter(r => r.productId !== id);
    sm.saveStock();
    sm.logAudit('Item deleted', `${it.sku} ${it.name}`);
    sm.rebuildCatalog();
    if (window.app && window.app.renderCurrentPage) window.app.renderCurrentPage();
    this.render();
  }

  // ------------------------------ PRICING ------------------------------------
  renderPricing() {
    const sm = this.sm, s = sm.settings, r = sm.rates;
    const cats = [['ring', 'Ring'], ['earring', 'Earring'], ['chain', 'Chain'], ['locket', 'Locket'], ['coin', 'Gold coin']];
    const counts = {};
    this.allItems().forEach(p => { counts[p.category] = (counts[p.category] || 0) + 1; });
    const catRows = cats.map(([k, l]) => {
      const c = (s.categoryPricing || {})[k] || {};
      return `<tr><td><strong>${l}</strong></td>
        <td><input type="number" step="1" min="0" class="form-control tbl-input" id="cl-${k}" value="${(s.categoryLimits || {})[k] ?? ''}" placeholder="No limit" title="Maximum items allowed in the Item master for this category"><div class="sub-text">Now: ${counts[k] || 0} item(s)</div></td></tr>`;
    }).join('');
    document.getElementById('adminTab-pricing').innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header"><div><h2 class="admin-card-title">Daily gold rate</h2>
        <p class="admin-card-desc">Last updated ${this.esc(r.updatedAt)}. A new rate applies to every item straight away; invoices already raised keep their locked rate.</p></div></div>
        <form onsubmit="window.adminExt.saveRates(event)" class="form-grid-3">
          <div class="form-group"><label for="ar22">22K rate (₹ per gram)</label><input id="ar22" type="number" min="1000" max="25000" class="form-control" value="${r.gold22k}" required></div>
          <div class="form-group"><label for="ar24">24K rate (₹ per gram)</label><input id="ar24" type="number" min="1000" max="25000" class="form-control" value="${r.gold24k}" required></div>
          <div class="form-group"><label for="arsrc">Rate source</label><select id="arsrc" class="form-control"><option value="manual" ${s.rateSource === 'manual' ? 'selected' : ''}>Set manually by Admin</option><option value="api" ${s.rateSource === 'api' ? 'selected' : ''}>Approved rate API (auto daily sync)</option></select></div>
          <div><button type="submit" class="btn-primary-luxury" style="width:auto;padding:10px 24px">Save rate</button>
          <button type="button" class="btn-action-small" style="margin-left:8px" onclick="window.adminExt.syncRateNow()">Sync now</button></div>
        </form>
        <p class="admin-card-desc" style="margin-top:10px">${s.rateSource === 'api'
          ? (window.CFCICI_RATE_API ? 'Rate is fetched automatically from the rate API. Source: ' + this.esc(r.sourceName || 'not synced yet') + '. If the API is down, the last saved rate stays in use.' : 'Rate API URL is empty. Add it in Theme settings > Gold rate sync.')
          : 'Rate is set manually. Choose "Approved rate API" and Save to switch to automatic sync.'}</p>
      </div>
      <div class="admin-card">
        <div class="admin-card-header"><div><h2 class="admin-card-title">Price parameters</h2>
        <p class="admin-card-desc">Final amount = gold value (rate × weight) + making charge − discount + GST.</p></div></div>
        <form onsubmit="window.adminExt.saveParams(event)">
          <div class="form-grid-3">
            <div class="form-group"><label for="pcap">Weight limit (grams, items can weigh up to 8 g)</label><input id="pcap" type="number" step="0.01" min="1" max="8" class="form-control" value="${s.weightCapGrams}" required><small class="field-hint">Maximum 8 g (8 g is allowed).</small></div>
            <div class="form-group"><label for="pgst">GST (%)</label><input id="pgst" type="number" step="0.1" min="0" class="form-control" value="${s.gstPct}" required></div>
            <div class="form-group"><label for="phsn">HSN code (jewellery)</label><input id="phsn" class="form-control" value="${this.esc(s.hsnCode)}"></div>
            <div class="form-group"><label for="phsnc">HSN code (coins)</label><input id="phsnc" class="form-control" value="${this.esc(s.hsnCoin)}"></div>
            <div class="form-group"><label for="pres">Billing time limit (minutes, fixed)</label><input id="pres" type="number" class="form-control" value="10" disabled title="Every booking must be completed within 10 minutes"></div>
            <div class="form-group"><label for="pses">Agent idle logout (minutes)</label><input id="pses" type="number" min="5" max="120" class="form-control" value="${s.sessionTimeoutMinutes}"></div>
          </div>
          <h3 class="admin-card-title" style="font-size:16px;margin:8px 0">Item count by category</h3>
          <p class="admin-card-desc">Item count = the maximum number of items allowed in each category of the Item master (blank = no limit).</p>
          <div class="data-table-wrapper"><table class="admin-data-table"><thead><tr><th>Category</th><th>Item count</th></tr></thead><tbody>${catRows}</tbody></table></div>
          <button type="submit" class="btn-primary-luxury" style="width:auto;padding:10px 24px;margin-top:14px">Save price parameters</button>
        </form>
      </div>`;
  }
  saveRates(e) {
    if (!this.guard('pricing', 'edit')) { if (e && e.preventDefault) e.preventDefault(); return; }
    e.preventDefault();
    const sm = this.sm;
    sm.updateGoldRates(document.getElementById('ar22').value, document.getElementById('ar24').value);
    sm.settings.rateSource = document.getElementById('arsrc').value; sm.saveSettings();
    sm.logAudit('Gold rate updated', `22K ${sm.rates.gold22k}, 24K ${sm.rates.gold24k}`);
    window.app.updateHeaderRateDisplay();
    window.app.showNotification('Gold rate saved.');
    this.renderPricing();
    if (sm.settings.rateSource === 'api') window.app.runRateSync(true);
  }
  async syncRateNow() {
    const sm = this.sm;
    if (sm.settings.rateSource !== 'api') { window.app.showNotification('Set Rate source to "Approved rate API" and Save first.'); return; }
    const res = await window.app.runRateSync(true);
    if (res && res.ok) sm.logAudit('Gold rate synced from API', `22K ${sm.rates.gold22k}, 24K ${sm.rates.gold24k}`);
  }
  saveParams(e) {
    if (!this.guard('pricing', 'edit')) { if (e && e.preventDefault) e.preventDefault(); return; }
    e.preventDefault();
    const $ = id => document.getElementById(id), cp = {};
    ['ring', 'earring', 'chain', 'locket', 'coin'].forEach(k => {
    });
    const cl = {};
    ['ring', 'earring', 'chain', 'locket', 'coin'].forEach(k => {
      const v = $('cl-' + k).value.trim();
      if (v !== '' && parseInt(v, 10) >= 0) cl[k] = parseInt(v, 10);
    });
    this.sm.updateSettings({
      categoryLimits: cl,
      weightCapGrams: Math.min(8, parseFloat($('pcap').value) || 8), gstPct: parseFloat($('pgst').value) || 0,
      hsnCode: $('phsn').value.trim(), hsnCoin: $('phsnc').value.trim(),
      reservationMinutes: 10, sessionTimeoutMinutes: parseInt($('pses').value, 10) || 15,
      categoryPricing: cp
    });
    this.sm.initStock();
    window.app.showNotification('Price parameters saved.');
    this.renderPricing();
  }

  // ----------------------------- REPORTS -------------------------------------
  filtered() {
    const f = this.f;
    return this.sm.getAllInvoices().filter(i => {
      const d = i.createdAt.slice(0, 10);
      if (f.from && d < f.from) return false;
      if (f.to && d > f.to) return false;
      if (f.agent && i.employee.code !== f.agent) return false;
      if (f.cat && i.items[0].product.category !== f.cat) return false;
      return true;
    });
  }
  filtersHtml() {
    const f = this.f;
    const agents = this.sm.getAllStaff().map(s => `<option value="${s.code}" ${f.agent === s.code ? 'selected' : ''}>${this.esc(s.name)} (${s.code})</option>`).join('');
    const cats = ['ring', 'earring', 'chain', 'locket', 'coin'].map(c => `<option value="${c}" ${f.cat === c ? 'selected' : ''}>${c[0].toUpperCase() + c.slice(1)}</option>`).join('');
    return `<div class="report-filters">
          <div class="form-group"><label for="rf-from">From</label><input type="date" id="rf-from" class="form-control" value="${f.from}" onchange="window.adminExt.setFilter('from', this.value)"></div>
          <div class="form-group"><label for="rf-to">To</label><input type="date" id="rf-to" class="form-control" value="${f.to}" onchange="window.adminExt.setFilter('to', this.value)"></div>
          <div class="form-group"><label for="rf-agent">Agent</label><select id="rf-agent" class="form-control" onchange="window.adminExt.setFilter('agent', this.value)"><option value="">All agents</option>${agents}</select></div>
          <div class="form-group"><label for="rf-cat">Category</label><select id="rf-cat" class="form-control" onchange="window.adminExt.setFilter('cat', this.value)"><option value="">All</option>${cats}</select></div>
        </div>`;
  }

  // ----------------------------- INVOICES ------------------------------------
  renderInvoices() {
    const list = this.filtered();
    const total = list.reduce((a, i) => a + i.summary.grandTotal, 0);
    const rows = list.map(i => `<tr>
      <td><strong>${this.esc(i.invoiceNo || i.bookingRef)}</strong><div class="sub-text">${this.esc(i.displayDate)}</div></td>
      <td>${this.esc(i.customer.fullName)}<div class="sub-text">+91 ${this.esc(i.customer.phone)}</div></td>
      <td>${this.esc(i.employee.name)}<div class="sub-text">${this.esc(i.employee.code)}</div></td>
      <td>${this.esc(i.items[0].product.name)}<div class="sub-text">${this.esc(i.items[0].product.categoryLabel)} · ${i.summary.totalWeight} g</div></td>
      <td><strong>${this.inr(i.summary.grandTotal)}</strong></td>
      <td><span class="status-pill status-pill-active">${this.esc(i.status)}</span><div class="sub-text">${this.esc(i.paymentMethod)}</div></td>
      <td><button type="button" class="btn-action-small" onclick="window.invoiceController.displayInvoice('${i.bookingRef}')">View</button> <button type="button" class="btn-action-small" onclick="window.adminExt.downloadInvoice('${i.bookingRef}')">Download</button></td></tr>`).join('') || '<tr><td colspan="7" style="padding:24px;text-align:center">No invoices match these filters.</td></tr>';
    document.getElementById('adminTab-invoices').innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header"><div><h2 class="admin-card-title">Invoices</h2>
        <p class="admin-card-desc">${list.length} invoice(s), ${this.inr(total)} in total.</p></div></div>
        ${this.filtersHtml()}
        <div class="report-actions">
          <button type="button" class="btn-primary-luxury" style="width:auto;padding:10px 20px" onclick="window.adminExt.downloadZip()">Download invoices (ZIP of PDFs)</button>
        </div>
        <div class="data-table-wrapper"><table class="admin-data-table"><thead><tr><th>Invoice</th><th>Customer</th><th>Agent</th><th>Item</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>`;
  }

  // ----------------------------- REPORTS (SALES REPORT) ----------------------
  renderReports() {
    const list = this.filtered();
    const total = list.reduce((a, i) => a + i.summary.grandTotal, 0);
    const byAgent = {};
    list.forEach(i => { const k = `${i.employee.name} (${i.employee.code})`; byAgent[k] = byAgent[k] || { n: 0, amt: 0 }; byAgent[k].n++; byAgent[k].amt += i.summary.grandTotal; });
    const agentRows = Object.entries(byAgent).map(([k, v]) => `<tr><td>${this.esc(k)}</td><td>${v.n}</td><td>${this.inr(v.amt)}</td></tr>`).join('') || '<tr><td colspan="3">No bookings in this selection.</td></tr>';
    const rows = list.map(i => { const it = i.items[0], p = it.pricing || {}; return `<tr>
      <td>${this.esc(i.createdAt.slice(0, 10))}</td>
      <td><strong>${this.esc(i.invoiceNo || i.bookingRef)}</strong></td>
      <td>${this.esc(i.customer.fullName)}</td>
      <td><span class="staff-code-pill">${this.esc(i.customer.code || '')}</span></td>
      <td>${this.esc(i.employee.name)}</td>
      <td><span class="staff-code-pill">${this.esc(i.employee.code)}</span></td>
      <td>${this.esc(it.product.name)}<div class="sub-text">${this.esc(it.product.categoryLabel)} · ${this.esc(i.summary.totalWeight)} g</div></td>
      <td>${this.inr(p.goldRatePerGram)}</td>
      <td><strong>${this.inr(i.summary.grandTotal)}</strong></td></tr>`; }).join('') || '<tr><td colspan="9" style="padding:24px;text-align:center">No sales match these filters.</td></tr>';
    document.getElementById('adminTab-reports').innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header"><div><h2 class="admin-card-title">Sales Report</h2>
        <p class="admin-card-desc">${list.length} sale(s), ${this.inr(total)} in total.</p></div></div>
        ${this.filtersHtml()}
        <div class="report-actions">
          <button type="button" class="btn-secondary-outline" onclick="window.adminExt.exportCsv()">Export CSV / Excel</button>
        </div>
        <div class="data-table-wrapper"><table class="admin-data-table"><thead><tr><th>Date</th><th>Voucher Number</th><th>Customer Name</th><th>Customer Code</th><th>Agent Name</th><th>Agent Code</th><th>Item</th><th>Rate (per g)</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>
      <div class="admin-card">
        <div class="admin-card-header"><div><h2 class="admin-card-title">By agent</h2></div></div>
        <div class="data-table-wrapper"><table class="admin-data-table"><thead><tr><th>Agent</th><th>Bookings</th><th>Value</th></tr></thead><tbody>${agentRows}</tbody></table></div>
      </div>`;
  }
  setFilter(k, v) { this.f[k] = v; if (this.tab === 'invoices') this.renderInvoices(); else this.renderReports(); }

  // ----------------------------- DASHBOARD -----------------------------------
  renderDashboard() {
    const sm = this.sm, inv = sm.getAllInvoices();
    const today = new Date().toISOString().slice(0, 10);
    const tInv = inv.filter(i => i.createdAt.slice(0, 10) === today);
    const sum = l => l.reduce((a, i) => a + i.summary.grandTotal, 0);
    const users = sm.getAllStaff(), active = users.filter(u => u.status === 'Active').length;
    const pending = users.filter(u => u.status === 'Pending').length;
    const low = sm.getLowStockItems().length, r = sm.rates || {};
    const card = (l, v, sub) => `<div class="admin-card" style="flex:1 1 200px;margin:0"><p class="admin-card-desc" style="margin:0">${l}</p><h2 class="admin-card-title" style="font-size:26px;margin:6px 0 2px">${v}</h2><div class="sub-text">${sub || ''}</div></div>`;
    const recent = inv.slice(0, 5).map(i => `<tr><td><strong>${this.esc(i.invoiceNo || i.bookingRef)}</strong></td><td>${this.esc(i.customer.fullName)}</td><td>${this.esc(i.employee.name)}</td><td>${this.esc(i.items[0].product.name)}</td><td>${this.inr(i.summary.grandTotal)}</td></tr>`).join('') || '<tr><td colspan="5" style="padding:24px;text-align:center">No invoices yet.</td></tr>';
    document.getElementById('adminTab-dashboard').innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:14px;margin-bottom:18px">
        ${card("Today's sales", this.inr(sum(tInv)), tInv.length + ' invoice(s)')}
        ${card('Total sales', this.inr(sum(inv)), inv.length + ' invoice(s)')}
        ${card('Users', active, pending ? pending + ' awaiting approval' : 'active')}
        ${card('Customers', sm.customers.length, 'registered')}
        ${card('Low stock', low, low ? 'item(s) need restocking' : 'all stocked')}
        ${card('Gold rate / g', '22K ' + this.inr(r.gold22k), '24K ' + this.inr(r.gold24k))}
      </div>
      <div class="admin-card">
        <div class="admin-card-header"><div><h2 class="admin-card-title">Recent invoices</h2></div></div>
        <div class="data-table-wrapper"><table class="admin-data-table"><thead><tr><th>Invoice</th><th>Customer</th><th>Agent</th><th>Item</th><th>Amount</th></tr></thead><tbody>${recent}</tbody></table></div>
      </div>`;
  }

  // ----------------------------- USER PERMISSION -----------------------------
  // ----- matrix UI: pick a role, toggle View/Create/Edit/Delete/Approve/Export per module -----
  renderPermissions() {
    const sm = this.sm, perms = sm.getRolePerms(), roles = sm.permRoles();
    this.permRole = this.permRole || roles[1];
    const r = this.permRole, locked = r === 'Global Admin', cur = perms[r] || {};
    const chips = roles.map(x => `<button type="button" class="admin-tab ${x === r ? 'active' : ''}" onclick="window.adminExt.pickPermRole('${this.esc(x)}')">${this.esc(x)}</button>`).join('');
    const head = sm.permActions().map(a => `<th style="text-align:center;text-transform:capitalize">${a}</th>`).join('');
    const rows = sm.permModules().map(([k, l]) => `<tr><td><strong>${l}</strong></td>${sm.permActions().map(a => `<td style="text-align:center"><input type="checkbox" data-mod="${k}" data-act="${a}" aria-label="${this.esc(r)} ${a} ${l}" ${(cur[k] || []).includes(a) ? 'checked' : ''} ${locked ? 'disabled' : ''}></td>`).join('')}</tr>`).join('');
    document.getElementById('adminTab-permissions').innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header"><div><h2 class="admin-card-title">User Permission</h2>
        <p class="admin-card-desc">Select a role, then enable or disable what it can do in each module. Changes apply to everyone with that role after Save. Global Admin always has full access.</p></div></div>
        <nav class="admin-tabbar" aria-label="Roles">${chips}</nav>
        <div class="data-table-wrapper"><table class="admin-data-table"><thead><tr><th>Module / Page</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
        <div class="report-actions">
          <button type="button" class="btn-primary-luxury" style="width:auto;padding:10px 20px" onclick="window.adminExt.savePerms()" ${locked ? 'disabled' : ''}>Save changes</button>
          <button type="button" class="btn-secondary-outline" onclick="window.adminExt.resetPerms()">Reset to default</button>
        </div>
      </div>`;
  }
  pickPermRole(r) { this.permRole = r; this.renderPermissions(); }
  savePerms() {
    if (!this.guard('permission', 'edit')) return;
    const sm = this.sm, all = Object.assign({}, sm.getRolePerms()), out = {};
    document.querySelectorAll('#adminTab-permissions input[type=checkbox]').forEach(c => { if (c.checked) (out[c.dataset.mod] = out[c.dataset.mod] || []).push(c.dataset.act); });
    all[this.permRole] = out;
    sm.settings.rolePerms = all; sm.saveSettings();
    sm.logAudit('User permissions updated', `${this.permRole}: ${Object.keys(out).length} modules`);
    window.app.showNotification('Permissions saved.');
  }
  resetPerms() {
    if (!this.guard('permission', 'edit')) return;
    delete this.sm.settings.rolePerms; this.sm.saveSettings();
    this.sm.logAudit('User permissions reset to default', '');
    this.renderPermissions();
  }

  async downloadInvoice(ref) {
    if (!this.guard('invoices', 'export')) return;
    const inv = this.sm.getInvoiceByRef(ref);
    if (!inv) { alert('Invoice not found.'); return; }
    if (typeof html2pdf === 'undefined') { alert('PDF library did not load. Check your internet connection and try again.'); return; }
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-10000px;top:0;width:820px;background:#fff';
    host.innerHTML = `<div id="zipSheet">${window.invoiceController.buildInvoiceHtml(inv)}</div>`;
    document.body.appendChild(host);
    try {
      await html2pdf().set({ margin: [6, 6, 6, 6], filename: `Invoice-${(inv.invoiceNo || inv.bookingRef).replace(/[\\/]/g, '-')}.pdf`, image: { type: 'jpeg', quality: 0.95 }, html2canvas: { scale: 2, useCORS: true }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' } }).from(host.firstElementChild).save();
      this.sm.logAudit('Invoice downloaded', inv.invoiceNo || inv.bookingRef);
    } catch (err) { console.error(err); alert('Could not download the invoice. Please try again.'); }
    finally { host.remove(); }
  }
  exportCsv() {
    if (!this.guard('reports', 'export')) { return; }
    const list = this.filtered();
    if (!list.length) { alert('Nothing to export for these filters.'); return; }
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const head = ['Voucher No', 'Date', 'Agent code', 'Agent', 'Customer code', 'Customer', 'Phone', 'Item', 'Design code', 'Category', 'Purity', 'Net weight g', 'Gold rate', 'Gold value', 'Making', 'Discount', 'GST', 'Total', 'HSN', 'Payment', 'Status'];
    const rows = list.map(i => { const it = i.items[0], p = it.pricing; return [i.invoiceNo, i.createdAt.slice(0, 10), i.employee.code, i.employee.name, i.customer.code, i.customer.fullName, i.customer.phone, it.product.name, it.product.sku, it.product.categoryLabel, p.purity, p.weight, p.goldRatePerGram, p.baseGoldPrice, p.makingCharge, p.discount, p.gstAmount, p.totalPrice, i.hsn, i.paymentMethod, i.status].map(q).join(','); });
    this.saveBlob(new Blob(['\ufeff' + [head.map(q).join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8' }), `cfcici-invoices-${new Date().toISOString().slice(0, 10)}.csv`);
    this.sm.logAudit('Invoice report exported', `${list.length} rows`);
  }

  async downloadZip() {
    if (!this.guard('invoices', 'export')) { return; }
    const list = this.filtered();
    if (!list.length) { alert('No invoices to download for these filters.'); return; }
    if (typeof JSZip === 'undefined' || typeof html2pdf === 'undefined') { alert('PDF/ZIP libraries did not load. Check your internet connection and try again.'); return; }
    if (list.length > 60 && !confirm(`${list.length} invoices will be rendered. This may take a while. Continue?`)) return;
    const zip = new JSZip();
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-10000px;top:0;width:820px;background:#fff';
    document.body.appendChild(host);
    const btn = document.querySelector('#adminTab-invoices .report-actions .btn-primary-luxury');
    try {
      for (let n = 0; n < list.length; n++) {
        if (btn) btn.textContent = `Preparing ${n + 1} of ${list.length}...`;
        host.innerHTML = `<div id="zipSheet">${window.invoiceController.buildInvoiceHtml(list[n])}</div>`;
        const blob = await html2pdf().set({ margin: [6, 6, 6, 6], image: { type: 'jpeg', quality: 0.95 }, html2canvas: { scale: 2, useCORS: true }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' } }).from(host.firstElementChild).outputPdf('blob');
        zip.file(`Invoice-${(list[n].invoiceNo || list[n].bookingRef).replace(/[\/]/g, '-')}.pdf`, blob);
      }
      const out = await zip.generateAsync({ type: 'blob' });
      this.saveBlob(out, `cfcici-invoices-${this.f.from || new Date().toISOString().slice(0, 10)}.zip`);
      this.sm.logAudit('Invoice ZIP downloaded', `${list.length} invoices`);
    } catch (e) { console.error(e); alert('Could not build the ZIP. Please try again.'); }
    finally { host.remove(); this.renderInvoices(); }
  }

  saveBlob(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ----------------------------- CUSTOMERS -----------------------------------
  renderCustomers() {
    const q = this.custQ.toLowerCase();
    const list = this.sm.getCustomersNewestFirst().filter(c => !q || `${c.firstName} ${c.lastName} ${c.phone} ${c.code}`.toLowerCase().includes(q));
    const rows = list.map(c => `<tr><td><span class="staff-code-pill">${this.esc(c.code)}</span></td>
      <td><strong>${this.esc(c.salutation)} ${this.esc(c.firstName)} ${this.esc(c.lastName)}</strong><div class="sub-text">${this.esc(c.email || '')}</div></td>
      <td>+91 ${this.esc(c.phone)}</td><td>${this.esc(c.address)}</td>
      <td>${c.kycType === 'Aadhar' ? 'Aadhaar' : 'PAN'}: ${this.esc(c.kycNumber)}</td>
      <td>${c.kycDocPreview ? `<button type="button" class="btn-action-small" onclick="window.adminExt.openKyc('${c.code}')">View document</button>` : 'None'}</td></tr>`).join('') || '<tr><td colspan="6" style="padding:24px;text-align:center">No customers found.</td></tr>';
    document.getElementById('adminTab-customers').innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header"><div><h2 class="admin-card-title">Customer records</h2>
        <p class="admin-card-desc">Personal data and KYC are visible to Admin only. Opening a KYC document is recorded in the audit trail.</p></div></div>
        <div class="form-group" style="max-width:360px"><label for="custSearch">Search by name, phone or code</label><input id="custSearch" class="form-control" value="${this.esc(this.custQ)}" oninput="window.adminExt.custQ=this.value;window.adminExt.renderCustomers();this.focus();this.setSelectionRange(this.value.length,this.value.length)"></div>
        <div class="data-table-wrapper"><table class="admin-data-table"><thead><tr><th>Code</th><th>Name</th><th>Phone</th><th>Address</th><th>KYC</th><th>Document</th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>`;
  }
  openKyc(code) {
    const c = this.sm.customers.find(x => x.code === code);
    if (!c || !c.kycDocPreview) return;
    this.sm.logAudit('KYC document viewed', code);
    const w = window.open('', '_blank');
    if (!w) { alert('Allow pop-ups to view the document.'); return; }
    w.document.write(c.kycDocPreview.startsWith('data:application/pdf')
      ? `<iframe src="${c.kycDocPreview}" style="border:0;width:100%;height:100vh"></iframe>`
      : `<img src="${c.kycDocPreview}" style="max-width:100%">`);
  }

  // ------------------------------- AUDIT -------------------------------------
  renderAudit() {
    const rows = this.sm.audit.map(a => `<tr><td>${new Date(a.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td><td>${this.esc(a.actor)}</td><td>${this.esc(a.action)}</td><td class="sub-text">${this.esc(a.detail)}</td></tr>`).join('') || '<tr><td colspan="4" style="padding:24px;text-align:center">No activity yet.</td></tr>';
    document.getElementById('adminTab-audit').innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header"><div><h2 class="admin-card-title">Audit trail</h2><p class="admin-card-desc">All changes from every day (${this.sm.audit.length} records, newest first): agents, stock, rates, pricing, customer data and exports.</p></div></div>
        <div class="data-table-wrapper"><table class="admin-data-table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>`;
  }
}
window.adminExt = new AdminExt();

// Admin session restored on page load: app.js ran before this file, so mount now.
if (window.stateManager && window.stateManager.adminPortalAccess() && window.app && window.app.currentScreen === 'admin') window.adminExt.mount();
