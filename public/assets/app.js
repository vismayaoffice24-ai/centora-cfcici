/**
 * ==============================================================================
 * CFCICI CENTORA GOLD & DIAMONDS - MASTER APPLICATION CONTROLLER
 * ==============================================================================
 * Controls:
 * - Clean Centora Logo Intro Screen (3-second auto-transition or tap/click to skip)
 * - Two-Portal Login Gateway: Staff Login & Admin Login
 * - Showroom Suite (Collection, Coin, Jewellery, About Us) for Staff
 * - Separate Full-Page Admin Panel - Staff Management for Administrator
 * - Dynamic Live Gold Rate recalculations
 * - Customer Billing, Booking Bag, and Invoicing
 * ==============================================================================
 */

class AppController {
  constructor() {
    this.currentPage = 'collection';
    this.activeCategoryFilter = 'all';
    this.searchQuery = '';
    this.currentScreen = 'intro';
    this.introTimer = null;
    this.editingStaffCode = null;

    this.init();
  }

  init() {
    // Customer invoice link (?invoice=...): show only that bill, no login
    const _pubInv = new URLSearchParams(location.search).get('invoice');
    if (_pubInv) { window.invoiceController.openPublicInvoice(_pubInv); return; }
    this.updateHeaderRateDisplay();
    this.startRateSync();
    if (window.stateManager.sessionExpired()) { window.stateManager.logout(); }
    this.checkAuthStatus();
    this.setupEventListeners();
    this.startSessionWatch();
  }

  // Pulls the day's gold rate from the rate API when Admin chose "Approved rate API"
  async runRateSync(showMessage) {
    const sm = window.stateManager;
    const res = await sm.autoSyncRatesIfNeeded();
    if (res && res.ok) {
      this.updateHeaderRateDisplay();
      if (this.renderCurrentPage) this.renderCurrentPage();
      if (window.adminExt && document.getElementById('adminTab-pricing') && window.adminExt.renderPricing) window.adminExt.renderPricing();
      if (showMessage) this.showNotification('Gold rate synced from rate API.');
    } else if (showMessage && res) {
      this.showNotification('Rate sync failed: ' + res.reason + ' Last saved rate is still in use.');
    }
    return res;
  }

  startRateSync() {
    this.runRateSync(false);
    const mins = Math.max(5, parseInt(window.CFCICI_RATE_REFRESH_MIN, 10) || 30);
    setInterval(() => this.runRateSync(false), mins * 60 * 1000);
  }

