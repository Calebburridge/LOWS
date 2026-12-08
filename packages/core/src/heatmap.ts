import type { ApRecord, FloorRecord, PointRecord, ProjectSettings } from './model';
import { colorScaleFor, diffScale, metricDef, pointValues, type ColorScale, type MetricFilter, type MetricId, type PointValue } from './metrics';
import { clipGridToHull, convexHull, distanceToHull, diffGrids, interpolateGrid, makeGridSpec, sampleGrid, type Grid } from './interpolate';
import { colorAt, gradeRssi, type SignalGrade } from './thresholds';
import { pngDataUri } from './png';

/** Used when a floor has no scale yet: assume the plan's long side is ~60 m and warn. */
export const FALLBACK_PLAN_LONG_SIDE_M = 60;

export function metersPerPixelFor(floor: FloorRecord): { mpp: number; assumed: boolean } {
  if (floor.scale && floor.scale.metersPerPixel > 0) return { mpp: floor.scale.metersPerPixel, assumed: false };
  const w = floor.plan?.width ?? 1000;
  const h = floor.plan?.height ?? 1000;
  return { mpp: FALLBACK_PLAN_LONG_SIDE_M / Math.max(w, h), assumed: true };
}

export interface HeatmapInput {
  floor: FloorRecord;
  points: PointRecord[];
  aps: ApRecord[];
  metric: MetricId;
  filter: MetricFilter;
  settings: ProjectSettings;
  /** Max image dimension of the rendered overlay. */
  maxImagePx?: number;
}

export interface HeatmapResult {
  metric: MetricId;
  grid: Grid;
  scale: ColorScale;
  values: PointValue[];
  /** data:image/png;base64 overlay sized to cover the full plan */
  imageUri: string | null;
  imageWidth: number;
  imageHeight: number;
  stats: HeatmapStats;
  warnings: string[];
}

export interface HeatmapStats {
  /** cells with data */
  coveredCells: number;
  /** area with data, m² */
  surveyedAreaM2: number;
  /** For RSSI-like metrics: share of surveyed area per grade */
  gradeShare?: Record<SignalGrade, number>;
  /** share of surveyed area meeting the design target (-67 dBm for RSSI) */
  meetsTargetShare?: number;
  min?: number;
  max?: number;
  mean?: number;
  pointCount: number;
}

export function computeHeatmap(input: HeatmapInput): HeatmapResult {
  const { floor, points, aps, metric, filter, settings } = input;
  const warnings: string[] = [];
  const plan = floor.plan ?? { width: 1000, height: 800, blobId: '', mime: '' };
  const { mpp, assumed } = metersPerPixelFor(floor);
  if (assumed) warnings.push('Floor scale is not set — distances and the coverage boundary are estimates. Set the scale for accurate heatmaps.');
  const def = metricDef(metric);
  const values = pointValues(points, metric, aps, filter, settings.heatmap.overlapThresholdDbm);
  if (values.length === 0) warnings.push(`No points on this floor have ${def.short.toLowerCase()} data${def.kind === 'rf-dbm' ? ' (RSSI needs the Windows scanner, a paired laptop, or manual entry)' : ''}.`);
  else if (values.length < 3) warnings.push(`Only ${values.length} point(s) with data — color is shown just around them. Add more points for a meaningful map.`);

  const spec = makeGridSpec(plan.width, plan.height, settings.heatmap.cellSizeM / mpp);
  let grid = interpolateGrid(values, spec, {
    maxDistancePx: settings.heatmap.maxDistanceM / mpp,
    power: settings.heatmap.idwPower,
    neighbors: settings.heatmap.neighbors,
  });
  if (settings.heatmap.clipToSurveyArea !== false) grid = clipGridToHull(grid, values, (settings.heatmap.clipBufferM ?? 2) / mpp);
  const scale = colorScaleFor(metric, settings.thresholds, settings.heatmap.palette, settings.heatmap.snrTargetDb);
  const clip = settings.heatmap.clipToSurveyArea !== false && values.length >= 3 ? { hull: convexHull(values), bufferPx: (settings.heatmap.clipBufferM ?? 2) / mpp } : undefined;
  const img = values.length ? renderGrid(grid, scale, settings.heatmap.maxDistanceM / mpp, input.maxImagePx ?? 480, clip) : null;
  const stats = gridStats(grid, mpp, metric, settings, values.length);
  return {
    metric,
    grid,
    scale,
    values,
    imageUri: img ? pngDataUri(img.width, img.height, img.rgba) : null,
    imageWidth: img?.width ?? 0,
    imageHeight: img?.height ?? 0,
    stats,
    warnings,
  };
}

