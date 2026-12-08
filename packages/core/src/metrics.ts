import type { ApRecord, Band, BssObservation, PointRecord, SignalThresholds } from './model';
import { apKey, coChannel, matchAp } from './rf';
import { DIFF_STOPS, hexToRgb, paletteColors, rssiStops, type RGB } from './thresholds';
import type { PaletteId } from './model';

/**
 * A heatmap metric: how to extract a scalar from a measurement point and how
 * to color it. `kind` keeps RF dBm metrics strictly separate from proxies.
 */
export type MetricId =
  | 'rssi'
  | 'secondary'
  | 'snr'
  | 'apCount'
  | 'coChannel'
  | 'throughputDown'
  | 'throughputUp'
  | 'latency'
  | 'jitter'
  | 'loss'
  | 'linkRate'
  | 'apCoverage'
  | 'channelUtil';

export interface MetricFilter {
  band?: Band | 'all';
  ssid?: string | 'all';
  /** For apCoverage: inventory AP id or `grp:` key */
  apKey?: string;
  /** Include manual-entry RSSI points (true by default) */
  includeManual?: boolean;
}

export interface MetricDef {
  id: MetricId;
  label: string;
  short: string;
  unit: string;
  kind: 'rf-dbm' | 'rf-derived' | 'active-test' | 'count';
  higherIsBetter: boolean;
  description: string;
}

export const METRICS: MetricDef[] = [
  { id: 'rssi', label: 'Signal strength (strongest AP)', short: 'Signal', unit: 'dBm', kind: 'rf-dbm', higherIsBetter: true, description: 'Strongest RSSI heard at each point (measured or manually entered dBm).' },
  { id: 'secondary', label: 'Secondary coverage (2nd-strongest AP)', short: '2nd AP', unit: 'dBm', kind: 'rf-dbm', higherIsBetter: true, description: 'RSSI of the second-strongest distinct AP — roaming & redundancy for voice/real-time.' },
  { id: 'snr', label: 'Signal-to-noise ratio', short: 'SNR', unit: 'dB', kind: 'rf-derived', higherIsBetter: true, description: 'RSSI minus noise floor. Only drawn where a noise value was recorded.' },
  { id: 'apCount', label: 'AP count (above overlap threshold)', short: 'APs', unit: 'APs', kind: 'count', higherIsBetter: true, description: 'Number of distinct APs heard at or above the overlap threshold.' },
  { id: 'coChannel', label: 'Co-channel overlap', short: 'CCI', unit: 'APs', kind: 'count', higherIsBetter: false, description: 'Other APs heard on the same channel as the strongest AP (above the overlap threshold).' },
  { id: 'channelUtil', label: 'Channel utilization (BSS Load)', short: 'Util', unit: '%', kind: 'rf-derived', higherIsBetter: false, description: 'Channel busy % advertised by the strongest AP (only where APs advertise BSS Load).' },
  { id: 'linkRate', label: 'Link rate (PHY)', short: 'Rate', unit: 'Mbps', kind: 'rf-derived', higherIsBetter: true, description: 'Negotiated receive PHY rate of the connected AP.' },
  { id: 'throughputDown', label: 'Download throughput', short: 'Down', unit: 'Mbps', kind: 'active-test', higherIsBetter: true, description: 'Measured HTTP download throughput (active test, not RF).' },
  { id: 'throughputUp', label: 'Upload throughput', short: 'Up', unit: 'Mbps', kind: 'active-test', higherIsBetter: true, description: 'Measured HTTP upload throughput (active test, not RF).' },
  { id: 'latency', label: 'Latency (HTTP RTT)', short: 'Latency', unit: 'ms', kind: 'active-test', higherIsBetter: false, description: 'Average HTTP round-trip time to the LAN endpoint/gateway/target (active test).' },
  { id: 'jitter', label: 'Jitter', short: 'Jitter', unit: 'ms', kind: 'active-test', higherIsBetter: false, description: 'Mean absolute difference of consecutive RTT samples.' },
  { id: 'loss', label: 'Packet/request loss', short: 'Loss', unit: '%', kind: 'active-test', higherIsBetter: false, description: 'Share of test requests that timed out or failed.' },
  { id: 'apCoverage', label: 'Single-AP coverage', short: 'AP', unit: 'dBm', kind: 'rf-dbm', higherIsBetter: true, description: 'RSSI of one selected AP (all its BSSIDs) — its coverage cell.' },
];

