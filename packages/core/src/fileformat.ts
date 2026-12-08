import { z } from 'zod';
import type { AnyRecord, Id, ProjectRecord } from './model';
import { SCHEMA_VERSION } from './model';
import { defaultSettings } from './thresholds';

/**
 * `.lows` project file: a single JSON document holding every record of one
 * project plus its blobs (base64). Used for backup/restore, moving a project
 * between devices without a network, and as the sync wire format.
 */
export const FILE_FORMAT = 'lows-project';
export const FILE_VERSION = 1;

export interface LowsFile {
  format: typeof FILE_FORMAT;
  version: number;
  exportedAt: number;
  app: string;
  projectId: Id;
  records: AnyRecord[];
  blobs: Record<Id, { mime: string; base64: string }>;
}

const num = z.number().finite();
const base = z
  .object({
    id: z.string().min(1),
    kind: z.enum(['project', 'site', 'building', 'floor', 'survey', 'point', 'ap', 'ssid', 'vlan', 'subnet', 'controller', 'circuit', 'switch', 'note', 'attachment', 'wall']),
    projectId: z.string().min(1),
    createdAt: num,
    updatedAt: num,
    updatedBy: z.string(),
    deleted: z.boolean().optional(),
  })
  .passthrough();

const pt = z.object({ x: num, y: num });

const kindSchemas: Record<string, z.ZodTypeAny> = {
  project: base.extend({ name: z.string(), settings: z.object({}).passthrough() }),
  site: base.extend({ name: z.string() }),
  building: base.extend({ siteId: z.string(), name: z.string() }),
  floor: base.extend({
    buildingId: z.string(),
    name: z.string(),
    level: num,
    plan: z.object({ blobId: z.string(), mime: z.string(), width: num.positive(), height: num.positive() }).passthrough().optional(),
    scale: z.object({ a: pt, b: pt, distance: num.positive(), metersPerPixel: num.positive() }).passthrough().optional(),
  }),
  survey: base.extend({ floorId: z.string(), name: z.string(), startedAt: num }),
  point: base.extend({
    surveyId: z.string(),
    floorId: z.string(),
    x: num,
    y: num,
    timestamp: num,
    positioning: z.object({ method: z.string() }).passthrough(),
    device: z.object({ id: z.string(), name: z.string() }).passthrough(),
    scan: z.array(z.object({ bssid: z.string(), ssid: z.string(), rssiDbm: num }).passthrough()).optional(),
  }),
  ap: base.extend({ siteId: z.string(), name: z.string() }),
  ssid: base.extend({ siteId: z.string(), name: z.string() }),
  wall: base.extend({ floorId: z.string(), a: pt, b: pt, material: z.string() }),
  attachment: base.extend({ blobId: z.string(), name: z.string(), mime: z.string() }),
};

export class ImportError extends Error {
  constructor(message: string, readonly details: string[] = []) {
    super(message);
    this.name = 'ImportError';
  }
}

/** Migrate older file versions to the current one. Each step is pure and tested. */
export function migrate(doc: Record<string, unknown>): Record<string, unknown> {
  let d = { ...doc };
  let v = typeof d.version === 'number' ? d.version : 0;
  if (v > FILE_VERSION) throw new ImportError(`This file was made by a newer LOWS (format v${v}). Update LOWS to open it.`);
  if (v === 0) {
    // v0 (pre-release): points stored flat rssi/ssid/bssid/channel and records lacked updatedBy.
    const recs = Array.isArray(d.records) ? (d.records as Record<string, unknown>[]) : [];
    d.records = recs.map((r) => {
      const out: Record<string, unknown> = { ...r, updatedBy: r.updatedBy ?? 'legacy', createdAt: r.createdAt ?? r.updatedAt ?? 0 };
      if (r.kind === 'point' && typeof r.rssi === 'number') {
        out.connection = { rssiDbm: r.rssi, ssid: r.ssid, bssid: r.bssid, channel: r.channel, source: 'manual' };
        delete out.rssi;
        delete out.ssid;
        delete out.bssid;
        delete out.channel;
      }
      if (r.kind === 'point' && !r.positioning) out.positioning = { method: 'manual' };
      if (r.kind === 'point' && !r.device) out.device = { id: 'legacy', name: 'Unknown device', platform: 'unknown' };
      return out;
    });
    d.blobs = d.blobs ?? {};
    v = 1;
    d.version = 1;
  }
  return d;
}

