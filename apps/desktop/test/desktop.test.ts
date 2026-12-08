import { createServer } from 'node:net';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newProject, type AnyRecord, type RfScanResult } from '@lows/core';
import { FileStore } from '../src/storage';
import { LanServer } from '../src/server';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'lows-test-'));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('FileStore (append-only journal)', () => {
  it('persists records, keeps the newest version, and survives reopen', () => {
    const root = tmp();
    const s = new FileStore(root);
    const p = newProject('Journal test', 'dev-a', 1000);
    s.putRecords([p]);
    s.putRecords([{ ...p, name: 'Renamed', updatedAt: 2000 }]);
    s.putRecords([{ ...p, name: 'Stale', updatedAt: 1500 }]); // older edit arriving late must not win
    const s2 = new FileStore(root);
    const recs = s2.loadProject(p.id);
    expect(recs).toHaveLength(1);
    expect((recs[0] as AnyRecord & { name: string }).name).toBe('Renamed');
    expect(s2.listProjects()[0]).toMatchObject({ id: p.id, name: 'Renamed', records: 1 });
  });

  it('ignores a torn final line (power loss mid-write)', () => {
    const root = tmp();
    const s = new FileStore(root);
    const p = newProject('Torn', 'dev-a', 1000);
    s.putRecords([p]);
    appendFileSync(join(root, 'projects', `${p.id}.jsonl`), '{"id":"half-writ');
    const s2 = new FileStore(root);
    expect(s2.loadProject(p.id)).toHaveLength(1);
  });

  it('compacts the journal when it grows', () => {
    const root = tmp();
    const s = new FileStore(root);
    const p = newProject('Compact', 'dev-a', 1);
    for (let i = 0; i < 450; i++) s.putRecords([{ ...p, updatedAt: i + 2 }]);
    const lines = readFileSync(join(root, 'projects', `${p.id}.jsonl`), 'utf8').trim().split('\n').length;
    expect(lines).toBeLessThan(250);
    expect(new FileStore(root).loadProject(p.id)[0]!.updatedAt).toBe(451);
  });

  it('stores blobs and kv atomically and rejects path-like ids', () => {
    const root = tmp();
    const s = new FileStore(root);
    s.putBlob('plan-1', 'image/png', Buffer.from('hello').toString('base64'));
    expect(s.hasBlob('plan-1')).toBe(true);
    expect(s.getBlob('plan-1')).toEqual({ mime: 'image/png', base64: Buffer.from('hello').toString('base64') });
    expect(() => s.getBlob('../kv.json')).toThrow();
    s.setKv('a', '1');
    expect(new FileStore(root).getKv('a')).toBe('1');
  });
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '0.0.0.0', () => {
      const a = s.address();
      s.close(() => (a && typeof a === 'object' ? resolve(a.port) : reject(new Error('no port'))));
    });
  });
}

