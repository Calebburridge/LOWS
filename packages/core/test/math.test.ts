import { describe, expect, it } from 'vitest';
import { inflateRawSync, inflateSync } from 'node:zlib';
import {
  calibrateScale,
  scaleSanity,
  toMeters,
  fromMeters,
  screenToImage,
  imageToScreen,
  zoomAt,
  fitTransform,
  rotatePoint,
  cropPoint,
  planDownscale,
  segmentsIntersect,
  fitGeoref,
  geoToPx,
  pxToGeo,
  haversineM,
  toLocalEN,
  detectNearest,
  gpsUsable,
  accuracyRadiusPx,
  interpolateGrid,
  makeGridSpec,
  mergeDuplicates,
  sampleGrid,
  gradeRssi,
  validateThresholds,
  DEFAULT_THRESHOLDS,
  colorAt,
  rssiStops,
  encodePng,
  bytesToBase64,
  base64ToBytes,
  crc32,
  deflateFixed,
  imageSize,
  placeAlongPath,
  predictRssi,
  fspl1m,
} from '../src';

describe('scale calibration', () => {
  it('computes meters per pixel from a line in feet', () => {
    const cal = calibrateScale({ x: 0, y: 0 }, { x: 300, y: 400 }, 50, 'ft');
    expect(cal.metersPerPixel).toBeCloseTo(15.24 / 500, 6);
  });
  it('rejects degenerate lines and distances', () => {
    expect(() => calibrateScale({ x: 0, y: 0 }, { x: 1, y: 1 }, 10, 'm')).toThrow();
    expect(() => calibrateScale({ x: 0, y: 0 }, { x: 100, y: 0 }, 0, 'm')).toThrow();
    expect(() => calibrateScale({ x: 0, y: 0 }, { x: 100, y: 0 }, NaN, 'm')).toThrow();
  });
  it('flags implausible scales (wrong unit) and accepts a corrected one', () => {
    const wrong = calibrateScale({ x: 0, y: 0 }, { x: 1000, y: 0 }, 1, 'm'); // plan 1 m wide
    expect(scaleSanity(wrong, 1000, 600)).toMatch(/check/);
    const right = calibrateScale({ x: 0, y: 0 }, { x: 1000, y: 0 }, 50, 'm');
    expect(scaleSanity(right, 1000, 600)).toBeNull();
  });
  it('converts units round-trip', () => {
    expect(toMeters(fromMeters(12.3, 'ft'), 'ft')).toBeCloseTo(12.3, 9);
    expect(fromMeters(1, 'ft')).toBeCloseTo(3.28084, 4);
  });
});

