import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../src/server.js';
import { readConfig } from '../src/config.js';
import { testOtps } from '../src/otp.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'centora-'));
fs.writeFileSync(path.join(dir, 'index.html'), '<h1>hi</h1>');
const config = readConfig({ DB_PATH: ':memory:', STATIC_DIR: dir, ADMIN_PASSWORD: 'AdminPass#123', OTP_PROVIDER: 'test', OTP_COOLDOWN_SECONDS: '0' });
const { server } = createServer(config);
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

async function call(method, p, token, body) {
  const r = await fetch(base + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, body: j, text: t };
}
const login = async (id, password) => (await call('POST', '/api/auth/login', null, { id, password }));
const db = (p) => '/api/db/' + p + '.json';
const staff = (code, pw, extra = {}) => ({ code, username: code.toLowerCase(), password: pw, name: 'Agent ' + code, phone: '98470' + String(Math.floor(Math.random() * 90000) + 10000), email: '', role: 'Agent/User', status: 'Active', totalBookings: 0, ...extra });
const cust = (phone, extra = {}) => ({ code: 'CFC-CUST-1001', salutation: 'Mr.', firstName: 'John', lastName: 'Christy', phone, address: 'Kochi', kycType: 'Aadhar', kycNumber: '782941029938', kycDocPreview: 'data:image/png;base64,AAAA', ...extra });

let admin, A, B;

test('static site is served and traversal is blocked', async () => {
  assert.equal((await call('GET', '/')).status, 200);
  assert.equal((await call('GET', '/%2e%2e/%2e%2e/etc/passwd')).status === 200, false);
});

test('API needs login', async () => {
  assert.equal((await call('GET', db('cfcici_items'))).status, 401);
  assert.equal((await call('GET', db('cfcici_items'), 'garbage.token')).status, 401);
});

test('admin login', async () => {
  assert.equal((await login('admin', 'wrong')).status, 401);
  const r = await login('admin', 'AdminPass#123');
  assert.equal(r.body.success, true); assert.equal(r.body.user.isAdmin, true);
  admin = r.body.token;
});

test('staff are stored with hashed passwords and passwords are never returned', async () => {
  const a = staff('CFC-EMP201', 'agentA-pass'), b = staff('CFC-EMP202', 'agentB-pass');
  assert.equal((await call('PUT', db('cfcici_staff/CFC-EMP201'), admin, a)).status, 200);
  assert.equal((await call('PUT', db('cfcici_staff/CFC-EMP202'), admin, b)).status, 200);
  const list = await call('GET', db('cfcici_staff'), admin);
  assert.equal(list.status, 200);
  assert.ok(!/agentA-pass|passwordHash|"password"/.test(list.text), 'no password data in response');
  // an update without password keeps the old password
  await call('PUT', db('cfcici_staff/CFC-EMP201'), admin, { ...a, password: undefined, name: 'Renamed' });
  const r = await login('CFC-EMP201', 'agentA-pass'); assert.equal(r.status, 200); A = r.body.token;
  B = (await login('cfc-emp202', 'agentB-pass')).body.token;
  assert.ok(A && B);
  assert.equal((await login('CFC-EMP201', 'nope')).status, 401);
});

test('agent sees only their own staff record and cannot manage users', async () => {
  const mine = await call('GET', db('cfcici_staff'), A);
  assert.deepEqual(Object.keys(mine.body), ['CFC-EMP201']);
  assert.equal((await call('PUT', db('cfcici_staff/CFC-EMP299'), A, staff('CFC-EMP299', 'x'))).status, 403);
  assert.equal((await call('DELETE', db('cfcici_staff/CFC-EMP202'), A)).status, 403);
  assert.equal((await call('PUT', db('cfcici_staff/CFC-EMP201/totalBookings'), A, 5)).status, 200);
  assert.equal((await call('PUT', db('cfcici_staff/CFC-EMP202/totalBookings'), A, 5)).status, 403);
});

test('self registration is pending until admin approves', async () => {
  const r = await call('POST', '/api/auth/register', null, { name: 'New Guy', phone: '9847012399', code: 'CFC-EMP250', password: 'secret1' });
  assert.equal(r.body.success, true);
  assert.equal((await call('POST', '/api/auth/register', null, { name: 'X', phone: '9847012399', code: 'cfc-emp250', password: 'secret1' })).status, 409);
  const l = await login('CFC-EMP250', 'secret1'); assert.equal(l.status, 403); assert.match(l.body.message, /approval/);
  const rec = (await call('GET', db('cfcici_staff/CFC-EMP250'), admin)).body;
  await call('PUT', db('cfcici_staff/CFC-EMP250'), admin, { ...rec, status: 'Active' });
  assert.equal((await login('CFC-EMP250', 'secret1')).status, 200);
  await call('PUT', db('cfcici_staff/CFC-EMP250'), admin, { ...rec, status: 'Inactive' });
  assert.equal((await login('CFC-EMP250', 'secret1')).status, 403);
});

test('mobile number login works', async () => {
  const rec = (await call('GET', db('cfcici_staff/CFC-EMP201'), admin)).body;
  assert.equal((await login('+91 ' + rec.phone, 'agentA-pass')).status, 200);
});

