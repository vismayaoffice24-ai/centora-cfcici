/**
 * CFCICI CENTORA - CHECKOUT & BILLING ENGINE
 * Flow (per requirement document 4.3 - 4.6):
 *   1. Stock is reserved for this agent when billing opens (10-minute hold, auto-released).
 *   2. Customer lookup by phone (returning customers auto-fill and stay editable).
 *   3. Customer details + KYC (Aadhaar or PAN, format validated, JPG/PNG/PDF upload).
 *   4. Price summary with the gold rate locked + mandatory confirmation tick-box.
 *   5. Customer phone OTP verification.
 *   6. Payment is converted to a loan by CFCICI (no payment in the portal) -> invoice raised.
 */
const KYC_MAX_BYTES = 2 * 1024 * 1024; // 2 MB (limit to be agreed with Centora)
const KYC_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];
const OTP_MAX_SENDS = 3; // simple OTP rate limit per booking

class CheckoutController {
  constructor() {
    this.currentCustomer = null;
    this.currentOtp = null;
    this.otpTimerInterval = null;
    this.otpSecondsLeft = 60;
    this.otpSends = 0;
    this.kycDocData = null;
    this.kycDocName = '';
    this.lockedCart = null;
    this.holdTimer = null;
    this.completed = false;
  }

  inr(n) { return '₹' + Number(n).toLocaleString('en-IN'); }
  esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  // ---------------------------------------------------------------------------
  // OPEN / CLOSE + STOCK HOLD
  // ---------------------------------------------------------------------------
  openCheckoutModal() {
    const sm = window.stateManager;
    const user = sm.currentUser;
    if (!user) { alert('Please log in to proceed with billing.'); window.app.showLoginScreen(); return; }

    const cartData = sm.getCartDetails();
    if (!cartData.items.length) { alert('Your booking bag is empty. Choose one item to begin.'); return; }

    const item = cartData.items[0].product;
    this.holdLabel = `${item.sku || item.id} ${item.name || ''}`.trim();
    const hold = sm.reserve(item.id);
    if (!hold) {
      sm.clearCart(); window.app.renderCartBadge();
      alert('Sorry, this item was just booked or is on hold for another agent. Please choose another item.');
      return;
    }

    this.completed = false;
    this.lockedCart = null;
    this.otpSends = 0;
    // The 10 minutes are counted from this fixed moment. Only the real clock ends the booking.
    this.holdProductId = item.id;
    this.holdDeadline = hold.expiresAt;

    const staffBadgeEl = document.getElementById('checkoutStaffBadge');
    if (staffBadgeEl) {
      staffBadgeEl.innerHTML = `
        <div class="staff-booking-card">
          <div class="staff-avatar">👤</div>
          <div class="staff-details">
            <span class="staff-label">Booking by agent</span>
            <div class="staff-name">${this.esc(user.name)} <span class="badge-code">${this.esc(user.code)}</span></div>
            <div class="staff-contact">📞 ${this.esc(user.phone || '')}</div>
          </div>
        </div>
        <div class="hold-banner" id="holdBanner"></div>`;
    }

    this.resetForm();
    this.renderCheckoutSummary(cartData);
    this.startHoldTimer();
    const modal = document.getElementById('checkoutModal');
    if (modal) modal.classList.add('active');
  }