describe('LAN server', () => {
  const root = tmp();
  const store = new FileStore(root);
  let changed: string[] = [];
  const fakeScan: RfScanResult = {
    status: { status: 'ok', message: 'test', adapters: ['Test adapter'], method: 'native' },
    device: { id: 'host', name: 'Laptop', platform: 'windows' },
    takenAt: 1,
    durationMs: 1,
    scan: [{ bssid: '00:11:22:33:44:55', ssid: 'Test', rssiDbm: -55, source: 'os-wlan' }],
    warnings: [],
    cached: false,
  };
  const server = new LanServer({ store, deviceName: 'Laptop', hostId: () => 'host', scan: async () => fakeScan, rfAvailable: () => true, onRemoteChange: (id) => changed.push(id) });
  // Ask the OS for a free port: a fixed or random port can be taken on shared CI runners.
  let port = 0;
  let base = '';
  let token = '';
  const req = async (path: string, init: RequestInit = {}, auth = true) => {
    const r = await fetch(base + path, { ...init, headers: { 'Content-Type': 'application/json', ...(auth && token ? { Authorization: `Bearer ${token}` } : {}) } });
    return { status: r.status, body: (r.headers.get('content-type') ?? '').includes('json') ? await r.json() : await r.arrayBuffer() };
  };

  beforeAll(async () => {
    port = await freePort();
    base = `http://127.0.0.1:${port}`;
    await server.start(port);
    expect(server.running).toBe(true);
  });
  afterAll(() => server.stop());

  it('answers hello without auth and refuses everything else', async () => {
    expect((await req('/api/hello', {}, false)).body).toMatchObject({ app: 'LOWS', protocol: 1, rf: true });
    expect((await req('/api/rf/scan', { method: 'POST', body: '{}' }, false)).status).toBe(401);
    expect((await req('/api/projects', {}, false)).status).toBe(401);
  });

  it('pairs only with the right code, then rotates it', async () => {
    expect((await req('/api/pair', { method: 'POST', body: JSON.stringify({ code: '999999x' }) }, false)).status).toBe(403);
    const code = server.pairingCode;
    const ok = await req('/api/pair', { method: 'POST', body: JSON.stringify({ code, deviceId: 'ipad', deviceName: 'iPad' }) }, false);
    expect(ok.status).toBe(200);
    token = (ok.body as { token: string }).token;
    expect(token.length).toBeGreaterThan(20);
    expect(server.pairingCode).not.toBe(code);
    expect(JSON.stringify(store.getKv('lan.paired'))).not.toContain(token); // stored hashed
  });

  it('rotates the code after 5 wrong attempts', async () => {
    const code = server.pairingCode;
    for (let i = 0; i < 5; i++) await req('/api/pair', { method: 'POST', body: JSON.stringify({ code: 'nope' }) }, false);
    expect(server.pairingCode).not.toBe(code);
  });

  it('returns RF scans and serves throughput endpoints', async () => {
    expect((await req('/api/rf/scan', { method: 'POST', body: '{}' })).body).toMatchObject({ scan: [{ rssiDbm: -55 }] });
    const dl = await req('/api/download?bytes=123456');
    expect((dl.body as ArrayBuffer).byteLength).toBe(123456);
    const up = await fetch(`${base}/api/upload`, { method: 'POST', body: new Uint8Array(50_000), headers: { Authorization: `Bearer ${token}` } });
    expect(((await up.json()) as { bytes: number }).bytes).toBe(50_000);
  });

  it('syncs with last-writer-wins and notifies the UI', async () => {
    changed = [];
    const p = newProject('Synced', 'ipad', 10);
    const push = (records: AnyRecord[]) => req('/api/sync/push', { method: 'POST', body: JSON.stringify({ projectId: p.id, records }) });
    expect((await push([p])).body).toEqual({ applied: 1 });
    expect((await push([{ ...p, name: 'older', updatedAt: 5 }])).body).toEqual({ applied: 0 });
    expect((await push([{ ...p, name: 'newer', updatedAt: 20 }])).body).toEqual({ applied: 1 });
    expect(changed).toEqual([p.id, p.id]);
    const m = (await req('/api/sync/manifest', { method: 'POST', body: JSON.stringify({ projectId: p.id }) })).body as { entries: { updatedAt: number }[] };
    expect(m.entries[0]!.updatedAt).toBe(20);
    const pulled = (await req('/api/sync/pull', { method: 'POST', body: JSON.stringify({ projectId: p.id, ids: [p.id] }) })).body as { records: { name: string }[] };
    expect(pulled.records[0]!.name).toBe('newer');
    // records claiming another project are rejected
    expect((await push([{ ...p, id: 'x', projectId: 'other', updatedAt: 99 }])).body).toEqual({ applied: 0 });
  });

  it('moves blobs and blocks path traversal', async () => {
    expect((await req('/api/blob/plan-9', { method: 'PUT', body: JSON.stringify({ mime: 'image/png', base64: 'AAAA' }) })).body).toEqual({ ok: true });
    expect((await req('/api/blob/plan-9')).body).toEqual({ mime: 'image/png', base64: 'AAAA' });
    expect((await req('/api/blob/..%2Fkv.json')).status).toBe(404);
  });
});