describe('view transforms', () => {
  it('screen<->image round trip', () => {
    const v = { tx: 37, ty: -12, scale: 2.5 };
    const p = { x: 123.4, y: 56.7 };
    const q = screenToImage(imageToScreen(p, v), v);
    expect(q.x).toBeCloseTo(p.x, 9);
    expect(q.y).toBeCloseTo(p.y, 9);
  });
  it('zoom keeps the focal point fixed and clamps', () => {
    const v = { tx: 10, ty: 20, scale: 1 };
    const f = { x: 200, y: 150 };
    const before = screenToImage(f, v);
    const z = zoomAt(v, f, 3, 0.1, 10);
    const after = screenToImage(f, z);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
    expect(zoomAt(v, f, 1000, 0.1, 10).scale).toBe(10);
  });
  it('fits an image into the viewport', () => {
    const v = fitTransform(2000, 1000, 1000, 800, 0);
    expect(v.scale).toBeCloseTo(0.5);
    expect(v.ty).toBeCloseTo(150);
  });
  it('remaps points on rotate and crop', () => {
    const w = 100;
    const h = 50;
    const p = { x: 10, y: 5 };
    expect(rotatePoint(p, w, h, 90)).toEqual({ x: 45, y: 10 });
    expect(rotatePoint(rotatePoint(p, w, h, 90), h, w, 270)).toEqual(p);
    expect(rotatePoint(p, w, h, 180)).toEqual({ x: 90, y: 45 });
    expect(cropPoint(p, { x: 5, y: 0, width: 20, height: 20 })).toEqual({ x: 5, y: 5 });
    expect(cropPoint(p, { x: 50, y: 0, width: 20, height: 20 })).toBeNull();
  });
  it('downscales huge plans only', () => {
    expect(planDownscale(20000, 10000)).toBeCloseTo(4096 / 20000);
    expect(planDownscale(1200, 800)).toBe(1);
  });
  it('segment intersection', () => {
    expect(segmentsIntersect({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(true);
    expect(segmentsIntersect({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 5, y: 5 }, { x: 6, y: 0 })).toBe(false);
  });
});

describe('GPS georeferencing', () => {
  const origin = { lat: 39.7392, lon: -104.9903 };
  // plan: 10 px per meter, north-up, origin at (100, 900)
  const toPx = (e: number, n: number) => ({ x: 100 + e * 10, y: 900 - n * 10 });
  const geoAt = (e: number, n: number) => ({ lat: origin.lat + n / 111_195, lon: origin.lon + e / (111_195 * Math.cos((origin.lat * Math.PI) / 180)) });

  it('fits a similarity from two anchors and projects fixes', () => {
    const g = fitGeoref([
      { px: toPx(0, 0), geo: geoAt(0, 0) },
      { px: toPx(50, 30), geo: geoAt(50, 30) },
    ]);
    expect(g.kind).toBe('similarity');
    expect(g.metersPerPixel).toBeCloseTo(0.1, 3);
    const p = geoToPx(g, geoAt(20, 10));
    expect(p.x).toBeCloseTo(300, 0);
    expect(p.y).toBeCloseTo(800, 0);
    const back = pxToGeo(g, p);
    expect(haversineM(back, geoAt(20, 10))).toBeLessThan(0.05);
  });
  it('handles a rotated plan with three anchors (affine) and reports residuals', () => {
    const rot = (e: number, n: number) => {
      const a = (30 * Math.PI) / 180;
      const u = e * Math.cos(a) - n * Math.sin(a);
      const v = e * Math.sin(a) + n * Math.cos(a);
      return { x: 500 + u * 8, y: 500 - v * 8 };
    };
    const g = fitGeoref([
      { px: rot(0, 0), geo: geoAt(0, 0) },
      { px: rot(40, 0), geo: geoAt(40, 0) },
      { px: rot(0, 25), geo: geoAt(0, 25) },
    ]);
    expect(g.kind).toBe('affine');
    expect(g.rmsErrorM).toBeLessThan(0.01);
    const p = geoToPx(g, geoAt(10, 10));
    const want = rot(10, 10);
    expect(p.x).toBeCloseTo(want.x, 0);
    expect(p.y).toBeCloseTo(want.y, 0);
  });
  it('rejects too few / too close anchors', () => {
    expect(() => fitGeoref([{ px: { x: 0, y: 0 }, geo: origin }])).toThrow();
    expect(() => fitGeoref([{ px: { x: 0, y: 0 }, geo: origin }, { px: { x: 10, y: 0 }, geo: geoAt(0.5, 0) }])).toThrow();
  });
  it('local EN and haversine agree', () => {
    const p = geoAt(300, 400);
    const en = toLocalEN(p, origin);
    expect(Math.hypot(en.e, en.n)).toBeCloseTo(haversineM(origin, p), 0);
  });
  it('detects nearest site and gates GPS accuracy', () => {
    const sites = [
      { id: 'a', name: 'A', location: origin, radiusM: 200 },
      { id: 'b', name: 'B', location: geoAt(5000, 0), radiusM: 200 },
    ];
    expect(detectNearest(sites, geoAt(50, 50))?.item.id).toBe('a');
    expect(detectNearest(sites, geoAt(2500, 0))).toBeNull();
    expect(gpsUsable(5)).toBe(true);
    expect(gpsUsable(35)).toBe(false);
    expect(gpsUsable(null)).toBe(false);
    expect(accuracyRadiusPx(10, 0.1)).toBe(100);
  });
});

describe('interpolation', () => {
  const spec = makeGridSpec(1000, 1000, 10);
  it('reproduces values at measurement points and stays within bounds', () => {
    const pts = [
      { x: 205, y: 205, value: -50, pointId: 'a' },
      { x: 405, y: 205, value: -70, pointId: 'b' },
    ];
    const g = interpolateGrid(pts, spec, { maxDistancePx: 300, power: 2, neighbors: 8 });
    expect(sampleGrid(g, 205, 205)).toBeCloseTo(-50, 0);
    const mid = sampleGrid(g, 305, 205);
    expect(mid).toBeLessThan(-50);
    expect(mid).toBeGreaterThan(-70);
    for (const v of g.values) if (!Number.isNaN(v)) expect(v <= -50 + 1e-6 && v >= -70 - 1e-6).toBe(true);
  });
  it('never colors beyond the max distance (no invented coverage)', () => {
    const g = interpolateGrid([{ x: 100, y: 100, value: -40, pointId: 'a' }], spec, { maxDistancePx: 50, power: 2, neighbors: 8 });
    const far = g.values[Math.floor(500 / g.cellPx) * g.cols + Math.floor(500 / g.cellPx)];
    expect(Number.isNaN(far!)).toBe(true);
    let colored = 0;
    for (let i = 0; i < g.values.length; i++) if (!Number.isNaN(g.values[i]!)) {
      colored++;
      expect(g.nearest[i]!).toBeLessThan(50);
    }
    expect(colored).toBeGreaterThan(0);
  });
  it('handles 0 and 1 points', () => {
    const g0 = interpolateGrid([], spec, { maxDistancePx: 100, power: 2, neighbors: 8 });
    expect([...g0.values].every(Number.isNaN)).toBe(true);
    const g1 = interpolateGrid([{ x: 500, y: 500, value: -60, pointId: 'a' }], spec, { maxDistancePx: 100, power: 2, neighbors: 8 });
    expect(sampleGrid(g1, 520, 500)).toBeCloseTo(-60, 5);
  });
  it('averages duplicate points', () => {
    const m = mergeDuplicates([
      { x: 10, y: 10, value: -60, pointId: 'a' },
      { x: 10.2, y: 10, value: -70, pointId: 'b' },
      { x: 300, y: 10, value: -40, pointId: 'c' },
    ], 1);
    expect(m).toHaveLength(2);
    expect(m[0]!.value).toBeCloseTo(-65);
  });
  it('caps grid size for huge plans', () => {
    const s = makeGridSpec(20000, 12000, 1);
    expect(Math.max(s.cols, s.rows)).toBeLessThanOrEqual(241);
  });
});

describe('thresholds & colors', () => {
  it('grades the default scale', () => {
    expect(gradeRssi(-45)).toBe('excellent');
    expect(gradeRssi(-50)).toBe('excellent');
    expect(gradeRssi(-51)).toBe('good');
    expect(gradeRssi(-60)).toBe('good');
    expect(gradeRssi(-61)).toBe('fair');
    expect(gradeRssi(-67)).toBe('fair');
    expect(gradeRssi(-68)).toBe('poor');
    expect(gradeRssi(-75)).toBe('poor');
    expect(gradeRssi(-76)).toBe('bad');
    expect(gradeRssi(-85)).toBe('bad');
    expect(gradeRssi(-86)).toBe('none');
    expect(gradeRssi(undefined)).toBe('none');
  });
  it('validates threshold ordering', () => {
    expect(validateThresholds(DEFAULT_THRESHOLDS)).toEqual([]);
    expect(validateThresholds({ ...DEFAULT_THRESHOLDS, good: -45 }).length).toBeGreaterThan(0);
    expect(validateThresholds({ ...DEFAULT_THRESHOLDS, bad: -200 }).length).toBeGreaterThan(0);
  });
  it('produces a light-green to dark-red gradient', () => {
    const stops = rssiStops(DEFAULT_THRESHOLDS, 'standard');
    const best = colorAt(-40, stops, true);
    const worst = colorAt(-90, stops, true);
    expect(best[1]).toBeGreaterThan(best[0]); // green dominant
    expect(worst[0]).toBeGreaterThan(worst[1]); // red dominant
    expect(worst[0]).toBeLessThan(160); // dark
    const mid = colorAt(-63.5, stops, true);
    const a = colorAt(-60, stops, true);
    const b = colorAt(-67, stops, true);
    for (let i = 0; i < 3; i++) expect(mid[i]).toBeCloseTo((a[i] + b[i]) / 2, 0);
  });
});

describe('PNG encoder', () => {
  it('produces a valid zlib stream and PNG header', () => {
    const w = 37;
    const h = 11;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = (i * 7) & 255;
      rgba[i * 4 + 1] = i < 200 ? 0 : 255;
      rgba[i * 4 + 2] = 33;
      rgba[i * 4 + 3] = 255;
    }
    const png = encodePng(w, h, rgba);
    expect(imageSize(png)).toEqual({ width: w, height: h, mime: 'image/png' });
    // extract IDAT and inflate with Node's zlib to prove the deflate stream is valid
    let o = 8;
    let idat: Uint8Array | null = null;
    while (o < png.length) {
      const len = (png[o]! << 24) | (png[o + 1]! << 16) | (png[o + 2]! << 8) | png[o + 3]!;
      const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
      const crc = ((png[o + 8 + len]! << 24) | (png[o + 9 + len]! << 16) | (png[o + 10 + len]! << 8) | png[o + 11 + len]!) >>> 0;
      expect(crc).toBe(crc32(png, o + 4, o + 8 + len));
      if (type === 'IDAT') idat = png.subarray(o + 8, o + 8 + len);
      o += 12 + len;
    }
    const raw = inflateSync(Buffer.from(idat!));
    expect(raw.length).toBe((w * 4 + 1) * h);
    expect(raw[1]).toBe(rgba[0]);
    expect(raw[(w * 4 + 1) * 5 + 1 + 8]).toBe(rgba[(5 * w + 2) * 4]);
  });
  it('deflate round-trips runs and random data', () => {
    const data = new Uint8Array(70000);
    for (let i = 0; i < data.length; i++) data[i] = i < 30000 ? 0 : i % 4 === 0 ? 200 : (i * 2654435761) >>> 24;
    const out = inflateRawSync(Buffer.from(deflateFixed(data)));
    expect(Buffer.compare(out, Buffer.from(data))).toBe(0);
  });
  it('base64 round trip', () => {
    const b = new Uint8Array([0, 1, 2, 250, 251, 252, 253]);
    for (let n = 0; n <= b.length; n++) {
      const s = b.subarray(0, n);
      expect(bytesToBase64(s)).toBe(Buffer.from(s).toString('base64'));
      expect([...base64ToBytes(bytesToBase64(s))]).toEqual([...s]);
    }
  });
});

describe('continuous walk placement', () => {
  it('places samples proportionally between waypoints', () => {
    const wps = [
      { x: 0, y: 0, t: 0 },
      { x: 100, y: 0, t: 10 },
      { x: 100, y: 50, t: 20 },
    ];
    const r = placeAlongPath(wps, [
      { t: 5, data: 'a' },
      { t: 15, data: 'b' },
      { t: -1, data: 'early' },
      { t: 25, data: 'late' },
    ]);
    expect(r.placed[0]).toMatchObject({ x: 50, y: 0, data: 'a' });
    expect(r.placed[1]).toMatchObject({ x: 100, y: 25, data: 'b' });
    expect(r.unplaced.map((u) => u.data)).toEqual(['early', 'late']);
  });
});

describe('path loss simulator', () => {
  it('decays with distance and walls', () => {
    const ap = { id: 'a', name: 'a', x: 0, y: 0, band: '5' as const, txPowerDbm: 18, antennaGainDbi: 5 };
    const near = predictRssi(ap, { x: 50, y: 0 }, 0.1, []);
    const far = predictRssi(ap, { x: 300, y: 0 }, 0.1, []);
    expect(near).toBeGreaterThan(far);
    const walled = predictRssi(ap, { x: 300, y: 0 }, 0.1, [
      { id: 'w', kind: 'wall', projectId: 'p', createdAt: 0, updatedAt: 0, updatedBy: 'd', floorId: 'f', a: { x: 150, y: -100 }, b: { x: 150, y: 100 }, material: 'concrete' },
    ]);
    expect(far - walled).toBeCloseTo(18, 5);
    expect(fspl1m(2437)).toBeCloseTo(40.2, 0);
  });
});
