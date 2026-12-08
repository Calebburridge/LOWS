import type { GeoAnchor, GeoPoint, Pt } from './model';

const R_EARTH = 6_371_008.8;
const DEG = Math.PI / 180;

export function haversineM(a: GeoPoint, b: GeoPoint): number {
  const dLat = (b.lat - a.lat) * DEG;
  const dLon = (b.lon - a.lon) * DEG;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * Local tangent-plane (east/north meters) around an origin. Equirectangular
 * approximation — error is well under 1 cm over a building (< 1 km).
 */
export function toLocalEN(p: GeoPoint, origin: GeoPoint): { e: number; n: number } {
  const e = (p.lon - origin.lon) * DEG * R_EARTH * Math.cos(origin.lat * DEG);
  const n = (p.lat - origin.lat) * DEG * R_EARTH;
  return { e, n };
}

export function fromLocalEN(e: number, n: number, origin: GeoPoint): GeoPoint {
  return {
    lat: origin.lat + n / R_EARTH / DEG,
    lon: origin.lon + e / (R_EARTH * Math.cos(origin.lat * DEG)) / DEG,
  };
}

/**
 * Georeference: maps local "screen-like" meters (e, -n) to plan pixels.
 *   x = a*u + b*v + c,  y = d*u + f*v + g      (u = east m, v = south m)
 * A similarity (rotation+uniform scale) is fitted for 2 anchors, an affine for 3+.
 */
export interface Georef {
  kind: 'similarity' | 'affine';
  origin: GeoPoint;
  m: [number, number, number, number, number, number]; // a b c d f g
  /** RMS residual of the anchors, meters */
  rmsErrorM: number;
  /** Approximate meters per pixel implied by the anchors */
  metersPerPixel: number;
}

export function fitGeoref(anchors: GeoAnchor[]): Georef {
  if (anchors.length < 2) throw new Error('At least two anchor points are needed to place GPS fixes on the map.');
  const origin = anchors[0]!.geo;
  const src = anchors.map((a) => {
    const { e, n } = toLocalEN(a.geo, origin);
    return { u: e, v: -n };
  });
  const dst = anchors.map((a) => a.px);
  const spread = Math.max(...src.map((s) => Math.hypot(s.u - src[0]!.u, s.v - src[0]!.v)));
  if (spread < 2) throw new Error('Anchor points are too close together — pick points at least a few meters apart.');

  let m: Georef['m'];
  let kind: Georef['kind'];
  if (anchors.length === 2 || !affineWellConditioned(src)) {
    kind = 'similarity';
    m = fitSimilarity(src, dst);
  } else {
    kind = 'affine';
    m = fitAffine(src, dst);
  }
  const sq = src.map((s, i) => {
    const p = applyM(m, s.u, s.v);
    return (p.x - dst[i]!.x) ** 2 + (p.y - dst[i]!.y) ** 2;
  });
  const pxScale = Math.sqrt(Math.abs(m[0] * m[4] - m[1] * m[3])); // px per meter
  const metersPerPixel = pxScale > 0 ? 1 / pxScale : NaN;
  const rmsPx = Math.sqrt(sq.reduce((s, v) => s + v, 0) / sq.length);
  return { kind, origin, m, rmsErrorM: rmsPx * metersPerPixel, metersPerPixel };
}

function applyM(m: Georef['m'], u: number, v: number): Pt {
  return { x: m[0] * u + m[1] * v + m[2], y: m[3] * u + m[4] * v + m[5] };
}

function fitSimilarity(src: { u: number; v: number }[], dst: Pt[]): Georef['m'] {
  const n = src.length;
  const su = src.reduce((s, p) => s + p.u, 0) / n;
  const sv = src.reduce((s, p) => s + p.v, 0) / n;
  const dx = dst.reduce((s, p) => s + p.x, 0) / n;
  const dy = dst.reduce((s, p) => s + p.y, 0) / n;
  // complex least squares: t = A s + B, A = Σ t' conj(s') / Σ |s'|²
  let num_r = 0;
  let num_i = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const a = src[i]!.u - su;
    const b = src[i]!.v - sv;
    const c = dst[i]!.x - dx;
    const d = dst[i]!.y - dy;
    // (c + i d)(a - i b) = (ca + db) + i(da - cb)
    num_r += c * a + d * b;
    num_i += d * a - c * b;
    den += a * a + b * b;
  }
  const ar = num_r / den;
  const ai = num_i / den;
  // x = ar*u - ai*v + tx ; y = ai*u + ar*v + ty
  const tx = dx - (ar * su - ai * sv);
  const ty = dy - (ai * su + ar * sv);
  return [ar, -ai, tx, ai, ar, ty];
}