/** Before/after comparison: `after − before` in dB on the same grid. */
export function computeComparison(
  base: Omit<HeatmapInput, 'points'>,
  before: PointRecord[],
  after: PointRecord[],
): { grid: Grid; scale: ColorScale; imageUri: string | null; meanDelta?: number; improvedShare?: number; degradedShare?: number } {
  const { floor, settings } = base;
  const { mpp } = metersPerPixelFor(floor);
  const plan = floor.plan ?? { width: 1000, height: 800 };
  const spec = makeGridSpec(plan.width, plan.height, settings.heatmap.cellSizeM / mpp);
  const opts = { maxDistancePx: settings.heatmap.maxDistanceM / mpp, power: settings.heatmap.idwPower, neighbors: settings.heatmap.neighbors };
  const ov = settings.heatmap.overlapThresholdDbm;
  const gb = interpolateGrid(pointValues(before, base.metric, base.aps, base.filter, ov), spec, opts);
  const ga = interpolateGrid(pointValues(after, base.metric, base.aps, base.filter, ov), spec, opts);
  const grid = diffGrids(ga, gb);
  const scale = diffScale();
  let n = 0;
  let sum = 0;
  let up = 0;
  let down = 0;
  for (const v of grid.values) {
    if (Number.isNaN(v)) continue;
    n++;
    sum += v;
    if (v >= 3) up++;
    if (v <= -3) down++;
  }
  const img = n ? renderGrid(grid, scale, Infinity, 480) : null;
  return {
    grid,
    scale,
    imageUri: img ? pngDataUri(img.width, img.height, img.rgba) : null,
    meanDelta: n ? sum / n : undefined,
    improvedShare: n ? up / n : undefined,
    degradedShare: n ? down / n : undefined,
  };
}

/**
 * Render a grid to RGBA. The output covers the whole plan (same aspect), so it
 * can be stretched over the floor-plan image. Values on the bad side of the
 * cutoff and cells without data are fully transparent. Alpha fades over the
 * last 20 % of the max distance so the coverage boundary reads as "uncertain".
 */
export function renderGrid(
  g: Grid,
  scale: ColorScale,
  maxDistPx: number,
  maxImagePx: number,
  clip?: { hull: { x: number; y: number }[]; bufferPx: number },
): { width: number; height: number; rgba: Uint8ClampedArray } {
  const aspect = g.planWidth / g.planHeight;
  const width = Math.max(1, Math.round(aspect >= 1 ? maxImagePx : maxImagePx * aspect));
  const height = Math.max(1, Math.round(aspect >= 1 ? maxImagePx / aspect : maxImagePx));
  const rgba = new Uint8ClampedArray(width * height * 4);
  const sx = g.planWidth / width;
  const sy = g.planHeight / height;
  const fadeStart = maxDistPx * 0.8;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = (x + 0.5) * sx;
      const py = (y + 0.5) * sy;
      const v = sampleGrid(g, px, py);
      if (Number.isNaN(v)) continue;
      let clipAlpha = 1;
      if (clip) {
        const d = distanceToHull({ x: px, y: py }, clip.hull);
        if (d > clip.bufferPx) continue;
        if (d > clip.bufferPx * 0.5) clipAlpha = 1 - (d - clip.bufferPx * 0.5) / (clip.bufferPx * 0.5);
      }
      if (scale.cutoff != null && (scale.higherIsBetter ? v < scale.cutoff : v > scale.cutoff)) continue;
      const col = colorAt(v, scale.stops, scale.higherIsBetter);
      let a = 255;
      if (Number.isFinite(maxDistPx)) {
        const d = sampleNearest(g, px, py);
        if (d >= maxDistPx) continue;
        if (d > fadeStart) a = Math.max(0, Math.round(255 * (1 - (d - fadeStart) / (maxDistPx - fadeStart))));
      }
      a = Math.round(a * clipAlpha);
      const o = (y * width + x) * 4;
      rgba[o] = col[0];
      rgba[o + 1] = col[1];
      rgba[o + 2] = col[2];
      rgba[o + 3] = a;
    }
  }
  return { width, height, rgba };
}

function gridStats(g: Grid, mpp: number, metric: MetricId, settings: ProjectSettings, pointCount: number): HeatmapStats {
  let n = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  const grades: Record<SignalGrade, number> = { excellent: 0, good: 0, fair: 0, poor: 0, bad: 0, none: 0 };
  let meets = 0;
  const rssiLike = metric === 'rssi' || metric === 'secondary' || metric === 'apCoverage';
  for (const v of g.values) {
    if (Number.isNaN(v)) continue;
    n++;
    sum += v;
    min = Math.min(min, v);
    max = Math.max(max, v);
    if (rssiLike) {
      grades[gradeRssi(v, settings.thresholds)]++;
      if (v >= settings.thresholds.fair) meets++;
    }
  }
  const cellArea = (g.cellPx * mpp) ** 2;
  const stats: HeatmapStats = { coveredCells: n, surveyedAreaM2: n * cellArea, pointCount };
  if (n) {
    stats.min = min;
    stats.max = max;
    stats.mean = sum / n;
    if (rssiLike) {
      stats.gradeShare = Object.fromEntries(Object.entries(grades).map(([k, c]) => [k, c / n])) as Record<SignalGrade, number>;
      stats.meetsTargetShare = meets / n;
    }
  }
  return stats;
}

/** Bilinear sample of the nearest-measurement distance field (always finite inside the plan). */
function sampleNearest(g: Grid, x: number, y: number): number {
  const gx = Math.max(0, Math.min(g.cols - 1, x / g.cellPx - 0.5));
  const gy = Math.max(0, Math.min(g.rows - 1, y / g.cellPx - 0.5));
  const c0 = Math.floor(gx);
  const r0 = Math.floor(gy);
  const c1 = Math.min(g.cols - 1, c0 + 1);
  const r1 = Math.min(g.rows - 1, r0 + 1);
  const fx = gx - c0;
  const fy = gy - r0;
  const n = g.nearest;
  return n[r0 * g.cols + c0]! * (1 - fx) * (1 - fy) + n[r0 * g.cols + c1]! * fx * (1 - fy) + n[r1 * g.cols + c0]! * (1 - fx) * fy + n[r1 * g.cols + c1]! * fx * fy;
}