  // Auto logout after the idle period set by Admin (default 15 minutes)
  startSessionWatch() {
    ['click', 'keydown', 'touchstart'].forEach(ev => window.addEventListener(ev, () => {
      if (window.stateManager.isLoggedIn()) window.stateManager.touchSession();
    }, { passive: true }));
    setInterval(() => {
      if (window.stateManager.isLoggedIn() && window.stateManager.sessionExpired()) {
        window.stateManager.releaseReservation();
        window.stateManager.logout();
        document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));
        this.showLoginScreen();
        alert('You were logged out after a period of inactivity. Please sign in again.');
      }
    }, 30000);
  }

  // ---------------------------------------------------------------------------
  // AUTHENTICATION & SCREEN MANAGEMENT
  // ---------------------------------------------------------------------------
  checkAuthStatus() {
    if (window.stateManager.isLoggedIn()) {
      if (window.stateManager.adminPortalAccess()) {
        this.showAdminPanel();
      } else {
        this.showMainApp();
      }
    } else {
      this.showIntroScreen();
    }
  }

  showIntroScreen() {
    this.currentScreen = 'intro';
    const introEl = document.getElementById('introScreen');
    const loginEl = document.getElementById('loginScreen');
    const appEl = document.getElementById('mainAppContainer');
    const adminEl = document.getElementById('adminAppContainer');

    if (introEl) {
      introEl.style.display = 'flex';
      introEl.classList.remove('fade-out');
    }
    if (loginEl) loginEl.style.display = 'none';
    if (appEl) appEl.style.display = 'none';
    if (adminEl) adminEl.style.display = 'none';

    // Auto-advance to login after the intro animation (about 4.8 seconds)
    if (this.introTimer) clearTimeout(this.introTimer);
    this.introTimer = setTimeout(() => {
      if (this.currentScreen === 'intro') {
        this.proceedFromIntroToLogin();
      }
    }, 4800);
  }

  proceedFromIntroToLogin() {
    if (this.introTimer) {
      clearTimeout(this.introTimer);
      this.introTimer = null;
    }
    this.currentScreen = 'login';
    const introEl = document.getElementById('introScreen');
    const loginEl = document.getElementById('loginScreen');

    if (introEl) {
      introEl.classList.add('fade-out');
      setTimeout(() => {
        introEl.style.display = 'none';
        introEl.classList.remove('fade-out');
        this.showLoginScreen();
      }, 400);
    } else {
      this.showLoginScreen();
    }
  }

  showLoginScreen() {
    this.currentScreen = 'login';
    const introEl = document.getElementById('introScreen');
    const loginEl = document.getElementById('loginScreen');
    const appEl = document.getElementById('mainAppContainer');
    const adminEl = document.getElementById('adminAppContainer');

    if (introEl) introEl.style.display = 'none';
    if (appEl) appEl.style.display = 'none';
    if (adminEl) adminEl.style.display = 'none';
    if (loginEl) {
      loginEl.style.display = 'flex';
      this.showLoginChoice();
    }
  }

  showLoginChoice() {
    this.showStaffLoginForm();
    return;
    const choiceView = document.getElementById('loginChoiceView');
    const staffView = document.getElementById('staffLoginFormView');
    const adminView = document.getElementById('adminLoginFormView');

    if (choiceView) choiceView.style.display = 'block';
    if (staffView) staffView.style.display = 'none';
    if (adminView) adminView.style.display = 'none';

    const staffErr = document.getElementById('staffLoginErrorMsg');
    if (staffErr) {
      staffErr.style.display = 'none';
      staffErr.innerText = '';
    }
    const adminErr = document.getElementById('adminLoginErrorMsg');
    if (adminErr) {
      adminErr.style.display = 'none';
      adminErr.innerText = '';
    }
  }

  showStaffRegisterForm() {
    ['loginChoiceView', 'staffLoginFormView', 'adminLoginFormView'].forEach(id => { const e = document.getElementById(id); if (e) e.style.display = 'none'; });
    const v = document.getElementById('staffRegisterView'); if (v) v.style.display = 'block';
    const m = document.getElementById('staffRegisterMsg'); if (m) m.style.display = 'none';
  }

  async handleStaffRegisterSubmit(event) {
    event.preventDefault();
    const box = document.getElementById('staffRegisterMsg');
    try {
      if (window.stateManager.cloudEnabled()) {
        await window.stateManager.serverRegister({
          name: document.getElementById('regName').value,
          phone: document.getElementById('regPhone').value,
          code: document.getElementById('regCode').value,
          password: document.getElementById('regPassword').value
        });
        document.getElementById('staffRegisterForm').reset();
        box.className = 'login-error-alert login-ok-alert';
        box.textContent = 'Request sent. You can log in once an Admin approves it.';
        box.style.display = 'block';
        return;
      }
      await window.stateManager.syncStaffFromCloud();
      window.stateManager.requestStaffRegistration({
        name: document.getElementById('regName').value,
        phone: document.getElementById('regPhone').value,
        code: document.getElementById('regCode').value,
        password: document.getElementById('regPassword').value
      });
      document.getElementById('staffRegisterForm').reset();
      box.className = 'login-error-alert login-ok-alert';
      box.textContent = 'Request sent. You can log in once an Admin approves it.';
    } catch (e) {
      box.className = 'login-error-alert';
      box.textContent = e.message;
    }
    box.style.display = 'block';
  }

  showStaffLoginForm() {
    const regView = document.getElementById('staffRegisterView'); if (regView) regView.style.display = 'none';
    const choiceView = document.getElementById('loginChoiceView');
    const staffView = document.getElementById('staffLoginFormView');
    const adminView = document.getElementById('adminLoginFormView');

    if (choiceView) choiceView.style.display = 'none';
    if (adminView) adminView.style.display = 'none';
    if (staffView) {
      staffView.style.display = 'block';
      const codeInp = document.getElementById('staffLoginCode');
      const passInp = document.getElementById('staffLoginPassword');
      if (codeInp) { codeInp.value = ''; codeInp.focus(); }
      if (passInp) passInp.value = '';
    }

    const staffErr = document.getElementById('staffLoginErrorMsg');
    if (staffErr) {
      staffErr.style.display = 'none';
      staffErr.innerText = '';
    }
  }

  showAdminLoginForm() {
    const choiceView = document.getElementById('loginChoiceView');
    const staffView = document.getElementById('staffLoginFormView');
    const adminView = document.getElementById('adminLoginFormView');

    if (choiceView) choiceView.style.display = 'none';
    if (staffView) staffView.style.display = 'none';
    if (adminView) {
      adminView.style.display = 'block';
      const userInp = document.getElementById('adminUsername');
      const passInp = document.getElementById('adminPassword');
      if (userInp) { userInp.value = ''; userInp.focus(); }
      if (passInp) passInp.value = '';
    }

    const adminErr = document.getElementById('adminLoginErrorMsg');
    if (adminErr) {
      adminErr.style.display = 'none';
      adminErr.innerText = '';
    }
  }

  async handleStaffLoginSubmit(event) {
    if (event) event.preventDefault();
    const codeInp = document.getElementById('staffLoginCode');
    const passInp = document.getElementById('staffLoginPassword');
    const errBox = document.getElementById('staffLoginErrorMsg');

    const code = (codeInp ? codeInp.value : '').trim();
    const pass = (passInp ? passInp.value : '').trim();

    if (!code || !pass) {
      if (errBox) {
        errBox.innerText = 'Please enter Staff ID / Mobile Number and Password.';
        errBox.style.display = 'block';
      }
      return;
    }

    // Always fetch the latest shared staff list first, so newly registered users can log in on any device
    const submitBtn = event && event.target && event.target.querySelector ? event.target.querySelector('button[type="submit"]') : null;
    if (window.stateManager.cloudEnabled()) {
      if (submitBtn) submitBtn.disabled = true;
      const r = await window.stateManager.serverLogin(code, pass);
      if (submitBtn) submitBtn.disabled = false;
      if (r.success) {
        if (errBox) errBox.style.display = 'none';
        if (r.user.isAdmin) { window.stateManager.syncAllFromCloud(true); this.showAdminPanel(); }
        else { window.stateManager.syncCatalogFromCloud(true); this.showMainApp(); }
      } else if (errBox) { errBox.innerText = r.message; errBox.style.display = 'block'; }
      else { alert(r.message); }
      return;
    }
    if (submitBtn) submitBtn.disabled = true;
    try { await window.stateManager.syncStaffFromCloud(); } catch (e) {}
    if (submitBtn) submitBtn.disabled = false;

    let result = window.stateManager.loginEmployee(code, pass);
    if (!result.success) {
      const adminTry = window.stateManager.loginAdmin(code, pass);
      if (adminTry.success) {
        if (errBox) errBox.style.display = 'none';
        window.stateManager.syncAllFromCloud(true);
        this.showAdminPanel();
        return;
      }
    }
    if (result.success) {
      window.stateManager.syncCatalogFromCloud(true);
      if (errBox) errBox.style.display = 'none';
      this.showMainApp();
    } else {
      if (errBox) {
        errBox.innerText = result.message;
        errBox.style.display = 'block';
      } else {
        alert(result.message);
      }
    }
  }

  async handleAdminLoginSubmit(event) {
    if (event) event.preventDefault();
    const userInp = document.getElementById('adminUsername');
    const passInp = document.getElementById('adminPassword');
    const errBox = document.getElementById('adminLoginErrorMsg');

    const user = (userInp ? userInp.value : '').trim();
    const pass = (passInp ? passInp.value : '').trim();

    if (!user || !pass) {
      if (errBox) {
        errBox.innerText = 'Please enter Administrator Username and Password.';
        errBox.style.display = 'block';
      }
      return;
    }

    const result = window.stateManager.cloudEnabled() ? await window.stateManager.serverLogin(user, pass) : window.stateManager.loginAdmin(user, pass);
    if (result.success && window.stateManager.cloudEnabled() && !result.user.isAdmin) {
      window.stateManager.logout();
      result.success = false; result.message = 'Invalid Admin credentials.';
    }
    if (result.success) {
      if (errBox) errBox.style.display = 'none';
      window.stateManager.syncAllFromCloud(true);
      this.showAdminPanel();
    } else {
      if (errBox) {
        errBox.innerText = result.message;
        errBox.style.display = 'block';
      } else {
        alert(result.message);
      }
    }
  }

  logout() {
    if (confirm('Are you sure you want to log out from this session?')) {
      window.stateManager.releaseReservation();
      window.stateManager.logout();
      this.showLoginScreen();
    }
  }

  showMainApp() {
    // Role-based routing: roles with admin-portal permissions land in the Admin Portal
    if (window.stateManager.adminPortalAccess() && !window.stateManager.canDo('website', 'view')) {
      this.showAdminPanel();
      return;
    }

    this.currentScreen = 'app';
    const introEl = document.getElementById('introScreen');
    const loginEl = document.getElementById('loginScreen');
    const appEl = document.getElementById('mainAppContainer');
    const adminEl = document.getElementById('adminAppContainer');

    if (introEl) introEl.style.display = 'none';
    if (loginEl) loginEl.style.display = 'none';
    if (adminEl) adminEl.style.display = 'none';

    if (appEl) {
      appEl.style.display = 'block';
      this.renderUserBadge();
      this.renderCurrentPage();
      this.renderCartBadge();
    }
  }

  renderUserBadge() {
    const badge = document.getElementById('headerUserBadge');
    const currentUser = window.stateManager.currentUser;
    if (!badge || !currentUser) return;

    badge.innerHTML = `
      <div class="user-session-chip">
        <span class="user-avatar-icon">👤</span>
        <div class="user-session-text">
          <span class="u-name">${currentUser.name} <span class="badge-code">${currentUser.code}</span></span>
          <span class="u-contact">${currentUser.phone ? '📞 ' + currentUser.phone : 'Global Admin'}</span>
        </div>
        ${window.stateManager.isGlobalAdmin() ? '<button type="button" class="btn-logout-small" onclick="window.app.showAdminPanel()" title="Admin Portal">⚙️ Admin Portal</button>' : ''}
        <button type="button" class="btn-logout-small" onclick="window.app.logout()" title="Logout">
          Logout 🚪
        </button>
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // SEPARATE FULL-PAGE ADMIN PANEL - STAFF MANAGEMENT
  // ---------------------------------------------------------------------------
  showAdminPanel() {
    // Strict privilege guard: staff can never access admin panel
    if (!window.stateManager.adminPortalAccess()) {
      console.warn('Unauthorized admin access attempt intercepted.');
      if (window.stateManager.isLoggedIn()) {
        this.showMainApp();
      } else {
        this.showLoginScreen();
      }
      return;
    }

    this.currentScreen = 'admin';
    const introEl = document.getElementById('introScreen');
    const loginEl = document.getElementById('loginScreen');
    const appEl = document.getElementById('mainAppContainer');
    const adminEl = document.getElementById('adminAppContainer');

    if (introEl) introEl.style.display = 'none';
    if (loginEl) loginEl.style.display = 'none';
    if (appEl) appEl.style.display = 'none';

    if (adminEl) {
      adminEl.style.display = 'block';
      this.cancelStaffEdit();
      this.renderAdminStaffTable();
      if (window.adminExt) window.adminExt.mount();
      const _sm = window.stateManager, _role = _sm.permRoleOf(_sm.currentUser) || 'Admin';
      const _t = document.getElementById('adminPanelTitle'); if (_t) _t.textContent = _role;
      const _n = document.getElementById('adminUserName'); if (_n) _n.textContent = _sm.isAdmin() ? 'Chief Administrator' : (_sm.currentUser.name || _sm.currentUser.code);
      const _r = document.getElementById('adminUserRole'); if (_r) _r.textContent = _sm.isAdmin() ? 'Super Admin' : _role;
      const sw = document.getElementById('adminToWebsiteBtn');
      if (sw) sw.style.display = window.stateManager.isGlobalAdmin() ? '' : 'none';
    }
  }

  handleAdminLogout() {
    if (confirm('Are you sure you want to log out from the Administrator Panel?')) {
      window.stateManager.logout();
      const adminEl = document.getElementById('adminAppContainer');
      if (adminEl) adminEl.style.display = 'none';
      this.showLoginScreen();
    }
  }

  renderAdminStaffTable(skipSync) {
    if (!skipSync && window.stateManager.cloudEnabled()) {
      window.stateManager.syncStaffFromCloud().then(changed => { if (changed) this.renderAdminStaffTable(true); });
    }
    const _tb = document.getElementById('adminStaffTableBody');
    if (_tb) {
      const _tbl = _tb.closest('table');
      let _b = document.getElementById('cloudStatusBanner');
      if (!_b && _tbl && _tbl.parentNode) { _b = document.createElement('div'); _b.id = 'cloudStatusBanner'; _tbl.parentNode.insertBefore(_b, _tbl); }
      if (_b) {
        const on = window.stateManager.cloudEnabled();
        _b.style.cssText = 'padding:10px 14px;margin:0 0 12px;border-radius:8px;font-size:13px;font-weight:600;' + (on ? 'background:#e8f5e8;color:#2e7d32;' : 'background:#fff3e0;color:#c62828;');
        _b.textContent = on ? '✅ Shared staff list is ON – every device and every Admin login sees this same list.'
                            : '⚠️ Shared database NOT connected – this list exists only in this browser. Add the Firebase URL in Theme settings > Shared Login Database.';
      }
    }
    const staffList = window.stateManager.getStaffNewestFirst(); // newest registration on top (by time, not by cloud key order)
    const tbody = document.getElementById('adminStaffTableBody');
    const countBadge = document.getElementById('staffTotalCount');

    if (countBadge) countBadge.innerText = staffList.length;
    if (!tbody) return;

    if (staffList.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center" style="padding: 24px; color: var(--text-muted);">No staff registered yet. Use the form above to add an employee.</td></tr>`;
      return;
    }

    tbody.innerHTML = staffList.map(s => {
      const isInactive = (s.status === 'Inactive' || s.status === 'Deactivated');
      const isPending = s.status === 'Pending';
      const statusPillClass = isInactive ? 'status-pill-inactive' : 'status-pill-active';
      const statusLabel = isPending ? 'Pending approval' : (isInactive ? 'Inactive' : 'Active');
      const toggleLabel = isPending ? '✅ Approve' : (isInactive ? '▶️ Activate' : '⏸️ Deactivate');
      const toggleClass = (isInactive || isPending) ? 'btn-table-action btn-staff-activate' : 'btn-table-action btn-staff-deactivate';

      return `
        <tr id="staff-row-${s.code}">
          <td><span class="staff-code-pill">${s.code}</span></td>
          <td>
            <strong>${s.name}</strong>
            <div class="sub-text">${s.email || `${s.code.toLowerCase()}@cfcici.com`}</div>
          </td>
          <td>📞 ${s.phone}</td>
          <td><span class="badge-role">${s.role}</span></td>
          <td><span class="status-pill ${statusPillClass}">${statusLabel}</span></td>
          <td class="staff-actions-cell">
            <button type="button" class="btn-table-action btn-edit-staff" onclick="window.app.loadStaffForEdit('${s.code}')" title="Edit details">
              ✏️ Edit
            </button>
            <button type="button" class="btn-table-action btn-pwd-staff" onclick="window.app.openAdminPasswordModal('${s.code}')" title="Set New Password">
              🔑 New Password
            </button>
            <button type="button" class="${toggleClass}" onclick="window.app.handleToggleStaffStatus('${s.code}')" title="Toggle active/inactive status">
              ${toggleLabel}
            </button>
            <button type="button" class="btn-table-action btn-del-staff" onclick="window.app.handleDeleteStaff('${s.code}')" title="Delete staff">
              🗑️ Delete
            </button>
          </td>
        </tr>
      `;
    }).join('');
  }

  handleAdminSaveStaff(event) {
    if (event) event.preventDefault();

    const name = (document.getElementById('adminStaffName').value || '').trim();
    const code = (document.getElementById('adminStaffCode').value || '').trim();
    const phone = (document.getElementById('adminStaffPhone').value || '').trim();
    const email = (document.getElementById('adminStaffEmail').value || '').trim();
    const role = (document.getElementById('adminStaffRole').value || '').trim();

    if (!name || !phone) {
      alert('Staff Full Name and Mobile Number are required.');
      return;
    }

    if (this.editingStaffCode) {
      // Edit existing staff member (ID cannot change)
      const updated = window.stateManager.updateStaff(this.editingStaffCode, {
        name,
        phone,
        email,
        role
      });
      if (updated) {
        this.showNotification(`✅ Details updated for staff: ${updated.name} (${updated.code})`);
        this.cancelStaffEdit();
        this.renderAdminStaffTable();
      }
    } else {
      // Register new staff member
      const passInp = document.getElementById('adminStaffPassword');
      const pass = (passInp ? passInp.value : '').trim();
      if (!pass) {
        alert('Please provide an initial login password for the new staff member.');
        return;
      }

      try {
        const added = window.stateManager.addStaff({
          name,
          code,
          phone,
          email,
          role,
          password: pass
        });

        this.showNotification(`✅ Registered new staff: ${added.name} (${added.code})`);
        document.getElementById('adminStaffForm').reset();
        this.renderAdminStaffTable();
      } catch (err) {
        alert(err.message);
      }
    }
  }

  loadStaffForEdit(code) {
    const staff = window.stateManager.getStaffByCode(code);
    if (!staff) return;

    this.editingStaffCode = staff.code;

    document.getElementById('adminStaffName').value = staff.name;
    document.getElementById('adminStaffPhone').value = staff.phone;
    document.getElementById('adminStaffEmail').value = staff.email || '';
    const roleSel = document.getElementById('adminStaffRole');
    const roleVal = ['Agent', 'BDM', 'BDO', 'BM', '', undefined, null].includes(staff.role) ? 'Agent/User' : staff.role;
    if (roleSel && ![...roleSel.options].some(o => o.value === roleVal)) {
      const extra = document.createElement('option'); extra.value = roleVal; extra.textContent = roleVal + ' (old role)'; extra.dataset.legacy = '1';
      roleSel.appendChild(extra);
    }
    roleSel.value = roleVal;

    const codeInp = document.getElementById('adminStaffCode');
    if (codeInp) {
      codeInp.value = staff.code;
      codeInp.disabled = true;
    }

    const titleEl = document.getElementById('staffFormTitle');
    if (titleEl) titleEl.innerText = `✏️ Edit Staff: ${staff.name} (${staff.code})`;

    const descEl = document.getElementById('staffFormDesc');
    if (descEl) descEl.innerText = 'Modify employee profile information. Staff ID cannot be altered.';

    const pwdRow = document.getElementById('staffPasswordRow');
    if (pwdRow) pwdRow.style.display = 'none';

    const editSubmitRow = document.getElementById('staffEditSubmitRow');
    if (editSubmitRow) editSubmitRow.style.display = 'flex';

    const cancelBtn = document.getElementById('btnCancelEditStaff');
    if (cancelBtn) cancelBtn.style.display = 'inline-block';

    // Scroll smoothly to form
    const formCard = document.querySelector('.staff-form-card');
    if (formCard) formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  cancelStaffEdit() {
    this.editingStaffCode = null;

    const form = document.getElementById('adminStaffForm');
    document.querySelectorAll('#adminStaffRole option[data-legacy]').forEach(o => o.remove());
    if (form) form.reset();

    const codeInp = document.getElementById('adminStaffCode');
    if (codeInp) {
      codeInp.disabled = false;
      codeInp.value = '';
    }

    const titleEl = document.getElementById('staffFormTitle');
    if (titleEl) titleEl.innerText = 'Register New Staff';

    const descEl = document.getElementById('staffFormDesc');
    if (descEl) descEl.innerText = 'Add a new showroom employee. Staff can log in with their ID and password to access the showroom portal.';

    const pwdRow = document.getElementById('staffPasswordRow');
    if (pwdRow) pwdRow.style.display = 'grid';

    const editSubmitRow = document.getElementById('staffEditSubmitRow');
    if (editSubmitRow) editSubmitRow.style.display = 'none';

    const cancelBtn = document.getElementById('btnCancelEditStaff');
    if (cancelBtn) cancelBtn.style.display = 'none';
  }

  openAdminPasswordModal(code) {
    const staff = window.stateManager.getStaffByCode(code);
    if (!staff) return;

    document.getElementById('pwdTargetStaffCodeInput').value = staff.code;
    const nameEl = document.getElementById('pwdTargetStaffName');
    if (nameEl) nameEl.innerText = staff.name;
    const codeEl = document.getElementById('pwdTargetStaffCode');
    if (codeEl) codeEl.innerText = staff.code;

    const newPwdInp = document.getElementById('newStaffPasswordInput');
    if (newPwdInp) {
      newPwdInp.value = '';
      setTimeout(() => newPwdInp.focus(), 100);
    }

    const modal = document.getElementById('adminPasswordModal');
    if (modal) modal.classList.add('active');
  }

  closeAdminPasswordModal() {
    const modal = document.getElementById('adminPasswordModal');
    if (modal) modal.classList.remove('active');
  }

  handleSaveNewStaffPassword(event) {
    if (event) event.preventDefault();
    const code = document.getElementById('pwdTargetStaffCodeInput').value;
    const newPwd = (document.getElementById('newStaffPasswordInput').value || '').trim();

    if (!newPwd) {
      alert('Please enter a valid new password.');
      return;
    }

    const success = window.stateManager.updateStaffPassword(code, newPwd);
    if (success) {
      this.closeAdminPasswordModal();
      this.showNotification(`🔑 Password successfully updated for staff ID: ${code}`);
    } else {
      alert('Failed to update staff password. Staff not found.');
    }
  }

  handleToggleStaffStatus(code) {
    const cur = window.stateManager.getStaffByCode(code);
    if (cur && cur.status === 'Pending') { window.stateManager.updateStaff(code, { status: 'Inactive' }); }
    const newStatus = window.stateManager.toggleStaffStatus(code);
    if (newStatus) {
      this.renderAdminStaffTable();
      this.showNotification(`${code} is now ${newStatus}. ${newStatus === 'Inactive' ? 'They are signed out of new logins.' : ''}`);
    }
  }

  handleDeleteStaff(code) {
    const staff = window.stateManager.getStaffByCode(code);
    if (!staff) return;

    if (confirm(`Are you sure you want to permanently delete staff member "${staff.name}" (${staff.code})?`)) {
      window.stateManager.deleteStaff(code);
      this.renderAdminStaffTable();
      this.showNotification(`🗑️ Staff member ${staff.name} deleted.`);
    }
  }

  // ---------------------------------------------------------------------------
  // NAVIGATION BETWEEN 4 REQUIRED PAGES
  // ---------------------------------------------------------------------------
  navigateTo(page) {
    this.currentPage = page;

    document.querySelectorAll('.nav-link').forEach(link => {
      link.classList.toggle('active', link.dataset.page === page);
    });

    document.querySelectorAll('.app-page-view').forEach(view => {
      view.classList.toggle('active', view.id === `view-${page}`);
    });

    this.renderCurrentPage();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  renderCurrentPage() {
    if (this.currentPage === 'collection') {
      this.renderCollectionPage();
    } else if (this.currentPage === 'coin') {
      this.renderCoinPage();
    } else if (this.currentPage === 'jewellery') {
      this.renderJewelleryPage();
    } else if (this.currentPage === 'about') {
      // About us static view
    }
  }

  // ---------------------------------------------------------------------------
  // LIVE GOLD RATE TICKER & UPDATE MODAL
  // ---------------------------------------------------------------------------
  updateHeaderRateDisplay() {
    const rates = window.stateManager.rates;
    const ticker22k = document.getElementById('tickerRate22k');
    const ticker24k = document.getElementById('tickerRate24k');
    const tickerTime = document.getElementById('tickerUpdateTime');

    if (ticker22k) ticker22k.innerText = `₹${rates.gold22k.toLocaleString('en-IN')}`;
    if (ticker24k) ticker24k.innerText = `₹${rates.gold24k.toLocaleString('en-IN')}`;
    if (tickerTime) tickerTime.innerText = rates.updatedAt;
    const tickerSrc = document.getElementById('tickerRateSrc');
    if (tickerSrc) tickerSrc.innerText = `Updated ${rates.updatedAt}` + (rates.sourceName ? ` · ${rates.sourceName}` : '');

    const modal22k = document.getElementById('editRate22kInput');
    const modal24k = document.getElementById('editRate24kInput');
    if (modal22k) modal22k.value = rates.gold22k;
    if (modal24k) modal24k.value = rates.gold24k;
  }

  openGoldRateModal() {
    if (!window.stateManager.isAdmin()) { alert('Only an Admin can change the gold rate.'); return; }
    this.updateHeaderRateDisplay();
    const modal = document.getElementById('goldRateModal');
    if (modal) modal.classList.add('active');
  }

  closeGoldRateModal() {
    const modal = document.getElementById('goldRateModal');
    if (modal) modal.classList.remove('active');
  }

  handleSaveGoldRate(event) {
    if (event) event.preventDefault();
    const rate22k = document.getElementById('editRate22kInput').value;
    const rate24k = document.getElementById('editRate24kInput').value;

    window.stateManager.updateGoldRates(rate22k, rate24k);
    window.stateManager.logAudit('Gold rate updated', `22K ${rate22k}, 24K ${rate24k}`);
    if (window.adminExt) window.adminExt.render();
    this.updateHeaderRateDisplay();
    this.closeGoldRateModal();

    this.renderCurrentPage();
    this.renderCartBadge();
    this.showNotification(`✨ Gold Rates Updated: 22K ₹${rate22k}/g | 24K ₹${rate24k}/g. All catalog prices recalculated!`);
  }

  // ---------------------------------------------------------------------------
  // JEWELLERY CATALOG (16 SKUs - ALL STRICTLY BELOW 8g / 1 PAVAN)
  // ---------------------------------------------------------------------------
  updateCategoryCounts() {
    const all = window.stateManager.shownProducts();
    const label = { all: 'All', ring: 'Rings', earring: 'Earrings', chain: 'Chains', locket: 'Lockets' };
    document.querySelectorAll('.cat-filter-btn').forEach(b => {
      const k = b.dataset.category;
      if (!label[k]) return;
      const n = k === 'all' ? all.length : all.filter(p => p.category === k).length;
      b.textContent = `${label[k]} (${n})`;
    });
  }

  renderJewelleryPage() {
    const container = document.getElementById('jewelleryGrid');
    if (!container) return;
    this.updateCategoryCounts();
    if (window.stateManager.shownProducts().length === 0) {
      container.innerHTML = '<div class="empty-catalog-msg"><p>No jewellery has been added yet. The Admin adds products under Item master.</p></div>';
      return;
    }

    let products = window.stateManager.shownProducts();

    if (this.activeCategoryFilter !== 'all') {
      products = products.filter(p => p.category === this.activeCategoryFilter);
    }

    if (this.searchQuery) {
      const q = this.searchQuery.toLowerCase();
      products = products.filter(p => 
        p.name.toLowerCase().includes(q) || 
        p.sku.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
      );
    }

    if (products.length === 0) {
      container.innerHTML = `
        <div class="empty-catalog-msg">
          <p>No jewellery items match your criteria.</p>
          <button type="button" class="btn-primary-luxury" onclick="window.app.setCategoryFilter('all')">Show all items</button>
        </div>
      `;
      return;
    }

    container.innerHTML = products.map(prod => this.buildProductCardHtml(prod)).join('');
  }

  buildProductCardHtml(prod) {
    const pricing = window.stateManager.calculatePrice(prod, 1);
    const avail = window.stateManager.availableQty(prod.id, window.stateManager.currentUser && window.stateManager.currentUser.code);
    const soldOut = avail < 1;

    return `
      <div class="product-card${soldOut ? ' is-sold-out' : ''}" id="card-${prod.id}" role="button" tabindex="0"
           onclick="window.app.openProductModal('${prod.id}')"
           onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window.app.openProductModal('${prod.id}')}">
        <div class="card-image-box">
          <img src="${prod.image}" alt="${prod.name}" class="product-img" onerror="this.style.visibility='hidden'">
          <div class="badge-overlay-top">
            <span class="badge-weight-pavan">⚖️ ${prod.weight} g</span>
            <span class="badge-purity">${prod.purity}</span>
          </div>
          ${soldOut ? '<div class="sold-out-ribbon">Out of stock</div>' : ''}
        </div>

        <div class="card-details">
          <div class="card-meta-line">
            <span class="card-sku">${prod.sku}</span>
            <span class="card-category">${prod.categoryLabel}</span>
          </div>
          <h3 class="card-title">${prod.name}</h3>
          <div class="card-price-row">
            <span class="price-label">Price today</span>
            <span class="price-val">₹${pricing.totalPrice.toLocaleString('en-IN')}</span>
          </div>
          <span class="card-view-link">View Details &rarr;</span>
        </div>
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // PRODUCT DETAILS MODAL (details open only when a product is selected)
  // ---------------------------------------------------------------------------
  openProductModal(productId) {
    const prod = window.stateManager.getProductById(productId);
    const body = document.getElementById('productModalBody');
    const modal = document.getElementById('productModal');
    if (!prod || !body || !modal) return;
    const pricing = window.stateManager.calculatePrice(prod, 1);
    const inr = n => '₹' + Number(n).toLocaleString('en-IN');

    body.innerHTML = `
      <div class="pm-image">
        <img src="${prod.image}" alt="${prod.name}" onerror="this.src='ring-1.svg'">
        <div class="pm-badges">
          <span class="badge-weight-pavan">⚖️ ${prod.weight} g net</span>
          <span class="badge-purity">${prod.purity}</span>
        </div>
      </div>
      <div class="pm-info">
        <div class="card-meta-line pm-meta">
          <span class="card-sku">${prod.sku}</span>
          <span class="card-category">${prod.categoryLabel}</span>
        </div>
        <h3 class="pm-title">${prod.name}</h3>
        <p class="pm-desc">${prod.description || ''}</p>

        <div class="card-pricing-block pm-pricing">
          <div class="price-header">
            <span class="price-label">Price today</span>
            <span class="price-val">${inr(pricing.totalPrice)}</span>
          </div>
          <div class="breakdown-table">
            <div class="b-row"><span>Gold value (${prod.weight} g × ${inr(pricing.goldRatePerGram)}/g):</span> <span>${inr(pricing.baseGoldPrice)}</span></div>
            <div class="b-row"><span>Making Charge (${pricing.makingChargePct}%):</span> <span>${inr(pricing.makingCharge)}</span></div>
            <div class="b-row text-success"><span>Discount (${pricing.discountPct}%):</span> <span>-${inr(pricing.discount)}</span></div>
            <div class="b-row"><span>Taxable Amount:</span> <span>${inr(pricing.taxableAmount)}</span></div>
            <div class="b-row"><span>GST (${pricing.gstRatePct}%):</span> <span>${inr(pricing.gstAmount)}</span></div>
            <div class="b-row b-total"><span>Final amount:</span> <strong>${inr(pricing.totalPrice)}</strong></div>
          </div>
        </div>

        <button type="button" class="btn-book-primary pm-add" ${window.stateManager.availableQty(prod.id, window.stateManager.currentUser && window.stateManager.currentUser.code) < 1 ? 'disabled' : ''} onclick="window.app.addToBag('${prod.id}')">
          <span>👜 Book this item</span>
        </button>
        <p class="pm-note">One item per invoice. Another item needs a separate booking.</p>
      </div>
    `;
    modal.classList.add('active');
  }

  closeProductModal() {
    const modal = document.getElementById('productModal');
    if (modal) modal.classList.remove('active');
  }

  setCategoryFilter(category) {
    this.activeCategoryFilter = category;
    document.querySelectorAll('.cat-filter-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.category === category);
    });
    this.renderJewelleryPage();
  }

  handleSearchInput(event) {
    this.searchQuery = (event.target.value || '').trim();
    this.renderJewelleryPage();
  }

  // ---------------------------------------------------------------------------
  // COIN PAGE (24K 999 INVESTMENT BULLION COINS: 1g, 2g, 4g, 8g)
  // ---------------------------------------------------------------------------
  renderCoinPage() {
    const container = document.getElementById('coinsGrid');
    if (!container) return;

    const coins = window.stateManager.shownCoins();
    container.innerHTML = coins.length ? coins.map(coin => this.buildProductCardHtml(coin)).join('') : '<div class="empty-catalog-msg"><p>No coins have been added yet. The Admin adds products under Item master.</p></div>';
  }

  // ---------------------------------------------------------------------------
  // COLLECTION PAGE (FEATURED CURATIONS)
  // ---------------------------------------------------------------------------
  renderCollectionPage() {
    const featuredRingsContainer = document.getElementById('featuredRingsBox');
    const featuredLocketsContainer = document.getElementById('featuredLocketsBox');

    const products = window.stateManager.shownProducts();
    const featuredRings = products.filter(p => p.category === 'ring').slice(0, 2);
    const featuredLockets = products.filter(p => p.category === 'locket').slice(0, 2);

    if (featuredRingsContainer) {
      featuredRingsContainer.innerHTML = featuredRings.map(p => this.buildProductCardHtml(p)).join('');
    }
    if (featuredLocketsContainer) {
      featuredLocketsContainer.innerHTML = featuredLockets.map(p => this.buildProductCardHtml(p)).join('');
    }
  }

  // ---------------------------------------------------------------------------
  // CART / BOOKING BAG
  // ---------------------------------------------------------------------------
  addToBag(productId) {
    const r = window.stateManager.addToCart(productId);
    if (r && r.blocked) {
      this.showNotification(r.reason === 'one-item'
        ? 'Only one item can go on an invoice. Remove the current item or finish that booking first.'
        : 'This item is out of stock.');
      return;
    }
    this.closeProductModal();
    this.renderCartBadge();
    this.showNotification('Item added. Open the Booking Bag to continue.');
  }

  renderCartBadge() {
    const badge = document.getElementById('cartBadgeCount');
    if (window.stateManager.pruneCart) window.stateManager.pruneCart();
    const cart = window.stateManager.getCartDetails();
    if (badge) {
      badge.innerText = cart.count;
      badge.style.display = cart.count > 0 ? 'inline-block' : 'none';
    }
  }

  openCartDrawer() {
    this.renderCartBadge();
    const cart = window.stateManager.getCartDetails();
    const listEl = document.getElementById('cartDrawerItemsList');
    const totalEl = document.getElementById('cartDrawerGrandTotal');
    const weightEl = document.getElementById('cartDrawerTotalWeight');

    if (listEl) {
      if (cart.items.length === 0) {
        listEl.innerHTML = `
          <div class="empty-cart-view">
            <span class="empty-icon">👜</span>
            <h4>Booking Bag is Empty</h4>
            <p>Choose one item to book for your customer.</p>
          </div>
        `;
      } else {
        listEl.innerHTML = cart.items.map(item => `
          <div class="cart-item-row">
            <img src="${item.product.image}" alt="${item.product.name}" class="cart-item-thumb">
            <div class="cart-item-info">
              <h4>${item.product.name}</h4>
              <div class="cart-item-meta">
                <span>SKU: ${item.product.sku}</span> | 
                <span>Wt: ${item.product.weight} g</span>
              </div>
              <div class="cart-item-price">₹${item.pricing.totalPrice.toLocaleString('en-IN')}</div>
              <div class="qty-control-row">
                <span class="qty-val">Qty 1</span>
                <button type="button" class="btn-remove-item" onclick="window.app.removeFromCart('${item.product.id}')">Remove</button>
              </div>
            </div>
          </div>
        `).join('');
      }
    }

    if (totalEl) totalEl.innerText = `₹${cart.grandTotal.toLocaleString('en-IN')}`;
    if (weightEl) weightEl.innerText = `${cart.totalWeight} g`;

    // Empty bag (e.g. right after an invoice): the main button becomes "Browse collection" instead of a dead "Continue".
    const ckBtn = document.getElementById('cartCheckoutBtn');
    if (ckBtn) {
      const empty = cart.items.length === 0;
      ckBtn.innerHTML = empty ? '&larr; Browse collection to book next item' : 'Continue to customer details &rarr;';
      ckBtn.dataset.empty = empty ? '1' : '';
    }

    const drawer = document.getElementById('cartDrawer');
    if (drawer) drawer.classList.add('active');
  }

  closeCartDrawer() {
    const drawer = document.getElementById('cartDrawer');
    if (drawer) drawer.classList.remove('active');
  }

  changeCartQty(productId, newQty) {
    window.stateManager.updateCartQty(productId, newQty);
    this.renderCartBadge();
    this.openCartDrawer();
  }

  removeFromCart(productId) {
    window.stateManager.removeFromCart(productId);
    this.renderCartBadge();
    this.openCartDrawer();
  }

  proceedToCustomerBilling() {
    if (window.stateManager.getCartDetails().items.length === 0) {
      this.closeCartDrawer();
      const cat = document.getElementById('productCatalog') || document.querySelector('.product-catalog, [data-catalog]');
      if (cat && cat.scrollIntoView) cat.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    this.closeCartDrawer();
    window.checkout.openCheckoutModal();
  }

  // ---------------------------------------------------------------------------
  // TOAST NOTIFICATIONS
  // ---------------------------------------------------------------------------
  showNotification(msg) {
    let toast = document.getElementById('appGlobalToast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'appGlobalToast';
      toast.className = 'app-global-toast';
      document.body.appendChild(toast);
    }
    toast.innerText = msg;
    toast.classList.add('show');
    setTimeout(() => {
      if (toast) toast.classList.remove('show');
    }, 3500);
  }

  setupEventListeners() {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));
        this.closeCartDrawer();
      }
    });

    // Guard: Prevent URL tampering to reach admin page
    window.addEventListener('hashchange', () => {
      if (location.hash === '#admin' && !window.stateManager.isAdmin()) {
        history.replaceState(null, '', ' ');
        if (window.stateManager.isLoggedIn()) {
          this.showMainApp();
        } else {
          this.showLoginScreen();
        }
      }
    });
  }
}

// Global App Instance
window.app = new AppController();