  startHoldTimer() {
    clearInterval(this.holdTimer);
    const tick = () => {
      const sm = window.stateManager;
      const el = document.getElementById('holdBanner');
      const timeUp = !this.holdDeadline || Date.now() >= this.holdDeadline;
      // Hold missing from storage (sync, other tab, saving details...) but time is NOT over: silently put it back
      let r = sm.getMyReservation();
      if (!r && !timeUp && !this.completed) r = sm.restoreReservation(this.holdProductId, this.holdDeadline);
      if (!r && !timeUp && !this.completed) r = { expiresAt: this.holdDeadline };
      if (timeUp && !this.completed) r = null;
      if (!r) {
        clearInterval(this.holdTimer);
        this.holdTimer = null; this._tick = null;
        this.removeTimerPill();
        if (!this.completed) {
          // Real 10 minutes are over: the booking is cancelled and the item goes back to stock
          this.closeCheckoutModal(true);
          this.resetForm();
          this.currentOtp = null; this.lockedCart = null; this.holdDeadline = null;
          sm.clearCart(); window.app.renderCartBadge();
          sm.logAudit('Booking cancelled (10 min time limit over)', this.holdLabel || '');
          window.app.showNotification('⏱️ Booking timed out. The item was released back to stock.');
        }
        return;
      }
      const left = Math.max(0, Math.round((r.expiresAt - Date.now()) / 1000));
      const clock = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
      if (el) el.innerHTML = `🔒 Item reserved for you. Billing time left: <strong>${clock}</strong>`;
      // Always-visible billing countdown (stays on top of the price summary and OTP screens)
      let pill = document.getElementById('billingTimerPill');
      if (!pill) { pill = document.createElement('div'); pill.id = 'billingTimerPill'; pill.setAttribute('role', 'timer'); document.body.appendChild(pill); }
      pill.className = 'billing-timer-pill' + (left <= 60 ? ' is-urgent' : '');
      pill.innerHTML = `⏱️ Billing time left <strong>${clock}</strong> <span class="bt-total">of ${window.stateManager.settings.reservationMinutes} min</span>`;
    };
    this._tick = tick;
    tick();
    this.holdTimer = setInterval(tick, 1000);
    if (!this._holdWatch) {
      // Browsers slow down timers in background tabs: re-check the moment the agent comes back
      this._holdWatch = true;
      const again = () => { if (this._tick) this._tick(); };
      document.addEventListener('visibilitychange', () => { if (!document.hidden) again(); });
      window.addEventListener('focus', again);
    }
  }

  removeTimerPill() { const p = document.getElementById('billingTimerPill'); if (p) p.remove(); }

  closeCheckoutModal(keepCart) {
    clearInterval(this.holdTimer); this.holdTimer = null; this._tick = null;
    this.removeTimerPill();
    const modal = document.getElementById('checkoutModal');
    if (modal) modal.classList.remove('active');
    this.closePriceSummary();
    this.closeOtpModal();
    if (!this.completed) window.stateManager.releaseReservation();
  }

  resetForm() {
    this.currentCustomer = null;
    this.kycDocData = null;
    this.kycDocName = '';
    const $ = id => document.getElementById(id);
    if ($('customerLookupPhone')) $('customerLookupPhone').value = '';
    if ($('customerLookupResult')) { $('customerLookupResult').innerHTML = ''; $('customerLookupResult').className = 'lookup-result-box'; }
    const reg = $('newCustomerForm');
    if (reg) { reg.reset(); reg.style.display = 'none'; }
    const ex = $('existingCustomerCard');
    if (ex) { ex.style.display = 'none'; ex.innerHTML = ''; }
    ['aadharDocPreview', 'panDocPreview'].forEach(id => { const e = $(id); if (e) { e.style.display = 'none'; e.src = ''; } });
    ['aadharDocName', 'panDocName'].forEach(id => { const e = $(id); if (e) e.textContent = ''; });
    this.handleKycTypeChange('Aadhar');
  }

  renderCheckoutSummary(cartData) {
    const el = document.getElementById('checkoutItemsSummary');
    if (!el) return;
    const it = cartData.items[0];
    el.innerHTML = `
      <div class="summary-items-list">
        <div class="checkout-summary-row">
          <div class="summary-prod-meta">
            <span class="summary-sku">${this.esc(it.product.sku)}</span>
            <span class="summary-name">${this.esc(it.product.name)}</span>
            <span class="summary-wt">${it.product.weight} g · ${this.esc(it.pricing.purity)}</span>
          </div>
          <div class="summary-prod-price">${this.inr(it.pricing.totalPrice)}</div>
        </div>
      </div>
      <p class="one-item-note">One item per invoice. A second item needs a separate booking.</p>`;
  }

