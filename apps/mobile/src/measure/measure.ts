import NetInfo from '@react-native-community/netinfo';
import * as Network from 'expo-network';
import type { ActiveTests, BssObservation, ConnectionInfo, NetworkInfoSnapshot, ProjectSettings, SubnetRecord } from '@lows/core';
import { desktop } from '../platform/desktop';
import { dnsTest, downloadTest, gatewayProbe, httpLatency, mergeThroughput, uploadTest } from './activeTests';
import { authHeaders, lan, pairedPeer, peerUrl } from './lanClient';

export type RfSource = 'desktop' | 'paired' | 'none';

export function rfSource(): RfSource {
  if (desktop()) return 'desktop';
  if (pairedPeer()) return 'paired';
  return 'none';
}

export interface MeasureResult {
  connection?: ConnectionInfo;
  scan?: BssObservation[];
  tests?: ActiveTests;
  network?: NetworkInfoSnapshot;
  warnings: string[];
  adapter?: string;
}

export type Progress = (step: string) => void;

function ipToInt(ip: string) {
  return ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
}

/** Choose the gateway to probe: the site's subnet containing our IP, else assume x.x.x.1. */
export function pickGateway(ip: string | undefined, subnets: SubnetRecord[]): { gateway?: string; source?: NetworkInfoSnapshot['gatewaySource'] } {
  if (!ip || !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return {};
  for (const s of subnets) {
    const [net, bits] = s.cidr.split('/');
    if (!net || !bits || !s.gateway) continue;
    const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
    if ((ipToInt(ip) & mask) === (ipToInt(net) & mask)) return { gateway: s.gateway, source: 'site-config' };
  }
  return { gateway: ip.split('.').slice(0, 3).join('.') + '.1', source: 'assumed' };
}

export async function networkSnapshot(subnets: SubnetRecord[]): Promise<{ snap: NetworkInfoSnapshot; proxy?: ConnectionInfo }> {
  const s = await NetInfo.fetch();
  let ip: string | undefined;
  const det = (s.details ?? {}) as Record<string, unknown>;
  if (typeof det.ipAddress === 'string') ip = det.ipAddress;
  if (!ip) ip = await Network.getIpAddressAsync().catch(() => undefined);
  if (ip === '0.0.0.0') ip = undefined;
  const gw = pickGateway(ip, subnets);
  const snap: NetworkInfoSnapshot = {
    type: s.type,
    isConnected: s.isConnected ?? undefined,
    isInternetReachable: s.isInternetReachable,
    ipAddress: ip,
    subnet: typeof det.subnet === 'string' ? det.subnet : undefined,
    gateway: gw.gateway,
    gatewaySource: gw.source,
  };
  // Android exposes a 0–100 "strength" (not dBm) and sometimes SSID/BSSID; iOS exposes neither in Expo Go.
  let proxy: ConnectionInfo | undefined;
  if (s.type === 'wifi' && (typeof det.strength === 'number' || typeof det.bssid === 'string')) {
    proxy = {
      ssid: typeof det.ssid === 'string' ? det.ssid : undefined,
      bssid: typeof det.bssid === 'string' && det.bssid !== '02:00:00:00:00:00' ? det.bssid : undefined,
      proxyStrength: typeof det.strength === 'number' ? det.strength : undefined,
      frequencyMHz: typeof det.frequency === 'number' ? det.frequency : undefined,
      rxRateMbps: typeof det.linkSpeed === 'number' ? det.linkSpeed : undefined,
      source: 'os-proxy',
    };
  }
  return { snap, proxy };
}

/** Take every measurement available on this platform for one survey point. */
export async function measurePoint(settings: ProjectSettings, subnets: SubnetRecord[], opts: { tests: boolean; rf: boolean }, progress: Progress): Promise<MeasureResult> {
  const out: MeasureResult = { warnings: [] };
  const src = rfSource();

  // 1) RF first (fast, and the most important on Windows / paired)
  if (opts.rf && src !== 'none') {
    progress(src === 'desktop' ? 'Scanning Wi-Fi…' : 'Asking the laptop to scan…');
    try {
      const r = src === 'desktop' ? await desktop()!.wlan.scan({ fresh: true }) : await lan.rfScan(pairedPeer()!);
      out.warnings.push(...r.warnings);
      out.adapter = r.device.adapter;
      if (r.status.status !== 'ok') out.warnings.push(r.status.message);
      const tag = <T extends { source: ConnectionInfo['source'] }>(x: T): T => (src === 'paired' ? { ...x, source: 'paired' } : x);
      out.connection = r.connection ? tag(r.connection) : undefined;
      out.scan = r.scan.map(tag);
    } catch (e) {
      out.warnings.push(`RF scan failed: ${(e as Error).message}`);
    }
  }

  // 2) Network info
  progress('Reading network info…');
  const { snap, proxy } = await networkSnapshot(subnets).catch(() => ({ snap: {} as NetworkInfoSnapshot, proxy: undefined }));
  out.network = snap;
  if (!out.connection && proxy) out.connection = proxy;
  if (snap.isConnected === false) out.warnings.push('No network connection (airplane mode or Wi-Fi off?) — active tests skipped.');

  // 3) Active tests
  if (opts.tests && snap.isConnected !== false) {
    const t = settings.tests;
    const tests: ActiveTests = {};
    const peer = pairedPeer();
    if (peer && src === 'paired') {
      progress('Latency to laptop…');
      tests.lan = await httpLatency(peerUrl(peer, '/api/ping'), t.pingCount, t.timeoutMs, authHeaders(peer));
    }
    if (snap.gateway) {
      progress('Gateway probe…');
      tests.gateway = await gatewayProbe(snap.gateway, Math.min(5, t.pingCount), t.timeoutMs);
    }
    if (t.latencyTarget) {
      progress('Internet latency…');
      tests.internet = await httpLatency(t.latencyTarget, t.pingCount, t.timeoutMs);
    }
    if (t.runThroughput) {
      progress('Throughput…');
      if (peer && src === 'paired') {
        const d = await downloadTest(peerUrl(peer, '/api/download?bytes={bytes}'), t.downloadBytes, 20000, authHeaders(peer));
        const u = await uploadTest(peerUrl(peer, '/api/upload'), t.uploadBytes, 20000, authHeaders(peer));
        tests.throughput = { ...mergeThroughput(d, u), endpoint: 'LAN (paired laptop)' };
      } else if (t.downloadUrl) {
        const d = await downloadTest(t.downloadUrl, t.downloadBytes);
        const u = t.uploadUrl ? await uploadTest(t.uploadUrl, t.uploadBytes) : undefined;
        tests.throughput = mergeThroughput(d, u);
      }
      if (tests.throughput?.error) out.warnings.push(`Throughput: ${tests.throughput.error}`);
    }
    if (t.dohUrl) {
      progress('DNS…');
      tests.dns = await dnsTest(t);
    }
    out.tests = tests;
  }
  return out;
}
