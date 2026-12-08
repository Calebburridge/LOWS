/**
 * Crash-safe local storage for LOWS on Windows.
 *
 * Each project is an append-only JSON-lines journal (`<id>.jsonl`). Every
 * write appends whole records and fsyncs; on load the last version of each
 * record wins and a torn final line (power loss mid-write) is ignored. When
 * the journal grows past 2× the live record count it is compacted by writing
 * a new file and atomically renaming it over the old one.
 *
 * Blobs (floor plans) are files written to a temp name and renamed.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { AnyRecord, Id, ProjectSummary } from '@lows/core';

const safeId = (id: string) => {
  if (!/^[\w.-]{1,128}$/.test(id)) throw new Error(`Invalid id: ${id}`);
  return id;
};

function atomicWrite(path: string, data: string | Buffer) {
  const tmp = `${path}.${process.pid}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, typeof data === 'string' ? Buffer.from(data, 'utf8') : data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameWithRetry(tmp, path);
}

/**
 * Windows briefly refuses to replace a file that antivirus or the search
 * indexer has open (EPERM/EACCES/EBUSY). Retry for up to ~1 s, as graceful-fs does.
 */
function renameWithRetry(from: string, to: string) {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (attempt >= 10 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) {
        rmSync(from, { force: true });
        throw e;
      }
      Atomics.wait(pause, 0, 0, 10 * (attempt + 1));
    }
  }
}

interface Loaded {
  records: Map<Id, AnyRecord>;
  lines: number;
}

export class FileStore {
  private projectsDir: string;
  private blobsDir: string;
  private kvPath: string;
  private cache = new Map<Id, Loaded>();
  private kv: Record<string, string> = {};

  constructor(root: string) {
    this.projectsDir = join(root, 'projects');
    this.blobsDir = join(root, 'blobs');
    this.kvPath = join(root, 'kv.json');
    mkdirSync(this.projectsDir, { recursive: true });
    mkdirSync(this.blobsDir, { recursive: true });
    try {
      this.kv = JSON.parse(readFileSync(this.kvPath, 'utf8')) as Record<string, string>;
    } catch {
      this.kv = {};
    }
  }

  private journal(id: Id) {
    return join(this.projectsDir, `${safeId(id)}.jsonl`);
  }

  private load(projectId: Id): Loaded {
    const hit = this.cache.get(projectId);
    if (hit) return hit;
    const records = new Map<Id, AnyRecord>();
    let lines = 0;
    const p = this.journal(projectId);
    if (existsSync(p)) {
      for (const line of readFileSync(p, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const r = JSON.parse(line) as AnyRecord;
          if (r && typeof r.id === 'string') {
            const prev = records.get(r.id);
            if (!prev || r.updatedAt >= prev.updatedAt) records.set(r.id, r);
            lines++;
          }
        } catch {
          // torn write at the end of the file — ignore
        }
      }
    }
    const l = { records, lines };
    this.cache.set(projectId, l);
    return l;
  }

  listProjects(): ProjectSummary[] {
    const out: ProjectSummary[] = [];
    for (const f of readdirSync(this.projectsDir)) {
      if (!f.endsWith('.jsonl')) continue;
      const id = f.slice(0, -6);
      const l = this.load(id);
      const proj = [...l.records.values()].find((r) => r.kind === 'project' && !r.deleted) as (AnyRecord & { name?: string }) | undefined;
      if (!proj) continue;
      let updatedAt = 0;
      let n = 0;
      for (const r of l.records.values()) {
        if (r.updatedAt > updatedAt) updatedAt = r.updatedAt;
        if (!r.deleted) n++;
      }
      out.push({ id, name: proj.name ?? 'Project', updatedAt, records: n });
    }
    return out;
  }

  loadProject(projectId: Id): AnyRecord[] {
    return [...this.load(projectId).records.values()];
  }

  putRecords(records: AnyRecord[]) {
    const byProject = new Map<Id, AnyRecord[]>();
    for (const r of records) {
      const l = byProject.get(r.projectId);
      if (l) l.push(r);
      else byProject.set(r.projectId, [r]);
    }
    for (const [pid, recs] of byProject) {
      const l = this.load(pid);
      const fd = openSync(this.journal(pid), 'a');
      try {
        writeSync(fd, Buffer.from(recs.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8'));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      for (const r of recs) l.records.set(r.id, r);
      l.lines += recs.length;
      if (l.lines > 200 && l.lines > l.records.size * 2) {
        // The records are already durable in the journal; compaction is only
        // housekeeping, so a failure here must never fail the save.
        try {
          this.compact(pid);
        } catch (e) {
          console.warn(`LOWS: journal compaction postponed for ${pid}:`, (e as Error).message);
        }
      }
    }
  }

  compact(projectId: Id) {
    const l = this.load(projectId);
    atomicWrite(this.journal(projectId), [...l.records.values()].map((r) => JSON.stringify(r)).join('\n') + '\n');
    l.lines = l.records.size;
  }

  deleteProject(projectId: Id) {
    rmSync(this.journal(projectId), { force: true });
    this.cache.delete(projectId);
  }

  putBlob(id: Id, mime: string, base64: string) {
    const p = join(this.blobsDir, safeId(id));
    atomicWrite(p, Buffer.from(base64, 'base64'));
    atomicWrite(`${p}.meta`, JSON.stringify({ mime }));
  }

  getBlob(id: Id): { mime: string; base64: string } | null {
    const p = join(this.blobsDir, safeId(id));
    if (!existsSync(p)) return null;
    let mime = 'application/octet-stream';
    try {
      mime = (JSON.parse(readFileSync(`${p}.meta`, 'utf8')) as { mime: string }).mime;
    } catch {
      /* default */
    }
    return { mime, base64: readFileSync(p).toString('base64') };
  }

  hasBlob(id: Id) {
    const p = join(this.blobsDir, safeId(id));
    return existsSync(p) && statSync(p).size > 0;
  }

  getKv(key: string): string | null {
    return this.kv[key] ?? null;
  }

  setKv(key: string, value: string) {
    this.kv[key] = value;
    atomicWrite(this.kvPath, JSON.stringify(this.kv));
  }
}