export function metricDef(id: MetricId): MetricDef {
  return METRICS.find((m) => m.id === id)!;
}

/** Observations at a point, filtered and including the connection (deduplicated) */
export function observations(p: PointRecord, f: MetricFilter = {}): BssObservation[] {
  const list: BssObservation[] = [...(p.scan ?? [])];
  const c = p.connection;
  if (c && c.rssiDbm != null && c.bssid && !list.some((o) => o.bssid === c.bssid)) {
    list.push({ bssid: c.bssid, ssid: c.ssid ?? '', rssiDbm: c.rssiDbm, channel: c.channel, band: c.band, widthMHz: c.widthMHz, source: c.source });
  }
  return list.filter(
    (o) =>
      (f.band == null || f.band === 'all' || o.band === f.band) &&
      (f.ssid == null || f.ssid === 'all' || o.ssid === f.ssid) &&
      (f.includeManual !== false || o.source !== 'manual') &&
      Number.isFinite(o.rssiDbm),
  );
}

/** Strongest RSSI per distinct AP (BSSID groups collapse multiple SSIDs of one radio). */
export function perApStrongest(p: PointRecord, aps: ApRecord[], f: MetricFilter = {}): { key: string; obs: BssObservation }[] {
  const byAp = new Map<string, BssObservation>();
  for (const o of observations(p, f)) {
    const k = apKey(o, aps);
    const cur = byAp.get(k);
    if (!cur || o.rssiDbm > cur.rssiDbm) byAp.set(k, o);
  }
  return [...byAp.entries()].map(([key, obs]) => ({ key, obs })).sort((a, b) => b.obs.rssiDbm - a.obs.rssiDbm);
}

/** Strongest RSSI value, falling back to a connection-only RSSI (manual entry without BSSID). */
export function strongestRssi(p: PointRecord, aps: ApRecord[], f: MetricFilter = {}): number | undefined {
  const list = perApStrongest(p, aps, f);
  if (list.length) return list[0]!.obs.rssiDbm;
  const c = p.connection;
  if (c?.rssiDbm != null && !c.bssid && (f.band == null || f.band === 'all' || c.band === f.band || c.band == null) && (f.includeManual !== false || c.source !== 'manual')) {
    if (f.ssid == null || f.ssid === 'all' || c.ssid === f.ssid) return c.rssiDbm;
  }
  return undefined;
}

export interface PointValue {
  x: number;
  y: number;
  value: number;
  pointId: string;
}

/**
 * Extract the scalar for `metric` at a point. Returns undefined when the point
 * has no data for it — that point then simply doesn't contribute (no invented values).
 */
