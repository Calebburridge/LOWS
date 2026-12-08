/**
 * Renders the LOWS logo (see src/brand.ts) to PNG app icons with the pure-TS
 * PNG encoder, so no image tooling is needed. Shapes are drawn as signed
 * distance fields with 4×4 supersampling.
 *
 *   npm run icons -w @lows/core
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND } from '../src/brand';
import { encodePng } from '../src/png';

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

interface Shape {
  /** signed distance (negative inside) in logo units (0..64) */
  sd(x: number, y: number): number;
  color: RGB;
  alpha: number;
}

const circle = (cx: number, cy: number, r: number, color: string): Shape => ({ sd: (x, y) => Math.hypot(x - cx, y - cy) - r, color: hex(color), alpha: 1 });

/** Stroked arc (round caps) through two chord endpoints, bulging upward. */
function arc(x0: number, y0: number, x1: number, r: number, w: number, color: string): Shape {
  const cx = (x0 + x1) / 2;
  const half = (x1 - x0) / 2;
  const cy = y0 + Math.sqrt(r * r - half * half);
  return {
    color: hex(color),
    alpha: 1,
    sd: (x, y) => {
      let d: number;
      const len = Math.hypot(x - cx, y - cy);
      // within the arc's angular span? (compare the unit vector's y with the endpoints')
      if (len > 0 && (y - cy) / len <= (y0 - cy) / r) d = Math.abs(len - r);
      else d = Math.min(Math.hypot(x - x0, y - y0), Math.hypot(x - x1, y - y0));
      return d - w / 2;
    },
  };
}

/** Stroked ellipse rotated by `deg` (approximate SDF, fine for icons). */
function ellipseRing(cx: number, cy: number, rx: number, ry: number, deg: number, w: number, color: string, alpha: number): Shape {
  const a = (-deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return {
    color: hex(color),
    alpha,
    sd: (x, y) => {
      const dx = x - cx;
      const dy = y - cy;
      const px = dx * c - dy * s;
      const py = dx * s + dy * c;
      const k0 = Math.hypot(px / rx, py / ry);
      const k1 = Math.hypot(px / (rx * rx), py / (ry * ry));
      const d = k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry);
      return Math.abs(d) - w / 2;
    },
  };
}

function roundRect(r: number, color: string): Shape {
  return {
    color: hex(color),
    alpha: 1,
    sd: (x, y) => {
      const qx = Math.abs(x - 32) - (32 - r);
      const qy = Math.abs(y - 32) - (32 - r);
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    },
  };
}

function mark(fg: { green: string; cyan: string }): Shape[] {
  return [
    ellipseRing(32, 34, 25, 10, -18, 2.6, fg.cyan, 0.9),
    arc(20.5, 30.5, 43.5, 16, 3.2, fg.green),
    arc(24.8, 35, 39.2, 10, 3.2, fg.green),
    circle(32, 40.5, 3.4, fg.green),
    circle(53.5, 26, 3, fg.cyan),
  ];
}

interface IconOpts {
  size: number;
  /** solid background (no transparency) */
  bg?: string;
  /** rounded-rect background like the in-app logo */
  roundedBg?: boolean;
  /** logo scale relative to canvas (1 = mark fills the 64-unit box) */
  scale?: number;
  mono?: boolean;
}

function render(o: IconOpts): Uint8Array {
  const { size } = o;
  const scale = o.scale ?? 1;
  const colors = o.mono ? { green: '#FFFFFF', cyan: '#FFFFFF' } : { green: BRAND.green, cyan: BRAND.cyan };
  const shapes = [...(o.roundedBg ? [roundRect(14, BRAND.navy)] : []), ...mark(colors)];
  const bg = o.bg ? hex(o.bg) : null;
  const out = new Uint8Array(size * size * 4);
  const SS = 4;
  const unit = 64 / size / scale; // logo units per pixel
  const off = 32 - 32 / scale; // center the scaled mark
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = off + (px + (sx + 0.5) / SS) * unit;
          const y = off + (py + (sy + 0.5) / SS) * unit;
          let cr = bg ? bg[0] : 0;
          let cg = bg ? bg[1] : 0;
          let cb = bg ? bg[2] : 0;
          let ca = bg ? 1 : 0;
          for (const s of shapes) {
            if (s.sd(x, y) > 0) continue;
            const sa = s.alpha;
            const na = sa + ca * (1 - sa);
            cr = (s.color[0] * sa + cr * ca * (1 - sa)) / na;
            cg = (s.color[1] * sa + cg * ca * (1 - sa)) / na;
            cb = (s.color[2] * sa + cb * ca * (1 - sa)) / na;
            ca = na;
          }
          r += cr * ca;
          g += cg * ca;
          b += cb * ca;
          a += ca;
        }
      }
      const i = (py * size + px) * 4;
      const n = SS * SS;
      out[i + 3] = Math.round((a / n) * 255);
      if (a > 0) {
        out[i] = Math.round(r / a);
        out[i + 1] = Math.round(g / a);
        out[i + 2] = Math.round(b / a);
      }
    }
  }
  return encodePng(size, size, out);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const write = (rel: string, png: Uint8Array) => {
  const p = resolve(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, png);
  console.log(`wrote ${rel} (${png.length} bytes)`);
};

write('apps/mobile/assets/icon.png', render({ size: 1024, bg: BRAND.navy, scale: 0.98 }));
write('apps/mobile/assets/splash-icon.png', render({ size: 512, scale: 1.1 }));
write('apps/mobile/assets/favicon.png', render({ size: 48, roundedBg: true }));
write('apps/mobile/assets/android-icon-foreground.png', render({ size: 512, scale: 0.85 }));
write('apps/mobile/assets/android-icon-background.png', render({ size: 512, bg: BRAND.navy, scale: 0.0001 }));
write('apps/mobile/assets/android-icon-monochrome.png', render({ size: 512, scale: 0.85, mono: true }));
write('apps/desktop/build/icon.png', render({ size: 512, roundedBg: true }));
write('docs/images/logo.png', render({ size: 256, roundedBg: true }));
