import type { HeatmapSettings, PaletteId, ProjectSettings, SignalThresholds, ActiveTestSettings } from './model';

/**
 * Default RSSI scale. Values follow the common enterprise design targets
 * (Cisco/Aruba/Juniper Mist voice & data guides): -67 dBm primary coverage
 * for voice/real-time, -70..-72 for data, -75 as an edge of usable data.
 * See RESEARCH.md for sources.
 */
export const DEFAULT_THRESHOLDS: SignalThresholds = {
  excellent: -50,
  good: -60,
  fair: -67,
  poor: -75,
  bad: -85,
};

export const DEFAULT_HEATMAP: HeatmapSettings = {
  maxDistanceM: 8,
  idwPower: 2,
  neighbors: 10,
  cellSizeM: 0.5,
  opacity: 0.66,
  palette: 'standard',
  showPoints: true,
  overlapThresholdDbm: -82,
  secondaryTargetDbm: -67,
  snrTargetDb: 25,
  clipToSurveyArea: true,
  clipBufferM: 2,
};

export const DEFAULT_TESTS: ActiveTestSettings = {
  latencyTarget: 'https://www.google.com/generate_204',
  downloadUrl: 'https://speed.cloudflare.com/__down?bytes={bytes}',
  uploadUrl: 'https://speed.cloudflare.com/__up',
  downloadBytes: 5_000_000,
  uploadBytes: 2_000_000,
  pingCount: 8,
  timeoutMs: 2000,
  dohUrl: 'https://cloudflare-dns.com/dns-query',
  dnsName: 'example.com',
  runThroughput: true,
};

export function defaultSettings(): ProjectSettings {
  return {
    unit: 'ft',
    thresholds: { ...DEFAULT_THRESHOLDS },
    heatmap: { ...DEFAULT_HEATMAP },
    tests: { ...DEFAULT_TESTS },
    organizationName: '',
    preparedBy: '',
  };
}

export type SignalGrade = 'excellent' | 'good' | 'fair' | 'poor' | 'bad' | 'none';

export const GRADE_LABEL: Record<SignalGrade, string> = {
  excellent: 'Excellent',
  good: 'Good',
  fair: 'Fair',
  poor: 'Poor',
  bad: 'Bad',
  none: 'No signal',
};

export function gradeRssi(rssi: number | undefined | null, t: SignalThresholds = DEFAULT_THRESHOLDS): SignalGrade {
  if (rssi == null || !Number.isFinite(rssi)) return 'none';
  if (rssi >= t.excellent) return 'excellent';
  if (rssi >= t.good) return 'good';
  if (rssi >= t.fair) return 'fair';
  if (rssi >= t.poor) return 'poor';
  if (rssi >= t.bad) return 'bad';
  return 'none';
}

/** Validates a threshold set: must be strictly descending and within plausible dBm. */
export function validateThresholds(t: SignalThresholds): string[] {
  const errors: string[] = [];
  const order: (keyof SignalThresholds)[] = ['excellent', 'good', 'fair', 'poor', 'bad'];
  for (const k of order) {
    const v = t[k];
    if (!Number.isFinite(v)) errors.push(`${k} must be a number`);
    else if (v > -10 || v < -110) errors.push(`${k} (${v} dBm) is outside -110..-10 dBm`);
  }
  for (let i = 1; i < order.length; i++) {
    if (!(t[order[i - 1]!] > t[order[i]!])) errors.push(`${order[i - 1]} must be stronger (higher) than ${order[i]}`);
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Palettes

export type RGB = [number, number, number];

export interface ColorStop {
  /** position 0 (best) … 1 (worst) */
  t: number;
  color: RGB;
}

export function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgbToHex([r, g, b]: RGB): string {
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

/** Light green (great) → dark red (bad). */
const STANDARD: string[] = ['#86E07A', '#2FAE4A', '#E2D234', '#F08A2C', '#D4362C', '#6E0E0E'];
/** Colorblind-safe (viridis family, reversed: bright = great, dark = bad). */
const COLORBLIND: string[] = ['#FDE725', '#7AD151', '#22A884', '#2A788E', '#414487', '#440154'];

export function paletteColors(p: PaletteId): string[] {
  return p === 'colorblind' ? COLORBLIND : STANDARD;
}

/**
 * Builds RSSI color stops aligned to the thresholds so the color boundaries in
 * the gradient coincide with the legend.
 */
export function rssiStops(t: SignalThresholds, palette: PaletteId): { value: number; color: RGB }[] {
  const c = paletteColors(palette).map(hexToRgb);
  return [
    { value: t.excellent, color: c[0]! },
    { value: t.good, color: c[1]! },
    { value: t.fair, color: c[2]! },
    { value: t.poor, color: c[3]! },
    { value: (t.poor + t.bad) / 2, color: c[4]! },
    { value: t.bad, color: c[5]! },
  ];
}

/**
 * Color for a value given descending-quality stops (stops[0] is best).
 * `higherIsBetter` describes the metric orientation.
 */
export function colorAt(value: number, stops: { value: number; color: RGB }[], higherIsBetter: boolean): RGB {
  const n = stops.length;
  const better = (a: number, b: number) => (higherIsBetter ? a >= b : a <= b);
  if (better(value, stops[0]!.value)) return stops[0]!.color;
  if (!better(value, stops[n - 1]!.value)) return stops[n - 1]!.color;
  for (let i = 1; i < n; i++) {
    const s0 = stops[i - 1]!;
    const s1 = stops[i]!;
    if (better(value, s1.value)) {
      const span = s0.value - s1.value;
      const f = span === 0 ? 0 : (s0.value - value) / span;
      return [
        s0.color[0] + (s1.color[0] - s0.color[0]) * f,
        s0.color[1] + (s1.color[1] - s0.color[1]) * f,
        s0.color[2] + (s1.color[2] - s0.color[2]) * f,
      ];
    }
  }
  return stops[n - 1]!.color;
}

/** Diverging palette for before/after comparisons (dB change). */
export const DIFF_STOPS: { value: number; color: RGB }[] = [
  { value: 15, color: hexToRgb('#1A7F37') },
  { value: 5, color: hexToRgb('#8FD694') },
  { value: 0, color: hexToRgb('#F2F2F2') },
  { value: -5, color: hexToRgb('#F4A3A3') },
  { value: -15, color: hexToRgb('#A31515') },
];
