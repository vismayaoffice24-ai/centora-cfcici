import fs from 'node:fs';
import path from 'node:path';

// minimal .env loader (no dependency): KEY=value lines, existing environment variables win
export function loadEnv(file = '.env') {
  try {
    fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach(line => {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    });
  } catch { /* no .env file */ }
}

export function readConfig(env = process.env) {
  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
  return {
    port: num(env.PORT, 3000),
    dbPath: env.DB_PATH || './data/centora.db',
    staticDir: env.STATIC_DIR || path.resolve(process.cwd(), '../public'),
    adminUsername: env.ADMIN_USERNAME || 'admin',
    adminPassword: env.ADMIN_PASSWORD || '',
    jwtSecret: env.JWT_SECRET || '',
    tokenHours: num(env.TOKEN_HOURS, 12),
    corsOrigins: String(env.CORS_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean),
    trustProxy: env.TRUST_PROXY === '1',
    otp: {
      provider: env.OTP_PROVIDER || 'console',
      ttlSeconds: num(env.OTP_TTL_SECONDS, 75),
      cooldownMs: num(env.OTP_COOLDOWN_SECONDS, 20) * 1000,
      msg91AuthKey: env.MSG91_AUTHKEY || '',
      msg91TemplateId: env.MSG91_TEMPLATE_ID || ''
    }
  };
}
