// Loads the real website script (public/assets/state-manager.js) in a fake browser and talks to a real server:
// proves "agent A saves a customer -> agent B finds it by phone number" end to end.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.js';
import { readConfig } from '../src/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const smSource = fs.readFileSync(path.join(here, '../../public/assets/state-manager.js'), 'utf8');
const config = readConfig({ DB_PATH: ':memory:', ADMIN_PASSWORD: 'AdminPass#123', OTP_PROVIDER: 'test', STATIC_DIR: '/nonexistent' });
const { server } = createServer(config);
await new Promise(r => server.listen(0, r));
const api = `http://127.0.0.1:${server.address().port}/api`;
test.after(() => server.close());

function browser() {
  const store = new Map();
  const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const window = { CFCICI_API: api };
  const sandbox = { window, localStorage, document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    fetch, console: { log() {}, warn() {}, error() {} }, setInterval: () => 0, setTimeout, clearTimeout, AbortController, URL, Date, JSON, Math };
  vm.createContext(sandbox);
  vm.runInContext(smSource, sandbox);
  return window.stateManager;
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const jfetch = async (m, p, tok, body) => (await fetch(api + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();

test('customer details follow the phone number across agents', async () => {
  const admin = (await jfetch('POST', '/auth/login', null, { id: 'admin', password: 'AdminPass#123' })).token;
  for (const [c, n] of [['CFC-EMP301', 'Agent One'], ['CFC-EMP302', 'Agent Two']])
    await jfetch('PUT', `/db/cfcici_staff/${c}.json`, admin, { code: c, username: c.toLowerCase(), password: 'pw-' + c, name: n, phone: '9847000000', role: 'Agent/User', status: 'Active' });

  const a = browser(), b = browser();
  assert.equal((await a.serverLogin('CFC-EMP301', 'wrong')).success, false);
  assert.equal((await a.serverLogin('CFC-EMP301', 'pw-CFC-EMP301')).success, true);
  assert.equal((await b.serverLogin('CFC-EMP302', 'pw-CFC-EMP302')).success, true);
  assert.equal(a.currentUser.code, 'CFC-EMP301');

  // Agent A registers a customer
  a.saveOrUpdateCustomer({ salutation: 'Mr.', firstName: 'John', lastName: 'Christy', phone: '9090909090', address: 'Kochi', kycType: 'Aadhar', kycNumber: '782941029938', kycDocPreview: 'data:image/png;base64,AAAA' });
  await wait(300);

  // Agent B (different browser, nothing saved locally) looks the number up
  assert.equal(b.findCustomerByPhone('9090909090'), null);
  const found = await b.findCustomerByPhoneShared('9090909090');
  assert.equal(found.firstName, 'John'); assert.equal(found.address, 'Kochi');
  assert.equal(found.hasKycDoc, true); assert.ok(!found.kycDocPreview);
  assert.equal((await b.findCustomerByPhoneShared('9000000000')), null);

  // next customer code does not clash
  const code = await b.nextCustomerCode();
  assert.notEqual(code, a.customers.find(c => c.phone === '9090909090').code);

  // staff list on the agent's browser has no passwords
  await b.syncStaffFromCloud();
  assert.ok(!JSON.stringify(b.staff).match(/password/i));

  // logout drops the token and the session
  b.logout();
  assert.equal(b.authToken(), '');
  await assert.rejects(() => b.cloudFetch('cfcici_items', 'GET'));
});
