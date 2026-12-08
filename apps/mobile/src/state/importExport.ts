import {
  buildLowsFile,
  buildSampleProject,
  ImportError,
  LOWS_VERSION,
  mergeRecords,
  parseLowsFile,
  referencedBlobs,
  remapIds,
  uuid,
  type AnyRecord,
  type Id,
  type LowsFile,
} from '@lows/core';
import { getStorage } from '../platform/storage';
import { getPrefs } from './prefs';

export async function projectToFile(projectId: Id): Promise<LowsFile> {
  const st = getStorage();
  const records = await st.loadProject(projectId);
  const blobs: LowsFile['blobs'] = {};
  for (const id of referencedBlobs(records)) {
    const b = await st.getBlob(id);
    if (b) blobs[id] = b;
  }
  return buildLowsFile(projectId, records, blobs, `LOWS ${LOWS_VERSION}`);
}

export interface ImportResult {
  projectId: Id;
  name: string;
  added: number;
  updated: number;
  warnings: string[];
  mode: 'new' | 'merged' | 'copy';
}

/**
 * Import a `.lows` file. If the project already exists on this device the
 * records are merged (last-writer-wins, same as LAN sync) unless `asCopy`.
 */
export async function importLowsText(text: string, asCopy = false): Promise<ImportResult[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ImportError('This file is not valid JSON. It may be truncated or not a LOWS file.');
  }
  if (raw && typeof raw === 'object' && (raw as { format?: string }).format === 'lows-backup') {
    const list = (raw as { projects?: unknown[] }).projects ?? [];
    const out: ImportResult[] = [];
    for (const p of list) out.push(await importOne(JSON.stringify(p), asCopy));
    return out;
  }
  return [await importOne(text, asCopy)];
}

async function importOne(text: string, asCopy: boolean): Promise<ImportResult> {
  const st = getStorage();
  const parsed = parseLowsFile(text);
  const { warnings } = parsed;
  let file = parsed.file;
  const existing = (await st.listProjects()).find((p) => p.id === file.projectId);
  let mode: ImportResult['mode'] = existing ? 'merged' : 'new';
  if (existing && asCopy) {
    file = remapIds(file, uuid);
    const proj = file.records.find((r) => r.kind === 'project') as AnyRecord & { name: string };
    proj.name = `${proj.name} (copy)`;
    mode = 'copy';
  }
  let toWrite = file.records;
  let added = file.records.length;
  let updated = 0;
  if (mode === 'merged') {
    const local = await st.loadProject(file.projectId);
    const m = mergeRecords(local, file.records);
    toWrite = m.toLocal;
    const localIds = new Set(local.map((r) => r.id));
    added = toWrite.filter((r) => !localIds.has(r.id)).length;
    updated = toWrite.length - added;
  }
  for (const [id, b] of Object.entries(file.blobs)) if (!(await st.hasBlob(id))) await st.putBlob(id, b.mime, b.base64);
  await st.putRecords(toWrite);
  const name = (file.records.find((r) => r.kind === 'project') as { name?: string } | undefined)?.name ?? 'Project';
  return { projectId: file.projectId, name, added, updated, warnings, mode };
}

export async function installSample(): Promise<Id> {
  const st = getStorage();
  const file = remapIds(buildSampleProject({ deviceId: getPrefs().deviceId || 'sample' }), uuid);
  for (const [id, b] of Object.entries(file.blobs)) await st.putBlob(id, b.mime, b.base64);
  await st.putRecords(file.records);
  return file.projectId;
}

export async function backupAll(): Promise<string> {
  const st = getStorage();
  const projects = await st.listProjects();
  const files: LowsFile[] = [];
  for (const p of projects) files.push(await projectToFile(p.id));
  return JSON.stringify({ format: 'lows-backup', version: 1, exportedAt: Date.now(), app: `LOWS ${LOWS_VERSION}`, projects: files });
}
