import { hashPassword, verifyPassword, signToken, verifyToken, RateLimiter, randomPassword } from './security.js';
import { makeCan, permRoleOf } from './perms.js';
import { createOtp } from './otp.js';

const NODES = new Set(['cfcici_staff', 'cfcici_items', 'cfcici_stock', 'cfcici_cfg', 'cfcici_invoices', 'cfcici_customers', 'cfcici_meta']);
const COUNTERS = new Set(['invSeq', 'custSeq', 'catalogVer']);
const phone10 = p => String(p || '').replace(/[^0-9]/g, '').slice(-10);
export const cloudKey = c => String(c || '').trim().toUpperCase().replace(/[^A-Z0-9_\-]/g, '_');
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const stripStaff = s => { if (!s) return s; const { passwordHash, password, ...rest } = s; return rest; };
const ADMIN_USER = { code: 'CFC-ADMIN', name: 'Chief Administrator', phone: '+91 484 298 7654', email: 'admin@cfcici.com', role: 'Administrator', isAdmin: true };

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = m => new HttpError(400, m || 'Bad request.');
const forbid = m => new HttpError(403, m || 'Not allowed.');

export function createApp({ store, db, config }) {
  // ---------- secrets & admin account ----------
  let secret = config.jwtSecret || store.kvGet('jwt_secret');
  if (!secret) { secret = randomPassword() + randomPassword(); store.kvSet('jwt_secret', secret); }
  const adminUser = (config.adminUsername || 'admin').toLowerCase();
  const boot = [];
  (async () => {
    if (config.adminPassword) { store.kvSet('admin_user', adminUser); store.kvSet('admin_hash', await hashPassword(config.adminPassword)); }
    else if (!store.kvGet('admin_hash')) {
      const pw = randomPassword(); store.kvSet('admin_user', adminUser); store.kvSet('admin_hash', await hashPassword(pw));
      console.log(`\n==== FIRST START: admin login created ====\n  username: ${adminUser}\n  password: ${pw}\n  (shown once - change it with: npm run set-admin-password)\n===========================================\n`);
    }
  })().then(() => boot.forEach(f => f()));
  const ready = new Promise(r => boot.push(r));

  const otp = createOtp({ db, secret, cfg: config.otp });
  const loginLimiter = new RateLimiter(8, 15 * 60 * 1000);
  const regLimiter = new RateLimiter(5, 60 * 60 * 1000);

  const clientIp = req => (config.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '?';

  // ---------- helpers ----------
  function send(res, status, body) {
    const s = body === undefined ? '' : JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(s);
  }
  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = []; let n = 0;
      req.on('data', c => { n += c.length; if (n > limit) { reject(new HttpError(413, 'Request too large.')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        const t = Buffer.concat(chunks).toString('utf8');
        if (!t) return resolve(undefined);
        try { resolve(JSON.parse(t)); } catch { reject(bad('Invalid JSON.')); }
      });
      req.on('error', reject);
    });
  }
  function authenticate(req) {
    const h = String(req.headers.authorization || '');
    const p = verifyToken(h.startsWith('Bearer ') ? h.slice(7) : '', secret);
    if (!p) return null;
    if (p.a) return { ...ADMIN_USER };
    const st = store.get('cfcici_staff', p.k);
    if (!st || st.status !== 'Active') return null;   // deactivated users lose access immediately
    return { code: st.code, key: p.k, name: st.name, phone: st.phone, email: st.email, role: st.role, isAdmin: false };
  }
  const publicUser = u => ({ code: u.code, name: u.name, phone: u.phone, email: u.email, role: u.role, isAdmin: !!u.isAdmin });

  // ---------- auth ----------
  async function login(req, res) {
    const b = (await readBody(req, 10_000)) || {};
    const id = String(b.id || '').trim(), pass = String(b.password || '').trim();
    if (!id || !pass) return send(res, 400, { success: false, message: 'Please enter Staff ID / Mobile Number and Password.' });
    const rl = clientIp(req) + '|' + id.toLowerCase();
    if (!loginLimiter.hit(rl)) return send(res, 429, { success: false, message: 'Too many attempts. Please wait 15 minutes and try again.' });
    await ready;
    const low = id.toLowerCase();

    if (low === adminUser) {
      if (await verifyPassword(pass, store.kvGet('admin_hash'))) {
        loginLimiter.reset(rl);
        return send(res, 200, { success: true, token: signToken({ a: 1, k: 'ADMIN' }, secret, config.tokenHours), user: publicUser(ADMIN_USER) });
      }
      return send(res, 401, { success: false, message: 'Invalid Admin credentials.' });
    }

    const digitsOnly = /^[\d\s+\-()]+$/.test(low);
    const ph = digitsOnly ? phone10(low) : '';
    const staff = store.getAll('cfcici_staff') || {};
    const matches = Object.keys(staff).map(k => ({ k, s: staff[k] })).filter(({ s }) => s && s.code && (
      ph.length === 10 ? phone10(s.phone) === ph : (String(s.code).toLowerCase() === low || String(s.username || '').toLowerCase() === low)));
    let hit = null;
    for (const m of matches) { if (await verifyPassword(pass, m.s.passwordHash)) { hit = m; break; } }
    if (!hit) return send(res, 401, { success: false, message: 'Invalid ID or password. Try again or contact Admin.' });
    const st = hit.s;
    if (st.status === 'Pending') return send(res, 403, { success: false, message: 'Your registration is awaiting Admin approval.' });
    if (st.status !== 'Active') return send(res, 403, { success: false, message: 'This account is inactive. Contact admin.' });
    loginLimiter.reset(rl);
    const u = { code: st.code, name: st.name, phone: st.phone, email: st.email, role: st.role, isAdmin: false };
    return send(res, 200, { success: true, token: signToken({ k: hit.k }, secret, config.tokenHours), user: u });
  }

  async function register(req, res) {
    if (!regLimiter.hit(clientIp(req))) return send(res, 429, { success: false, message: 'Too many requests. Try again later.' });
    const b = (await readBody(req, 10_000)) || {};
    const name = String(b.name || '').trim(), code = String(b.code || '').trim(), phone = phone10(b.phone), password = String(b.password || '');
    if (!name || phone.length !== 10 || !code || !password) return send(res, 400, { success: false, message: 'Name, 10-digit phone, Employee Code and Password are all required.' });
    if (password.length < 4) return send(res, 400, { success: false, message: 'Password must be at least 4 characters.' });
    const key = cloudKey(code);
    const all = store.getAll('cfcici_staff') || {};
    if (key === cloudKey(adminUser) || Object.values(all).some(s => s && (cloudKey(s.code) === key || String(s.username || '').toLowerCase() === code.toLowerCase())))
      return send(res, 409, { success: false, message: 'This Employee Code is already registered.' });
    store.put('cfcici_staff', key, {
      code: code.toUpperCase(), username: code.toLowerCase(), passwordHash: await hashPassword(password), name, phone, email: '',
      role: 'Agent/User', status: 'Pending', joinedDate: new Date().toISOString().split('T')[0], createdAt: new Date().toISOString(), totalBookings: 0
    });
    return send(res, 200, { success: true });
  }

  // ---------- data (Firebase-compatible paths: /api/db/<node>/<key>[/<field>].json) ----------
  async function db_(req, res, user, segs, query) {
    const [node, key, field] = segs;
    if (!NODES.has(node)) throw new HttpError(404, 'Unknown path.');
    const settings = store.get('cfcici_cfg', 'settings');
    const can = makeCan(user, settings);
    const method = req.method;
    const own = key !== undefined && user.key === key;

    // ----- READ -----
    if (method === 'GET') {
      if (key === undefined) {
        const shallow = query.get('shallow') === 'true';
        if (node === 'cfcici_staff') {
          if (can('user', 'view')) { const a = store.getAll(node); if (!a) return null; if (shallow) return Object.fromEntries(Object.keys(a).map(k => [k, true])); return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, stripStaff(v)])); }
          const me = user.key && store.get(node, user.key); return me ? (shallow ? { [user.key]: true } : { [user.key]: stripStaff(me) }) : null;
        }
        if (node === 'cfcici_invoices') {
          const a = store.getAll(node); if (!a) return null;
          const full = can('invoices', 'view') || can('reports', 'view');
          const rows = Object.entries(a).filter(([, v]) => full || (v && v.employee && v.employee.code === user.code));
          if (!full && !shallow) throw forbid();
          if (!rows.length) return null;
          return shallow ? Object.fromEntries(rows.map(([k]) => [k, true])) : Object.fromEntries(rows);
        }
        if (node === 'cfcici_customers') {
          if (shallow) { const k = store.keys(node); return k.length ? Object.fromEntries(k.map(x => [x, true])) : null; }
          if (!can('customers', 'view')) throw forbid();
          return store.getAll(node);
        }
        if (shallow) { const k = store.keys(node); return k.length ? Object.fromEntries(k.map(x => [x, true])) : null; }
        return store.getAll(node);
      }
      let v = store.get(node, key);
      if (v === null) return null;
      if (node === 'cfcici_staff') { if (!own && !can('user', 'view')) throw forbid(); v = stripStaff(v); }
      if (node === 'cfcici_invoices') { if (!(can('invoices', 'view') || can('reports', 'view')) && !(v.employee && v.employee.code === user.code)) throw forbid(); }
      if (node === 'cfcici_customers' && !can('customers', 'view')) { v = { ...v, hasKycDoc: !!v.kycDocPreview, kycDocPreview: '' }; }
      return field !== undefined ? (isObj(v) && field in v ? v[field] : null) : v;
    }

    // ----- WRITE -----
    const body = req.__body;
    if (method === 'PUT' && key === undefined) {
      if (!user.isAdmin) throw forbid();
      if (!isObj(body)) throw bad();
      if (node === 'cfcici_staff') { for (const k of Object.keys(body)) { const old = store.get(node, k); const r = { ...body[k] }; const pw = r.password; delete r.password; r.passwordHash = pw ? await hashPassword(pw) : (r.passwordHash || (old && old.passwordHash) || ''); body[k] = r; } }
      store.replaceNode(node, body); return node === 'cfcici_staff' ? Object.fromEntries(Object.entries(body).map(([k, v]) => [k, stripStaff(v)])) : body;
    }
    if (key === undefined) throw bad();

    if (method === 'DELETE') {
      const ok = { cfcici_staff: can('user', 'delete'), cfcici_items: can('items', 'delete'), cfcici_stock: can('stock', 'delete') || can('items', 'delete'),
        cfcici_invoices: user.isAdmin, cfcici_customers: user.isAdmin, cfcici_cfg: false, cfcici_meta: false }[node];
      if (!ok) throw forbid();
      if (node === 'cfcici_staff' && key === user.key) throw forbid('You cannot delete your own account.');
      store.del(node, key); return null;
    }
    if (method !== 'PUT') throw new HttpError(405, 'Method not allowed.');

    if (field !== undefined) {                       // PUT node/key/field
      if (node === 'cfcici_staff' && field === 'totalBookings') {
        if (!own && !can('user', 'edit')) throw forbid();
        const old = store.get(node, key); if (!old) throw new HttpError(404, 'Not found.');
        const n = Number(body); if (!Number.isFinite(n) || n < 0) throw bad();
        store.put(node, key, { ...old, totalBookings: n }); return n;
      }
      throw forbid();
    }

    if (node === 'cfcici_staff') {
      if (!(can('user', 'edit') || can('user', 'create') || can('user', 'approve'))) throw forbid();
      if (!isObj(body) || !body.code || cloudKey(body.code) !== key) throw bad('Invalid staff record.');
      if (['Global Admin', 'Tenant Admin'].includes(body.role) && permRoleOf(user) !== 'Global Admin') throw forbid('Only a Global Admin can assign an admin role.');
      const old = store.get(node, key); const rec = { ...body }; const pw = rec.password; delete rec.password;
      rec.passwordHash = pw ? await hashPassword(pw) : (old && old.passwordHash) || '';
      store.put(node, key, rec); return stripStaff(rec);
    }
    if (node === 'cfcici_items') {
      if (!(can('items', 'edit') || can('items', 'create'))) throw forbid();
      if (!isObj(body) || String(body.id) !== key) throw bad('Invalid item.');
      return store.put(node, key, body);
    }
    if (node === 'cfcici_stock') {
      if (!isObj(body)) throw bad();
      if (can('stock', 'edit') || can('items', 'create') || can('items', 'edit')) return store.put(node, key, body);
      const old = store.get(node, key); const q = Number(body.qty);
      if (!old || !Number.isFinite(q) || q < 0) throw forbid();
      return store.put(node, key, { ...old, qty: Math.min(Number(old.qty), q) });   // agents may only reduce stock (a sale)
    }
    if (node === 'cfcici_cfg') {
      if (!(can('pricing', 'edit') || can('permission', 'edit'))) throw forbid();
      if (!['settings', 'rates'].includes(key) || !isObj(body)) throw bad();
      return store.put(node, key, body);
    }
    if (node === 'cfcici_invoices') {
      if (!isObj(body) || body.bookingRef !== key || !isObj(body.employee) || !isObj(body.customer) || !Array.isArray(body.items) || !isObj(body.summary)) throw bad('Invalid invoice.');
      if (!can('invoices', 'edit')) {
        if (store.get(node, key)) throw forbid('Invoices cannot be changed after they are created.');
        if (body.employee.code !== user.code) throw forbid('You can only create invoices for yourself.');
      }
      return store.put(node, key, body);
    }
    if (node === 'cfcici_customers') {
      if (!isObj(body) || !/^\d{10}$/.test(key) || phone10(body.phone) !== key || !String(body.firstName || '').trim() || !String(body.address || '').trim()) throw bad('Invalid customer.');
      const old = store.get(node, key); const rec = { ...(old || {}), ...body, phone: key }; delete rec.hasKycDoc;
      if (old) { rec.code = old.code || rec.code; if (!body.kycDocPreview && old.kycDocPreview) rec.kycDocPreview = old.kycDocPreview; }
      store.put(node, key, rec);
      return can('customers', 'view') ? rec : { ...rec, hasKycDoc: !!rec.kycDocPreview, kycDocPreview: '' };
    }
    if (node === 'cfcici_meta') {
      if (COUNTERS.has(key)) { const n = Number(body); if (!Number.isFinite(n)) throw bad(); return store.put(node, key, Math.max(Number(store.get(node, key)) || 0, n)); }
      if (!user.isAdmin) throw forbid();
      return store.put(node, key, body);
    }
    throw forbid();
  }

  // ---------- main handler: returns true if it handled the request ----------
  return async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith('/api/')) return false;
    try {
      if (p === '/api/health') return send(res, 200, { ok: true }), true;
      if (p === '/api/auth/login' && req.method === 'POST') return await login(req, res), true;
      if (p === '/api/auth/register' && req.method === 'POST') return await register(req, res), true;

      const user = authenticate(req);
      if (!user) return send(res, 401, { success: false, error: 'Please log in.', message: 'Please log in.' }), true;

      if (p === '/api/auth/me' && req.method === 'GET') return send(res, 200, { success: true, user: publicUser(user) }), true;
      if ((p === '/api/send-otp' || p === '/api/verify-otp') && req.method === 'POST') {
        const b = (await readBody(req, 10_000)) || {};
        const r = p === '/api/send-otp' ? await otp.sendOtp(phone10(b.phone)) : otp.verifyOtp(phone10(b.phone), String(b.otp || ''));
        return send(res, r.status, r.body), true;
      }
      if (p.startsWith('/api/db/')) {
        let path = p.slice('/api/db/'.length).replace(/\.json$/, '');
        const segs = path.split('/').filter(Boolean).map(decodeURIComponent);
        if (!segs.length || segs.length > 3) throw new HttpError(404, 'Unknown path.');
        if (req.method === 'PUT') req.__body = await readBody(req, segs[0] === 'cfcici_customers' ? 14_000_000 : 3_000_000);
        const out = await db_(req, res, user, segs, url.searchParams);
        return send(res, 200, out === undefined ? null : out), true;
      }
      throw new HttpError(404, 'Not found.');
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { success: false, error: e.message, message: e.message }), true;
      console.error('Unhandled error:', e);
      return send(res, 500, { success: false, error: 'Server error.', message: 'Server error.' }), true;
    }
  };
}
