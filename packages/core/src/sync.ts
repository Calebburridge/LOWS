import type { AnyRecord, Id } from './model';

/**
 * Record-level last-writer-wins merge. Ties on updatedAt are broken by the
 * device id so every device converges to the same result regardless of order.
 * Tombstones (deleted: true) are ordinary records, so deletions propagate.
 */
export function newer(a: AnyRecord, b: AnyRecord): AnyRecord {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  if (a.updatedBy !== b.updatedBy) return a.updatedBy > b.updatedBy ? a : b;
  // identical metadata: prefer the deleted one (deletion is sticky), else a
  if (!!a.deleted !== !!b.deleted) return a.deleted ? a : b;
  return a;
}

export interface MergeResult {
  merged: AnyRecord[];
  /** records the local side must write */
  toLocal: AnyRecord[];
  /** records the remote side must write */
  toRemote: AnyRecord[];
  conflicts: number;
}

export function mergeRecords(local: AnyRecord[], remote: AnyRecord[]): MergeResult {
  const L = new Map<Id, AnyRecord>(local.map((r) => [r.id, r]));
  const R = new Map<Id, AnyRecord>(remote.map((r) => [r.id, r]));
  const ids = new Set<Id>([...L.keys(), ...R.keys()]);
  const merged: AnyRecord[] = [];
  const toLocal: AnyRecord[] = [];
  const toRemote: AnyRecord[] = [];
  let conflicts = 0;
  for (const id of ids) {
    const l = L.get(id);
    const r = R.get(id);
    if (l && !r) {
      merged.push(l);
      toRemote.push(l);
    } else if (r && !l) {
      merged.push(r);
      toLocal.push(r);
    } else if (l && r) {
      if (l.updatedAt === r.updatedAt && l.updatedBy === r.updatedBy && !!l.deleted === !!r.deleted) {
        merged.push(l);
        continue;
      }
      if (l.updatedBy !== r.updatedBy) conflicts++;
      const w = newer(l, r);
      merged.push(w);
      if (w === l) toRemote.push(l);
      else toLocal.push(r);
    }
  }
  return { merged, toLocal, toRemote, conflicts };
}

/** Lightweight manifest for diffing without shipping every record. */
export interface ManifestEntry {
  id: Id;
  updatedAt: number;
  updatedBy: string;
  deleted?: boolean;
}

export function manifest(records: AnyRecord[]): ManifestEntry[] {
  return records.map((r) => ({ id: r.id, updatedAt: r.updatedAt, updatedBy: r.updatedBy, deleted: r.deleted }));
}

/** Given my records and the peer's manifest: which of mine to send, which ids to request. */
export function planSync(mine: AnyRecord[], theirs: ManifestEntry[]): { send: AnyRecord[]; request: Id[] } {
  const T = new Map(theirs.map((e) => [e.id, e]));
  const M = new Map(mine.map((r) => [r.id, r]));
  const send: AnyRecord[] = [];
  const request: Id[] = [];
  for (const r of mine) {
    const t = T.get(r.id);
    if (!t) send.push(r);
    else {
      const w = newer(r, t as AnyRecord);
      if (w === r && !(t.updatedAt === r.updatedAt && t.updatedBy === r.updatedBy && !!t.deleted === !!r.deleted)) send.push(r);
    }
  }
  for (const t of theirs) {
    const m = M.get(t.id);
    if (!m) request.push(t.id);
    else if (newer(m, t as AnyRecord) !== m) request.push(t.id);
  }
  return { send, request };
}

/** Blob ids referenced by records (floor plans, attachments). */
export function referencedBlobs(records: AnyRecord[]): Id[] {
  const s = new Set<Id>();
  for (const r of records) {
    if (r.deleted) continue;
    if (r.kind === 'floor' && r.plan?.blobId) s.add(r.plan.blobId);
    if (r.kind === 'attachment') s.add(r.blobId);
  }
  return [...s];
}
