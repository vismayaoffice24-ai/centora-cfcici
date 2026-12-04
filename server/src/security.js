import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1 };

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = await scrypt(String(pw), salt, 64, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${h.toString('base64')}`;
}
export async function verifyPassword(pw, stored) {
  if (!stored || !String(stored).startsWith('scrypt$')) return false;
  const [, s, h] = String(stored).split('$');
  const exp = Buffer.from(h, 'base64');
  const got = await scrypt(String(pw), Buffer.from(s, 'base64'), exp.length, SCRYPT);
  return got.length === exp.length && crypto.timingSafeEqual(got, exp);
}

const b64 = b => Buffer.from(b).toString('base64url');
export function signToken(payload, secret, hours) {
  const body = b64(JSON.stringify({ ...payload, exp: Date.now() + hours * 3600 * 1000 }));
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}
export function verifyToken(token, secret) {
  if (!token || typeof token !== 'string' || token.indexOf('.') < 0) return null;
  const [body, sig] = token.split('.');
  const want = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig || ''), b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return p && p.exp > Date.now() ? p : null;
  } catch { return null; }
}

// Tiny in-memory limiter: max `limit` hits per `windowMs` for one key
export class RateLimiter {
  constructor(limit, windowMs) { this.limit = limit; this.windowMs = windowMs; this.map = new Map(); }
  hit(key) {
    const now = Date.now();
    const arr = (this.map.get(key) || []).filter(t => now - t < this.windowMs);
    arr.push(now); this.map.set(key, arr);
    if (this.map.size > 5000) for (const [k, v] of this.map) if (!v.some(t => now - t < this.windowMs)) this.map.delete(k);
    return arr.length <= this.limit;
  }
  reset(key) { this.map.delete(key); }
}
export const randomPassword = () => crypto.randomBytes(9).toString('base64url');
