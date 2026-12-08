import { bytesToBase64, encodePng, Raster } from '@lows/core';

/** A 60 × 40 m grid "plan" (20 px/m) for surveying spaces without a drawing. */
export function blankPlan() {
  const W = 1200;
  const H = 800;
  const r = new Raster(W, H, [255, 255, 255]);
  for (let x = 0; x <= W; x += 20) r.line(x, 0, x, H, x % 100 === 0 ? 2 : 1, x % 100 === 0 ? [200, 205, 215] : [235, 238, 243]);
  for (let y = 0; y <= H; y += 20) r.line(0, y, W, y, y % 100 === 0 ? 2 : 1, y % 100 === 0 ? [200, 205, 215] : [235, 238, 243]);
  r.text('GRID 1 SQUARE = 1 M', 12, H - 24, 2, [120, 126, 140]);
  return { base64: bytesToBase64(encodePng(W, H, r.data)), mime: 'image/png', width: W, height: H, name: 'grid.png', metersPerPixel: 0.05 };
}