  // ---------------------------------------------------------------------------
  // STEP 1: CUSTOMER LOOKUP
  // ---------------------------------------------------------------------------
  async handleCustomerLookup() {
    const raw = (document.getElementById('customerLookupPhone').value || '').trim();
    const phone = raw.replace(/[^0-9]/g, '').slice(-10);
    const resultBox = document.getElementById('customerLookupResult');
    const regForm = document.getElementById('newCustomerForm');
    const existingCard = document.getElementById('existingCustomerCard');

    if (!/^[6-9]\d{9}$/.test(phone)) {
      resultBox.className = 'lookup-result-box warning';
      resultBox.textContent = 'Enter a valid 10-digit Indian mobile number.';
      return;
    }

    resultBox.className = 'lookup-result-box info';
    resultBox.textContent = 'Searching customer records...';
    const found = await window.stateManager.findCustomerByPhoneShared(phone);
    if (found) {
      this.currentCustomer = found;
      resultBox.className = 'lookup-result-box success';
      resultBox.innerHTML = `<div class="found-header"><span>✅ <strong>Saved customer found.</strong> Details filled in below.</span>
        <button type="button" class="btn-text-link" onclick="window.checkout.switchToEditCustomer()">Edit details</button></div>`;
      regForm.style.display = 'none';
      existingCard.style.display = 'block';
      existingCard.innerHTML = `
        <div class="existing-cust-inner">
          <div class="cust-row"><span class="label">Customer code</span><span class="val highlight">${this.esc(found.code)}</span></div>
          <div class="cust-row"><span class="label">Name</span><span class="val"><strong>${this.esc(found.salutation)} ${this.esc(found.firstName)} ${this.esc(found.lastName)}</strong></span></div>
          <div class="cust-row"><span class="label">Mobile</span><span class="val">+91 ${this.esc(found.phone)}</span></div>
          ${found.email ? `<div class="cust-row"><span class="label">Email</span><span class="val">${this.esc(found.email)}</span></div>` : ''}
          <div class="cust-row"><span class="label">Address</span><span class="val">${this.esc(found.address)}</span></div>
          <div class="cust-row"><span class="label">KYC</span><span class="val badge-kyc">${this.esc(found.kycType)}: ${this.esc(this.maskKyc(found.kycNumber))}</span></div>
          <div class="cust-action-row">
            <button type="button" class="btn-primary-luxury" onclick="window.checkout.showPriceSummary()">Continue to price summary &rarr;</button>
          </div>
        </div>`;
    } else {
      this.currentCustomer = null;
      resultBox.className = 'lookup-result-box info';
      resultBox.innerHTML = 'ℹ️ <strong>New customer.</strong> Fill in the details and KYC below.';
      existingCard.style.display = 'none';
      regForm.style.display = 'block';
      regForm.reset();
      document.getElementById('newCustPhone').value = phone;
      document.getElementById('newCustCode').value = await window.stateManager.nextCustomerCode();
      this.handleKycTypeChange('Aadhar');
    }
  }

  maskKyc(n) {
    n = String(n || '');
    return n.length > 4 ? 'X'.repeat(n.length - 4) + n.slice(-4) : n;
  }

  switchToEditCustomer() {
    const c = this.currentCustomer;
    if (!c) return;
    const $ = id => document.getElementById(id);
    $('existingCustomerCard').style.display = 'none';
    $('newCustomerForm').style.display = 'block';
    $('newCustSalutation').value = c.salutation === 'Mrs.' ? 'Mrs.' : 'Mr.';
    $('newCustFirstName').value = c.firstName || '';
    $('newCustLastName').value = c.lastName || '';
    $('newCustEmail').value = c.email || '';
    $('newCustCode').value = c.code || '';
    $('newCustPhone').value = c.phone || '';
    $('newCustAddress').value = c.address || '';
    const type = c.kycType || 'Aadhar';
    const rad = document.querySelector(`input[name="kycTypeRadio"][value="${type}"]`);
    if (rad) rad.checked = true;
    this.handleKycTypeChange(type);
    (type === 'Aadhar' ? $('aadharNumberInput') : $('panNumberInput')).value = c.kycNumber || '';
    this.kycDocData = c.kycDocPreview || null;
    this.kycDocName = c.kycDocName || '';
    const nm = type === 'Aadhar' ? $('aadharDocName') : $('panDocName');
    if (nm && (this.kycDocData || c.hasKycDoc)) nm.textContent = this.kycDocName || 'Document on file (upload again only to replace it)';
  }

  // ---------------------------------------------------------------------------
  // KYC
  // ---------------------------------------------------------------------------
  handleKycTypeChange(type) {
    const a = document.getElementById('aadharFieldsBox'), p = document.getElementById('panFieldsBox');
    if (a) a.style.display = type === 'Aadhar' ? 'block' : 'none';
    if (p) p.style.display = type === 'PAN' ? 'block' : 'none';
  }