function affineWellConditioned(src: { u: number; v: number }[]): boolean {
  // area of the triangle hull proxy: largest triangle among the first points
  let best = 0;
  for (let i = 0; i < src.length; i++)
    for (let j = i + 1; j < src.length; j++)
      for (let k = j + 1; k < src.length; k++) {
        const a = src[i]!;
        const b = src[j]!;
        const c = src[k]!;
        best = Math.max(best, Math.abs((b.u - a.u) * (c.v - a.v) - (b.v - a.v) * (c.u - a.u)) / 2);
      }
  return best > 4; // m² – near-collinear anchors fall back to similarity
}

function fitAffine(src: { u: number; v: number }[], dst: Pt[]): Georef['m'] {
  // normal equations for [u v 1] * [a b c]ᵀ = x
  const ata = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const atx = [0, 0, 0];
  const aty = [0, 0, 0];
  for (let i = 0; i < src.length; i++) {
    const r = [src[i]!.u, src[i]!.v, 1];
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) ata[a]![b]! += r[a]! * r[b]!;
      atx[a]! += r[a]! * dst[i]!.x;
      aty[a]! += r[a]! * dst[i]!.y;
    }
  }
  const px = solve3(ata, atx);
  const py = solve3(ata, aty);
  return [px[0], px[1], px[2], py[0], py[1], py[2]];
}

export function solve3(A: number[][], b: number[]): [number, number, number] {
  const m = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < 3; c++) {
    let piv = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[piv]![c]!)) piv = r;
    [m[c], m[piv]] = [m[piv]!, m[c]!];
    const p = m[c]![c]!;
    if (Math.abs(p) < 1e-12) throw new Error('Singular system');
    for (let k = c; k < 4; k++) m[c]![k]! /= p;
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = m[r]![c]!;
      for (let k = c; k < 4; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
  return [m[0]![3]!, m[1]![3]!, m[2]![3]!];
}

export function geoToPx(g: Georef, p: GeoPoint): Pt {
  const { e, n } = toLocalEN(p, g.origin);
  return applyM(g.m, e, -n);
}

export function pxToGeo(g: Georef, p: Pt): GeoPoint {
  const [a, b, c, d, f, gg] = g.m;
  const det = a * f - b * d;
  const x = p.x - c;
  const y = p.y - gg;
  const u = (f * x - b * y) / det;
  const v = (-d * x + a * y) / det;
  return fromLocalEN(u, -v, g.origin);
}

/** Accuracy circle radius in pixels for a GPS fix. */
export function accuracyRadiusPx(accuracyM: number, metersPerPixel: number): number {
  return accuracyM / metersPerPixel;
}

/**
 * Classifies whether a GPS fix is good enough to auto-place a point.
 * Indoors GPS is usually 10–65 m — that's what manual placement is for.
 */
export function gpsUsable(accuracyM: number | null | undefined, maxAccuracyM = 8): boolean {
  return accuracyM != null && Number.isFinite(accuracyM) && accuracyM <= maxAccuracyM;
}

export interface Locatable {
  id: string;
  name: string;
  location?: GeoPoint;
  radiusM?: number;
}

/** Find which site/building a GPS fix is inside (or nearest within its radius + accuracy). */
export function detectNearest<T extends Locatable>(items: T[], fix: GeoPoint, accuracyM = 0): { item: T; distanceM: number } | null {
  let best: { item: T; distanceM: number } | null = null;
  for (const it of items) {
    if (!it.location) continue;
    const d = haversineM(it.location, fix);
    const r = (it.radiusM ?? 250) + accuracyM;
    if (d <= r && (!best || d < best.distanceM)) best = { item: it, distanceM: d };
  }
  return best;
}
