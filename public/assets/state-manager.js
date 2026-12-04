/**
 * ==============================================================================
 * CFCICI CENTORA GOLD & DIAMONDS - STATE MANAGER
 * ==============================================================================
 * Handles state for:
 * - Products & Coins (Configured in Shopify Theme Editor via section blocks)
 * - Dynamic Live Gold Rates (22K, 24K, Silver)
 * - User Master / Staff Accounts (Persistent, solves disappearing employee issue)
 * - Customer Database (Lookup by phone, KYC Aadhar/PAN)
 * - Cart / Booking Bag
 * - Invoices & Booking History
 * ==============================================================================
 */

// Storage keys for browser persistent data
const STORAGE_KEYS = {
  STAFF: 'CFCICI_STAFF_V2',
  CUSTOMERS: 'CFCICI_CUSTOMERS_V2',
  INVOICES: 'CFCICI_INVOICES_V2',
  RATES: 'CFCICI_RATES_V2',
  CURRENT_USER: 'CFCICI_CURRENT_USER_V2',
  CART: 'CFCICI_CART_V2',
  SETTINGS: 'CFCICI_SETTINGS_V1',
  STOCK: 'CFCICI_STOCK_V1',
  RESERVATIONS: 'CFCICI_RESERVATIONS_V1',
  AUDIT: 'CFCICI_AUDIT_V1',
  ITEMS: 'CFCICI_ITEMS_V1',
  INV_SEQ: 'CFCICI_INVSEQ_V1'
};

// Admin-controlled pricing parameters (Requirement 4.5 / 4.8)
const DEFAULT_SETTINGS = {
  weightCapGrams: 8,          // every item must weigh 8 g or LESS (up to and including the cap)
  gstPct: 3,                  // GST on gold jewellery
  hsnCode: '7113',            // HSN for gold jewellery (7118 for coins)
  hsnCoin: '7118',
  reservationMinutes: 10,     // stock hold timeout (Req 4.3)
  sessionTimeoutMinutes: 15,  // agent idle timeout (Req 4.1)
  categoryPricing: {},        // { ring: {making: 10, discount: 2}, ... }
  categoryLimits: {},         // { ring: 7, earring: 4, ... } max items allowed per category in the Item master (blank = no limit)
  itemPricing: {},            // { productId: {making, discount} }
  rateSource: 'manual'        // manual | api
};

// Default Staff accounts for Employee Login & Billing Demo
const DEFAULT_STAFF = [
  {
    code: "CFC-EMP101",
    username: "rahul",
    password: "123",
    name: "Rahul Menon",
    phone: "+91 98470 12345",
    email: "rahul.m@cfcici.com",
    role: "CFCICI Staff",
    status: "Active",
    joinedDate: "2024-03-15",
    totalBookings: 18
  },
  {
    code: "CFC-EMP102",
    username: "ananya",
    password: "123",
    name: "Ananya Nair",
    phone: "+91 97455 67890",
    email: "ananya.n@cfcici.com",
    role: "Agent/User",
    status: "Active",
    joinedDate: "2024-05-10",
    totalBookings: 24
  },
  {
    code: "CFC-EMP103",
    username: "vishnu",
    password: "123",
    name: "Vishnu Prasad",
    phone: "+91 94471 23456",
    email: "vishnu.p@cfcici.com",
    role: "Agent/User",
    status: "Active",
    joinedDate: "2024-08-01",
    totalBookings: 12
  }
];

// Default Sample Customers for Phone Lookup & Verification Demo
const DEFAULT_CUSTOMERS = [
  {
    code: "CFC-CUST-1001",
    salutation: "Mr.",
    firstName: "Suresh",
    lastName: "Kurup",
    phone: "9847011223",
    address: "TC 14/820, Panampilly Nagar, Ernakulam, Kochi - 682036",
    kycType: "Aadhar",
    kycNumber: "7829-4102-9938",
    kycDocPreview: "",
    registeredAt: "2026-09-12"
  },
  {
    code: "CFC-CUST-1002",
    salutation: "Mrs.",
    firstName: "Lakshmi",
    lastName: "Pillai",
    phone: "9447188220",
    address: "House No 42, Kakkanad Supra Enclave, Kochi - 682021",
    kycType: "PAN",
    kycNumber: "ABCDE1234F",
    kycDocPreview: "",
    registeredAt: "2026-10-05"
  }
];

class StateManager {
  constructor() {
    this.initSettings();
    this.initRates();
    this.initStaff();
    this.initCustomItems();
    this.initProducts();
    this.initCustomers();
    this.initInvoices();
    this.initCurrentUser();
    this.initCart();
    this.initStock();
  }

