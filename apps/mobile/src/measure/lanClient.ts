import {
  LAN_PORT,
  PROTOCOL_VERSION,
  type AnyRecord,
  type HelloResponse,
  type Id,
  type ManifestResponse,
  type PairResponse,
  type ProjectSummary,
  type RfScanResult,
} from '@lows/core';
import { getPrefs } from '../state/prefs';

/** Client for the LOWS Windows host on the local network. */
export interface Peer {
  host: string;
  port: number;
  token?: string;
}

export function peerUrl(p: Peer, path: string) {
  const h = p.host.includes(':') && !p.host.startsWith('[') ? `[${p.host}]` : p.host;
  return `http://${h}:${p.port}${path}`;
}

export function authHeaders(p: Peer): Record<string, string> {
  return p.token ? { Authorization: `Bearer ${p.token}` } : {};
}

async function call<T>(p: Peer, path: string, init: RequestInit = {}, timeoutMs = 8000): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(peerUrl(p, path), { ...init, signal: ctl.signal, headers: { 'Content-Type': 'application/json', ...authHeaders(p), ...(init.headers as Record<string, string>) } });
    if (res.status === 401) throw new Error('Not paired (or pairing expired). Pair again from Settings › Windows laptop.');
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text().catch(() => '')}`.trim());
    return (await res.json()) as T;
  } catch (e) {
    if (ctl.signal.aborted) throw new Error(`The laptop at ${p.host}:${p.port} did not answer. Are both devices on the same network, and is LOWS open on the laptop?`, { cause: e });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export function parseHostInput(input: string): Peer | null {
  const s = input.trim();
  if (!s) return null;
  // accept lows://host:port?code=123456 (QR), http://host:port, host:port, host
  const m = s.match(/^(?:lows|https?):\/\/([^/?#]+)/i);
  const hp = m ? m[1]! : s.split('/')[0]!;
  const v6 = hp.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (v6) return { host: v6[1]!, port: v6[2] ? Number(v6[2]) : LAN_PORT };
  const parts = hp.split(':');
  if (parts.length === 2) return { host: parts[0]!, port: Number(parts[1]) || LAN_PORT };
  return { host: hp, port: LAN_PORT };
}

export function codeFromQr(input: string): string | null {
  return input.match(/[?&]code=(\d{6})/)?.[1] ?? null;
}

export const lan = {
  hello: (p: Peer) => call<HelloResponse>(p, '/api/hello', {}, 4000),
  async pair(p: Peer, code: string, deviceName: string): Promise<PairResponse> {
    const r = await call<PairResponse>(p, '/api/pair', { method: 'POST', body: JSON.stringify({ code, deviceId: getPrefs().deviceId, deviceName }) });
    if (r.host.protocol !== PROTOCOL_VERSION) throw new Error(`The laptop runs a different LOWS protocol (v${r.host.protocol}). Update both apps.`);
    return r;
  },
  rfScan: (p: Peer) => call<RfScanResult>(p, '/api/rf/scan', { method: 'POST', body: JSON.stringify({ fresh: true }) }, 15000),
  projects: (p: Peer) => call<ProjectSummary[]>(p, '/api/projects'),
  manifest: (p: Peer, projectId: Id) => call<ManifestResponse>(p, '/api/sync/manifest', { method: 'POST', body: JSON.stringify({ projectId }) }, 20000),
  pull: (p: Peer, projectId: Id, ids: Id[]) => call<{ records: AnyRecord[] }>(p, '/api/sync/pull', { method: 'POST', body: JSON.stringify({ projectId, ids }) }, 60000),
  push: (p: Peer, projectId: Id, records: AnyRecord[]) => call<{ applied: number }>(p, '/api/sync/push', { method: 'POST', body: JSON.stringify({ projectId, records }) }, 60000),
  getBlob: (p: Peer, id: Id) => call<{ mime: string; base64: string }>(p, `/api/blob/${encodeURIComponent(id)}`, {}, 60000),
  putBlob: (p: Peer, id: Id, mime: string, base64: string) => call<{ ok: boolean }>(p, `/api/blob/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ mime, base64 }) }, 60000),
};

export function pairedPeer(): Peer | null {
  const pr = getPrefs().pairing;
  return pr ? { host: pr.host, port: pr.port, token: pr.token } : null;
}
