# Centora CFCICI – Node.js backend (v17)

```
centora-v17/
  public/   the website (same pages as v16, now talks to the Node API)
  server/   Node.js backend + SQLite database (no npm packages to install)
```

## Run it
Needs **Node.js 22.13 or newer**.

```
cd server
cp .env.example .env        # optional: set ADMIN_PASSWORD, PORT ...
node server.js              # or: npm start
```
Open http://localhost:3000. On the very first start, if `ADMIN_PASSWORD` is empty, an admin password is
generated and printed once in the console. Change it later with `npm run set-admin-password -- "NewPassword"`.

The server serves the website and the API together (`/api/...`), so nothing else is needed.
Data is stored in one file: `server/data/centora.db` (keep it on a persistent disk and back it up).

## Test
```
cd server && npm test
```

## Hosting
* **Everything on one server** (VPS, Render, Railway, Fly.io): run `node server.js`, or use `server/Dockerfile`
  (build from the `centora-v17` folder: `docker build -f server/Dockerfile -t centora .`). Mount a persistent
  volume for `DB_PATH` – without one the database is lost on every redeploy. Put it behind HTTPS.
  Behind a proxy set `TRUST_PROXY=1` so login rate limiting sees the real visitor IP.
* **Website stays on Cloudflare Pages, API elsewhere**: in `public/index.html` set
  `window.CFCICI_API = "https://your-api-host/api"` and on the server set `CORS_ORIGIN=https://your-site.pages.dev`.

## Moving the data from Firebase
1. Firebase console > Realtime Database > ⋮ > **Export JSON**
2. `cd server && node scripts/import-firebase.js path/to/export.json`
Staff passwords are hashed during the import.

## What the server does
* Login on the server (passwords hashed with scrypt, 12 h token, rate limited, deactivated users lose access at once).
  The Admin password is no longer inside the website code.
* Staff list never contains passwords. Agents only see their own staff record.
* Customers are shared by phone number for all agents. The KYC document image is only returned to users
  with the *Customers – view* permission (agents get `hasKycDoc: true` instead).
* Role permissions (Prices & Rates, Item master, Stock, Users, Invoices ...) from *User Permission* are enforced
  on the server, not just hidden in the screen.
* Invoices: an agent can create their own and cannot change or read others. Admin / permitted roles see all.
* Stock: agents can only reduce stock (a sale). Counters (invoice no., customer code) only go up.
* OTP: `/api/send-otp`, `/api/verify-otp` (hashed, 5 attempts, resend limits). `OTP_PROVIDER=console` prints the
  OTP in the server log (testing). `OTP_PROVIDER=msg91` sends a real SMS (needs MSG91_AUTHKEY + MSG91_TEMPLATE_ID;
  not tested against the live MSG91 service).

## Known limits (next steps)
* Stock reservation (the 10-minute hold) and the stock decrement are still done by the website. Two agents selling
  the very last piece at the same second could both succeed. Moving booking + stock to one server call fixes this.
* Gold rate still comes from the Cloudflare Worker (`CFCICI_RATE_API`).
* The audit trail is still stored per browser.
* Customer codes are generated from a shared counter, which makes clashes very unlikely but not impossible.
