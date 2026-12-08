import type { Pt, ScaleCalibration, Unit } from './model';

export const FT_PER_M = 3.280839895;

export function toMeters(value: number, unit: Unit): number {
  return unit === 'm' ? value : value / FT_PER_M;
}

export function fromMeters(m: number, unit: Unit): number {
  return unit === 'm' ? m : m * FT_PER_M;
}

export function formatDistance(m: number, unit: Unit, digits = 1): string {
  const v = fromMeters(m, unit);
  return `${v.toFixed(digits)} ${unit}`;
}

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Creates a scale calibration from a line drawn on the plan and the real
 * distance the user entered. Throws for degenerate input.
 */
export function calibrateScale(a: Pt, b: Pt, distance: number, unit: Unit, now = Date.now()): ScaleCalibration {
  const px = dist(a, b);
  if (!(px >= 5)) throw new Error('Draw a longer reference line (at least a few pixels).');
  if (!(distance > 0) || !Number.isFinite(distance)) throw new Error('Enter a real distance greater than zero.');
  const meters = toMeters(distance, unit);
  return { a, b, distance, unit, metersPerPixel: meters / px, calibratedAt: now };
}

/** Plausibility check for a calibration against the plan size. Returns a warning string or null. */
export function scaleSanity(cal: ScaleCalibration, planWidthPx: number, planHeightPx: number): string | null {
  const w = planWidthPx * cal.metersPerPixel;
  const h = planHeightPx * cal.metersPerPixel;
  const longest = Math.max(w, h);
  if (longest < 3) return `The plan would be only ${longest.toFixed(1)} m across — check the distance and unit.`;
  if (longest > 2000) return `The plan would be ${Math.round(longest)} m across — check the distance and unit.`;
  return null;
}

export function pxToMeters(px: number, metersPerPixel: number): number {
  return px * metersPerPixel;
}

export function metersToPx(m: number, metersPerPixel: number): number {
  return m / metersPerPixel;
}

// ---------------------------------------------------------------------------
// View transform (pan/zoom). Content is drawn with transform-origin top-left:
//   screen = translate + scale * image

export interface ViewTransform {
  tx: number;
  ty: number;
  scale: number;
}

export function screenToImage(p: Pt, v: ViewTransform): Pt {
  return { x: (p.x - v.tx) / v.scale, y: (p.y - v.ty) / v.scale };
}

export function imageToScreen(p: Pt, v: ViewTransform): Pt {
  return { x: p.x * v.scale + v.tx, y: p.y * v.scale + v.ty };
}

/** Transform that fits an image of w×h into a viewport of vw×vh with padding. */
export function fitTransform(w: number, h: number, vw: number, vh: number, pad = 16): ViewTransform {
  if (w <= 0 || h <= 0 || vw <= 0 || vh <= 0) return { tx: 0, ty: 0, scale: 1 };
  const scale = Math.min((vw - pad * 2) / w, (vh - pad * 2) / h);
  const s = Math.max(scale, 0.0001);
  return { scale: s, tx: (vw - w * s) / 2, ty: (vh - h * s) / 2 };
}

/** Zoom by factor around a focal screen point, keeping that point fixed. */
export function zoomAt(v: ViewTransform, focal: Pt, factor: number, minScale: number, maxScale: number): ViewTransform {
  const scale = clamp(v.scale * factor, minScale, maxScale);
  const f = scale / v.scale;
  return { scale, tx: focal.x - (focal.x - v.tx) * f, ty: focal.y - (focal.y - v.ty) * f };
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

// ---------------------------------------------------------------------------
// Plan edits: remap existing points when a plan is rotated / cropped / resized

export type Rotation = 90 | 180 | 270;

/** Maps a point on an image of size w×h to the image rotated clockwise by `deg`. */
export function rotatePoint(p: Pt, w: number, h: number, deg: Rotation): Pt {
  switch (deg) {
    case 90:
      return { x: h - p.y, y: p.x };
    case 180:
      return { x: w - p.x, y: h - p.y };
    case 270:
      return { x: p.y, y: w - p.x };
  }
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function cropPoint(p: Pt, crop: CropRect): Pt | null {
  const q = { x: p.x - crop.x, y: p.y - crop.y };
  if (q.x < 0 || q.y < 0 || q.x > crop.width || q.y > crop.height) return null;
  return q;
}

export function scalePoint(p: Pt, factor: number): Pt {
  return { x: p.x * factor, y: p.y * factor };
}

/** Largest dimension we keep floor-plan images at (memory safety on iPhone). */
export const MAX_PLAN_PX = 4096;

export function planDownscale(w: number, h: number, maxPx = MAX_PLAN_PX): number {
  const longest = Math.max(w, h);
  return longest > maxPx ? maxPx / longest : 1;
}

/** Point-to-segment distance */
export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Do segments p1p2 and p3p4 properly intersect? */
export function segmentsIntersect(p1: Pt, p2: Pt, p3: Pt, p4: Pt): boolean {
  const d = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = d(p3, p4, p1);
  const d2 = d(p3, p4, p2);
  const d3 = d(p1, p2, p3);
  const d4 = d(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
