import crypto from 'node:crypto';

// provider: 'console' (prints OTP in server log), 'test' (keeps it in memory for automated tests) or 'msg91'
export const testOtps = new Map();

function makeProvider(cfg) {
  if (cfg.provider === 'msg91') {
    return async (phone, otp) => {
      if (!cfg.msg91AuthKey || !cfg.msg91TemplateId) throw new Error('MSG91_AUTHKEY / MSG91_TEMPLATE_ID not set');
      const url = new URL('https://control.msg91.com/api/v5/otp');
      url.searchParams.set('template_id', cfg.msg91TemplateId);
      url.searchParams.set('mobile', '91' + phone);
      url.searchParams.set('authkey', cfg.msg91AuthKey);
      url.searchParams.set('otp', otp);
      url.searchParams.set('otp_expiry', String(Math.max(1, Math.ceil(cfg.ttlSeconds / 60))));
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.type === 'error') throw new Error('MSG91: ' + (d.message || r.status));
    };
  }
  if (cfg.provider === 'test') return async (phone, otp) => { testOtps.set(phone, otp); };
  return async (phone, otp) => { console.log(`[OTP:console] +91 ${phone} -> ${otp}`); };
}

export function createOtp({ db, secret, cfg }) {
  const send = makeProvider(cfg);
  const hash = (phone, otp) => crypto.createHmac('sha256', secret).update(`${phone}:${otp}`).digest('hex');
  const getRow = db.prepare('SELECT * FROM otps WHERE phone = ?');
  const putRow = db.prepare('INSERT INTO otps (phone, hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT(phone) DO UPDATE SET hash = excluded.hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at');
  const delRow = db.prepare('DELETE FROM otps WHERE phone = ?');
  const bump = db.prepare('UPDATE otps SET attempts = attempts + 1 WHERE phone = ?');
  const logSend = db.prepare('INSERT INTO otp_sends (phone, at) VALUES (?, ?)');
  const countSends = db.prepare('SELECT COUNT(*) AS n FROM otp_sends WHERE phone = ? AND at > ?');
  const cleanup = db.prepare('DELETE FROM otp_sends WHERE at < ?');

  return {
    async sendOtp(phone) {
      if (!/^[6-9]\d{9}$/.test(phone)) return { status: 400, body: { success: false, message: 'Enter a valid 10-digit Indian mobile number.' } };
      const now = Date.now();
      cleanup.run(now - 24 * 3600 * 1000);
      const row = getRow.get(phone);
      if (row && now - row.sent_at < cfg.cooldownMs) return { status: 429, body: { success: false, message: 'Please wait a few seconds before requesting another OTP.' } };
      if (countSends.get(phone, now - 3600 * 1000).n >= 5) return { status: 429, body: { success: false, message: 'Too many OTP requests for this number. Try again later.' } };
      const otp = String(crypto.randomInt(100000, 1000000));
      try { await send(phone, otp); }
      catch (e) { console.error('OTP send failed:', e.message); return { status: 502, body: { success: false, message: 'Could not send the OTP right now. Please try again.' } }; }
      putRow.run(phone, hash(phone, otp), now + cfg.ttlSeconds * 1000, now);
      logSend.run(phone, now);
      return { status: 200, body: { success: true } };
    },
    verifyOtp(phone, otp) {
      const fail = (message) => ({ status: 400, body: { success: false, message } });
      const row = getRow.get(phone);
      if (!row) return fail('OTP expired or not requested. Please resend.');
      if (row.expires_at < Date.now()) { delRow.run(phone); return fail('This OTP has expired. Please resend.'); }
      if (row.attempts >= 5) { delRow.run(phone); return fail('Too many wrong attempts. Please resend the OTP.'); }
      const a = Buffer.from(hash(phone, String(otp || '')));
      const b = Buffer.from(row.hash);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { bump.run(phone); return fail('Incorrect OTP. Please check the code the customer received.'); }
      delRow.run(phone);
      return { status: 200, body: { success: true } };
    }
  };
}