  handleKycFileUpload(event, type) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;
    if (!KYC_TYPES.includes(file.type)) {
      alert('Only JPG, PNG or PDF files are accepted for KYC.');
      input.value = ''; return;
    }
    if (file.size > KYC_MAX_BYTES) {
      alert('File is too large. Maximum size is 2 MB.');
      input.value = ''; return;
    }
    const reader = new FileReader();
    reader.onload = async e => {
      let data = e.target.result;
      if (file.type !== 'application/pdf') data = await this.shrinkImage(data);
      this.kycDocData = data;
      this.kycDocName = file.name;
      const prev = document.getElementById(type === 'Aadhar' ? 'aadharDocPreview' : 'panDocPreview');
      const nm = document.getElementById(type === 'Aadhar' ? 'aadharDocName' : 'panDocName');
      if (nm) nm.textContent = file.name;
      if (prev) {
        if (file.type === 'application/pdf') { prev.style.display = 'none'; }
        else { prev.src = this.kycDocData; prev.style.display = 'block'; }
      }
    };
    reader.readAsDataURL(file);
  }

  // Shrinks a KYC photo to ~1200px JPEG (about 100-250 KB) so it fits in browser storage
  shrinkImage(dataUrl) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          const max = 1200, k = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          const g = c.getContext('2d');
          g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
          g.drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.75));
        } catch (err) { resolve(dataUrl); }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  validAadhaar(v) { return /^[2-9]\d{11}$/.test(String(v).replace(/\s|-/g, '')); }
  validPan(v) { return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(v).toUpperCase()); }

  // ---------------------------------------------------------------------------
  // SAVE CUSTOMER (new or edited)
  // ---------------------------------------------------------------------------
  handleRegisterCustomer(event) {
    if (event) event.preventDefault();
    const $ = id => document.getElementById(id);
    const salutation = $('newCustSalutation').value;
    const firstName = $('newCustFirstName').value.trim();
    const lastName = $('newCustLastName').value.trim();
    const email = $('newCustEmail').value.trim();
    const phone = $('newCustPhone').value.replace(/[^0-9]/g, '').slice(-10);
    const address = $('newCustAddress').value.trim();
    const kycType = (document.querySelector('input[name="kycTypeRadio"]:checked') || {}).value || 'Aadhar';

    if (!firstName || !phone || !address) { alert('First name, phone and address are required.'); return; }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { alert('Please enter a valid email address.'); $('newCustEmail').focus(); return; }

    let kycNumber;
    if (kycType === 'Aadhar') {
      kycNumber = $('aadharNumberInput').value.replace(/\s|-/g, '');
      if (!this.validAadhaar(kycNumber)) { alert('Aadhaar must be 12 digits and cannot start with 0 or 1.'); $('aadharNumberInput').focus(); return; }
    } else {
      kycNumber = $('panNumberInput').value.trim().toUpperCase();
      if (!this.validPan(kycNumber)) { alert('PAN format is 5 letters, 4 digits, 1 letter (for example ABCDE1234F).'); $('panNumberInput').focus(); return; }
    }
    if (!this.kycDocData && !(this.currentCustomer && this.currentCustomer.hasKycDoc)) { alert(`Please upload an image or PDF of the ${kycType === 'Aadhar' ? 'Aadhaar' : 'PAN'} card.`); return; }

    try {
      this.currentCustomer = window.stateManager.saveOrUpdateCustomer({
        code: $('newCustCode').value.trim(), salutation, firstName, lastName, email, phone, address,
        kycType, kycNumber, kycDocPreview: this.kycDocData, kycDocName: this.kycDocName
      });
    } catch (err) {
      console.error(err);
      alert('Could not save the customer: ' + (err && err.message ? err.message : err));
      return;
    }
    try { window.stateManager.logAudit('Customer saved', this.currentCustomer.code); } catch (err) { console.warn(err); }
    this.showPriceSummary();
  }

  // ---------------------------------------------------------------------------
  // STEP 2: PRICE SUMMARY + MANDATORY CONFIRMATION (rate locked here)
  // ---------------------------------------------------------------------------
  showPriceSummary() {
    if (!this.currentCustomer) { alert('Select or save a customer first.'); return; }
    const cart = window.stateManager.getCartDetails();
    if (!cart.items.length) { alert('No item in the booking bag. Please add an item and try again.'); return; }
    this.lockedCart = cart; // price and rate frozen from this moment
    const it = cart.items[0], p = it.pricing, inr = n => this.inr(n);
    document.getElementById('priceSummaryBody').innerHTML = `
      <div class="ps-item"><strong>${this.esc(it.product.name)}</strong><span>${this.esc(it.product.sku)} · ${this.esc(p.purity)}</span></div>
      <table class="ps-table">
        <tr><td>Gold rate (per gram)</td><td>${inr(p.goldRatePerGram)}</td></tr>
        <tr><td>Net weight</td><td>${p.weight} g</td></tr>
        <tr><td>Gold value</td><td>${inr(p.baseGoldPrice)}</td></tr>
        <tr><td>Making charge (${p.makingChargePct}%)</td><td>+ ${inr(p.makingCharge)}</td></tr>
        <tr><td>Discount (${p.discountPct}%)</td><td>− ${inr(p.discount)}</td></tr>
        <tr><td>Taxable amount</td><td>${inr(p.taxableAmount)}</td></tr>
        <tr><td>GST (${p.gstRatePct}%)</td><td>+ ${inr(p.gstAmount)}</td></tr>
        <tr class="ps-total"><td>Final payable amount</td><td>${inr(p.totalPrice)}</td></tr>
      </table>
      <p class="ps-lock">The rate and price are locked once you confirm, and the invoice will match this screen.</p>
      <label class="ps-check"><input type="checkbox" id="priceConfirmCheck" onchange="document.getElementById('btnPriceProceed').disabled=!this.checked">
        <span>I have checked the gold rate, weight, making charge, discount, tax and final amount with the customer, and they agree.</span></label>`;
    const btn = document.getElementById('btnPriceProceed');
    btn.disabled = true;
    document.getElementById('priceSummaryModal').classList.add('active');
  }

  closePriceSummary() {
    const m = document.getElementById('priceSummaryModal');
    if (m) m.classList.remove('active');
  }

  confirmPriceAndProceed() {
    const chk = document.getElementById('priceConfirmCheck');
    if (!chk || !chk.checked) { alert('Please tick the confirmation box to continue.'); return; }
    this.closePriceSummary();
    this.initiateOtpStep();
  }

  // ---------------------------------------------------------------------------
  // STEP 3: OTP
  // ---------------------------------------------------------------------------
  get otpApi() { return String(window.CFCICI_OTP_API || '').trim().replace(/\/+$/, ''); }

  async initiateOtpStep() {
    if (!this.currentCustomer) return;
    if (this.otpSends >= OTP_MAX_SENDS) { alert('OTP limit reached for this booking. Please start a new booking.'); return; }
    const c = this.currentCustomer;
    const live = !!this.otpApi;
    const hint = document.getElementById('otpDemoHint');
    if (hint) hint.style.display = live ? 'none' : '';

    if (live) {
      // REAL SMS: the server generates, sends and stores the OTP. The browser never sees it.
      try {
        const r = await fetch(this.otpApi + '/send-otp', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + window.stateManager.authToken() },
          body: JSON.stringify({ phone: String(c.phone).replace(/\D/g, '').slice(-10) })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success) { alert(d.message || 'Could not send OTP. Please try again.'); return; }
      } catch (e) { alert('Network error while sending OTP. Please try again.'); return; }
      this.currentOtp = null;
    } else {
      this.currentOtp = String(Math.floor(100000 + Math.random() * 900000));
      this.showSmsSimulatorBanner(c.phone, this.currentOtp);
      const h = document.getElementById('quickFillOtpVal'); if (h) h.innerText = this.currentOtp;
    }
    this.otpSends++;
    this.otpSecondsLeft = 60;
    this.otpExpired = false;
    document.getElementById('otpTargetPhone').innerText = `+91 ${c.phone}`;
    document.getElementById('otpTargetName').innerText = `${c.salutation} ${c.firstName} ${c.lastName}`.trim();
    for (let i = 1; i <= 6; i++) { const inp = document.getElementById(`otpDigit${i}`); if (inp) inp.value = ''; }
    document.getElementById('otpModal').classList.add('active');
    document.getElementById('otpDigit1').focus();
    this.startOtpTimer();
  }

  showSmsSimulatorBanner(phone, code) {
    let b = document.getElementById('smsSimulatorBanner');
    if (!b) { b = document.createElement('div'); b.id = 'smsSimulatorBanner'; b.className = 'sms-simulator-banner'; document.body.appendChild(b); }
    b.innerHTML = `<div class="sms-icon">📲</div><div class="sms-content"><div class="sms-sender">DEMO SMS · to +91 ${this.esc(phone)}</div>
      <div class="sms-text">Your CFCICI purchase OTP is <strong class="sms-code">${code}</strong>. Valid for 1 minute. Do not share.</div></div>
      <button type="button" class="sms-fill-btn" onclick="window.checkout.quickFillOtp('${code}')">Auto-fill</button>
      <button type="button" class="sms-close-btn" onclick="this.parentElement.classList.remove('visible')">×</button>`;
    b.classList.add('visible');
    setTimeout(() => b.classList.remove('visible'), 15000);
  }

  quickFillOtp(code) {
    code = code || this.currentOtp; if (!code) return;
    for (let i = 0; i < 6; i++) { const inp = document.getElementById(`otpDigit${i + 1}`); if (inp) inp.value = code[i] || ''; }
    document.getElementById('otpDigit6').focus();
  }

  startOtpTimer() {
    clearInterval(this.otpTimerInterval);
    const t = document.getElementById('otpTimerDisplay'), r = document.getElementById('btnResendOtp');
    if (r) r.disabled = true;
    this.otpTimerInterval = setInterval(() => {
      this.otpSecondsLeft--;
      if (t) t.innerText = `00:${this.otpSecondsLeft < 10 ? '0' : ''}${Math.max(0, this.otpSecondsLeft)}`;
      if (this.otpSecondsLeft <= 0) { clearInterval(this.otpTimerInterval); this.currentOtp = null; this.otpExpired = true; if (t) t.innerText = 'Expired'; if (r) r.disabled = false; }
    }, 1000);
  }

  resendOtp() { this.initiateOtpStep(); }

  closeOtpModal() {
    clearInterval(this.otpTimerInterval);
    const m = document.getElementById('otpModal'); if (m) m.classList.remove('active');
    const sb = document.getElementById('smsSimulatorBanner'); if (sb) sb.classList.remove('visible');
  }

  // ---------------------------------------------------------------------------
  // STEP 4: CONFIRM -> INVOICE (payment converted to loan by CFCICI)
  // ---------------------------------------------------------------------------
  async verifyOtpAndConfirmOrder() {
    let code = '';
    for (let i = 1; i <= 6; i++) code += (document.getElementById(`otpDigit${i}`).value || '').trim();
    if (code.length !== 6) { alert('Enter the complete 6-digit OTP.'); return; }
    if (this.otpApi) {
      if (this.otpExpired) { alert('This OTP has expired. Please resend.'); return; }
      try {
        const r = await fetch(this.otpApi + '/verify-otp', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + window.stateManager.authToken() },
          body: JSON.stringify({ phone: String(this.currentCustomer.phone).replace(/\D/g, '').slice(-10), otp: code })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success) { alert(d.message || 'Incorrect OTP. Please check the code the customer received.'); return; }
      } catch (e) { alert('Network error while verifying OTP. Please try again.'); return; }
    } else {
      if (!this.currentOtp) { alert('This OTP has expired. Please resend.'); return; }
      if (code !== this.currentOtp) { alert('Incorrect OTP. Please check the code the customer received.'); return; }
    }

    const sm = window.stateManager;
    if (this.holdDeadline && Date.now() < this.holdDeadline && !sm.getMyReservation()) sm.restoreReservation(this.holdProductId, this.holdDeadline);
    if (!this.holdDeadline || Date.now() >= this.holdDeadline || !sm.getMyReservation()) { alert('The 10-minute billing time is over and this booking is cancelled. Please start the booking again.'); this.closeCheckoutModal(); sm.clearCart(); window.app.renderCartBadge(); return; }

    this.completed = true;
    const user = sm.currentUser;
    const cartData = this.lockedCart || sm.getCartDetails();
    this.closeOtpModal();
    this.closeCheckoutModal();

    const invoice = sm.createInvoice({
      employee: { code: user.code, name: user.name, phone: user.phone, role: user.role },
      customer: this.currentCustomer,
      items: cartData.items,
      summary: cartData
    });
    sm.logAudit('Invoice raised', invoice.invoiceNo);
    sm.clearCart();
    window.app.renderCartBadge();
    if (window.app.closeCartDrawer) window.app.closeCartDrawer();
    window.invoiceController.displayInvoice(invoice.bookingRef);
  }
}

window.checkout = new CheckoutController();
