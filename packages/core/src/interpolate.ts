import type { PointValue } from './metrics';

export interface GridSpec {
  /** plan size in px */
  planWidth: number;
  planHeight: number;
  /** grid cells */
  cols: number;
  rows: number;
  /** size of one cell in plan px */
  cellPx: number;
}

export interface Grid extends GridSpec {
  /** row-major values; NaN = no data (beyond max distance) */
  values: Float32Array;
  /** distance (plan px) from each cell center to the nearest measurement */
  nearest: Float32Array;
}

export interface InterpolationOptions {
  /** Max distance from a measurement, in plan px, beyond which cells are left empty. */
  maxDistancePx: number;
  power: number;
  neighbors: number;
}

/** Choose a grid for a plan: requested cell size, clamped so the grid stays fast on a phone. */
export function makeGridSpec(planWidth: number, planHeight: number, cellPx: number, maxCells = 240): GridSpec {
  const longest = Math.max(planWidth, planHeight);
  const cell = Math.max(cellPx, longest / maxCells, 1);
  return {
    planWidth,
    planHeight,
    cellPx: cell,
    cols: Math.max(1, Math.ceil(planWidth / cell)),
    rows: Math.max(1, Math.ceil(planHeight / cell)),
  };
}

/**
 * Bounded inverse-distance weighting (modified Shepard / Franke–Little weights):
 *   w = ((R − d) / (R·d))^p   for d < R, 0 otherwise
 * Weights fall smoothly to zero at R so there is no hard seam, and nothing is
 * ever extrapolated beyond R from a real measurement ("never invent coverage").
 * Only the k nearest neighbours inside R are used, which keeps it local and fast.
 */
export function interpolateGrid(points: PointValue[], spec: GridSpec, opt: InterpolationOptions): Grid {
  const n = spec.cols * spec.rows;
  const values = new Float32Array(n).fill(NaN);
  const nearest = new Float32Array(n).fill(Infinity);
  const R = opt.maxDistancePx;
  if (points.length === 0 || !(R > 0)) return { ...spec, values, nearest };

  const merged = mergeDuplicates(points, Math.max(0.5, spec.cellPx * 0.25));
  const hash = new SpatialHash(R);
  merged.forEach((p, i) => hash.insert(p.x, p.y, i));

  const k = Math.max(1, opt.neighbors);
  const cand: { d: number; v: number }[] = [];
  for (let r = 0; r < spec.rows; r++) {
    const cy = (r + 0.5) * spec.cellPx;
    for (let c = 0; c < spec.cols; c++) {
      const cx = (c + 0.5) * spec.cellPx;
      cand.length = 0;
      let dmin = Infinity;
      hash.query(cx, cy, (i) => {
        const p = merged[i]!;
        const d = Math.hypot(p.x - cx, p.y - cy);
        if (d < dmin) dmin = d;
        if (d < R) cand.push({ d, v: p.value });
      });
      const idx = r * spec.cols + c;
      nearest[idx] = dmin;
      if (cand.length === 0) continue;
      if (cand.length > k) cand.sort((a, b) => a.d - b.d).length = k;
      let sw = 0;
      let sv = 0;
      let exact: number | null = null;
      for (const e of cand) {
        if (e.d < 1e-6) {
          exact = e.v;
          break;
        }
        const w = Math.pow((R - e.d) / (R * e.d), opt.power);
        sw += w;
        sv += w * e.v;
      }
      values[idx] = exact != null ? exact : sw > 0 ? sv / sw : NaN;
    }
  }
  return { ...spec, values, nearest };
}

/** Average values that sit on (nearly) the same spot, e.g. repeated scans at one point. */
export function mergeDuplicates(points: PointValue[], tolPx: number): PointValue[] {
  const out: (PointValue & { n: number })[] = [];
  const hash = new SpatialHash(Math.max(tolPx, 1));
  for (const p of points) {
    let hit = -1;
    hash.query(p.x, p.y, (i) => {
      if (hit < 0 && Math.hypot(out[i]!.x - p.x, out[i]!.y - p.y) <= tolPx) hit = i;
    });
    if (hit >= 0) {
      const o = out[hit]!;
      o.value = (o.value * o.n + p.value) / (o.n + 1);
      o.n++;
    } else {
      hash.insert(p.x, p.y, out.length);
      out.push({ ...p, n: 1 });
    }
  }
  return out.map(({ n: _n, ...p }) => p);
}

