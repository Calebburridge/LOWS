import type { ApRecord, FloorRecord, PointRecord, ProjectSettings, SsidRecord } from './model';
import { metricValue, observations, perApStrongest, type MetricId } from './metrics';
import { apGroupKey, isLegacySecurity, NON_OVERLAPPING_24, SECURITY_LABEL } from './rf';
import { metersPerPixelFor } from './heatmap';

export type Severity = 'critical' | 'warning' | 'info';

export interface Issue {
  id: string;
  severity: Severity;
  category: 'coverage' | 'capacity' | 'interference' | 'roaming' | 'security' | 'performance' | 'configuration' | 'data-quality';
  title: string;
  detail: string;
  recommendation: string;
  floorId?: string;
  pointIds: string[];
  /** centroid in plan px */
  at?: { x: number; y: number };
  metric?: MetricId;
}

export interface AnalysisInput {
  floor: FloorRecord;
  points: PointRecord[];
  aps: ApRecord[];
  ssids: SsidRecord[];
  settings: ProjectSettings;
}

const SEV_ORDER: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

/** Group points that are within `radiusPx` of each other (single-linkage). */
export function clusterPoints<T extends { x: number; y: number }>(pts: T[], radiusPx: number): T[][] {
  const clusters: T[][] = [];
  const seen = new Set<number>();
  for (let i = 0; i < pts.length; i++) {
    if (seen.has(i)) continue;
    const queue = [i];
    seen.add(i);
    const cl: T[] = [];
    while (queue.length) {
      const j = queue.pop()!;
      cl.push(pts[j]!);
      for (let k = 0; k < pts.length; k++) {
        if (seen.has(k)) continue;
        if (Math.hypot(pts[k]!.x - pts[j]!.x, pts[k]!.y - pts[j]!.y) <= radiusPx) {
          seen.add(k);
          queue.push(k);
        }
      }
    }
    clusters.push(cl);
  }
  return clusters;
}

function centroid(pts: { x: number; y: number }[]) {
  return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
}