export function metricValue(p: PointRecord, metric: MetricId, aps: ApRecord[], f: MetricFilter, overlapDbm: number): number | undefined {
  switch (metric) {
    case 'rssi':
      return strongestRssi(p, aps, f);
    case 'secondary': {
      const list = perApStrongest(p, aps, f);
      if (!p.scan || p.scan.length === 0) return undefined; // needs a full scan to know
      return list.length >= 2 ? list[1]!.obs.rssiDbm : -100;
    }
    case 'snr': {
      const noise = p.connection?.noiseDbm;
      const rssi = strongestRssi(p, aps, f);
      if (noise == null || rssi == null) return undefined;
      return rssi - noise;
    }
    case 'apCount': {
      if (!p.scan || p.scan.length === 0) return undefined;
      return perApStrongest(p, aps, f).filter((a) => a.obs.rssiDbm >= overlapDbm).length;
    }
    case 'coChannel': {
      if (!p.scan || p.scan.length === 0) return undefined;
      const list = perApStrongest(p, aps, f).filter((a) => a.obs.rssiDbm >= overlapDbm);
      if (!list.length) return undefined;
      const top = list[0]!.obs;
      return list.slice(1).filter((a) => coChannel(top, a.obs)).length;
    }
    case 'channelUtil': {
      const list = perApStrongest(p, aps, f);
      return list[0]?.obs.channelUtilization;
    }
    case 'linkRate':
      return p.connection?.rxRateMbps;
    case 'throughputDown':
      return p.tests?.throughput?.downMbps;
    case 'throughputUp':
      return p.tests?.throughput?.upMbps;
    case 'latency':
      return (p.tests?.lan ?? p.tests?.gateway ?? p.tests?.internet)?.avgMs;
    case 'jitter':
      return (p.tests?.lan ?? p.tests?.gateway ?? p.tests?.internet)?.jitterMs;
    case 'loss': {
      const t = p.tests?.lan ?? p.tests?.gateway ?? p.tests?.internet;
      return t ? t.lossPct : undefined;
    }
    case 'apCoverage': {
      if (!f.apKey) return undefined;
      if (!p.scan || p.scan.length === 0) return undefined;
      let best: number | undefined;
      for (const o of observations(p, { ...f, apKey: undefined })) {
        if (apKey(o, aps) === f.apKey && (best == null || o.rssiDbm > best)) best = o.rssiDbm;
      }
      return best ?? -100;
    }
  }
}