export class SpatialHash {
  private cells = new Map<string, number[]>();
  constructor(private size: number) {}
  private key(cx: number, cy: number) {
    return `${cx},${cy}`;
  }
  insert(x: number, y: number, id: number) {
    const k = this.key(Math.floor(x / this.size), Math.floor(y / this.size));
    const arr = this.cells.get(k);
    if (arr) arr.push(id);
    else this.cells.set(k, [id]);
  }
  query(x: number, y: number, fn: (id: number) => void) {
    const cx = Math.floor(x / this.size);
    const cy = Math.floor(y / this.size);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const arr = this.cells.get(this.key(cx + dx, cy + dy));
        if (arr) for (const id of arr) fn(id);
      }
  }
}

/** Bilinear sample of a grid at plan coordinates. NaN-aware: falls back to nearest valid corner. */
export function sampleGrid(g: Grid, x: number, y: number): number {
  const gx = x / g.cellPx - 0.5;
  const gy = y / g.cellPx - 0.5;
  const c0 = Math.max(0, Math.min(g.cols - 1, Math.floor(gx)));
  const r0 = Math.max(0, Math.min(g.rows - 1, Math.floor(gy)));
  const c1 = Math.min(g.cols - 1, c0 + 1);
  const r1 = Math.min(g.rows - 1, r0 + 1);
  const fx = Math.max(0, Math.min(1, gx - c0));
  const fy = Math.max(0, Math.min(1, gy - r0));
  const v00 = g.values[r0 * g.cols + c0]!;
  const v10 = g.values[r0 * g.cols + c1]!;
  const v01 = g.values[r1 * g.cols + c0]!;
  const v11 = g.values[r1 * g.cols + c1]!;
  if (Number.isNaN(v00) || Number.isNaN(v10) || Number.isNaN(v01) || Number.isNaN(v11)) {
    // weighted average of the valid corners; NaN only if the nearest corner itself is empty
    const nearestC = fx < 0.5 ? c0 : c1;
    const nearestR = fy < 0.5 ? r0 : r1;
    if (Number.isNaN(g.values[nearestR * g.cols + nearestC]!)) return NaN;
    let sw = 0;
    let sv = 0;
    const acc = (v: number, w: number) => {
      if (!Number.isNaN(v) && w > 0) {
        sw += w;
        sv += v * w;
      }
    };
    acc(v00, (1 - fx) * (1 - fy));
    acc(v10, fx * (1 - fy));
    acc(v01, (1 - fx) * fy);
    acc(v11, fx * fy);
    return sw > 0 ? sv / sw : g.values[nearestR * g.cols + nearestC]!;
  }
  return v00 * (1 - fx) * (1 - fy) + v10 * fx * (1 - fy) + v01 * (1 - fx) * fy + v11 * fx * fy;
}

/** Subtract grid b from a (same spec) — used for before/after comparisons. */
export function diffGrids(a: Grid, b: Grid): Grid {
  if (a.cols !== b.cols || a.rows !== b.rows) throw new Error('Grids must share a spec');
  const values = new Float32Array(a.values.length);
  const nearest = new Float32Array(a.values.length);
  for (let i = 0; i < values.length; i++) {
    values[i] = a.values[i]! - b.values[i]!; // NaN propagates
    nearest[i] = Math.max(a.nearest[i]!, b.nearest[i]!);
  }
  return { ...a, values, nearest };
}

// ---------------------------------------------------------------------------
// Survey-area clipping: cells farther than `bufferPx` outside the convex hull
// of the measurement points are left empty, so color never spills outside the
// area that was actually walked (e.g. past exterior walls).

export function convexHull(pts: { x: number; y: number }[]): { x: number; y: number }[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: { x: number; y: number }[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: { x: number; y: number }[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** Distance from p to polygon (0 if inside). Polygon must be convex & CCW/CW consistently. */
export function distanceToHull(p: { x: number; y: number }, hull: { x: number; y: number }[]): number {
  if (hull.length === 0) return Infinity;
  if (hull.length === 1) return Math.hypot(p.x - hull[0]!.x, p.y - hull[0]!.y);
  let inside = hull.length >= 3;
  let sign = 0;
  let best = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (c !== 0) {
      const s = Math.sign(c);
      if (sign === 0) sign = s;
      else if (s !== sign) inside = false;
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return inside ? 0 : best;
}

export function clipGridToHull(g: Grid, pts: { x: number; y: number }[], bufferPx: number): Grid {
  if (pts.length < 3) return g;
  const hull = convexHull(pts);
  const values = new Float32Array(g.values);
  for (let r = 0; r < g.rows; r++)
    for (let c = 0; c < g.cols; c++) {
      const i = r * g.cols + c;
      if (Number.isNaN(values[i]!)) continue;
      if (distanceToHull({ x: (c + 0.5) * g.cellPx, y: (r + 0.5) * g.cellPx }, hull) > bufferPx) values[i] = NaN;
    }
  return { ...g, values };
}
