import type { ActiveTestSettings, DnsResult, LatencyResult, ThroughputResult } from '@lows/core';

/**
 * Active network tests that work in Expo Go on iPhone/iPad (and everywhere else).
 * These measure the *network path* from this device — they are never RF and are
 * never shown in dBm. ICMP ping is not available to Expo Go apps, so latency is
 * HTTP round-trip time (labeled as such).
 */

const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

async function timedFetch(url: string, timeoutMs: number, init: RequestInit = {}): Promise<{ ms: number; ok: boolean; status: number; error?: string; refused?: boolean }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = now();
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal, cache: 'no-store' as RequestCache });
    // drain small bodies so connection reuse works
    if (init.method !== 'HEAD') await res.arrayBuffer().catch(() => undefined);
    return { ms: now() - t0, ok: res.ok || res.status === 204, status: res.status };
  } catch (e) {
    const ms = now() - t0;
    const aborted = ctl.signal.aborted;
    return { ms, ok: false, status: 0, error: aborted ? 'timeout' : (e as Error).message, refused: !aborted && ms < timeoutMs * 0.9 };
  } finally {
    clearTimeout(timer);
  }
}

function bust(url: string) {
  return url + (url.includes('?') ? '&' : '?') + '_lows=' + Math.random().toString(36).slice(2);
}

export function summarize(target: string, method: LatencyResult['method'], samples: number[], sent: number): LatencyResult {
  const received = samples.length;
  const r: LatencyResult = { target, method, samplesMs: samples.map((s) => Math.round(s * 10) / 10), sent, received, lossPct: sent ? Math.round(((sent - received) / sent) * 1000) / 10 : 0 };
  if (received) {
    r.avgMs = Math.round((samples.reduce((a, b) => a + b, 0) / received) * 10) / 10;
    r.minMs = Math.round(Math.min(...samples) * 10) / 10;
    r.maxMs = Math.round(Math.max(...samples) * 10) / 10;
    if (received > 1) {
      let j = 0;
      for (let i = 1; i < samples.length; i++) j += Math.abs(samples[i]! - samples[i - 1]!);
      r.jitterMs = Math.round((j / (received - 1)) * 10) / 10;
    }
  }
  return r;
}

/** HTTP RTT: first request warms DNS/TCP/TLS and is discarded. */
export async function httpLatency(url: string, count: number, timeoutMs: number, headers?: Record<string, string>): Promise<LatencyResult> {
  await timedFetch(bust(url), timeoutMs, { headers });
  const samples: number[] = [];
  for (let i = 0; i < count; i++) {
    const r = await timedFetch(bust(url), timeoutMs, { headers });
    if (r.ok || (r.status >= 200 && r.status < 500)) samples.push(r.ms);
  }
  return summarize(url, 'http', samples, count);
}

/**
 * Gateway reachability/RTT without ICMP: an HTTP request to the gateway's IP.
 * A quick answer — any HTTP status, or an immediate "connection refused" (TCP RST) —
 * means the gateway responded; a timeout counts as loss.
 */
export async function gatewayProbe(gateway: string, count: number, timeoutMs: number): Promise<LatencyResult> {
  const url = `http://${gateway}/`;
  const samples: number[] = [];
  for (let i = 0; i < count; i++) {
    const r = await timedFetch(bust(url), timeoutMs, { method: 'HEAD' });
    if (r.status > 0 || r.refused) samples.push(r.ms);
  }
  return summarize(url, 'tcp-probe', samples, count);
}

export async function downloadTest(url: string, bytes: number, timeoutMs = 20000, headers?: Record<string, string>): Promise<ThroughputResult> {
  const u = bust(url.replace('{bytes}', String(bytes)));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = now();
  try {
    const res = await fetch(u, { signal: ctl.signal, headers, cache: 'no-store' as RequestCache });
    const buf = await res.arrayBuffer();
    const ms = now() - t0;
    if (!res.ok) return { endpoint: url, error: `HTTP ${res.status}` };
    return { endpoint: url, downBytes: buf.byteLength, downMbps: Math.round(((buf.byteLength * 8) / (ms / 1000) / 1e6) * 10) / 10, durationMs: Math.round(ms) };
  } catch (e) {
    return { endpoint: url, error: ctl.signal.aborted ? 'timeout' : (e as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

let payloadCache: { n: number; s: string } | null = null;
function payload(n: number) {
  if (!payloadCache || payloadCache.n !== n) {
    const chunk = 'LOWS-throughput-test-0123456789abcdefghijklmnopqrstuvwxyz'.repeat(64);
    payloadCache = { n, s: chunk.repeat(Math.ceil(n / chunk.length)).slice(0, n) };
  }
  return payloadCache.s;
}

export async function uploadTest(url: string, bytes: number, timeoutMs = 20000, headers?: Record<string, string>): Promise<ThroughputResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const body = payload(bytes);
  const t0 = now();
  try {
    const res = await fetch(bust(url), { method: 'POST', body, signal: ctl.signal, headers: { 'Content-Type': 'text/plain', ...headers } });
    await res.arrayBuffer().catch(() => undefined);
    const ms = now() - t0;
    if (!res.ok) return { endpoint: url, error: `HTTP ${res.status}` };
    return { endpoint: url, upBytes: bytes, upMbps: Math.round(((bytes * 8) / (ms / 1000) / 1e6) * 10) / 10, durationMs: Math.round(ms) };
  } catch (e) {
    return { endpoint: url, error: ctl.signal.aborted ? 'timeout' : (e as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

/** DNS resolution time via DNS-over-HTTPS with a random label (defeats caches). */
export async function dnsTest(s: ActiveTestSettings): Promise<DnsResult> {
  const name = `lows-${Math.random().toString(36).slice(2, 10)}.${s.dnsName}`;
  const url = `${s.dohUrl}?name=${encodeURIComponent(name)}&type=A`;
  const r = await timedFetch(url, Math.max(s.timeoutMs, 3000), { headers: { accept: 'application/dns-json' } });
  return r.ok ? { resolver: s.dohUrl, name: s.dnsName, ms: Math.round(r.ms), method: 'doh' } : { resolver: s.dohUrl, name: s.dnsName, method: 'doh', error: r.error ?? `HTTP ${r.status}` };
}

export function mergeThroughput(d: ThroughputResult, u?: ThroughputResult): ThroughputResult {
  return {
    endpoint: d.endpoint,
    downMbps: d.downMbps,
    downBytes: d.downBytes,
    upMbps: u?.upMbps,
    upBytes: u?.upBytes,
    durationMs: (d.durationMs ?? 0) + (u?.durationMs ?? 0),
    error: [d.error, u?.error].filter(Boolean).join('; ') || undefined,
  };
}
