import type { ApRecord, Band, FloorRecord, ProjectSettings, WallRecord } from './model';
import { makeGridSpec, type Grid } from './interpolate';
import { metersPerPixelFor, renderGrid } from './heatmap';
import { colorScaleFor, type ColorScale } from './metrics';
import { pngDataUri } from './png';
import { predictRssi, simApsFromInventory } from './sim';

export interface PredictionResult {
  grid: Grid;
  scale: ColorScale;
  imageUri: string | null;
  apCount: number;
  meetsTargetShare?: number;
}

/**
 * AP placement simulator: predicted best-server RSSI over the whole floor from
 * the APs placed on the map (installed + planned) and the walls drawn.
 * Labeled "predicted" everywhere — it is a planning aid, not a measurement.
 */
export function computePrediction(floor: FloorRecord, aps: ApRecord[], walls: WallRecord[], band: Band, settings: ProjectSettings, includePlanned = true): PredictionResult {
  const { mpp } = metersPerPixelFor(floor);
  const w = floor.plan?.width ?? 1000;
  const h = floor.plan?.height ?? 800;
  const spec = makeGridSpec(w, h, Math.max(settings.heatmap.cellSizeM, 0.75) / mpp, 140);
  const sims = simApsFromInventory(aps, floor.id, band, includePlanned ? ['installed', 'planned'] : ['installed']);
  const values = new Float32Array(spec.cols * spec.rows).fill(NaN);
  const nearest = new Float32Array(spec.cols * spec.rows).fill(0);
  let n = 0;
  let meets = 0;
  for (let r = 0; r < spec.rows; r++)
    for (let c = 0; c < spec.cols; c++) {
      const at = { x: (c + 0.5) * spec.cellPx, y: (r + 0.5) * spec.cellPx };
      let best = -Infinity;
      for (const ap of sims) best = Math.max(best, predictRssi(ap, at, mpp, walls, Math.max(0.5, (aps.find((a) => a.id === ap.id)?.mountHeightM ?? 3) - 1)));
      if (Number.isFinite(best)) {
        values[r * spec.cols + c] = best;
        n++;
        if (best >= settings.thresholds.fair) meets++;
      }
    }
  const grid: Grid = { ...spec, values, nearest };
  const scale = colorScaleFor('rssi', settings.thresholds, settings.heatmap.palette);
  const img = sims.length ? renderGrid(grid, scale, Infinity, 420) : null;
  return { grid, scale, imageUri: img ? pngDataUri(img.width, img.height, img.rgba) : null, apCount: sims.length, meetsTargetShare: n ? meets / n : undefined };
}
