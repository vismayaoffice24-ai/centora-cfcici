// Usage: node scripts/set-admin-password.js "NewStrongPassword" [username]
import { loadEnv, readConfig } from '../src/config.js';
import { openDb, createStore } from '../src/db.js';
import { hashPassword } from '../src/security.js';

loadEnv();
const config = readConfig();
const [pw, user] = process.argv.slice(2);
if (!pw || pw.length < 8) { console.error('Usage: node scripts/set-admin-password.js "<password, min 8 chars>" [username]'); process.exit(1); }
const store = createStore(openDb(config.dbPath));
store.kvSet('admin_hash', await hashPassword(pw));
if (user) store.kvSet('admin_user', user.toLowerCase());
console.log('Admin password updated. If ADMIN_PASSWORD is set in the environment it will override this on the next start - remove it.');
