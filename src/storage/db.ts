/**
 * Local SQLite storage: Result Sets (with retention), the provider response cache, and the Suppression List.
 */
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ResultSet } from '../core/domain.js';
import { nowIso } from '../core/ids.js';

export interface SuppressionEntry {
  nameKey: string;
  companyKey?: string;
  displayName: string;
  createdAt: string;
  note?: string;
}

export class Storage {
  private db: Database.Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS result_sets (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cache (
        key TEXT PRIMARY KEY, provider TEXT NOT NULL, expires_at TEXT NOT NULL, body TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS suppression (
        name_key TEXT NOT NULL, company_key TEXT NOT NULL DEFAULT '', display_name TEXT NOT NULL,
        created_at TEXT NOT NULL, note TEXT, PRIMARY KEY (name_key, company_key)
      );
    `);
  }

  static open(dataDir: string): Storage {
    mkdirSync(dataDir, { recursive: true });
    return new Storage(join(dataDir, 'lookthemup.sqlite'));
  }

  static inMemory(): Storage {
    return new Storage(':memory:');
  }

  close(): void {
    this.db.close();
  }

  // ---- Result Sets ----
  saveResultSet(rs: ResultSet): void {
    this.db
      .prepare('INSERT OR REPLACE INTO result_sets (id, kind, created_at, expires_at, payload) VALUES (?, ?, ?, ?, ?)')
      .run(rs.id, rs.kind, rs.createdAt, rs.expiresAt, JSON.stringify(rs));
  }

  getResultSet(id: string): ResultSet | undefined {
    const row = this.db.prepare('SELECT payload, expires_at FROM result_sets WHERE id = ?').get(id) as { payload: string; expires_at: string } | undefined;
    if (!row || row.expires_at < nowIso()) return undefined;
    return JSON.parse(row.payload) as ResultSet;
  }

  listResultSets(limit = 20): Array<{ id: string; kind: string; createdAt: string; expiresAt: string; people: number; companies: number; profile?: string }> {
    const rows = this.db
      .prepare('SELECT payload FROM result_sets WHERE expires_at >= ? ORDER BY created_at DESC LIMIT ?')
      .all(nowIso(), limit) as Array<{ payload: string }>;
    return rows.map((r) => {
      const rs = JSON.parse(r.payload) as ResultSet;
      return { id: rs.id, kind: rs.kind, createdAt: rs.createdAt, expiresAt: rs.expiresAt, people: rs.people.length, companies: rs.companies.length, profile: rs.profile };
    });
  }

  allResultSets(): ResultSet[] {
    return (this.db.prepare('SELECT payload FROM result_sets').all() as Array<{ payload: string }>).map((r) => JSON.parse(r.payload) as ResultSet);
  }

  deleteResultSet(id: string): boolean {
    return this.db.prepare('DELETE FROM result_sets WHERE id = ?').run(id).changes > 0;
  }

  // ---- Cache ----
  cacheGet(key: string): string | undefined {
    const row = this.db.prepare('SELECT body, expires_at FROM cache WHERE key = ?').get(key) as { body: string; expires_at: string } | undefined;
    if (!row) return undefined;
    if (row.expires_at < nowIso()) {
      this.db.prepare('DELETE FROM cache WHERE key = ?').run(key);
      return undefined;
    }
    return row.body;
  }

  cacheSet(key: string, provider: string, body: string, ttlMs: number): void {
    const expires = new Date(Date.now() + ttlMs).toISOString();
    this.db.prepare('INSERT OR REPLACE INTO cache (key, provider, expires_at, body) VALUES (?, ?, ?, ?)').run(key, provider, expires, body);
  }

  // ---- Retention ----
  /** Deletes expired Result Sets and cache entries. Returns counts. */
  purgeExpired(): { resultSets: number; cache: number } {
    const now = nowIso();
    const rs = this.db.prepare('DELETE FROM result_sets WHERE expires_at < ?').run(now).changes;
    const c = this.db.prepare('DELETE FROM cache WHERE expires_at < ?').run(now).changes;
    return { resultSets: rs, cache: c };
  }

  /** Deletes everything except the Suppression List, which must survive so removed people stay removed. */
  purgeAll(): { resultSets: number; cache: number } {
    const rs = this.db.prepare('DELETE FROM result_sets').run().changes;
    const c = this.db.prepare('DELETE FROM cache').run().changes;
    return { resultSets: rs, cache: c };
  }

  // ---- Suppression List ----
  addSuppression(entry: SuppressionEntry): void {
    this.db
      .prepare('INSERT OR REPLACE INTO suppression (name_key, company_key, display_name, created_at, note) VALUES (?, ?, ?, ?, ?)')
      .run(entry.nameKey, entry.companyKey ?? '', entry.displayName, entry.createdAt, entry.note ?? null);
  }

  listSuppression(): SuppressionEntry[] {
    const rows = this.db.prepare('SELECT * FROM suppression ORDER BY created_at').all() as Array<{
      name_key: string;
      company_key: string;
      display_name: string;
      created_at: string;
      note: string | null;
    }>;
    return rows.map((r) => ({
      nameKey: r.name_key,
      companyKey: r.company_key || undefined,
      displayName: r.display_name,
      createdAt: r.created_at,
      note: r.note ?? undefined,
    }));
  }
}