test('customer saved by agent A is found by agent B using the phone number', async () => {
  assert.equal((await call('PUT', db('cfcici_customers/9090909090'), A, cust('9090909090'))).status, 200);
  const b = await call('GET', db('cfcici_customers/9090909090'), B);
  assert.equal(b.body.firstName, 'John');
  assert.equal(b.body.kycDocPreview, ''); assert.equal(b.body.hasKycDoc, true);
  assert.equal((await call('GET', db('cfcici_customers/9000000000'), B)).body, null);
  assert.equal((await call('GET', db('cfcici_customers'), B)).status, 403);
  const adm = await call('GET', db('cfcici_customers/9090909090'), admin);
  assert.equal(adm.body.kycDocPreview, 'data:image/png;base64,AAAA');
  // B edits the address without re-uploading the KYC image: image and code are kept
  await call('PUT', db('cfcici_customers/9090909090'), B, cust('9090909090', { address: 'Trivandrum', kycDocPreview: '', code: 'CFC-CUST-9999' }));
  const after = (await call('GET', db('cfcici_customers/9090909090'), admin)).body;
  assert.equal(after.address, 'Trivandrum'); assert.equal(after.code, 'CFC-CUST-1001'); assert.ok(after.kycDocPreview);
  assert.equal((await call('PUT', db('cfcici_customers/9090909091'), A, cust('9090909090'))).status, 400);
});

test('catalog: only privileged users change items; agents can read', async () => {
  const item = { id: 'cm-1', sku: 'CFC-RING-01', name: 'Ring', category: 'ring', weight: 4 };
  assert.equal((await call('PUT', db('cfcici_items/cm-1'), A, item)).status, 403);
  assert.equal((await call('PUT', db('cfcici_items/cm-1'), admin, item)).status, 200);
  assert.equal((await call('GET', db('cfcici_items'), A)).body['cm-1'].name, 'Ring');
  assert.equal((await call('PUT', db('cfcici_cfg/settings'), A, { gstPct: 0 })).status, 403);
  assert.equal((await call('PUT', db('cfcici_cfg/settings'), admin, { gstPct: 3 })).status, 200);
});

test('stock: agents can only reduce', async () => {
  await call('PUT', db('cfcici_stock/cm-1'), admin, { qty: 10, total: 10, enabled: true, lowAt: 3 });
  assert.equal((await call('PUT', db('cfcici_stock/cm-1'), A, { qty: 9 })).body.qty, 9);
  assert.equal((await call('PUT', db('cfcici_stock/cm-1'), A, { qty: 50, enabled: false })).body.qty, 9);
  assert.equal((await call('GET', db('cfcici_stock/cm-1'), A)).body.enabled, true);
  assert.equal((await call('DELETE', db('cfcici_stock/cm-1'), A)).status, 403);
});

test('invoices: agent creates own, cannot edit or read others', async () => {
  const inv = (ref, code) => ({ bookingRef: ref, invoiceNo: ref, employee: { code }, customer: { fullName: 'J', phone: '9090909090' }, items: [{}], summary: { grandTotal: 1 }, createdAt: new Date().toISOString() });
  assert.equal((await call('PUT', db('cfcici_invoices/BK-1'), A, inv('BK-1', 'CFC-EMP201'))).status, 200);
  assert.equal((await call('PUT', db('cfcici_invoices/BK-1'), A, inv('BK-1', 'CFC-EMP201'))).status, 403);
  assert.equal((await call('PUT', db('cfcici_invoices/BK-2'), A, inv('BK-2', 'CFC-EMP202'))).status, 403);
  assert.equal((await call('GET', db('cfcici_invoices/BK-1'), B)).status, 403);
  assert.equal((await call('GET', db('cfcici_invoices'), A)).status, 403);
  assert.deepEqual(Object.keys((await call('GET', db('cfcici_invoices') + '?shallow=true', A)).body), ['BK-1']);
  assert.equal((await call('GET', db('cfcici_invoices') + '?shallow=true', B)).body, null);
  assert.equal(Object.keys((await call('GET', db('cfcici_invoices'), admin)).body).length, 1);
});

test('counters only go up', async () => {
  await call('PUT', db('cfcici_meta/invSeq'), A, 7);
  await call('PUT', db('cfcici_meta/invSeq'), B, 3);
  assert.equal((await call('GET', db('cfcici_meta/invSeq'), A)).body, 7);
  assert.equal((await call('PUT', db('cfcici_meta/other'), A, 1)).status, 403);
});

test('OTP: send, wrong code, right code, one time use', async () => {
  assert.equal((await call('POST', '/api/send-otp', null, { phone: '9090909090' })).status, 401);
  assert.equal((await call('POST', '/api/send-otp', A, { phone: '12345' })).status, 400);
  assert.equal((await call('POST', '/api/send-otp', A, { phone: '9090909090' })).body.success, true);
  const code = testOtps.get('9090909090');
  assert.match(code, /^\d{6}$/);
  const wrong = await call('POST', '/api/verify-otp', A, { phone: '9090909090', otp: code === '000000' ? '111111' : '000000' });
  assert.equal(wrong.status, 400); assert.equal(wrong.body.success, false);
  assert.equal((await call('POST', '/api/verify-otp', A, { phone: '9090909090', otp: code })).body.success, true);
  assert.equal((await call('POST', '/api/verify-otp', A, { phone: '9090909090', otp: code })).body.success, false);
});

test('login is rate limited', async () => {
  let last;
  for (let i = 0; i < 10; i++) last = await login('CFC-EMP202', 'bad' + i);
  assert.equal(last.status, 429);
});
