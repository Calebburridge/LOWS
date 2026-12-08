import type { AnyRecord, DesktopBridge, Id, ProjectRecord, ProjectSummary } from '@lows/core';
import type { Storage } from './storage.types';

/** On Windows the Electron host persists to disk; in a plain browser (dev only) we fall back to IndexedDB. */
function bridge(): DesktopBridge | undefined {
  return (globalThis as { lowsDesktop?: DesktopBridge }).lowsDesktop;
}

class DesktopStorage implements Storage {
  readonly kind = 'desktop' as const;
  constructor(private b: DesktopBridge) {}
  async init() {}
  listProjects() {
    return this.b.storage.listProjects();
  }
  loadProject(id: Id) {
    return this.b.storage.loadProject(id);
  }
  putRecords(r: AnyRecord[]) {
    return this.b.storage.putRecords(r);
  }
  deleteProject(id: Id) {
    return this.b.storage.deleteProject(id);
  }
  putBlob(id: Id, mime: string, base64: string) {
    return this.b.storage.putBlob(id, mime, base64);
  }
  getBlob(id: Id) {
    return this.b.storage.getBlob(id);
  }
  async blobUri(id: Id) {
    const b = await this.b.storage.getBlob(id);
    return b ? `data:${b.mime};base64,${b.base64}` : null;
  }
  hasBlob(id: Id) {
    return this.b.storage.hasBlob(id);
  }
  getKv(k: string) {
    return this.b.storage.getKv(k);
  }
  setKv(k: string, v: string) {
    return this.b.storage.setKv(k, v);
  }
}

class BrowserStorage implements Storage {
  readonly kind = 'browser' as const;
  private db!: IDBDatabase;
  async init() {
    this.db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('lows', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        const rs = db.createObjectStore('records', { keyPath: 'id' });
        rs.createIndex('projectId', 'projectId');
        db.createObjectStore('blobs');
        db.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  private tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(store, mode);
      const s = t.objectStore(store);
      const req = fn(s);
      t.oncomplete = () => resolve(req ? (req.result as T) : (undefined as T));
      t.onerror = () => reject(t.error);
    });
  }
  async listProjects(): Promise<ProjectSummary[]> {
    const all = await this.tx<AnyRecord[]>('records', 'readonly', (s) => s.getAll());
    const byP = new Map<string, { n: number; mx: number }>();
    for (const r of all) {
      const e = byP.get(r.projectId) ?? { n: 0, mx: 0 };
      e.n++;
      e.mx = Math.max(e.mx, r.updatedAt);
      byP.set(r.projectId, e);
    }
    return all
      .filter((r): r is ProjectRecord => r.kind === 'project' && !r.deleted)
      .map((p) => ({ id: p.id, name: p.name, updatedAt: byP.get(p.id)?.mx ?? p.updatedAt, records: byP.get(p.id)?.n ?? 0 }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  loadProject(id: Id) {
    return this.tx<AnyRecord[]>('records', 'readonly', (s) => s.index('projectId').getAll(id));
  }
  async putRecords(recs: AnyRecord[]) {
    await this.tx('records', 'readwrite', (s) => {
      for (const r of recs) s.put(r);
    });
  }
  async deleteProject(id: Id) {
    const recs = await this.loadProject(id);
    await this.tx('records', 'readwrite', (s) => {
      for (const r of recs) s.delete(r.id);
    });
  }
  async putBlob(id: Id, mime: string, base64: string) {
    await this.tx('blobs', 'readwrite', (s) => s.put({ mime, base64 }, id));
  }
  async getBlob(id: Id) {
    return (await this.tx<{ mime: string; base64: string } | undefined>('blobs', 'readonly', (s) => s.get(id))) ?? null;
  }
  async blobUri(id: Id) {
    const b = await this.getBlob(id);
    return b ? `data:${b.mime};base64,${b.base64}` : null;
  }
  async hasBlob(id: Id) {
    return (await this.getBlob(id)) != null;
  }
  async getKv(k: string) {
    return (await this.tx<string | undefined>('kv', 'readonly', (s) => s.get(k))) ?? null;
  }
  async setKv(k: string, v: string) {
    await this.tx('kv', 'readwrite', (s) => s.put(v, k));
  }
}

let instance: Storage | null = null;
export function getStorage(): Storage {
  if (!instance) {
    const b = bridge();
    instance = b ? new DesktopStorage(b) : new BrowserStorage();
  }
  return instance;
}
