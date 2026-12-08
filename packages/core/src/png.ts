/**
 * Minimal, dependency-free PNG encoder (RGBA8, zlib "stored" blocks).
 * Heatmap overlays are small (≤ ~500 px) so compression is irrelevant, and
 * avoiding native/zlib dependencies lets the exact same code run in Expo Go,
 * Electron and Node tests.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; ) {
    const end = Math.min(bytes.length, i + 5552);
    for (; i < end; i++) {
      a += bytes[i]!;
      b += a;
    }
    a %= MOD;
    b %= MOD;
  }
  return ((b << 16) | a) >>> 0;
}

export function zlibStored(data: Uint8Array): Uint8Array {
  const MAX = 65535;
  const blocks = Math.max(1, Math.ceil(data.length / MAX));
  const out = new Uint8Array(2 + data.length + blocks * 5 + 4);
  let o = 0;
  out[o++] = 0x78;
  out[o++] = 0x01;
  for (let i = 0; i < blocks; i++) {
    const s = i * MAX;
    const len = Math.min(MAX, data.length - s);
    out[o++] = i === blocks - 1 ? 1 : 0;
    out[o++] = len & 0xff;
    out[o++] = (len >>> 8) & 0xff;
    out[o++] = ~len & 0xff;
    out[o++] = (~len >>> 8) & 0xff;
    out.set(data.subarray(s, s + len), o);
    o += len;
  }
  const ad = adler32(data);
  out[o++] = (ad >>> 24) & 0xff;
  out[o++] = (ad >>> 16) & 0xff;
  out[o++] = (ad >>> 8) & 0xff;
  out[o++] = ad & 0xff;
  return out;
}

/**
 * Small DEFLATE encoder: fixed Huffman codes + LZ77 restricted to distance 1
 * and 4 (byte runs and repeated RGBA pixels). Heatmaps and floor plans are
 * mostly flat color, so this typically compresses 10–50×.
 */
class BitWriter {
  private buf: number[] = [];
  private cur = 0;
  private n = 0;
  bits(v: number, len: number) {
    for (let i = 0; i < len; i++) {
      this.cur |= ((v >>> i) & 1) << this.n;
      if (++this.n === 8) {
        this.buf.push(this.cur);
        this.cur = 0;
        this.n = 0;
      }
    }
  }
  huff(code: number, len: number) {
    // Huffman codes are packed most-significant bit first
    for (let i = len - 1; i >= 0; i--) this.bits((code >>> i) & 1, 1);
  }
  finish(): Uint8Array {
    if (this.n > 0) this.buf.push(this.cur);
    return Uint8Array.from(this.buf);
  }
}

function writeLit(w: BitWriter, sym: number) {
  if (sym <= 143) w.huff(0x30 + sym, 8);
  else if (sym <= 255) w.huff(0x190 + (sym - 144), 9);
  else if (sym <= 279) w.huff(sym - 256, 7);
  else w.huff(0xc0 + (sym - 280), 8);
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];

function writeMatch(w: BitWriter, len: number, dist: 1 | 4) {
  let i = LEN_BASE.length - 1;
  while (LEN_BASE[i]! > len) i--;
  writeLit(w, 257 + i);
  if (LEN_EXTRA[i]) w.bits(len - LEN_BASE[i]!, LEN_EXTRA[i]!);
  w.huff(dist === 1 ? 0 : 3, 5); // distance codes 0 (d=1) and 3 (d=4), no extra bits
}

export function deflateFixed(data: Uint8Array): Uint8Array {
  const w = new BitWriter();
  w.bits(1, 1); // BFINAL
  w.bits(1, 2); // BTYPE = 01 fixed Huffman
  let i = 0;
  while (i < data.length) {
    let best = 0;
    let dist: 1 | 4 = 1;
    for (const d of [1, 4] as const) {
      if (i < d) continue;
      let l = 0;
      while (l < 258 && i + l < data.length && data[i + l] === data[i + l - d]) l++;
      if (l > best) {
        best = l;
        dist = d;
      }
    }
    if (best >= 3) {
      writeMatch(w, best, dist);
      i += best;
    } else {
      writeLit(w, data[i]!);
      i++;
    }
  }
  writeLit(w, 256);
  return w.finish();
}

function zlibDeflate(data: Uint8Array): Uint8Array {
  const body = deflateFixed(data);
  const out = new Uint8Array(2 + body.length + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  out.set(body, 2);
  const ad = adler32(data);
  out.set([(ad >>> 24) & 0xff, (ad >>> 16) & 0xff, (ad >>> 8) & 0xff, ad & 0xff], 2 + body.length);
  return out;
}

function u32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  out.set(u32(data.length), 0);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  out.set(u32(crc32(out, 4, 8 + data.length)), 8 + data.length);
  return out;
}

export function encodePng(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray): Uint8Array {
  if (rgba.length !== width * height * 4) throw new Error('RGBA buffer size mismatch');
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  const ihdr = new Uint8Array([...u32(width), ...u32(height), 8, 6, 0, 0, 0]);
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', zlibDeflate(raw)), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + B64[n & 63]!;
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i]! << 16;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + '==';
  } else if (rem === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + '=';
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const len = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(len);
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i]!);
    const b = B64.indexOf(clean[i + 1] ?? 'A');
    const c = i + 2 < clean.length ? B64.indexOf(clean[i + 2]!) : 0;
    const d = i + 3 < clean.length ? B64.indexOf(clean[i + 3]!) : 0;
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    if (o < len) out[o++] = (n >> 16) & 0xff;
    if (o < len && i + 2 < clean.length) out[o++] = (n >> 8) & 0xff;
    if (o < len && i + 3 < clean.length) out[o++] = n & 0xff;
  }
  return out.subarray(0, o);
}

export function pngDataUri(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray): string {
  return 'data:image/png;base64,' + bytesToBase64(encodePng(width, height, rgba));
}

/** Read width/height from a PNG or JPEG header (used to validate imported plans). */
export function imageSize(bytes: Uint8Array): { width: number; height: number; mime: string } | null {
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const w = (bytes[16]! << 24) | (bytes[17]! << 16) | (bytes[18]! << 8) | bytes[19]!;
    const h = (bytes[20]! << 24) | (bytes[21]! << 16) | (bytes[22]! << 8) | bytes[23]!;
    return { width: w >>> 0, height: h >>> 0, mime: 'image/png' };
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = bytes[i + 1]!;
      const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        const h = (bytes[i + 5]! << 8) | bytes[i + 6]!;
        const w = (bytes[i + 7]! << 8) | bytes[i + 8]!;
        return { width: w, height: h, mime: 'image/jpeg' };
      }
      i += 2 + len;
    }
  }
  return null;
}
