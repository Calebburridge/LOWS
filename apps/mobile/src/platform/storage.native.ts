import * as SQLite from 'expo-sqlite';
import { Directory, File, Paths } from 'expo-file-system';
import { base64ToBytes, type AnyRecord, type Id, type ProjectRecord, type ProjectSummary } from '@lows/core';
import type { Storage } from './storage.types';

/**
 * iOS/iPadOS storage: SQLite (WAL, every write in a transaction) for records,
 * files in the app's document directory for blobs (written to a temp file and
 * renamed so a crash never leaves a half-written image).
 */
class SqliteStorage implements Storage {
  readonly kind = 'sqlite' as const;
  private db!: SQLite.SQLiteDatabase;
  private blobDir = new Directory(Paths.document, 'blobs');

  async init() {
    this.db = await SQLite.openDatabaseAsync('lows.db');
    await this.db.execAsync(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY NOT NULL,
        project_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS records_project ON records(project_id);
      CREATE TABLE IF NOT EXISTS blobs (id TEXT PRIMARY KEY NOT NULL, mime TEXT NOT NULL, size INTEGER);
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT);
    `);
    if (!this.blobDir.exists) this.blobDir.create({ intermediates: true });
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const rows = await this.db.getAllAsync<{ json: string; n: number; mx: number }>(
      `SELECT r.json AS json, (SELECT COUNT(*) FROM records x WHERE x.project_id = r.project_id) AS n,
              (SELECT MAX(updated_at) FROM records x WHERE x.project_id = r.project_id) AS mx
       FROM records r WHERE r.kind = 'project'`,
    );
    const out: ProjectSummary[] = [];
    for (const r of rows) {
      const p = JSON.parse(r.json) as ProjectRecord;
      if (p.deleted) continue;
      out.push({ id: p.id, name: p.name, updatedAt: r.mx, records: r.n });
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async loadProject(projectId: Id): Promise<AnyRecord[]> {
    const rows = await this.db.getAllAsync<{ json: string }>('SELECT json FROM records WHERE project_id = ?', projectId);
    const out: AnyRecord[] = [];
    for (const r of rows) {
      try {
        out.push(JSON.parse(r.json) as AnyRecord);
      } catch {
        // a corrupt row should never take the whole project down
      }
    }
    return out;
  }

  async putRecords(records: AnyRecord[]) {
    if (!records.length) return;
    await this.db.withExclusiveTransactionAsync(async (tx) => {
      const st = await tx.prepareAsync('INSERT OR REPLACE INTO records (id, project_id, kind, updated_at, json) VALUES (?, ?, ?, ?, ?)');
      try {
        for (const r of records) await st.executeAsync(r.id, r.projectId, r.kind, r.updatedAt, JSON.stringify(r));
      } finally {
        await st.finalizeAsync();
      }
    });
  }

  async deleteProject(projectId: Id) {
    const blobs = await this.db.getAllAsync<{ json: string }>("SELECT json FROM records WHERE project_id = ? AND kind IN ('floor','attachment')", projectId);
    await this.db.runAsync('DELETE FROM records WHERE project_id = ?', projectId);
    for (const b of blobs) {
      const r = JSON.parse(b.json) as AnyRecord;
      const id = r.kind === 'floor' ? r.plan?.blobId : r.kind === 'attachment' ? r.blobId : undefined;
      if (id) {
        const f = new File(this.blobDir, id);
        if (f.exists) f.delete();
        await this.db.runAsync('DELETE FROM blobs WHERE id = ?', id);
      }
    }
  }

  async putBlob(id: Id, mime: string, base64: string) {
    const bytes = base64ToBytes(base64);
    const tmp = new File(this.blobDir, `${id}.tmp`);
    if (tmp.exists) tmp.delete();
    tmp.create();
    tmp.write(bytes);
    const dest = new File(this.blobDir, id);
    if (dest.exists) dest.delete();
    tmp.move(dest);
    await this.db.runAsync('INSERT OR REPLACE INTO blobs (id, mime, size) VALUES (?, ?, ?)', id, mime, bytes.length);
  }

  async getBlob(id: Id) {
    const row = await this.db.getFirstAsync<{ mime: string }>('SELECT mime FROM blobs WHERE id = ?', id);
    const f = new File(this.blobDir, id);
    if (!row || !f.exists) return null;
    return { mime: row.mime, base64: await f.base64() };
  }

  async blobUri(id: Id) {
    const f = new File(this.blobDir, id);
    return f.exists ? f.uri : null;
  }

  async hasBlob(id: Id) {
    return new File(this.blobDir, id).exists;
  }

  async getKv(key: string) {
    const r = await this.db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', key);
    return r?.value ?? null;
  }

  async setKv(key: string, value: string) {
    await this.db.runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', key, value);
  }
}

let instance: Storage | null = null;
export function getStorage(): Storage {
  if (!instance) instance = new SqliteStorage();
  return instance;
}