  // ---------------------------------------------------------------------------
  // ADMIN SETTINGS, AUDIT TRAIL
  // ---------------------------------------------------------------------------
  initSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS) || 'null');
      this.settings = Object.assign({}, DEFAULT_SETTINGS, saved || {});
    } catch (e) { this.settings = Object.assign({}, DEFAULT_SETTINGS); }
    this.clampWeightCap();
    try { this.audit = JSON.parse(localStorage.getItem(STORAGE_KEYS.AUDIT) || '[]'); } catch (e) { this.audit = []; }
  }

  // Weight limit can never be above 8 g (an item of exactly 8 g is allowed)
  clampWeightCap() {
    const c = parseFloat(this.settings.weightCapGrams);
    this.settings.weightCapGrams = (c > 0 && c <= 8) ? c : 8;
    // Billing time limit is fixed at 10 minutes for every booking (whatever an older saved setting says)
    this.settings.reservationMinutes = 10;
  }

  saveSettings() { localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(this.settings)); this.cloudPushDoc('settings', this.settings); }

  logAudit(action, detail) {
    const actor = this.currentUser ? `${this.currentUser.name} (${this.currentUser.code})` : 'System';
    this.audit.unshift({ at: new Date().toISOString(), actor, action, detail: detail || '' });
    // Every day's records are kept (no fixed count limit). Only if the browser storage is completely full,
    // the oldest 10% are dropped so that new activity can still be saved.
    for (;;) {
      try { localStorage.setItem(STORAGE_KEYS.AUDIT, JSON.stringify(this.audit)); break; }
      catch (e) {
        if (this.audit.length <= 1) break;
        this.audit.length = Math.floor(this.audit.length * 0.9);
      }
    }
  }

  updateSettings(patch) {
    Object.assign(this.settings, patch);
    this.saveSettings();
    this.initProducts();
    this.logAudit('Pricing settings changed', JSON.stringify(patch));
  }

  // ---------------------------------------------------------------------------
  // STOCK & 10-MINUTE RESERVATION (no double-booking)
  // ---------------------------------------------------------------------------
  initStock() {
    try { this.stock = JSON.parse(localStorage.getItem(STORAGE_KEYS.STOCK) || '{}'); } catch (e) { this.stock = {}; }
    try { this.reservations = JSON.parse(localStorage.getItem(STORAGE_KEYS.RESERVATIONS) || '[]'); } catch (e) { this.reservations = []; }
    const all = [...this.products, ...this.coins];
    let changed = false;
    all.forEach(p => {
      if (!this.stock[p.id]) { this.stock[p.id] = { qty: 10, total: 10, enabled: true, lowAt: 3 }; changed = true; }
      const st = this.stock[p.id];
      // total stock (all units received) must never be below current stock
      if (typeof st.total !== 'number' || st.total < st.qty) { st.total = Math.max(st.qty, st.total || 0); changed = true; }
      if (typeof st.lowAt !== 'number') { st.lowAt = 3; changed = true; }
    });
    // Drop stock/holds left over for products that no longer exist (e.g. the old theme sample products)
    const ids = new Set(all.map(p => p.id));
    Object.keys(this.stock).forEach(id => { if (!ids.has(id)) { delete this.stock[id]; changed = true; } });
    const keep = this.reservations.filter(r => ids.has(r.productId));
    if (keep.length !== this.reservations.length) { this.reservations = keep; changed = true; }
    if (changed) this.saveStock();
    this.purgeExpiredReservations();
  }
  saveStock() {
    localStorage.setItem(STORAGE_KEYS.STOCK, JSON.stringify(this.stock));
    localStorage.setItem(STORAGE_KEYS.RESERVATIONS, JSON.stringify(this.reservations));
    this.cloudPushMap('cfcici_stock', this.stock, 'stock');
  }
  purgeExpiredReservations() {
    const now = Date.now(), before = this.reservations.length;
    this.reservations = this.reservations.filter(r => r.expiresAt > now);
    if (this.reservations.length !== before) this.saveStock();
  }
  reservedCount(id, exceptStaff) {
    this.purgeExpiredReservations();
    return this.reservations.filter(r => r.productId === id && r.staffCode !== exceptStaff).length;
  }
  availableQty(id, exceptStaff) {
    const st = this.stock[id];
    if (!st || !st.enabled) return 0;
    return Math.max(0, st.qty - this.reservedCount(id, exceptStaff));
  }
  reserve(id) {
    const staffCode = this.currentUser ? this.currentUser.code : 'anon';
    this.releaseReservation(staffCode);
    if (this.availableQty(id, staffCode) < 1) return null;
    const r = { productId: id, staffCode, expiresAt: Date.now() + this.settings.reservationMinutes * 60000 };
    this.reservations.push(r); this.saveStock();
    return r;
  }
  // Put back this agent's hold with its ORIGINAL deadline (never extends the 10-minute limit)
  restoreReservation(id, expiresAt) {
    const staffCode = this.currentUser ? this.currentUser.code : 'anon';
    if (!(expiresAt > Date.now())) return null;
    let r = this.reservations.find(x => x.staffCode === staffCode);
    if (r) return r;
    if (this.availableQty(id, staffCode) < 1) return null;
    r = { productId: id, staffCode, expiresAt };
    this.reservations.push(r); this.saveStock();
    return r;
  }
  getMyReservation() {
    this.purgeExpiredReservations();
    const staffCode = this.currentUser ? this.currentUser.code : 'anon';
    return this.reservations.find(r => r.staffCode === staffCode) || null;
  }
  releaseReservation(staffCode) {
    staffCode = staffCode || (this.currentUser ? this.currentUser.code : 'anon');
    const before = this.reservations.length;
    this.reservations = this.reservations.filter(r => r.staffCode !== staffCode);
    if (before !== this.reservations.length) this.saveStock();
  }
  setStock(id, patch) {
    this.stock[id] = Object.assign({ qty: 0, total: 0, enabled: true, lowAt: 3 }, this.stock[id], patch);
    if (this.stock[id].total < this.stock[id].qty) this.stock[id].total = this.stock[id].qty;
    this.saveStock();
    this.logAudit('Stock updated', `${id}: ${JSON.stringify(patch)}`);
  }
  // Items whose CURRENT stock has reached (or fallen below) their MINIMUM stock
  getLowStockItems() {
    return [...this.products, ...this.coins].map(p => ({ item: p, st: this.stock[p.id] }))
      .filter(x => x.st && x.st.enabled !== false && x.st.qty <= x.st.lowAt)
      .map(x => ({ id: x.item.id, sku: x.item.sku, name: x.item.name, current: x.st.qty, minimum: x.st.lowAt, total: x.st.total }));
  }
  nextInvoiceNumber() {
    let seq = parseInt(localStorage.getItem(STORAGE_KEYS.INV_SEQ) || '0', 10) || 0;
    (this.invoices || []).forEach(i => { const m = String(i.invoiceNo || '').match(/\/(\d+)$/); if (m) seq = Math.max(seq, parseInt(m[1], 10)); });
    const n = seq + 1;
    localStorage.setItem(STORAGE_KEYS.INV_SEQ, String(n));
    const d = new Date(), y = d.getFullYear() % 100, fy = d.getMonth() >= 3 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
    return `CEN/SVL/${fy}/${String(n).padStart(5, '0')}`;
  }

  // ---------------------------------------------------------------------------
  // GOLD RATES
  // ---------------------------------------------------------------------------
  initRates() {
    const saved = localStorage.getItem(STORAGE_KEYS.RATES);
    if (saved) {
      try {
        this.rates = JSON.parse(saved);
      } catch (e) {
        this.rates = this.getDefaultRates();
      }
    } else {
      this.rates = this.getDefaultRates();
      this.saveRates();
    }
  }

  getDefaultRates() {
    return {
      gold22k: 7150, // ₹ per gram for 22K (916 BIS Hallmark)
      gold24k: 7800, // ₹ per gram for 24K (999.9 Fine Gold)
      silver: 98,    // ₹ per gram for fine silver
      updatedAt: new Date().toLocaleDateString('en-IN', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      })
    };
  }

  updateGoldRates(gold22k, gold24k, silver) {
    this.rates.gold22k = parseFloat(gold22k) || this.rates.gold22k;
    this.rates.gold24k = parseFloat(gold24k) || this.rates.gold24k;
    if (silver) this.rates.silver = parseFloat(silver) || this.rates.silver;
    this.rates.updatedAt = new Date().toLocaleDateString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
    this.rates.source = 'manual';
    this.rates.sourceName = 'Set by Admin';
    this.saveRates();
  }

  saveRates() {
    localStorage.setItem(STORAGE_KEYS.RATES, JSON.stringify(this.rates));
    if (this.rates.source !== 'api') this.cloudPushDoc('rates', this.rates);
  }

  // Gold rate API (the Cloudflare Worker in gold-rate-worker/). The API key stays on the Worker, never in the theme.
  get rateApiUrl() { return String(window.CFCICI_RATE_API || '').trim(); }

  async syncRatesFromApi() {
    if (!this.rateApiUrl) return { ok: false, reason: 'No Gold rate API URL set in Theme settings > Gold rate sync.' };
    try {
      const r = await fetch(this.rateApiUrl, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      const g22 = parseFloat(d.gold22k), g24 = parseFloat(d.gold24k);
      if (!(g22 >= 1000 && g22 <= 25000) || !(g24 >= 1000 && g24 <= 25000)) throw new Error('Rate out of expected range');
      this.rates.gold22k = Math.round(g22);
      this.rates.gold24k = Math.round(g24);
      if (d.silver) this.rates.silver = parseFloat(d.silver) || this.rates.silver;
      this.rates.updatedAt = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      this.rates.source = 'api';
      this.rates.sourceName = d.source || 'Rate API';
      this.saveRates();
      return { ok: true };
    } catch (e) {
      // Keep the last good rate so billing is never blocked by an API outage
      return { ok: false, reason: e.message || 'Could not reach the rate API' };
    }
  }

  async autoSyncRatesIfNeeded() {
    if (this.settings.rateSource !== 'api') return;
    const res = await this.syncRatesFromApi();
    if (!res.ok) console.warn('[CFCICI] Rate sync failed, using last saved rate:', res.reason);
    return res;
  }

  // ---------------------------------------------------------------------------
  // PRODUCTS & COINS (LOADED FROM LIQUID / SHOPIFY THEME EDITOR)
  // ---------------------------------------------------------------------------
  // Items added by the Admin in Item Master (stored in this browser, merged with theme-editor items)
  initCustomItems() {
    try { this.customItems = JSON.parse(localStorage.getItem(STORAGE_KEYS.ITEMS) || '[]'); } catch (e) { this.customItems = []; }
    if (!Array.isArray(this.customItems)) this.customItems = [];
  }
  saveCustomItems() {
    try {
      localStorage.setItem(STORAGE_KEYS.ITEMS, JSON.stringify(this.customItems));
      this.cloudPushMap('cfcici_items', Object.fromEntries(this.customItems.map(c => [c.id, c])), 'items');
      return true;
    }
    catch (e) { return false; }   // storage full (large images)
  }
  rebuildCatalog() {
    this.initProducts();
    this.initStock();
    // Products can change after page load (shared-database sync): drop bag entries that no longer exist
    if (this.cart) this.pruneCart();
  }

  initProducts() {
    this.products = [];
    this.coins = [];
    if (!this.customItems) this.initCustomItems();

    // Products come only from the Admin's Item master (nothing is defined in the theme editor)
    let loadedItems = [];

    // Newest product first (createdAt, or the time inside the id for older items)
    const _t = c => c.createdAt ? (Date.parse(c.createdAt) || 0) : (/^cm-([a-z0-9]+)$/i.test(c.id || '') ? parseInt(String(c.id).slice(3), 36) || 0 : 0);
    const _sorted = this.customItems.map((c, i) => ({ c, i })).sort((a, b) => (_t(b.c) - _t(a.c)) || (b.i - a.i)).map(x => x.c);
    loadedItems = loadedItems.concat(_sorted.map(c => Object.assign({}, c, { source: 'master' })));

    this.blockedProducts = [];
    for (const item of loadedItems) {
      if (item.visible === false) continue;

      // Only SVL-tagged products may appear in this portal (Req 4.2)
      if ((item.productType || 'SVL').toUpperCase() !== 'SVL') continue;

      // Hard block: nothing heavier than the weight cap is ever shown or sold (8 g allowed)
      if (!(parseFloat(item.weight) <= this.settings.weightCapGrams)) {
        this.blockedProducts.push(item);
        continue;
      }

      // Resolve asset URLs if helper is available
      if (typeof window.resolveAssetUrl === 'function' && item.image) {
        item.image = window.resolveAssetUrl(item.image);
      }

      item.productType = 'SVL';
      if (item.category === 'coin') {
        this.coins.push(item);
      } else {
        this.products.push(item);
      }
    }
  }

  initCoins() {
    // Coins are populated alongside jewellery from the unified product catalog section
  }

  // Website view: items the Admin has Disabled in Stock are hidden completely (Admin screens still use products/coins)
  isItemShown(p) { const st = this.stock && this.stock[p.id]; return !st || st.enabled !== false; }
  shownProducts() { return this.products.filter(p => this.isItemShown(p)); }
  shownCoins() { return this.coins.filter(p => this.isItemShown(p)); }

  getProductById(id) {
    if (!id) return null;
    const strId = String(id);
    const p = this.products.find(item => String(item.id) === strId || item.sku === strId);
    if (p) return p;
    return this.coins.find(item => String(item.id) === strId || item.sku === strId) || null;
  }

  // ---------------------------------------------------------------------------
  // DYNAMIC PRICE CALCULATION ENGINE
  // ---------------------------------------------------------------------------
  calculatePrice(item, qty = 1) {
    const is24K = (item.goldPurityKarat === 24 || (item.purity && item.purity.includes('24K')));
    const goldRatePerGram = is24K ? this.rates.gold24k : this.rates.gold22k;
    const weight = parseFloat(item.weight) || 0;
    const baseGoldPrice = weight * goldRatePerGram;

    const ov = (this.settings.itemPricing || {})[item.id] || (this.settings.categoryPricing || {})[item.category] || {};
    const makingChargePct = ov.making !== undefined && ov.making !== '' ? parseFloat(ov.making) || 0 : (parseFloat(item.makingChargePct) || 0);
    const makingCharge = baseGoldPrice * (makingChargePct / 100);

    const discountPct = ov.discount !== undefined && ov.discount !== '' ? parseFloat(ov.discount) || 0 : (parseFloat(item.discountPct) || 0);
    const discount = baseGoldPrice * (discountPct / 100);

    const taxableAmount = (baseGoldPrice + makingCharge) - discount;
    const gstRate = (parseFloat(this.settings.gstPct) || 0) / 100;
    const gstAmount = taxableAmount * gstRate;
    const cgst = gstAmount / 2;
    const sgst = gstAmount / 2;

    const unitPrice = Math.round(taxableAmount + gstAmount);
    const totalPrice = unitPrice * qty;

    return {
      purity: is24K ? '24K (999 Pure)' : '22K (916 BIS)',
      weight,
      goldRatePerGram,
      baseGoldPrice: Math.round(baseGoldPrice),
      makingChargePct,
      makingCharge: Math.round(makingCharge),
      discountPct,
      discount: Math.round(discount),
      taxableAmount: Math.round(taxableAmount),
      gstRatePct: parseFloat(this.settings.gstPct) || 0,
      gstAmount: Math.round(gstAmount),
      cgst: Math.round(cgst),
      sgst: Math.round(sgst),
      unitPrice,
      qty,
      totalPrice
    };
  }


  // ---------------------------------------------------------------------------
  // SHARED LOGIN DATABASE (cloud) - lets staff log in from ANY device / link
  // Set the Firebase Realtime Database URL in Theme settings > Shared Login Database.
  // Without a URL the site keeps working as before (this browser only).
  // ---------------------------------------------------------------------------
  // Node.js backend. window.CFCICI_API = "/api" (same server) or "https://your-api-host/api". Empty = this browser only.
  apiBase() {
    const u = String(window.CFCICI_API || '').trim().replace(/\/+$/, '');
    return /^(https?:\/\/.+|\/.+)$/i.test(u) ? u : '';
  }
  cloudBase() { const a = this.apiBase(); return a ? a + '/db' : ''; }
  authToken() { try { return localStorage.getItem('CFCICI_TOKEN') || ''; } catch (e) { return ''; } }
  cloudEnabled() { return !!this.cloudBase(); }
  cloudKey(code) { return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_\-]/g, '_'); }
  async cloudFetch(path, method, body) {
    const base = this.cloudBase();
    if (!base) return null;
    const _tok = this.authToken();
    if (!_tok) throw new Error('HTTP 401 (not logged in)');
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
    try {
      const _q = String(path).indexOf('?'), _p = _q < 0 ? path : String(path).slice(0, _q), _qs = _q < 0 ? '' : String(path).slice(_q);
      const res = await fetch(`${base}/${_p}.json${_qs}`, {
        method: method || 'GET',
        headers: Object.assign({ Authorization: 'Bearer ' + _tok }, body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl ? ctrl.signal : undefined
      });
      if (res.status === 401) { this.onAuthExpired(); throw new Error('HTTP 401'); }
      if (res.status === 403) { console.warn('CFCICI: the server did not allow this change (' + method + ' ' + _p + ')'); return null; }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally { if (timer) clearTimeout(timer); }
  }
  onAuthExpired() {
    if (!this.currentUser) return;
    localStorage.removeItem('CFCICI_TOKEN');
    this.currentUser = null; localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    if (window.app) { try { if (window.app.showNotification) window.app.showNotification('Your session has ended. Please log in again.'); window.app.showLoginScreen(); } catch (e) {} }
  }
  // Server login (password is checked on the server; the browser only receives a token)
  async serverLogin(id, password) {
    try {
      const r = await fetch(this.apiBase() + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, password }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) return { success: false, message: d.message || 'Login failed. Please try again.' };
      localStorage.setItem('CFCICI_TOKEN', d.token);
      this.currentUser = d.user;
      localStorage.setItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(this.currentUser));
      this.touchSession();
      if (d.user.isAdmin) this.logAudit('Admin login');
      return { success: true, user: d.user };
    } catch (e) { return { success: false, message: 'Cannot reach the server to verify your login. Check your internet and try again.' }; }
  }
  async serverRegister(data) {
    let r, d;
    try {
      r = await fetch(this.apiBase() + '/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      d = await r.json().catch(() => ({}));
    } catch (e) { throw new Error('Cannot reach the server. Check your internet and try again.'); }
    if (!r.ok || !d.success) throw new Error(d.message || 'Could not send the request.');
    return true;
  }
  cloudWarn(e) {
    console.warn('CFCICI shared database error:', e);
    if (window.app && typeof window.app.showNotification === 'function') {
      window.app.showNotification('⚠️ Could not reach the shared login database. Saved on this device only.');
    }
  }
  // Pull the staff list from the cloud (cloud is the single source of truth).
  // Returns true when the local list changed.
  async syncStaffFromCloud() {
    if (!this.cloudEnabled()) return false;
    this.cloudOk = false;
    try {
      const data = await this.cloudFetch('cfcici_staff', 'GET');
      if (!data) {
        // Cloud is empty (first time): only an Admin session publishes its list, so a visitor's default list never overwrites the real one
        this.cloudOk = true;
        return false;
      }
      const list = Object.keys(data).map(k => data[k]).filter(x => x && x.code);
      const before = JSON.stringify(this.staff);
      this.staff = list;
      this.saveStaff();
      this.cloudOk = true;
      return JSON.stringify(this.staff) !== before;
    } catch (e) { console.warn('CFCICI staff sync failed:', e); return false; }
  }
  cloudPutStaff(st) {
    if (!this.cloudEnabled() || !st) return Promise.resolve();
    return this.cloudFetch('cfcici_staff/' + this.cloudKey(st.code), 'PUT', st).catch(e => this.cloudWarn(e));
  }
  cloudDeleteStaff(code) {
    if (!this.cloudEnabled()) return Promise.resolve();
    return this.cloudFetch('cfcici_staff/' + this.cloudKey(code), 'DELETE').catch(e => this.cloudWarn(e));
  }

  // ---------------------------------------------------------------------------
  // SHARED CATALOG: Item Master products, stock, price settings and gold rate
  // (same Firebase database, so every device and every Admin sees the same products)
  // ---------------------------------------------------------------------------
  cloudBumpVer() {
    const v = Date.now();
    return this.cloudFetch('cfcici_meta/catalogVer', 'PUT', v).then(() => localStorage.setItem('CFCICI_CATVER', String(v))).catch(() => {});
  }
  // Push only what changed (per item / per stock record) so devices never overwrite each other wholesale
  cloudPushMap(node, obj, key) {
    if (!this.cloudEnabled() || !this._snap || !this._snap[key]) return;
    const snap = this._snap[key], jobs = [];
    Object.keys(obj).forEach(id => {
      const j = JSON.stringify(obj[id]);
      if (snap[id] !== j) { snap[id] = j; jobs.push(this.cloudFetch(`${node}/${encodeURIComponent(id)}`, 'PUT', obj[id])); }
    });
    Object.keys(snap).forEach(id => {
      if (!(id in obj)) { delete snap[id]; jobs.push(this.cloudFetch(`${node}/${encodeURIComponent(id)}`, 'DELETE')); }
    });
    if (jobs.length) Promise.all(jobs).then(() => this.cloudBumpVer()).catch(e => this.cloudWarn(e));
  }
  cloudPushDoc(name, value) {
    if (!this.cloudEnabled() || !this._snap || !this._snap.doc) return;
    const j = JSON.stringify(value);
    if (this._snap.doc[name] === j) return;
    this._snap.doc[name] = j;
    this.cloudFetch('cfcici_cfg/' + name, 'PUT', value).then(() => this.cloudBumpVer()).catch(e => this.cloudWarn(e));
  }
  async syncCatalogFromCloud(force) {
    if (!this.cloudEnabled()) return false;
    try {
      const ver = await this.cloudFetch('cfcici_meta/catalogVer', 'GET');
      if (!force && this._snap && ver && String(ver) === localStorage.getItem('CFCICI_CATVER')) return false;
      if (!ver) {
        // Catalog never published: only an Admin session publishes this browser's products
        if (this.isAdmin()) {
          this._snap = { items: {}, stock: {}, doc: {} };
          this.cloudPushMap('cfcici_items', Object.fromEntries(this.customItems.map(c => [c.id, c])), 'items');
          this.cloudPushMap('cfcici_stock', this.stock, 'stock');
          this.cloudPushDoc('settings', this.settings);
          this.cloudPushDoc('rates', this.rates);
          await this.cloudBumpVer();
        }
        return false;
      }
      const [items, stock, cfg] = await Promise.all([
        this.cloudFetch('cfcici_items', 'GET'), this.cloudFetch('cfcici_stock', 'GET'), this.cloudFetch('cfcici_cfg', 'GET')
      ]);
      const before = JSON.stringify([this.customItems, this.stock, this.settings, this.rates]);
      const itemsObj = items || {}, stockObj = stock || {};
      this._snap = { items: {}, stock: {}, doc: {} };
      Object.keys(itemsObj).forEach(k => { this._snap.items[k] = JSON.stringify(itemsObj[k]); });
      Object.keys(stockObj).forEach(k => { this._snap.stock[k] = JSON.stringify(stockObj[k]); });
      try { localStorage.setItem(STORAGE_KEYS.ITEMS, JSON.stringify(Object.keys(itemsObj).map(k => itemsObj[k]))); } catch (e) {}
      localStorage.setItem(STORAGE_KEYS.STOCK, JSON.stringify(stockObj));
      if (cfg && cfg.settings) {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, cfg.settings);
        this.clampWeightCap();
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(this.settings));
        this._snap.doc.settings = JSON.stringify(this.settings);
      }
      if (cfg && cfg.rates && this.settings.rateSource !== 'api') {
        this.rates = cfg.rates;
        localStorage.setItem(STORAGE_KEYS.RATES, JSON.stringify(this.rates));
        this._snap.doc.rates = JSON.stringify(this.rates);
      }
      this.initCustomItems();
      this.rebuildCatalog();
      localStorage.setItem('CFCICI_CATVER', String(ver));
      return JSON.stringify([this.customItems, this.stock, this.settings, this.rates]) !== before;
    } catch (e) { console.warn('CFCICI catalog sync failed:', e); return false; }
  }
  // Staff + catalog; refreshes whatever screen is open when something changed
  async syncAllFromCloud(force) {
    if (!this.cloudEnabled() || !this.authToken()) return false;
    const a = await this.syncStaffFromCloud();
    const b = await this.syncCatalogFromCloud(force);
    const c = force ? await this.syncInvoicesFromCloud() : false;
    const cu = force ? await this.syncCustomersFromCloud() : false;
    if (cu && window.app && window.app.currentScreen === 'admin' && window.adminExt && ['customers', 'dashboard'].includes(window.adminExt.tab)) window.adminExt.render();
    if (c && window.app && window.app.currentScreen === 'admin' && window.adminExt && ['reports', 'invoices', 'dashboard'].includes(window.adminExt.tab)) window.adminExt.render();
    if ((a || b) && window.app) {
      try {
        if (b && typeof window.app.updateHeaderRateDisplay === 'function') window.app.updateHeaderRateDisplay();
        if (b && typeof window.app.renderCartBadge === 'function') window.app.renderCartBadge();
        if (b && typeof window.app.renderCurrentPage === 'function' && window.app.currentScreen === 'app') window.app.renderCurrentPage();
        if (window.app.currentScreen === 'admin') {
          if (a && document.getElementById('adminStaffTableBody')) window.app.renderAdminStaffTable(true);
          if (b && window.adminExt && typeof window.adminExt.render === 'function' && !document.querySelector('.modal-overlay.active, .item-form-open')) window.adminExt.render();
        }
      } catch (e) { console.warn(e); }
    }
    return a || b;
  }

  // ---------------------------------------------------------------------------
  // USER MASTER & STAFF (FIXES DISAPPEARING EMPLOYEE BUG)
  // ---------------------------------------------------------------------------
  initStaff() {
    const saved = localStorage.getItem(STORAGE_KEYS.STAFF);
    if (saved) {
      try {
        this.staff = JSON.parse(saved);
        if (!Array.isArray(this.staff) || this.staff.length === 0) {
          this.staff = [...DEFAULT_STAFF];
          this.saveStaff();
        }
      } catch (e) {
        this.staff = [...DEFAULT_STAFF];
      }
    } else {
      this.staff = [...DEFAULT_STAFF];
      this.saveStaff();
    }
  }

  saveStaff() {
    localStorage.setItem(STORAGE_KEYS.STAFF, JSON.stringify(this.staff));
  }

  // Newest first. Uses createdAt (exact time), then the date, then the numeric part of the code, then insertion order.
  sortNewestFirst(list, dateKeys) {
    const num = c => { const m = String((c && c.code) || '').match(/(\d+)\s*$/); return m ? parseInt(m[1], 10) : 0; };
    const stamp = x => { for (const k of dateKeys) { if (x.item[k]) return String(x.item[k]); } return ''; };
    return list.map((item, i) => ({ item, i }))
      .sort((a, b) => {
        const sa = stamp(a), sb = stamp(b);
        if (sa !== sb) return sa < sb ? 1 : -1;
        const na = num(a.item), nb = num(b.item);
        if (na !== nb) return nb - na;
        return b.i - a.i;
      }).map(x => x.item);
  }
  getStaffNewestFirst() { return this.sortNewestFirst(this.staff, ['createdAt', 'joinedDate']); }
  getCustomersNewestFirst() { return this.sortNewestFirst(this.customers, ['createdAt', 'registeredAt']); }

  getAllStaff() {
    return this.staff;
  }

  getStaffByCode(code) {
    if (!code) return null;
    return this.staff.find(s => s.code.toLowerCase() === code.toLowerCase() || s.username.toLowerCase() === code.toLowerCase());
  }

  requestStaffRegistration(data) {
    const phone = String(data.phone || '').replace(/[^0-9]/g, '').slice(-10);
    if (!data.name || phone.length !== 10 || !data.code || !data.password) throw new Error('Name, 10-digit phone, Employee Code and Password are all required.');
    if (this.staff.some(s => s.code.toLowerCase() === data.code.trim().toLowerCase())) throw new Error('This Employee Code is already registered.');
    this.staff.push({ code: data.code.trim().toUpperCase(), username: data.code.trim().toLowerCase(), password: data.password, name: data.name.trim(),
      phone, email: '', role: 'Agent/User', status: 'Pending', joinedDate: new Date().toISOString().split('T')[0], createdAt: new Date().toISOString(), totalBookings: 0 });
    this.saveStaff();
    this.cloudPutStaff(this.staff[this.staff.length - 1]);
    this.logAudit('Self-registration requested', data.code);
  }

  addStaff(newStaff) {
    if (!newStaff.code) {
      let maxNum = 100;
      this.staff.forEach(s => {
        const m = s.code.match(/EMP(\d+)/i);
        if (m) {
          const n = parseInt(m[1], 10);
          if (n > maxNum) maxNum = n;
        }
      });
      newStaff.code = `CFC-EMP${maxNum + 1}`;
    } else {
      newStaff.code = newStaff.code.trim().toUpperCase();
    }

    const exists = this.staff.some(s => 
      s.code.toLowerCase() === newStaff.code.toLowerCase() || 
      (newStaff.username && s.username && s.username.toLowerCase() === newStaff.username.toLowerCase())
    );
    if (exists) {
      throw new Error(`Employee with Code "${newStaff.code}" already exists! Please choose a unique code.`);
    }

    const employee = {
      code: newStaff.code,
      username: (newStaff.username || newStaff.code).trim().toLowerCase(),
      password: newStaff.password || '123',
      name: newStaff.name.trim(),
      phone: newStaff.phone.trim(),
      email: newStaff.email ? newStaff.email.trim() : `${newStaff.code.toLowerCase()}@cfcici.com`,
      role: newStaff.role || 'Agent/User',
      status: newStaff.status || 'Active',
      joinedDate: newStaff.joinedDate || new Date().toISOString().split('T')[0],
      createdAt: new Date().toISOString(),
      totalBookings: 0
    };

    this.staff.push(employee);
    this.saveStaff();
    this.cloudPutStaff(employee);
    this.logAudit('Agent created', employee.code);
    return employee;
  }

  updateStaff(code, updatedFields) {
    const index = this.staff.findIndex(s => s.code.toLowerCase() === code.toLowerCase());
    if (index !== -1) {
      // Prevent changing staff code
      const { code: _, ...safeFields } = updatedFields;
      this.staff[index] = { ...this.staff[index], ...safeFields };
      this.saveStaff();
      this.cloudPutStaff(this.staff[index]);
      return this.staff[index];
    }
    return null;
  }

  updateStaffPassword(code, newPassword) {
    const s = this.getStaffByCode(code);
    if (!s) return false;
    s.password = newPassword.trim();
    this.saveStaff();
    this.cloudPutStaff(s);
    this.logAudit('Agent password reset', s.code);
    return true;
  }

  toggleStaffStatus(code) {
    const s = this.getStaffByCode(code);
    if (!s) return null;
    s.status = (s.status === 'Active') ? 'Inactive' : 'Active';
    this.saveStaff();
    this.cloudPutStaff(s);
    this.logAudit(s.status === 'Active' ? 'Agent activated/approved' : 'Agent deactivated', s.code);
    return s.status;
  }

  deleteStaff(code) {
    this.staff = this.staff.filter(s => s.code.toLowerCase() !== code.toLowerCase());
    this.saveStaff();
    this.cloudDeleteStaff(code);
  }

  incrementStaffBooking(code) {
    const s = this.getStaffByCode(code);
    if (s) {
      s.totalBookings = (s.totalBookings || 0) + 1;
      this.saveStaff();
      if (this.cloudEnabled()) this.cloudFetch('cfcici_staff/' + this.cloudKey(s.code) + '/totalBookings', 'PUT', s.totalBookings).catch(() => {});
    }
  }

  // ---------------------------------------------------------------------------
  // AUTHENTICATION & SESSION
  // ---------------------------------------------------------------------------
  initCurrentUser() {
    const saved = localStorage.getItem(STORAGE_KEYS.CURRENT_USER);
    if (saved) {
      try {
        this.currentUser = JSON.parse(saved);
      } catch (e) {
        this.currentUser = null;
      }
      // with the server backend a saved session is only valid together with its login token
      if (this.currentUser && this.apiBase() && !this.authToken()) { this.currentUser = null; localStorage.removeItem(STORAGE_KEYS.CURRENT_USER); }
    } else {
      this.currentUser = null;
    }
  }

  loginEmployee(codeOrUsername, password) {
    if (!codeOrUsername || !password) {
      return { success: false, message: 'Please enter Staff ID / Mobile Number and Password.' };
    }
    // With the shared database on, only the shared Admin list is trusted (never this browser's old copy)
    if (this.cloudEnabled() && this.cloudOk !== true) {
      return { success: false, message: 'Cannot reach the server to verify your login. Check your internet and try again.' };
    }
    const cleanCode = codeOrUsername.trim().toLowerCase();
    const cleanPass = password.trim();

    // Mobile number login: digits only (spaces, +, -, brackets ignored); matches last 10 digits
    const digitsOnly = /^[\d\s+\-()]+$/.test(cleanCode);
    const loginPhone = digitsOnly ? cleanCode.replace(/[^0-9]/g, '').slice(-10) : '';
    const isPhoneLogin = loginPhone.length === 10;

    let matches;
    if (isPhoneLogin) {
      matches = this.staff.filter(s => s.phone && String(s.phone).replace(/[^0-9]/g, '').slice(-10) === loginPhone);
    } else {
      matches = this.staff.filter(s =>
        s.code.toLowerCase() === cleanCode ||
        (s.username && s.username.toLowerCase() === cleanCode)
      );
    }

    // If more than one staff shares the same number, prefer the one whose password matches
    const emp = matches.find(s => !s.password || s.password === cleanPass) || matches[0];

    if (!emp) {
      return {
        success: false,
        message: isPhoneLogin
          ? 'Mobile number not found in database. Contact Admin.'
          : 'Staff ID not found in database. Contact Admin.'
      };
    }

    if (emp.status === 'Pending') {
      return { success: false, message: 'Your registration is awaiting Admin approval.' };
    }
    if (emp.status === 'Inactive' || emp.status === 'Deactivated') {
      return { success: false, message: 'This account is inactive. Contact admin.' };
    }

    if (emp.password && emp.password !== cleanPass) {
      return { success: false, message: 'Invalid password. Try again or contact Admin.' };
    }

    this.currentUser = {
      code: emp.code,
      name: emp.name,
      phone: emp.phone,
      email: emp.email,
      role: emp.role,
      isAdmin: false
    };
    localStorage.setItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(this.currentUser));
    this.touchSession();
    return { success: true, user: this.currentUser };
  }

  touchSession() { localStorage.setItem('CFCICI_LAST_ACTIVE', String(Date.now())); }
  sessionExpired() {
    const last = parseInt(localStorage.getItem('CFCICI_LAST_ACTIVE') || '0', 10);
    return !!this.currentUser && last > 0 && (Date.now() - last) > this.settings.sessionTimeoutMinutes * 60000;
  }

  loginAdmin(username, password) {
    if (!username || !password) {
      return { success: false, message: 'Please enter Admin username and password.' };
    }
    const cleanUser = username.trim().toLowerCase();
    const cleanPass = password.trim();

    if (cleanUser === 'admin' && (cleanPass === 'admin' || cleanPass === 'admin123' || cleanPass === '123')) {
      this.currentUser = {
        code: 'CFC-ADMIN',
        name: 'Chief Administrator',
        phone: '+91 484 298 7654',
        email: 'admin@cfcici.com',
        role: 'Administrator',
        isAdmin: true
      };
      localStorage.setItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(this.currentUser));
      this.touchSession();
      this.logAudit('Admin login');
      return { success: true, user: this.currentUser };
    }
    return { success: false, message: 'Invalid Admin credentials.' };
  }

  logout() {
    this.currentUser = null;
    localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    localStorage.removeItem('CFCICI_TOKEN');
  }

  isLoggedIn() {
    return this.currentUser !== null;
  }

  isAdmin() {
    return Boolean(this.currentUser && this.currentUser.code === 'CFC-ADMIN' && this.currentUser.isAdmin === true);
  }

  isGlobalAdmin() { return this.isAdmin() || (this.currentUser && String(this.currentUser.role) === 'Global Admin'); }

  // ---------------- ROLE PERMISSIONS (shared via settings.rolePerms) ----------------
  permRoles() { return ['Global Admin', 'Tenant Admin', 'Agent/User', 'Centora Staff', 'CFCICI Staff', 'Owner']; }
  permModules() { return [['website', 'Website Portal'], ['admin', 'Admin Portal (full)'], ['dashboard', 'Dashboard'], ['user', 'User'], ['permission', 'User Permission'], ['items', 'Item Master'], ['stock', 'Stock'], ['pricing', 'Prices & Rates'], ['invoices', 'Invoices'], ['reports', 'Reports'], ['customers', 'Customers'], ['audit', 'Audit Trail']]; }
  permActions() { return ['view', 'create', 'edit', 'delete', 'approve', 'export']; }
  permDefaults() {
    const A = this.permActions(), full = mods => Object.fromEntries(mods.map(m => [m, A.slice()]));
    const all = this.permModules().map(m => m[0]);
    return {
      'Global Admin': full(all),
      'Tenant Admin': full(['dashboard', 'user', 'permission', 'items', 'stock', 'pricing', 'invoices', 'reports', 'audit']),
      'Agent/User': { website: ['view', 'create'] },
      'Centora Staff': full(['dashboard', 'items', 'stock', 'pricing', 'invoices', 'reports']),
      'CFCICI Staff': full(['dashboard', 'user', 'invoices', 'reports']),
      'Owner': { dashboard: ['view'] }
    };
  }
  getRolePerms() { return (this.settings && this.settings.rolePerms) || this.permDefaults(); }
  // Staff role names from the registration dropdown map onto permission roles
  permRoleOf(user) {
    if (!user) return null;
    if (this.isAdmin()) return 'Global Admin';
    const r = String(user.role || '');
    if (this.permRoles().includes(r)) return r;
    return 'Agent/User'; // legacy roles (Agent, BDM, BDO, BM) also count as Agent/User
  }
  canDo(mod, action) {
    const role = this.permRoleOf(this.currentUser); if (!role) return false;
    if (role === 'Global Admin') return true;
    const p = this.getRolePerms()[role] || {};
    return (p[mod] || []).includes(action || 'view') || (mod !== 'website' && mod !== 'admin' && (p.admin || []).includes(action || 'view'));
  }
  adminPortalAccess() {
    if (this.isAdmin()) return true;
    if (!this.currentUser) return false;
    return ['dashboard', 'user', 'permission', 'items', 'stock', 'pricing', 'invoices', 'reports', 'customers', 'audit'].some(m => this.canDo(m, 'view'));
  }

  // ---------------------------------------------------------------------------
  // CUSTOMER DATABASE & KYC (AADHAR / PAN)
  // ---------------------------------------------------------------------------
  initCustomers() {
    const saved = localStorage.getItem(STORAGE_KEYS.CUSTOMERS);
    if (saved) {
      try {
        this.customers = JSON.parse(saved);
      } catch (e) {
        this.customers = [...DEFAULT_CUSTOMERS];
      }
    } else {
      this.customers = [...DEFAULT_CUSTOMERS];
      this.saveCustomers();
    }
  }

  saveCustomers() {
    // KYC images are stored as text, so the browser storage can fill up. Never let that stop billing:
    // if it is full, drop the KYC picture of the OLDEST customers first (numbers/details stay) and retry.
    const write = () => localStorage.setItem(STORAGE_KEYS.CUSTOMERS, JSON.stringify(this.customers));
    try { write(); return true; } catch (e) {}
    for (let i = 0; i < this.customers.length - 1; i++) {
      if (this.customers[i].kycDocPreview) {
        this.customers[i].kycDocPreview = '';
        try { write(); return true; } catch (e) {}
      }
    }
    const last = this.customers[this.customers.length - 1];
    if (last && last.kycDocPreview) { last.kycDocPreview = ''; try { write(); return true; } catch (e) {} }
    console.warn('Customer storage is full');
    return false;
  }

  // ---- Shared customer database (Firebase): every agent sees every customer, looked up by phone number ----
  phone10(p) { return String(p || '').replace(/[^0-9]/g, '').slice(-10); }
  cloudPushCustomer(c) {
    if (!this.cloudEnabled() || !c || !this.phone10(c.phone)) return Promise.resolve();
    return this.cloudFetch('cfcici_customers/' + this.phone10(c.phone), 'PUT', c).catch(e => this.cloudWarn(e));
  }
  mergeCustomerLocal(c) {
    if (!c || !this.phone10(c.phone)) return null;
    const ph = this.phone10(c.phone);
    const i = this.customers.findIndex(x => this.phone10(x.phone) === ph);
    if (i === -1) this.customers.push(c);
    else this.customers[i] = { ...this.customers[i], ...c, kycDocPreview: c.kycDocPreview || this.customers[i].kycDocPreview || '' };
    this.saveCustomers();
    return i === -1 ? c : this.customers[i];
  }
  // Phone lookup that also checks the shared database (cloud copy wins, so edits by another agent show up)
  async findCustomerByPhoneShared(phone) {
    const local = this.findCustomerByPhone(phone);
    if (!this.cloudEnabled()) return local;
    try {
      const cloud = await this.cloudFetch('cfcici_customers/' + this.phone10(phone), 'GET');
      if (cloud && cloud.phone && cloud.firstName) return this.mergeCustomerLocal(cloud);
      if (local) this.cloudPushCustomer(local); // local-only customer: share it now
    } catch (e) { console.warn('CFCICI customer lookup failed, using this device only:', e); }
    return local;
  }
  // Next customer code that does not clash with other agents' devices
  async nextCustomerCode() {
    let max = 1000;
    this.customers.forEach(c => { const m = /(\d+)$/.exec(c.code || ''); if (m) max = Math.max(max, parseInt(m[1], 10)); });
    if (this.cloudEnabled()) {
      try { max = Math.max(max, parseInt(await this.cloudFetch('cfcici_meta/custSeq', 'GET'), 10) || 0); } catch (e) {}
    }
    return `CFC-CUST-${max + 1}`;
  }
  // Admin: pull all customers; any session: upload local customers that are not shared yet. Returns true if local list changed.
  async syncCustomersFromCloud() {
    if (!this.cloudEnabled()) return false;
    try {
      const keys = (await this.cloudFetch('cfcici_customers?shallow=true', 'GET')) || {};
      await Promise.all(this.customers.filter(c => c && this.phone10(c.phone) && !(this.phone10(c.phone) in keys)).map(c => this.cloudPushCustomer(c)));
      if (!this.isAdmin()) return false;
      const cloud = (await this.cloudFetch('cfcici_customers', 'GET')) || {};
      let changed = false;
      Object.keys(cloud).forEach(k => {
        const c = cloud[k]; if (!c || !c.phone || !c.firstName) return;
        const i = this.customers.findIndex(x => this.phone10(x.phone) === this.phone10(c.phone));
        if (i === -1) { this.customers.push(c); changed = true; }
        else if (JSON.stringify(this.customers[i]) !== JSON.stringify({ ...this.customers[i], ...c })) { this.customers[i] = { ...this.customers[i], ...c }; changed = true; }
      });
      if (changed) this.saveCustomers();
      return changed;
    } catch (e) { console.warn('CFCICI customer sync failed:', e); return false; }
  }

  findCustomerByPhone(phone) {
    if (!phone) return null;
    const cleanPhone = phone.replace(/[^0-9]/g, '').slice(-10);
    return this.customers.find(c => {
      const cClean = c.phone.replace(/[^0-9]/g, '').slice(-10);
      return cClean === cleanPhone;
    }) || null;
  }

  saveOrUpdateCustomer(custData) {
    const cleanPhone = custData.phone.replace(/[^0-9]/g, '').slice(-10);
    let existingIndex = this.customers.findIndex(c => c.phone.replace(/[^0-9]/g, '').slice(-10) === cleanPhone);

    if (!custData.code) {
      const nextNum = 1000 + this.customers.length + 1;
      custData.code = `CFC-CUST-${nextNum}`;
    }

    const customerRecord = {
      code: custData.code,
      salutation: custData.salutation || 'Mr.',
      firstName: custData.firstName.trim(),
      lastName: (custData.lastName || '').trim(),
      email: (custData.email || '').trim(),
      phone: cleanPhone,
      address: custData.address.trim(),
      kycType: custData.kycType || 'Aadhar',
      kycNumber: custData.kycNumber ? custData.kycNumber.trim() : '',
      kycDocPreview: custData.kycDocPreview || '',
      registeredAt: custData.registeredAt || new Date().toISOString().split('T')[0],
      createdAt: custData.createdAt || new Date().toISOString()
    };

    if (existingIndex !== -1) {
      // keep the original registration time when an existing customer is updated
      customerRecord.createdAt = this.customers[existingIndex].createdAt || customerRecord.createdAt;
      this.customers[existingIndex] = { ...this.customers[existingIndex], ...customerRecord };
    } else {
      this.customers.push(customerRecord);
    }

    this.saveCustomers();
    const saved = existingIndex !== -1 ? this.customers[existingIndex] : customerRecord;
    this.cloudPushCustomer(saved);
    const _cn = /(\d+)$/.exec(saved.code || '');
    if (_cn && this.cloudEnabled()) this.cloudFetch('cfcici_meta/custSeq', 'PUT', parseInt(_cn[1], 10)).catch(() => {});
    return customerRecord;
  }

  // ---------------------------------------------------------------------------
  // CART / BOOKING BAG
  // ---------------------------------------------------------------------------
  initCart() {
    const saved = localStorage.getItem(STORAGE_KEYS.CART);
    if (saved) {
      try {
        this.cart = JSON.parse(saved);
      } catch (e) {
        this.cart = [];
      }
    } else {
      this.cart = [];
    }
    this.pruneCart();
  }

  // Drop bag entries whose product no longer exists (deleted / replaced products),
  // so the badge never shows an item that the Booking Bag cannot display.
  pruneCart() {
    if (!Array.isArray(this.cart)) { this.cart = []; return; }
    const before = this.cart.length;
    this.cart = this.cart.filter(c => c && this.getProductById(c.id));
    if (this.cart.length !== before) this.saveCart();
  }

  saveCart() {
    localStorage.setItem(STORAGE_KEYS.CART, JSON.stringify(this.cart));
  }

  // One item per invoice (Req 4.3): the bag holds a single item, quantity 1.
  addToCart(productId) {
    this.pruneCart();
    if (this.cart.length > 0 && this.cart[0].id !== productId) {
      return { blocked: true, reason: 'one-item' };
    }
    if (this.availableQty(productId, this.currentUser && this.currentUser.code) < 1) {
      return { blocked: true, reason: 'no-stock' };
    }
    this.cart = [{ id: productId, qty: 1 }];
    this.saveCart();
    return this.getCartDetails();
  }

  removeFromCart(productId) {
    this.cart = this.cart.filter(item => item.id !== productId);
    this.saveCart();
    return this.getCartDetails();
  }

  updateCartQty(productId, qty) {
    if (qty <= 0) return this.removeFromCart(productId);
    return this.getCartDetails(); // quantity is fixed at 1 per invoice
  }

  clearCart() {
    this.cart = [];
    this.releaseReservation();
    this.saveCart();
  }

  getCartDetails() {
    const items = [];
    let grandTotal = 0;
    let totalWeight = 0;
    let totalDiscount = 0;
    let totalMakingCharges = 0;
    let totalGst = 0;

    for (const c of this.cart) {
      const prod = this.getProductById(c.id);
      if (prod) {
        const pricing = this.calculatePrice(prod, c.qty);
        items.push({
          product: prod,
          qty: c.qty,
          pricing
        });
        grandTotal += pricing.totalPrice;
        totalWeight += (pricing.weight * c.qty);
        totalDiscount += (pricing.discount * c.qty);
        totalMakingCharges += (pricing.makingCharge * c.qty);
        totalGst += (pricing.gstAmount * c.qty);
      }
    }

    return {
      items,
      count: items.reduce((sum, i) => sum + i.qty, 0),
      totalWeight: parseFloat(totalWeight.toFixed(2)),
      totalMakingCharges: Math.round(totalMakingCharges),
      totalDiscount: Math.round(totalDiscount),
      totalGst: Math.round(totalGst),
      grandTotal: Math.round(grandTotal)
    };
  }

  // ---------------------------------------------------------------------------
  // INVOICES & BOOKING REGISTER
  // ---------------------------------------------------------------------------
  initInvoices() {
    const saved = localStorage.getItem(STORAGE_KEYS.INVOICES);
    if (saved) {
      try {
        this.invoices = JSON.parse(saved);
      } catch (e) {
        this.invoices = [];
      }
    } else {
      this.invoices = [];
    }
  }

  saveInvoices() {
    localStorage.setItem(STORAGE_KEYS.INVOICES, JSON.stringify(this.invoices));
  }

  createInvoice(bookingData) {
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const bookingRef = `BK-CFC-${dateStr}-${randomSuffix}`;
    const invoiceNo = this.nextInvoiceNumber();
    const firstItem = (bookingData.items && bookingData.items[0]) ? bookingData.items[0].product : null;

    const invoice = {
      bookingRef,
      invoiceNo,
      hsn: firstItem && firstItem.category === 'coin' ? this.settings.hsnCoin : this.settings.hsnCode,
      productType: 'SVL',
      rateLocked: { gold22k: this.rates.gold22k, gold24k: this.rates.gold24k, lockedAt: new Date().toISOString() },
      createdAt: new Date().toISOString(),
      displayDate: new Date().toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short'
      }),
      employee: {
        code: bookingData.employee.code,
        name: bookingData.employee.name,
        contact: bookingData.employee.phone || bookingData.employee.contact || '+91 98470 12345',
        role: bookingData.employee.role || 'Sales Officer'
      },
      customer: {
        code: bookingData.customer.code,
        salutation: bookingData.customer.salutation || 'Mr.',
        fullName: `${bookingData.customer.salutation || ''} ${bookingData.customer.firstName} ${bookingData.customer.lastName || ''}`.replace(/\s+/g, ' ').trim(),
        email: bookingData.customer.email || '',
        firstName: bookingData.customer.firstName,
        lastName: bookingData.customer.lastName,
        phone: bookingData.customer.phone,
        address: bookingData.customer.address,
        kycType: bookingData.customer.kycType,
        kycNumber: bookingData.customer.kycNumber,
        kycDocPreview: bookingData.customer.kycDocPreview || '',
        otpVerified: true,
        verifiedAt: new Date().toLocaleTimeString('en-IN')
      },
      items: bookingData.items,
      summary: bookingData.summary,
      paymentMethod: 'Loan – converted by CFCICI',
      status: 'Confirmed & Booked'
    };
    // Consume stock and release the reservation
    // Current stock goes down automatically for every unit invoiced (total stock stays; sold = total - current)
    this.initStock();   // re-read the latest stock first so another tab's changes are not overwritten
    (bookingData.items || []).forEach(it => {
      const st = this.stock[it.product.id];
      if (st) st.qty = Math.max(0, st.qty - (parseInt(it.qty, 10) || 1));
    });
    this.releaseReservation(bookingData.employee.code);
    this.saveStock();

    this.invoices.unshift(invoice);
    this.saveInvoices();
    this.cloudPushInvoice(invoice);
    const _sn = String(invoiceNo).match(/\/(\d+)$/);
    if (_sn && this.cloudEnabled()) this.cloudFetch('cfcici_meta/invSeq', 'PUT', parseInt(_sn[1], 10)).catch(() => {});

    if (invoice.employee && invoice.employee.code) {
      this.incrementStaffBooking(invoice.employee.code);
    }

    return invoice;
  }

  // Shared invoice register: every invoice is also saved in the shared database so the Admin sees all of them on any device.
  // KYC document images and embedded product images are left out of the shared copy to keep it small.
  cloudPushInvoice(inv) {
    if (!this.cloudEnabled() || !inv || !inv.bookingRef) return Promise.resolve();
    let c;
    try { c = JSON.parse(JSON.stringify(inv)); } catch (e) { return Promise.resolve(); }
    if (c.customer) c.customer.kycDocPreview = '';
    (c.items || []).forEach(it => { if (it && it.product && typeof it.product.image === 'string' && it.product.image.indexOf('data:') === 0) it.product.image = ''; });
    return this.cloudFetch('cfcici_invoices/' + encodeURIComponent(inv.bookingRef), 'PUT', c).catch(e => this.cloudWarn(e));
  }
  // Admin: pull every invoice from the shared database. Any session: upload local invoices that are not shared yet.
  // Returns true when this browser's invoice list changed.
  async syncInvoicesFromCloud() {
    if (!this.cloudEnabled()) return false;
    try {
      const seq = parseInt(await this.cloudFetch('cfcici_meta/invSeq', 'GET'), 10) || 0;
      const cur = parseInt(localStorage.getItem(STORAGE_KEYS.INV_SEQ) || '0', 10) || 0;
      if (seq > cur) localStorage.setItem(STORAGE_KEYS.INV_SEQ, String(seq));
      const mine = this.invoices || [];
      if (!this.isAdmin()) {
        if (!mine.length) return false;
        const keys = (await this.cloudFetch('cfcici_invoices?shallow=true', 'GET')) || {};
        await Promise.all(mine.filter(i => i && i.bookingRef && !(encodeURIComponent(i.bookingRef) in keys)).map(i => this.cloudPushInvoice(i)));
        return false;
      }
      const cloud = (await this.cloudFetch('cfcici_invoices', 'GET')) || {};
      const byRef = {};
      Object.keys(cloud).forEach(k => { const v = cloud[k]; if (v && v.bookingRef && v.customer && v.employee && v.summary && v.items) byRef[v.bookingRef] = v; });
      const localRefs = new Set(mine.map(i => i.bookingRef));
      await Promise.all(mine.filter(i => i && i.bookingRef && !byRef[i.bookingRef]).map(i => this.cloudPushInvoice(i)));
      const added = Object.keys(byRef).map(k => byRef[k]).filter(i => !localRefs.has(i.bookingRef));
      if (!added.length) return false;
      this.invoices = mine.concat(added).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      this.saveInvoices();
      return true;
    } catch (e) { console.warn('CFCICI invoice sync failed:', e); return false; }
  }

  getInvoiceByRef(ref) {
    return this.invoices.find(inv => inv.bookingRef === ref) || null;
  }

  getAllInvoices() {
    return this.invoices;
  }
}

// Global singleton instance
window.stateManager = new StateManager();
// Pull the shared staff list on every page load (any device, any shared link)
window.stateManager.syncAllFromCloud(true);
// Keep every open device up to date (checks a tiny version number; downloads only when something changed)
if (window.stateManager.cloudEnabled()) {
  setInterval(() => window.stateManager.syncAllFromCloud(false), 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) window.stateManager.syncAllFromCloud(false); });
}
