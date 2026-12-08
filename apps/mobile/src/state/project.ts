import { useSyncExternalStore } from 'react';
import {
  ProjectIndex,
  makeRecord,
  touch,
  tombstone,
  type AnyRecord,
  type Id,
  type NewRecord,
  type ProjectRecord,
  type RecordKind,
  type RecordOf,
} from '@lows/core';
import { getStorage } from '../platform/storage';
import { getPrefs } from './prefs';

/**
 * In-memory copy of the open project. Every mutation is written to storage
 * immediately (one transaction per action) — there is no "save" button and
 * nothing to lose if the app is killed.
 */
class ProjectStore {
  private records = new Map<Id, AnyRecord>();
  private index: ProjectIndex | null = null;
  private listeners = new Set<() => void>();
  private undoStack: { label: string; before: (AnyRecord | { id: Id; absent: true })[] }[] = [];
  version = 0;
  projectId: Id | null = null;
  saving = 0;
  lastError: string | null = null;

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  private emit() {
    this.version++;
    this.index = null;
    this.listeners.forEach((l) => l());
  }

  async open(projectId: Id) {
    const recs = await getStorage().loadProject(projectId);
    this.records = new Map(recs.map((r) => [r.id, r]));
    this.projectId = projectId;
    this.undoStack = [];
    this.emit();
  }

  close() {
    this.records.clear();
    this.projectId = null;
    this.undoStack = [];
    this.emit();
  }

  /** Reload from storage (after LAN sync / import changed it underneath). */
  async reload() {
    if (this.projectId) {
      const keepUndo = this.undoStack;
      await this.open(this.projectId);
      this.undoStack = keepUndo;
    }
  }

  getIndex(): ProjectIndex {
    if (!this.index) this.index = new ProjectIndex([...this.records.values()]);
    return this.index;
  }

  allRecords(includeDeleted = true): AnyRecord[] {
    const all = [...this.records.values()];
    return includeDeleted ? all : all.filter((r) => !r.deleted);
  }

  get project(): ProjectRecord | undefined {
    return this.getIndex().project;
  }

  /** Persist + apply. `undoLabel` makes the action undoable. */
  async write(recs: AnyRecord[], undoLabel?: string) {
    if (!recs.length) return;
    if (undoLabel) {
      this.undoStack.push({ label: undoLabel, before: recs.map((r) => this.records.get(r.id) ?? { id: r.id, absent: true as const }) });
      if (this.undoStack.length > 50) this.undoStack.shift();
    }
    for (const r of recs) this.records.set(r.id, r);
    this.emit();
    this.saving++;
    try {
      await getStorage().putRecords(recs);
      this.lastError = null;
    } catch (e) {
      this.lastError = `Could not save: ${(e as Error).message}`;
      throw e;
    } finally {
      this.saving--;
      this.listeners.forEach((l) => l());
    }
  }

  create<K extends RecordKind>(kind: K, data: NewRecord<K>, undoLabel?: string): RecordOf<K> {
    if (!this.projectId) throw new Error('No project open');
    const rec = makeRecord(kind, this.projectId, getPrefs().deviceId, data);
    void this.write([rec], undoLabel);
    return rec;
  }

  update<T extends AnyRecord>(rec: T, patch: Partial<T>, undoLabel?: string): T {
    const cur = (this.records.get(rec.id) as T | undefined) ?? rec;
    const next = touch(cur, patch, getPrefs().deviceId);
    void this.write([next], undoLabel);
    return next;
  }

  /** Delete with cascade (tombstones so deletions sync). */
  remove(rec: AnyRecord, undoLabel?: string) {
    const dev = getPrefs().deviceId;
    const all = [rec, ...this.getIndex().descendants(rec.id)];
    void this.write(all.map((r) => tombstone(r, dev)), undoLabel);
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  undoLabel() {
    return this.undoStack[this.undoStack.length - 1]?.label;
  }

  async undo() {
    const step = this.undoStack.pop();
    if (!step) return;
    const dev = getPrefs().deviceId;
    const recs: AnyRecord[] = [];
    for (const b of step.before) {
      const cur = this.records.get(b.id);
      if ('absent' in b) {
        if (cur) recs.push(tombstone(cur, dev));
      } else if (cur) {
        // restore old content but with a newer timestamp so it wins sync
        recs.push(touch(cur, { ...b, deleted: b.deleted ?? false } as Partial<AnyRecord>, dev));
      }
    }
    await this.write(recs);
  }
}

export const projectStore = new ProjectStore();

export function useProject(): { index: ProjectIndex; version: number; store: ProjectStore } {
  const version = useSyncExternalStore(projectStore.subscribe, () => projectStore.version, () => projectStore.version);
  return { index: projectStore.getIndex(), version, store: projectStore };
}

export function useSaving(): boolean {
  return useSyncExternalStore(projectStore.subscribe, () => projectStore.saving > 0, () => false);
}