export function analyzeFloor(input: AnalysisInput): Issue[] {
  const { floor, aps, ssids, settings } = input;
  const points = input.points.filter((p) => !p.deleted);
  const t = settings.thresholds;
  const issues: Issue[] = [];
  const { mpp, assumed } = metersPerPixelFor(floor);
  const clusterR = settings.heatmap.maxDistanceM / mpp;
  const fid = floor.id;
  let n = 0;
  const add = (i: Omit<Issue, 'id' | 'floorId'>) => issues.push({ ...i, id: `${fid}-${++n}`, floorId: fid });
  const ov = settings.heatmap.overlapThresholdDbm;

  if (assumed && points.length) {
    add({ severity: 'warning', category: 'data-quality', title: 'Floor scale not set', detail: 'Distances, coverage boundaries and area figures on this floor are estimates.', recommendation: 'Open the floor, choose "Set scale", draw a line along a known dimension (a long wall or door-to-door distance) and enter its real length.', pointIds: [] });
  }

  const rssiPts = points.map((p) => ({ p, v: metricValue(p, 'rssi', aps, {}, ov), x: p.x, y: p.y }));
  const withRf = rssiPts.filter((r) => r.v != null);
  const scanned = points.filter((p) => (p.scan?.length ?? 0) > 0);

  // --- Coverage holes
  const dead = rssiPts.filter((r) => (r.p.scan?.length || r.p.connection?.rssiDbm != null) && (r.v == null || r.v < t.bad));
  for (const cl of clusterPoints(dead, clusterR)) {
    add({
      severity: 'critical',
      category: 'coverage',
      title: cl.length > 1 ? `Dead zone (${cl.length} points)` : 'Dead spot',
      detail: `No usable signal (weaker than ${t.bad} dBm) was measured here. Devices will drop or fail to connect.`,
      recommendation: 'Add an AP within roughly 10–15 m of this area or relocate a nearby AP toward it. Check for metal, concrete, elevator shafts or closed fire doors between the area and the nearest AP.',
      pointIds: cl.map((c) => c.p.id),
      at: centroid(cl),
      metric: 'rssi',
    });
  }
  const weak = withRf.filter((r) => r.v! >= t.bad && r.v! < t.poor);
  for (const cl of clusterPoints(weak, clusterR)) {
    const worst = Math.min(...cl.map((c) => c.v!));
    add({
      severity: 'critical',
      category: 'coverage',
      title: `Weak coverage (${worst.toFixed(0)} dBm)`,
      detail: `Strongest signal is between ${t.bad} and ${t.poor} dBm at ${cl.length} point(s). Expect low data rates, retries and unreliable calls.`,
      recommendation: 'Raise coverage to at least ' + t.fair + ' dBm: add or move an AP, or raise transmit power on the nearest AP if neighbours allow (keep 5 GHz power ≥ 2.4 GHz power + 3–6 dB to encourage band steering).',
      pointIds: cl.map((c) => c.p.id),
      at: centroid(cl),
      metric: 'rssi',
    });
  }
  const fair = withRf.filter((r) => r.v! >= t.poor && r.v! < t.fair);
  for (const cl of clusterPoints(fair, clusterR)) {
    add({
      severity: 'warning',
      category: 'coverage',
      title: 'Below voice/real-time target',
      detail: `Signal is ${t.poor}…${t.fair - 1} dBm at ${cl.length} point(s): fine for basic data, below the ${t.fair} dBm common minimum for voice, video calls and real-time apps.`,
      recommendation: 'If Wi-Fi calling, Teams/Zoom or VoIP handsets are used here, increase coverage (AP placement or power) to ≥ ' + t.fair + ' dBm.',
      pointIds: cl.map((c) => c.p.id),
      at: centroid(cl),
      metric: 'rssi',
    });
  }

  // --- 5 GHz gap: 2.4 is fine but 5 GHz is not
  const gap5 = scanned.filter((p) => {
    const v24 = metricValue(p, 'rssi', aps, { band: '2.4' }, ov);
    const v5 = metricValue(p, 'rssi', aps, { band: '5' }, ov);
    return v24 != null && v24 >= t.fair && (v5 == null || v5 < t.poor);
  });
  for (const cl of clusterPoints(gap5.map((p) => ({ p, x: p.x, y: p.y })), clusterR)) {
    add({
      severity: 'warning',
      category: 'coverage',
      title: '2.4 GHz-only area',
      detail: `Good 2.4 GHz but weak or no 5 GHz at ${cl.length} point(s). Clients will be stuck on the slower, crowded band.`,
      recommendation: 'Design coverage for 5 GHz (it attenuates more). Add/move an AP or raise 5 GHz power; consider disabling some 2.4 GHz radios elsewhere to reduce co-channel interference.',
      pointIds: cl.map((c) => c.p.id),
      at: centroid(cl),
      metric: 'rssi',
    });
  }

  // --- Redundancy / roaming
  const lowRedundancy = scanned
    .map((p) => ({ p, x: p.x, y: p.y, prim: metricValue(p, 'rssi', aps, {}, ov), sec: metricValue(p, 'secondary', aps, {}, ov) }))
    .filter((r) => r.prim != null && r.prim >= t.fair && r.sec != null && r.sec < settings.heatmap.secondaryTargetDbm);
  for (const cl of clusterPoints(lowRedundancy, clusterR)) {
    if (cl.length < 2 && scanned.length > 6) continue;
    add({
      severity: 'info',
      category: 'roaming',
      title: 'Single-AP coverage (no redundancy)',
      detail: `Only one AP is heard at ≥ ${settings.heatmap.secondaryTargetDbm} dBm at ${cl.length} point(s). If that AP fails or is busy, clients have nowhere to roam.`,
      recommendation: 'Voice/real-time and high-availability designs target a second AP at ≥ -67 dBm (Cisco/Aruba voice guides). Tighten AP spacing where this matters.',
      pointIds: cl.map((c) => c.p.id),
      at: centroid(cl),
      metric: 'secondary',
    });
  }

  // --- Sticky clients
  const sticky = points.filter((p) => {
    const c = p.connection;
    if (!c?.bssid || c.rssiDbm == null || !p.scan?.length) return false;
    const best = perApStrongest(p, aps, { ssid: c.ssid })[0];
    return best != null && best.obs.bssid !== c.bssid && apGroupKey(best.obs.bssid) !== apGroupKey(c.bssid) && best.obs.rssiDbm - c.rssiDbm >= 10 && c.rssiDbm < t.fair;
  });
  for (const cl of clusterPoints(sticky.map((p) => ({ p, x: p.x, y: p.y })), clusterR)) {
    add({
      severity: 'warning',
      category: 'roaming',
      title: 'Sticky-client risk',
      detail: `The device stayed connected to a weak AP while another AP on the same SSID was ≥ 10 dB stronger (${cl.length} point(s)).`,
      recommendation: 'Enable 802.11k/v (and 802.11r where clients support it), consider a minimum-RSSI/assisted-roaming threshold around -75 dBm, and raise minimum basic data rates (e.g. 12 or 24 Mbps) so distant clients roam sooner.',
      pointIds: cl.map((c) => c.p.id),
      at: centroid(cl),
    });
  }

  // --- Co-channel interference
  const cci = scanned
    .map((p) => {
      const list = perApStrongest(p, aps, {}).filter((a) => a.obs.rssiDbm >= ov);
      const top = list[0]?.obs;
      const count = metricValue(p, 'coChannel', aps, {}, ov) ?? 0;
      return { p, x: p.x, y: p.y, count, band: top?.band };
    })
    .filter((r) => (r.band === '2.4' ? r.count >= 2 : r.count >= 3));
  for (const cl of clusterPoints(cci, clusterR)) {
    const maxC = Math.max(...cl.map((c) => c.count));
    add({
      severity: maxC >= 4 ? 'warning' : 'info',
      category: 'interference',
      title: `Co-channel contention (${maxC} other APs)`,
      detail: `Up to ${maxC} other APs share the serving AP's channel above ${ov} dBm. They must take turns on the air, cutting capacity.`,
      recommendation: 'Revisit the channel plan (use 1/6/11 only on 2.4 GHz), reduce channel width on 5 GHz (20/40 MHz in dense areas), lower transmit power, or disable surplus 2.4 GHz radios.',
      pointIds: cl.map((c) => c.p.id),
      at: centroid(cl),
      metric: 'coChannel',
    });
  }

  // --- Channel plan & configuration (by BSS seen)
  const seen = new Map<string, { ssid: string; channel?: number; band?: string; width?: number; security?: string; util?: number; group: string; bssid: string; rssi: number }>();
  for (const p of scanned)
    for (const o of observations(p)) {
      const cur = seen.get(o.bssid);
      if (!cur || o.rssiDbm > cur.rssi) seen.set(o.bssid, { ssid: o.ssid, channel: o.channel, band: o.band, width: o.widthMHz, security: o.security, util: o.channelUtilization, group: apGroupKey(o.bssid), bssid: o.bssid, rssi: o.rssiDbm });
    }
  const ourSsids = new Set(ssids.filter((s) => !s.deleted).map((s) => s.name));
  const isOurs = (ssid: string) => ourSsids.size === 0 || ourSsids.has(ssid);
  const ours = [...seen.values()].filter((b) => isOurs(b.ssid) && b.rssi >= t.bad);

  const badCh = ours.filter((b) => b.band === '2.4' && b.channel != null && !NON_OVERLAPPING_24.includes(b.channel));
  if (badCh.length)
    add({
      severity: 'warning',
      category: 'interference',
      title: '2.4 GHz overlapping channels in use',
      detail: `${badCh.length} BSS(s) use 2.4 GHz channels other than 1, 6 or 11 (${[...new Set(badCh.map((b) => b.channel))].join(', ')}). Overlapping channels cause adjacent-channel interference, which is worse than co-channel sharing.`,
      recommendation: 'Restrict the 2.4 GHz channel list to 1, 6 and 11 in the controller/RF profile.',
      pointIds: [],
    });
  const wide24 = ours.filter((b) => b.band === '2.4' && (b.width ?? 20) > 20);
  if (wide24.length)
    add({
      severity: 'warning',
      category: 'configuration',
      title: '40 MHz channels on 2.4 GHz',
      detail: `${wide24.length} BSS(s) use 40 MHz on 2.4 GHz, consuming most of the band.`,
      recommendation: 'Set 2.4 GHz channel width to 20 MHz.',
      pointIds: [],
    });
  const groups = new Map<string, Set<string>>();
  for (const b of ours) {
    const s = groups.get(b.group + b.band) ?? new Set<string>();
    s.add(b.ssid || '(hidden)');
    groups.set(b.group + b.band, s);
  }
  const maxSsids = Math.max(0, ...[...groups.values()].map((s) => s.size));
  if (maxSsids > 4)
    add({
      severity: 'warning',
      category: 'capacity',
      title: `Too many SSIDs per radio (${maxSsids})`,
      detail: 'Each SSID beacons separately; beyond 3–4 SSIDs per radio, management overhead consumes significant airtime, especially at low basic rates on 2.4 GHz.',
      recommendation: 'Consolidate SSIDs (use dynamic VLAN assignment via 802.1X/RADIUS or per-user PSK instead of separate SSIDs) and raise minimum basic rates.',
      pointIds: [],
    });
  const legacy = new Map<string, string>();
  for (const b of ours) if (b.security && isLegacySecurity(b.security as never)) legacy.set(b.ssid, b.security);
  for (const s of ssids) if (!s.deleted && isLegacySecurity(s.security)) legacy.set(s.name, s.security);
  for (const [name, sec] of legacy)
    add({
      severity: 'critical',
      category: 'security',
      title: `Legacy security on “${name || 'hidden'}”`,
      detail: `${SECURITY_LABEL[sec as keyof typeof SECURITY_LABEL] ?? sec} is broken or deprecated and blocks Wi-Fi 6/6E/7 features.`,
      recommendation: 'Move to WPA3 (or WPA2/WPA3 transition) with AES-CCMP and PMF; use WPA2/WPA3-Enterprise with EAP-TLS or PEAP for corporate SSIDs.',
      pointIds: [],
    });
  const openOurs = ours.filter((b) => b.security === 'open' && ourSsids.has(b.ssid));
  for (const name of new Set(openOurs.map((b) => b.ssid)))
    add({
      severity: 'info',
      category: 'security',
      title: `Open SSID “${name}”`,
      detail: 'Traffic on this SSID is unencrypted over the air.',
      recommendation: 'If this is a guest network, consider Enhanced Open (OWE) with transition mode, and make sure client isolation and a captive portal/VLAN separation are in place.',
      pointIds: [],
    });
  const busy = ours.filter((b) => (b.util ?? 0) >= 60);
  if (busy.length)
    add({
      severity: 'warning',
      category: 'capacity',
      title: 'High channel utilization',
      detail: `${busy.length} BSS(s) advertise ≥ 60 % channel utilization (max ${Math.max(...busy.map((b) => b.util!))} %).`,
      recommendation: 'Add capacity (more APs on narrower channels), move clients to 5/6 GHz, raise minimum data rates, and look for non-Wi-Fi interference or misbehaving clients.',
      pointIds: [],
      metric: 'channelUtil',
    });

  // --- Rogue / unknown BSSIDs broadcasting our SSIDs
  const inventoryHasBssids = aps.some((a) => !a.deleted && (a.bssids?.length || a.mac));
  if (inventoryHasBssids && ourSsids.size) {
    const known = (bssid: string) =>
      aps.some((a) => !a.deleted && ((a.bssids ?? []).some((c) => bssid.startsWith(c.trim().toLowerCase()) || bssid === c.trim().toLowerCase()) || (a.mac && apGroupKey(a.mac) === apGroupKey(bssid))));
    const unknown = [...seen.values()].filter((b) => ourSsids.has(b.ssid) && b.rssi >= t.poor && !known(b.bssid));
    if (unknown.length)
      add({
        severity: 'warning',
        category: 'security',
        title: `Unknown radios broadcasting your SSIDs (${unknown.length})`,
        detail: `BSSIDs not in the AP inventory are advertising managed SSIDs: ${unknown.slice(0, 5).map((u) => `${u.bssid} (${u.ssid}, ${u.rssi} dBm)`).join('; ')}${unknown.length > 5 ? '…' : ''}.`,
        recommendation: 'Add these BSSIDs to the matching AP in the inventory if they are yours; otherwise investigate as possible rogue/evil-twin APs (WIPS, switch port tracing).',
        pointIds: [],
      });
  }

  // --- Active test performance
  const perf = points
    .map((p) => {
      const lat = p.tests?.lan ?? p.tests?.gateway ?? p.tests?.internet;
      return { p, x: p.x, y: p.y, lat: lat?.avgMs, loss: lat?.lossPct, down: p.tests?.throughput?.downMbps };
    })
    .filter((r) => (r.lat != null && r.lat > 100) || (r.loss != null && r.loss >= 5) || (r.down != null && r.down < 10));
  for (const cl of clusterPoints(perf, clusterR)) {
    add({
      severity: 'warning',
      category: 'performance',
      title: 'Poor application performance',
      detail: `Active tests show high latency (> 100 ms), loss (≥ 5 %) or low throughput (< 10 Mbps) at ${cl.length} point(s).`,
      recommendation: 'Compare with the RF heatmaps: if signal is good here, look at channel utilization, co-channel contention, the uplink/switch port, or upstream congestion rather than coverage.',
      pointIds: cl.map((c) => c.p.id),
      at: centroid(cl),
      metric: 'latency',
    });
  }

  if (points.length > 0 && withRf.length === 0)
    add({
      severity: 'info',
      category: 'data-quality',
      title: 'No RF (dBm) data on this floor yet',
      detail: 'Points have active-test data only. iPhone/iPad cannot read Wi-Fi signal strength (see Known limitations).',
      recommendation: 'Pair with the LOWS Windows app to capture real RSSI for each point, survey with the laptop directly, or enter dBm manually from AirPort Utility’s Wi-Fi Scanner.',
      pointIds: [],
    });

  return issues.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
}
