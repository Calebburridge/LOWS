/**
 * Writes the bundled sample project (samples/sample-project.lows) and preview
 * images used in the README (docs/images/*.png).
 *   npm run sample
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReportHtml, buildSampleProject, DEFAULT_REPORT_OPTIONS, computeHeatmap, drawSamplePlan, encodePng, ProjectIndex, renderGrid, type MetricId } from '../src';
import { Raster } from '../src/raster';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const file = buildSampleProject({ deviceId: 'sample-generator', now: Date.UTC(2026, 11, 1, 15, 0, 0) });
mkdirSync(resolve(root, 'samples'), { recursive: true });
writeFileSync(resolve(root, 'samples/sample-project.lows'), JSON.stringify(file));
console.log('wrote samples/sample-project.lows', file.records.length, 'records');

const idx = new ProjectIndex(file.records);
const floor = idx.all('floor').find((f) => f.plan)!;
const site = idx.sites().find((s) => s.name === 'Main Campus')!;
const plan = drawSamplePlan();
// decode is unnecessary: we redraw the plan raster
const base = new Raster(plan.width, plan.height);
void base;
mkdirSync(resolve(root, 'docs/images'), { recursive: true });

function composite(metric: MetricId, name: string) {
  const h = computeHeatmap({ floor, points: idx.floorPoints(floor.id), aps: idx.siteItems('ap', site.id), metric, filter: {}, settings: idx.project!.settings });
  const img = renderGridFull(h);
  const planRgba = drawPlanRgba();
  const out = new Uint8ClampedArray(planRgba.length);
  const op = idx.project!.settings.heatmap.opacity;
  for (let i = 0; i < out.length; i += 4) {
    const a = (img.rgba[i + 3]! / 255) * op;
    for (let c = 0; c < 3; c++) out[i + c] = planRgba[i + c]! * (1 - a) + img.rgba[i + c]! * a;
    out[i + 3] = 255;
  }
  // points
  for (const p of idx.floorPoints(floor.id)) {
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        if (dx * dx + dy * dy > 9) continue;
        const x = Math.round(p.x) + dx;
        const y = Math.round(p.y) + dy;
        if (x < 0 || y < 0 || x >= plan.width || y >= plan.height) continue;
        const o = (y * plan.width + x) * 4;
        const edge = dx * dx + dy * dy > 4;
        out[o] = out[o + 1] = out[o + 2] = edge ? 20 : 255;
      }
  }
  writeFileSync(resolve(root, `docs/images/${name}.png`), encodePng(plan.width, plan.height, out));
  console.log('wrote', name, h.stats);
}

let cachedPlan: Uint8ClampedArray | null = null;
function drawPlanRgba(): Uint8ClampedArray {
  if (!cachedPlan) cachedPlan = drawSamplePlanRaster();
  return cachedPlan;
}

import { drawSamplePlanRaster } from '../src/sample';
composite('rssi', 'sample-heatmap-rssi');
composite('secondary', 'sample-heatmap-secondary');
composite('coChannel', 'sample-heatmap-cochannel');

function renderGridFull(h: ReturnType<typeof computeHeatmap>) {
  const s = idx.project!.settings.heatmap;
  const mpp = floor.scale!.metersPerPixel;
  return renderGrid(h.grid, h.scale, s.maxDistanceM / mpp, plan.width, { hull: convexHull(h.values), bufferPx: (s.clipBufferM ?? 2) / mpp });
}
import { convexHull } from '../src';

// Sample PDF report source (printed to samples/sample-report.pdf by the desktop app's report pipeline).
{
  const idx = new ProjectIndex(file.records);
  const planImages: Record<string, string> = {};
  for (const [id, b] of Object.entries(file.blobs)) planImages[id] = `data:${b.mime};base64,${b.base64}`;
  const html = buildReportHtml(idx, planImages, { ...DEFAULT_REPORT_OPTIONS, includeApLabels: true, generatedAt: Date.UTC(2026, 11, 8, 17) });
  writeFileSync(resolve(root, 'samples/sample-report.html'), html);
  console.log(`samples/sample-report.html (${Math.round(html.length / 1024)} KB)`);
}
