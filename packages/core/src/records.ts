import type { AnyRecord, Id, ProjectRecord, RecordKind, RecordOf } from './model';
import { SCHEMA_VERSION } from './model';
import { defaultSettings } from './thresholds';

type RandomFill = (bytes: Uint8Array) => void;

let randomFill: RandomFill = (bytes) => {
  const c = (globalThis as { crypto?: { getRandomValues?: (b: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
};

/** Platforms inject a CSPRNG (expo-crypto on iOS, node:crypto on Windows). */
export function setRandomSource(fn: RandomFill): void {
  randomFill = fn;
}

export function uuid(): Id {
  const b = new Uint8Array(16);
  randomFill(b);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export type NewRecord<K extends RecordKind> = Omit<RecordOf<K>, 'id' | 'createdAt' | 'updatedAt' | 'updatedBy' | 'kind' | 'projectId'> & { id?: Id };

export function makeRecord<K extends RecordKind>(kind: K, projectId: Id, deviceId: string, data: NewRecord<K>, now = Date.now()): RecordOf<K> {
  const { id, ...rest } = data as NewRecord<K> & { id?: Id };
  return { ...(rest as object), id: id ?? uuid(), kind, projectId, createdAt: now, updatedAt: now, updatedBy: deviceId } as RecordOf<K>;
}

export function touch<T extends AnyRecord>(rec: T, patch: Partial<T>, deviceId: string, now = Date.now()): T {
  // monotonic: never go backwards even if the device clock is behind the last writer
  const updatedAt = Math.max(now, rec.updatedAt + 1);
  return { ...rec, ...patch, updatedAt, updatedBy: deviceId };
}

export function tombstone<T extends AnyRecord>(rec: T, deviceId: string, now = Date.now()): T {
  return touch(rec, { deleted: true } as Partial<T>, deviceId, now);
}

export function newProject(name: string, deviceId: string, now = Date.now()): ProjectRecord {
  const id = uuid();
  return {
    id,
    kind: 'project',
    projectId: id,
    name,
    settings: defaultSettings(),
    schemaVersion: SCHEMA_VERSION,
    createdAt: now,
    updatedAt: now,
    updatedBy: deviceId,
  };
}

/** Indexes a flat record list for the UI. Tombstones are excluded. */
export class ProjectIndex {
  readonly byId = new Map<Id, AnyRecord>();
  readonly byKind = new Map<RecordKind, AnyRecord[]>();
  constructor(records: AnyRecord[]) {
    for (const r of records) {
      if (r.deleted) continue;
      this.byId.set(r.id, r);
      const l = this.byKind.get(r.kind);
      if (l) l.push(r);
      else this.byKind.set(r.kind, [r]);
    }
  }
  all<K extends RecordKind>(kind: K): RecordOf<K>[] {
    return (this.byKind.get(kind) ?? []) as RecordOf<K>[];
  }
  get<K extends RecordKind>(kind: K, id: Id | undefined): RecordOf<K> | undefined {
    if (!id) return undefined;
    const r = this.byId.get(id);
    return r && r.kind === kind ? (r as RecordOf<K>) : undefined;
  }
  get project() {
    return this.all('project')[0];
  }
  sites() {
    return this.all('site').sort((a, b) => a.name.localeCompare(b.name));
  }
  buildings(siteId: Id) {
    return this.all('building').filter((b) => b.siteId === siteId).sort((a, b) => a.name.localeCompare(b.name));
  }
  floors(buildingId: Id) {
    return this.all('floor').filter((f) => f.buildingId === buildingId).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  }
  surveys(floorId: Id) {
    return this.all('survey').filter((s) => s.floorId === floorId).sort((a, b) => a.startedAt - b.startedAt);
  }
  points(surveyIds: Id[] | Id) {
    const ids = new Set(Array.isArray(surveyIds) ? surveyIds : [surveyIds]);
    return this.all('point').filter((p) => ids.has(p.surveyId)).sort((a, b) => a.timestamp - b.timestamp);
  }
  floorPoints(floorId: Id) {
    return this.all('point').filter((p) => p.floorId === floorId);
  }
  siteOfFloor(floorId: Id) {
    const f = this.get('floor', floorId);
    const b = f && this.get('building', f.buildingId);
    return b && this.get('site', b.siteId);
  }
  siteItems<K extends 'ap' | 'ssid' | 'vlan' | 'subnet' | 'controller' | 'circuit' | 'switch'>(kind: K, siteId: Id): RecordOf<K>[] {
    return this.all(kind).filter((r) => (r as { siteId?: Id }).siteId === siteId);
  }
  walls(floorId: Id) {
    return this.all('wall').filter((w) => w.floorId === floorId);
  }
  /** Records to delete when removing a node (cascade). */
  descendants(id: Id): AnyRecord[] {
    const out: AnyRecord[] = [];
    const r = this.byId.get(id);
    if (!r) return out;
    const push = (x: AnyRecord) => {
      out.push(x);
    };
    if (r.kind === 'site') {
      for (const b of this.buildings(id)) {
        push(b);
        out.push(...this.descendants(b.id));
      }
      for (const k of ['ap', 'ssid', 'vlan', 'subnet', 'controller', 'circuit', 'switch'] as const) this.siteItems(k, id).forEach(push);
      this.all('note').filter((n) => n.siteId === id).forEach(push);
      this.all('attachment').filter((n) => n.siteId === id).forEach(push);
    } else if (r.kind === 'building') {
      for (const f of this.floors(id)) {
        push(f);
        out.push(...this.descendants(f.id));
      }
    } else if (r.kind === 'floor') {
      for (const s of this.surveys(id)) {
        push(s);
        this.points(s.id).forEach(push);
      }
      this.walls(id).forEach(push);
      this.all('note').filter((n) => n.floorId === id).forEach(push);
    } else if (r.kind === 'survey') {
      this.points(id).forEach(push);
    }
    return out;
  }
}