export function parseLowsFile(text: string): { file: LowsFile; warnings: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ImportError('This file is not valid JSON. It may be truncated or not a LOWS project file.');
  }
  if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== FILE_FORMAT)
    throw new ImportError('This is not a LOWS project file (missing "format": "lows-project").');
  const doc = migrate(raw as Record<string, unknown>);
  const env = z
    .object({
      format: z.literal(FILE_FORMAT),
      version: z.literal(FILE_VERSION),
      exportedAt: num,
      app: z.string().default('LOWS'),
      projectId: z.string().min(1),
      records: z.array(z.unknown()),
      blobs: z.record(z.object({ mime: z.string(), base64: z.string() })).default({}),
    })
    .safeParse(doc);
  if (!env.success) throw new ImportError('The project file is damaged or incomplete.', env.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));

  const warnings: string[] = [];
  const records: AnyRecord[] = [];
  env.data.records.forEach((r, idx) => {
    const kind = (r as { kind?: string })?.kind ?? '';
    const schema = kindSchemas[kind] ?? base;
    const res = schema.safeParse(r);
    if (!res.success) {
      warnings.push(`Skipped record #${idx} (${kind || 'unknown kind'}): ${res.error.issues[0]?.path.join('.')} ${res.error.issues[0]?.message}`);
      return;
    }
    const rec = res.data as AnyRecord;
    if (rec.projectId !== env.data.projectId) {
      warnings.push(`Skipped record #${idx}: belongs to a different project`);
      return;
    }
    records.push(rec);
  });
  const project = records.find((r) => r.kind === 'project') as ProjectRecord | undefined;
  if (!project) throw new ImportError('The file has no project record.');
  // Fill in settings added after the file was written.
  const defs = defaultSettings();
  const s = project.settings as Partial<typeof defs>;
  project.settings = {
    ...defs,
    ...s,
    thresholds: { ...defs.thresholds, ...(s.thresholds ?? {}) },
    heatmap: { ...defs.heatmap, ...(s.heatmap ?? {}) },
    tests: { ...defs.tests, ...(s.tests ?? {}) },
  };
  for (const r of records) {
    if (r.kind === 'floor' && r.plan && !env.data.blobs[r.plan.blobId]) warnings.push(`Floor “${r.name}” references a missing floor-plan image.`);
  }
  return { file: { ...env.data, format: FILE_FORMAT, records }, warnings };
}

export function buildLowsFile(projectId: Id, records: AnyRecord[], blobs: LowsFile['blobs'], app = 'LOWS 0.1.0', now = Date.now()): LowsFile {
  return { format: FILE_FORMAT, version: FILE_VERSION, exportedAt: now, app, projectId, records, blobs };
}

/** Clone a project with fresh ids (import as copy instead of merging). */
export function remapIds(file: LowsFile, newId: () => Id): LowsFile {
  const map = new Map<Id, Id>();
  const m = (id: Id) => {
    let v = map.get(id);
    if (!v) {
      v = newId();
      map.set(id, v);
    }
    return v;
  };
  const refKeys = ['projectId', 'siteId', 'buildingId', 'floorId', 'surveyId', 'parentId'];
  const records = file.records.map((r) => {
    const out: Record<string, unknown> = { ...r, id: m(r.id) };
    for (const k of refKeys) if (typeof out[k] === 'string') out[k] = m(out[k] as string);
    return out as unknown as AnyRecord;
  });
  return { ...file, projectId: m(file.projectId), records };
}

export { SCHEMA_VERSION };