export function pointValues(points: PointRecord[], metric: MetricId, aps: ApRecord[], f: MetricFilter, overlapDbm: number): PointValue[] {
  const out: PointValue[] = [];
  for (const p of points) {
    if (p.deleted) continue;
    const v = metricValue(p, metric, aps, f, overlapDbm);
    if (v != null && Number.isFinite(v)) out.push({ x: p.x, y: p.y, value: v, pointId: p.id });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Color scales per metric

export interface ColorScale {
  stops: { value: number; color: RGB }[];
  higherIsBetter: boolean;
  /** Values on the "bad" side of this are drawn transparent (no color). */
  cutoff?: number;
  legend: { label: string; color: string }[];
  unit: string;
}

function scaleFromPalette(values: number[], labels: string[], palette: PaletteId, higherIsBetter: boolean, unit: string, cutoff?: number): ColorScale {
  const cols = paletteColors(palette);
  const stops = values.map((v, i) => ({ value: v, color: hexToRgb(cols[Math.min(i, cols.length - 1)]!) }));
  const legend = labels.map((l, i) => ({ label: l, color: cols[Math.min(i, cols.length - 1)]! })).filter((e) => e.label !== '');
  return { stops, higherIsBetter, cutoff, unit, legend };
}

export function colorScaleFor(metric: MetricId, t: SignalThresholds, palette: PaletteId, snrTarget = 25): ColorScale {
  const cols = paletteColors(palette);
  switch (metric) {
    case 'rssi':
    case 'secondary':
    case 'apCoverage':
      return {
        stops: rssiStops(t, palette),
        higherIsBetter: true,
        cutoff: t.bad,
        unit: 'dBm',
        legend: [
          { label: `≥ ${t.excellent} Excellent`, color: cols[0]! },
          { label: `${t.excellent - 1}…${t.good} Good`, color: cols[1]! },
          { label: `${t.good - 1}…${t.fair} Fair`, color: cols[2]! },
          { label: `${t.fair - 1}…${t.poor} Poor`, color: cols[3]! },
          { label: `${t.poor - 1}…${t.bad} Bad`, color: cols[5]! },
          { label: `< ${t.bad} / none: no color`, color: 'transparent' },
        ],
      };
    case 'snr':
      return scaleFromPalette([40, 32, snrTarget, 20, 15, 10], ['≥ 40 dB', '32', `${snrTarget} target`, '20', '15', '≤ 10 dB'], palette, true, 'dB', 5);
    case 'apCount':
      return scaleFromPalette([4, 3, 2, 1.5, 1, 0], ['≥ 4 APs', '3', '2', '', '1', '0'], palette, true, 'APs');
    case 'coChannel':
      return scaleFromPalette([0, 1, 2, 3, 4, 6], ['0 (clean)', '1', '2', '3', '4', '≥ 6'], palette, false, 'APs');
    case 'channelUtil':
      return scaleFromPalette([10, 25, 40, 55, 70, 85], ['≤ 10 %', '25', '40', '55', '70', '≥ 85 %'], palette, false, '%');
    case 'linkRate':
      return scaleFromPalette([866, 400, 200, 100, 54, 12], ['≥ 866', '400', '200', '100', '54', '≤ 12 Mbps'], palette, true, 'Mbps');
    case 'throughputDown':
    case 'throughputUp':
      return scaleFromPalette([300, 150, 75, 25, 10, 2], ['≥ 300', '150', '75', '25', '10', '≤ 2 Mbps'], palette, true, 'Mbps');
    case 'latency':
      return scaleFromPalette([10, 25, 50, 100, 200, 400], ['≤ 10 ms', '25', '50', '100', '200', '≥ 400 ms'], palette, false, 'ms');
    case 'jitter':
      return scaleFromPalette([2, 5, 10, 20, 30, 50], ['≤ 2 ms', '5', '10', '20', '30', '≥ 50 ms'], palette, false, 'ms');
    case 'loss':
      return scaleFromPalette([0, 1, 2, 5, 10, 25], ['0 %', '1', '2', '5', '10', '≥ 25 %'], palette, false, '%');
  }
}

export function diffScale(): ColorScale {
  return {
    stops: DIFF_STOPS,
    higherIsBetter: true,
    unit: 'dB',
    legend: [
      { label: '+15 dB better', color: '#1A7F37' },
      { label: '+5', color: '#8FD694' },
      { label: 'no change', color: '#F2F2F2' },
      { label: '−5', color: '#F4A3A3' },
      { label: '−15 dB worse', color: '#A31515' },
    ],
  };
}

/** Distinct values for filters */
export function ssidsIn(points: PointRecord[]): string[] {
  const s = new Set<string>();
  for (const p of points) for (const o of observations(p)) if (o.ssid) s.add(o.ssid);
  return [...s].sort((a, b) => a.localeCompare(b));
}

export function bandsIn(points: PointRecord[]): Band[] {
  const s = new Set<Band>();
  for (const p of points) for (const o of observations(p)) if (o.band) s.add(o.band);
  return (['2.4', '5', '6'] as Band[]).filter((b) => s.has(b));
}

/** All AP keys heard in a set of points, with a display name. */
export function apsHeard(points: PointRecord[], aps: ApRecord[]): { key: string; name: string; maxRssi: number; bssids: string[] }[] {
  const m = new Map<string, { key: string; name: string; maxRssi: number; bssids: Set<string> }>();
  for (const p of points) {
    for (const o of observations(p)) {
      const key = apKey(o, aps);
      const ap = matchAp(o.bssid, aps);
      const e = m.get(key) ?? { key, name: ap?.name ?? o.apName ?? `AP ${o.bssid.slice(0, 14)}x`, maxRssi: -200, bssids: new Set<string>() };
      e.maxRssi = Math.max(e.maxRssi, o.rssiDbm);
      e.bssids.add(o.bssid);
      if (!ap && o.apName) e.name = o.apName;
      m.set(key, e);
    }
  }
  return [...m.values()].map((e) => ({ ...e, bssids: [...e.bssids] })).sort((a, b) => b.maxRssi - a.maxRssi);
}
