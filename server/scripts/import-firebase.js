// Import data from a Firebase Realtime Database export into this server.
// 1) Firebase console > Realtime Database > (three dots) > Export JSON  -> firebase-export.json
// 2) node scripts/import-firebase.js firebase-export.json
// Plain-text staff passwords are hashed on the way in. Existing records with the same key are overwritten.
import fs from 'node:fs';
import { loadEnv, readConfig } from '../src/config.js';
import { openDb, createStore } from '../src/db.js';
import { hashPassword } from '../src/security.js';

loadEnv();
const file = process.argv[2];
if (!file) { console.error('Usage: node scripts/import-firebase.js <firebase-export.json>'); process.exit(1); }
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const store = createStore(openDb(readConfig().dbPath));
const NODES = ['cfcici_staff', 'cfcici_items', 'cfcici_stock', 'cfcici_cfg', 'cfcici_invoices', 'cfcici_customers', 'cfcici_meta'];
const counts = {};
for (const node of NODES) {
  const map = data[node]; if (!map || typeof map !== 'object') continue;
  for (const key of Object.keys(map)) {
    let v = map[key];
    if (node === 'cfcici_staff' && v && typeof v === 'object') {
      const { password, ...rest } = v;
      v = { ...rest, passwordHash: password ? await hashPassword(String(password)) : (rest.passwordHash || '') };
    }
    store.put(node, key, v); counts[node] = (counts[node] || 0) + 1;
  }
}
console.log('Imported:', counts);
