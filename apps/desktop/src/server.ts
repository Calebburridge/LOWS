/**
 * LAN service so an iPhone/iPad running LOWS can (a) get real RSSI from this
 * laptop at the moment a point is placed, (b) run LAN latency/throughput
 * tests against it, and (c) sync projects. No cloud, no internet needed.
 *
 * Security: every endpoint except /api/hello and /api/pair needs a bearer
 * token issued after the user types the 6-digit code shown on the laptop.
 * Tokens are stored hashed. Five wrong codes rotate the code.
 */
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { LAN_PORT, LOWS_VERSION, PROTOCOL_VERSION, manifest, newer, referencedBlobs, type AnyRecord, type HelloResponse, type Id, type RfScanResult } from '@lows/core';
import type { FileStore } from './storage';

export interface ServerHost {
  store: FileStore;
  deviceName: string;
  hostId(): string;
  scan(fresh: boolean): Promise<RfScanResult>;
  rfAvailable(): boolean;
  onRemoteChange(projectId: Id): void;
}

interface Paired {
  id: string;
  name: string;
  tokenHash: string;
  lastSeen: number;
}

const MAX_BODY = 96 * 1024 * 1024;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export class LanServer {
  private server: Server | null = null;
  private code = LanServer.newCode();
  private wrong = 0;
  running = false;
  port = LAN_PORT;
  error: string | null = null;

  constructor(private host: ServerHost) {}

  static newCode() {
    return String(randomInt(0, 1_000_000)).padStart(6, '0');
  }

  get pairingCode() {
    return this.code;
  }

  regenerateCode() {
    this.code = LanServer.newCode();
    this.wrong = 0;
    return this.code;
  }

  paired(): Paired[] {
    try {
      return JSON.parse(this.host.store.getKv('lan.paired') ?? '[]') as Paired[];
    } catch {
      return [];
    }
  }

  private savePaired(list: Paired[]) {
    this.host.store.setKv('lan.paired', JSON.stringify(list));
  }

  addresses(): string[] {
    const out: string[] = [];
    for (const [name, list] of Object.entries(networkInterfaces())) {
      for (const a of list ?? []) {
        if (a.family !== 'IPv4' || a.internal) continue;
        if (/vethernet|virtualbox|vmware|hyper-v|wsl|docker|loopback/i.test(name)) continue;
        if (a.address.startsWith('169.254.')) continue;
        out.push(a.address);
      }
    }
    // prefer typical private LAN ranges first
    return out.sort((a, b) => Number(!/^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a)) - Number(!/^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(b)));
  }

  start(port = LAN_PORT): Promise<void> {
    this.port = port;
    return new Promise((resolve) => {
      const srv = createServer((req, res) => {
        this.handle(req, res).catch((e: Error) => send(res, 500, { error: e.message }));
      });
      srv.on('error', (e: NodeJS.ErrnoException) => {
        this.running = false;
        this.error = e.code === 'EADDRINUSE' ? `Port ${port} is already in use (is another LOWS window open?).` : e.message;
        resolve();
      });
      srv.listen(port, '0.0.0.0', () => {
        this.running = true;
        this.error = null;
        resolve();
      });
      this.server = srv;
    });
  }

  stop() {
    this.server?.close();
    this.running = false;
  }

  private auth(req: IncomingMessage): Paired | null {
    const h = req.headers.authorization ?? '';
    const m = h.match(/^Bearer\s+([A-Za-z0-9_-]{20,})$/);
    if (!m) return null;
    const hash = sha(m[1]!);
    const list = this.paired();
    const p = list.find((x) => x.tokenHash === hash);
    if (p) {
      p.lastSeen = Date.now();
      this.savePaired(list);
    }
    return p ?? null;
  }

  private hello(): HelloResponse {
    return { app: 'LOWS', protocol: PROTOCOL_VERSION, version: LOWS_VERSION, deviceId: this.host.hostId(), deviceName: this.host.deviceName, rf: this.host.rfAvailable() };
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return send(res, 204);
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;

    if (path === '/api/hello' && req.method === 'GET') return send(res, 200, this.hello());

    if (path === '/api/pair' && req.method === 'POST') {
      const body = (await json(req)) as { code?: string; deviceId?: string; deviceName?: string };
      if (!body.code || body.code !== this.code) {
        this.wrong++;
        if (this.wrong >= 5) this.regenerateCode();
        return send(res, 403, { error: 'Wrong pairing code. Check the code shown on the laptop (it changes after 5 wrong attempts).' });
      }
      const token = randomBytes(24).toString('base64url');
      const list = this.paired().filter((p) => p.id !== body.deviceId);
      list.push({ id: String(body.deviceId ?? 'device'), name: String(body.deviceName ?? 'Device').slice(0, 80), tokenHash: sha(token), lastSeen: Date.now() });
      this.savePaired(list);
      this.regenerateCode(); // one code, one device
      return send(res, 200, { token, host: this.hello() });
    }

    if (!path.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    if (!this.auth(req)) return send(res, 401, { error: 'Not paired' });

    if (path === '/api/ping') return send(res, 200, { t: Date.now() });

    if (path === '/api/download') {
      const n = Math.min(100_000_000, Math.max(1, Number(url.searchParams.get('bytes')) || 1_000_000));
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': n });
      const chunk = randomBytes(64 * 1024);
      let left = n;
      const pump = () => {
        while (left > 0) {
          const part = left >= chunk.length ? chunk : chunk.subarray(0, left);
          left -= part.length;
          if (!res.write(part)) return void res.once('drain', pump);
        }
        res.end();
      };
      return pump();
    }

    if (path === '/api/upload' && req.method === 'POST') {
      const t0 = Date.now();
      let bytes = 0;
      await new Promise<void>((resolve, reject) => {
        req.on('data', (c: Buffer) => {
          bytes += c.length;
          if (bytes > MAX_BODY) req.destroy();
        });
        req.on('end', () => resolve());
        req.on('error', reject);
      });
      return send(res, 200, { bytes, ms: Date.now() - t0 });
    }

    if (path === '/api/rf/scan' && req.method === 'POST') {
      const body = (await json(req)) as { fresh?: boolean };
      return send(res, 200, await this.host.scan(body.fresh !== false));
    }

    const st = this.host.store;
    if (path === '/api/projects' && req.method === 'GET') return send(res, 200, st.listProjects());

    if (path === '/api/sync/manifest' && req.method === 'POST') {
      const { projectId } = (await json(req)) as { projectId: Id };
      const recs = st.loadProject(projectId);
      return send(res, 200, { entries: manifest(recs), blobs: referencedBlobs(recs).filter((id) => st.hasBlob(id)) });
    }
    if (path === '/api/sync/pull' && req.method === 'POST') {
      const { projectId, ids } = (await json(req)) as { projectId: Id; ids: Id[] };
      const want = new Set(ids);
      return send(res, 200, { records: st.loadProject(projectId).filter((r) => want.has(r.id)) });
    }
    if (path === '/api/sync/push' && req.method === 'POST') {
      const { projectId, records } = (await json(req)) as { projectId: Id; records: AnyRecord[] };
      if (!Array.isArray(records)) return send(res, 400, { error: 'records must be an array' });
      const cur = new Map(st.loadProject(projectId).map((r) => [r.id, r]));
      const apply = records.filter((r) => r && typeof r.id === 'string' && r.projectId === projectId && typeof r.updatedAt === 'number').filter((r) => {
        const c = cur.get(r.id);
        return !c || newer(c, r) === r;
      });
      if (apply.length) {
        st.putRecords(apply);
        this.host.onRemoteChange(projectId);
      }
      return send(res, 200, { applied: apply.length });
    }
    const bm = path.match(/^\/api\/blob\/([\w.-]{1,128})$/);
    if (bm) {
      const id = decodeURIComponent(bm[1]!);
      if (req.method === 'GET') {
        const b = st.getBlob(id);
        return b ? send(res, 200, b) : send(res, 404, { error: 'No such blob' });
      }
      if (req.method === 'PUT') {
        const b = (await json(req)) as { mime?: string; base64?: string };
        if (!b.base64 || !b.mime) return send(res, 400, { error: 'mime and base64 required' });
        st.putBlob(id, b.mime, b.base64);
        return send(res, 200, { ok: true });
      }
    }
    return send(res, 404, { error: 'Not found' });
  }
}

function send(res: ServerResponse, status: number, body?: unknown) {
  if (res.headersSent) return;
  if (body === undefined) {
    res.writeHead(status);
    res.end();
    return;
  }
  const s = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(s) });
  res.end(s);
}

function json(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on('data', (c: Buffer) => {
      n += c.length;
      if (n > MAX_BODY) {
        reject(new Error('Request too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!n) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}
