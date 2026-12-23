// SQLite-backed lead storage. Personal data is kept out of logs and source control.
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openLeadStore(dbPath) {
  if (!dbPath) throw new Error('GUEST_PORTAL_DB is not configured');
  const isMemory = dbPath === ':memory:';
  const filename = isMemory ? dbPath : resolve(dbPath);
  if (!isMemory) mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });

  const db = new DatabaseSync(filename);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 3000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS guest_leads (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      email TEXT NOT NULL,
      company TEXT NOT NULL,
      position TEXT NOT NULL,
      phone TEXT NOT NULL,
      consent_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS portal_sessions (
      token_hash TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      client_mac TEXT NOT NULL,
      client_ip TEXT,
      nas_ip TEXT,
      nas_mac TEXT,
      ssid TEXT,
      orig_url TEXT,
      login_url TEXT NOT NULL
    );
  `);

  const insert = db.prepare(`
    INSERT INTO guest_leads (id, created_at, email, company, position, phone, consent_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const selectAll = db.prepare(`
    SELECT id, created_at, email, company, position, phone, consent_at
    FROM guest_leads ORDER BY created_at DESC, rowid DESC
  `);
  const count = db.prepare('SELECT COUNT(*) AS total FROM guest_leads');
  const removeById = db.prepare('DELETE FROM guest_leads WHERE id = ?');
  const insertSession = db.prepare(`
    INSERT INTO portal_sessions
      (token_hash, created_at, expires_at, client_mac, client_ip, nas_ip, nas_mac, ssid, orig_url, login_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const selectSession = db.prepare('SELECT * FROM portal_sessions WHERE token_hash = ?');
  const deleteSession = db.prepare('DELETE FROM portal_sessions WHERE token_hash = ?');
  const purgeSessions = db.prepare('DELETE FROM portal_sessions WHERE expires_at <= ?');
  const countSessions = db.prepare('SELECT COUNT(*) AS total FROM portal_sessions');

  function insertLead(lead, now) {
    const id = randomUUID();
    const createdAt = now.toISOString();
    insert.run(id, createdAt, lead.email, lead.company, lead.position, lead.phone, createdAt);
    return { id, created_at: createdAt };
  }

  return {
    /** Save a validated lead. The timestamp is UTC ISO-8601. */
    createLead(lead, now = new Date()) {
      return insertLead(lead, now);
    },

    /**
     * Remember a pending WISPr authorization briefly. Only a SHA-256 hash of the
     * browser token is stored; MAC/IP/gateway fields live only for this session.
     */
    createPortalSession(session, now = new Date(), ttlMs = 15 * 60 * 1000) {
      const createdAt = now.toISOString();
      const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
      purgeSessions.run(createdAt);
      insertSession.run(
        session.tokenHash,
        createdAt,
        expiresAt,
        session.clientMac,
        session.clientIp || null,
        session.nasIp || null,
        session.nasMac || null,
        session.ssid || null,
        session.origUrl || null,
        session.loginUrl,
      );
      return { created_at: createdAt, expires_at: expiresAt };
    },

    getPortalSession(tokenHash, now = new Date()) {
      const row = selectSession.get(tokenHash);
      if (!row) return null;
      if (row.expires_at <= now.toISOString()) {
        deleteSession.run(tokenHash);
        return null;
      }
      return row;
    },

    /**
     * Atomically store the lead and consume its single-use authorization session.
     * If anything fails, neither the lead nor the session state is changed.
     */
    completePortalSession(tokenHash, lead, now = new Date()) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = selectSession.get(tokenHash);
        if (!row || row.expires_at <= now.toISOString()) {
          db.exec('ROLLBACK');
          if (row) deleteSession.run(tokenHash);
          return { ok: false, reason: 'SESSION_EXPIRED' };
        }
        const saved = insertLead(lead, now);
        deleteSession.run(tokenHash);
        db.exec('COMMIT');
        return { ok: true, ...saved, session: row };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    countPortalSessions() {
      return Number(countSessions.get().total);
    },

    listLeads() {
      return selectAll.all();
    },

    countLeads() {
      return Number(count.get().total);
    },

    /** Used only by tests that need to remove their own fixture. */
    deleteLead(id) {
      removeById.run(id);
    },

    close() {
      db.close();
    },
  };
}
