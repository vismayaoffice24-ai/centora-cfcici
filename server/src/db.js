import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS docs (
      node TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY (node, key)
    );
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS otps (
      phone TEXT PRIMARY KEY, hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS otp_sends (phone TEXT NOT NULL, at INTEGER NOT NULL);
  `);
  return db;
}

// Firebase-style document store: node -> key -> JSON value
export function createStore(db) {
  const sel = db.prepare('SELECT value FROM docs WHERE node = ? AND key = ?');
  const all = db.prepare('SELECT key, value FROM docs WHERE node = ?');
  const keys = db.prepare('SELECT key FROM docs WHERE node = ?');
  const upsert = db.prepare('INSERT INTO docs (node, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(node, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at');
  const del = db.prepare('DELETE FROM docs WHERE node = ? AND key = ?');
  const delNode = db.prepare('DELETE FROM docs WHERE node = ?');
  const kvGet = db.prepare('SELECT v FROM kv WHERE k = ?');
  const kvSet = db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v');
  return {
    get(node, key) { const r = sel.get(node, key); return r ? JSON.parse(r.value) : null; },
    getAll(node) {
      const rows = all.all(node); if (!rows.length) return null;
      const o = {}; rows.forEach(r => { o[r.key] = JSON.parse(r.value); }); return o;
    },
    keys(node) { return keys.all(node).map(r => r.key); },
    put(node, key, value) { upsert.run(node, key, JSON.stringify(value), Date.now()); return value; },
    del(node, key) { del.run(node, key); },
    replaceNode(node, obj) {
      db.exec('BEGIN');
      try { delNode.run(node); Object.keys(obj || {}).forEach(k => upsert.run(node, k, JSON.stringify(obj[k]), Date.now())); db.exec('COMMIT'); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    kvGet(k) { const r = kvGet.get(k); return r ? r.v : null; },
    kvSet(k, v) { kvSet.run(k, String(v)); }
  };
}
