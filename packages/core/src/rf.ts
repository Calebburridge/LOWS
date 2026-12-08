import type { ApRecord, Band, BssObservation, Security } from './model';

export function bandFromFrequency(mhz: number | undefined): Band | undefined {
  if (mhz == null) return undefined;
  if (mhz >= 2400 && mhz < 2500) return '2.4';
  if (mhz >= 5150 && mhz < 5925) return '5';
  if (mhz >= 5925 && mhz <= 7125) return '6';
  return undefined;
}

export function channelFromFrequency(mhz: number): number | undefined {
  if (mhz === 2484) return 14;
  if (mhz >= 2412 && mhz < 2484) return Math.round((mhz - 2407) / 5);
  if (mhz >= 5925 && mhz <= 7125) {
    if (mhz === 5935) return 2;
    return Math.round((mhz - 5950) / 5);
  }
  if (mhz >= 5000 && mhz < 5925) return Math.round((mhz - 5000) / 5);
  return undefined;
}

export function frequencyFromChannel(channel: number, band: Band): number {
  if (band === '2.4') return channel === 14 ? 2484 : 2407 + channel * 5;
  if (band === '5') return 5000 + channel * 5;
  return channel === 2 ? 5935 : 5950 + channel * 5;
}

/** Infer band from a bare channel number (ambiguous for 6 GHz; assume 2.4/5). */
export function bandFromChannel(channel: number): Band {
  return channel <= 14 ? '2.4' : '5';
}

export function normalizeBssid(b: string): string {
  const hex = b.toLowerCase().replace(/[^0-9a-f]/g, '');
  if (hex.length !== 12) return b.trim().toLowerCase();
  return hex.match(/../g)!.join(':');
}

export function isValidBssid(b: string): boolean {
  return /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(b.trim()) || /^[0-9a-f]{12}$/i.test(b.trim());
}

/** Windows signal quality (0–100) ↔ dBm. Windows maps -100 dBm→0 % and -50 dBm→100 % linearly. */
export function qualityToDbm(q: number): number {
  return Math.round(q / 2 - 100);
}

export function dbmToQuality(dbm: number): number {
  return Math.max(0, Math.min(100, 2 * (dbm + 100)));
}

export const SECURITY_LABEL: Record<Security, string> = {
  open: 'Open',
  owe: 'Enhanced Open (OWE)',
  wep: 'WEP',
  'wpa-personal': 'WPA-Personal',
  'wpa2-personal': 'WPA2-Personal',
  'wpa3-personal': 'WPA3-Personal (SAE)',
  'wpa2-wpa3-personal': 'WPA2/WPA3-Personal transition',
  'wpa-enterprise': 'WPA-Enterprise',
  'wpa2-enterprise': 'WPA2-Enterprise',
  'wpa3-enterprise': 'WPA3-Enterprise',
  'wpa3-enterprise-192': 'WPA3-Enterprise 192-bit',
  'wpa2-wpa3-enterprise': 'WPA2/WPA3-Enterprise',
  unknown: 'Unknown',
};

export function isLegacySecurity(s: Security | undefined): boolean {
  return s === 'wep' || s === 'wpa-personal' || s === 'wpa-enterprise';
}

/** 2.4 GHz channels that do not overlap in 20 MHz (North America / most of world). */
export const NON_OVERLAPPING_24 = [1, 6, 11];

/** Center-channel spans (20 MHz channel numbers covered) for co-channel checks. */
export function channelsCovered(channel: number, band: Band, widthMHz = 20): number[] {
  if (band === '2.4') {
    // 2.4 GHz channels overlap partial: a 20 MHz signal spans ±2 channels
    const span = widthMHz >= 40 ? 4 : 2;
    const res: number[] = [];
    for (let c = channel - span; c <= channel + span; c++) if (c >= 1 && c <= 14) res.push(c);
    return res;
  }
  const n = Math.max(1, Math.round(widthMHz / 20));
  if (n === 1) return [channel];
  // channel is the primary; compute the aligned block it belongs to
  const base = band === '5' ? 36 : 1;
  const step = 4;
  const idx = Math.floor((channel - base) / step);
  const blockStart = base + Math.floor(idx / n) * n * step;
  const res: number[] = [];
  for (let i = 0; i < n; i++) res.push(blockStart + i * step);
  return res;
}

/** True if two BSSs interfere co-channel (share any 20 MHz sub-channel). */
export function coChannel(a: { channel?: number; band?: Band; widthMHz?: number }, b: { channel?: number; band?: Band; widthMHz?: number }): boolean {
  if (a.channel == null || b.channel == null || a.band == null || a.band !== b.band) return false;
  if (a.band === '2.4') return Math.abs(a.channel - b.channel) < 5;
  const ca = channelsCovered(a.channel, a.band, a.widthMHz);
  const cb = channelsCovered(b.channel, b.band!, b.widthMHz);
  return ca.some((c) => cb.includes(c));
}

/**
 * Most enterprise APs derive their BSSIDs from a base MAC by varying the last
 * nibble/byte. We group BSSIDs whose first 5 octets match (with the locally
 * administered bit masked) as one physical radio/AP.
 */
export function apGroupKey(bssid: string): string {
  const parts = normalizeBssid(bssid).split(':');
  if (parts.length !== 6) return bssid;
  const first = (parseInt(parts[0]!, 16) & 0xfd).toString(16).padStart(2, '0');
  return [first, parts[1], parts[2], parts[3], parts[4]].join(':');
}

/** Resolve which inventory AP an observation belongs to (by configured BSSIDs/prefixes, else by group). */
export function matchAp(bssid: string, aps: ApRecord[]): ApRecord | undefined {
  const b = normalizeBssid(bssid);
  for (const ap of aps) {
    if (ap.deleted) continue;
    for (const cfg of ap.bssids ?? []) {
      const c = cfg.trim().toLowerCase();
      if (!c) continue;
      if (c.length === 17 ? b === normalizeBssid(c) : b.startsWith(c)) return ap;
    }
    if (ap.mac && apGroupKey(ap.mac) === apGroupKey(b)) return ap;
  }
  return undefined;
}

/** Key used to identify "the same AP" in analysis: inventory id if known, else BSSID group. */
export function apKey(o: BssObservation, aps: ApRecord[]): string {
  const ap = matchAp(o.bssid, aps);
  return ap ? `ap:${ap.id}` : `grp:${apGroupKey(o.bssid)}`;
}

// ---------------------------------------------------------------------------
// 802.11 Information Element parsing (used by the Windows scanner on the raw
// IE blob from WlanGetNetworkBssList).

export interface ParsedIes {
  ssid?: string;
  channel?: number;
  widthMHz?: number;
  security?: Security;
  stationCount?: number;
  channelUtilization?: number;
  apName?: string;
  country?: string;
  roaming: { k: boolean; v: boolean; r: boolean };
  standards: string[];
}

export function parseIes(ies: Uint8Array, privacyBit: boolean, band?: Band): ParsedIes {
  const out: ParsedIes = { roaming: { k: false, v: false, r: false }, standards: [] };
  let rsnAkms: number[] | null = null;
  let wpa1 = false;
  let htWidth40 = false;
  let vhtWidth: number | undefined;
  let heInfo6Width: number | undefined;
  let eht = false;
  let he = false;
  let ht = false;
  let vht = false;
  let i = 0;
  while (i + 2 <= ies.length) {
    const id = ies[i]!;
    const len = ies[i + 1]!;
    const start = i + 2;
    const end = start + len;
    if (end > ies.length) break;
    const body = ies.subarray(start, end);
    switch (id) {
      case 0:
        out.ssid = decodeSsid(body);
        break;
      case 3:
        if (len >= 1) out.channel = body[0];
        break;
      case 7:
        if (len >= 2) out.country = String.fromCharCode(body[0]!, body[1]!);
        break;
      case 11: // BSS Load
        if (len >= 5) {
          out.stationCount = body[0]! | (body[1]! << 8);
          out.channelUtilization = Math.round((body[2]! / 255) * 100);
        }
        break;
      case 48:
        rsnAkms = parseRsnAkms(body);
        break;
      case 54:
        out.roaming.r = true;
        break;
      case 61: // HT operation
        ht = true;
        if (len >= 2) {
          if (out.channel == null) out.channel = body[0];
          const secOffset = body[1]! & 0x03;
          const staWidth = (body[1]! >> 2) & 0x01;
          htWidth40 = staWidth === 1 && secOffset !== 0;
        }
        break;
      case 70:
        out.roaming.k = true;
        break;
      case 127: // Extended capabilities, bit 19 = BSS Transition (802.11v)
        if (len >= 3 && (body[2]! & 0x08) !== 0) out.roaming.v = true;
        break;
      case 133: // Cisco CCX AP name: 10 bytes header then 16 bytes name
        if (len >= 26) out.apName = decodeSsid(body.subarray(10, 26)).replace(/\0+$/, '').trim() || out.apName;
        break;
      case 192: // VHT operation
        vht = true;
        if (len >= 3) {
          const w = body[0]!;
          const seg1 = body[2]!;
          if (w === 0) vhtWidth = undefined;
          else if (w === 1) vhtWidth = seg1 !== 0 ? (Math.abs(seg1 - body[1]!) === 8 ? 160 : 80) : 80;
          else if (w === 2) vhtWidth = 160;
          else if (w === 3) vhtWidth = 160;
        }
        break;
      case 221:
        if (len >= 4 && body[0] === 0x00 && body[1] === 0x50 && body[2] === 0xf2 && body[3] === 0x01) wpa1 = true;
        break;
      case 255:
        if (len >= 1) {
          const ext = body[0]!;
          if (ext === 36) {
            he = true;
            heInfo6Width = parseHe6Width(body.subarray(1));
          } else if (ext === 106) {
            eht = true;
          }
        }
        break;
      default:
        break;
    }
    i = end;
  }
  if (ht) out.standards.push('802.11n');
  if (vht) out.standards.push('802.11ac');
  if (he) out.standards.push('802.11ax');
  if (eht) out.standards.push('802.11be');
  if (band === '6') out.widthMHz = heInfo6Width ?? 20;
  else out.widthMHz = vhtWidth ?? (htWidth40 ? 40 : 20);
  out.security = securityFromAkms(rsnAkms, wpa1, privacyBit);
  return out;
}

function decodeSsid(b: Uint8Array): string {
  let s = '';
  try {
    s = new TextDecoder('utf-8', { fatal: false }).decode(b);
  } catch {
    s = String.fromCharCode(...b);
  }
  return s;
}

function parseRsnAkms(b: Uint8Array): number[] {
  // version(2) group cipher(4) pairwise count(2) pairwise list(4n) akm count(2) akm list(4n)
  let o = 2 + 4;
  if (b.length < o + 2) return [];
  const pc = b[o]! | (b[o + 1]! << 8);
  o += 2 + 4 * pc;
  if (b.length < o + 2) return [];
  const ac = b[o]! | (b[o + 1]! << 8);
  o += 2;
  const akms: number[] = [];
  for (let k = 0; k < ac && o + 4 <= b.length; k++, o += 4) {
    if (b[o] === 0x00 && b[o + 1] === 0x0f && b[o + 2] === 0xac) akms.push(b[o + 3]!);
  }
  return akms;
}

function parseHe6Width(b: Uint8Array): number | undefined {
  // HE Operation: HE Operation Params (3) BSS Color (1) Basic MCS (2) [VHT op 3] [cohosted 1] [6GHz op info 5]
  if (b.length < 6) return undefined;
  const params = b[0]! | (b[1]! << 8) | (b[2]! << 16);
  const vhtPresent = (params >> 14) & 1;
  const cohosted = (params >> 15) & 1;
  const sixPresent = (params >> 17) & 1;
  if (!sixPresent) return undefined;
  const o = 6 + (vhtPresent ? 3 : 0) + (cohosted ? 1 : 0);
  if (b.length < o + 5) return undefined;
  const ctrl = b[o + 1]! & 0x03;
  return [20, 40, 80, 160][ctrl];
}

export function securityFromAkms(akms: number[] | null, wpa1: boolean, privacy: boolean): Security {
  if (akms && akms.length) {
    const has = (n: number) => akms.includes(n);
    const ent3 = has(12) || has(13);
    if (ent3) return 'wpa3-enterprise-192';
    const ent2 = has(1) || has(3);
    const ent3sha = has(5);
    if ((ent2 && ent3sha) || (ent3sha && !ent2)) return ent2 ? 'wpa2-wpa3-enterprise' : 'wpa3-enterprise';
    if (ent2) return 'wpa2-enterprise';
    const sae = has(8) || has(9) || has(24) || has(25);
    const psk = has(2) || has(4) || has(6);
    if (sae && psk) return 'wpa2-wpa3-personal';
    if (sae) return 'wpa3-personal';
    if (psk) return 'wpa2-personal';
    if (has(18)) return 'owe';
    return 'unknown';
  }
  if (wpa1) return 'wpa-personal';
  return privacy ? 'wep' : 'open';
}

export function phyLabel(phyType: number): string {
  // DOT11_PHY_TYPE
  const map: Record<number, string> = {
    1: 'FHSS',
    2: 'DSSS',
    3: 'IR',
    4: '802.11a',
    5: '802.11b',
    6: '802.11g',
    7: '802.11n',
    8: '802.11ac',
    9: '802.11ad',
    10: '802.11ax',
    11: '802.11be',
  };
  return map[phyType] ?? `PHY ${phyType}`;
}

// ---------------------------------------------------------------------------
// netsh fallback parsing (English output)

export interface NetshInterface {
  name?: string;
  description?: string;
  state?: string;
  ssid?: string;
  bssid?: string;
  radioType?: string;
  authentication?: string;
  channel?: number;
  band?: Band;
  receiveRateMbps?: number;
  transmitRateMbps?: number;
  signalPct?: number;
  rssiDbm?: number;
}

export function parseNetshInterfaces(text: string): NetshInterface[] {
  const blocks = text.split(/\r?\n\s*\r?\n/);
  const res: NetshInterface[] = [];
  for (const blk of blocks) {
    const kv = keyValues(blk);
    if (!kv['name'] && !kv['description']) continue;
    const it: NetshInterface = {
      name: kv['name'],
      description: kv['description'],
      state: kv['state'],
      ssid: kv['ssid'],
      bssid: kv['ap bssid'] ?? kv['bssid'],
      radioType: kv['radio type'],
      authentication: kv['authentication'],
    };
    if (kv['channel']) it.channel = parseInt(kv['channel'], 10);
    if (kv['band']) it.band = kv['band'].startsWith('2.4') ? '2.4' : kv['band'].startsWith('6') ? '6' : '5';
    if (kv['receive rate (mbps)']) it.receiveRateMbps = parseFloat(kv['receive rate (mbps)']);
    if (kv['transmit rate (mbps)']) it.transmitRateMbps = parseFloat(kv['transmit rate (mbps)']);
    if (kv['signal']) it.signalPct = parseInt(kv['signal'], 10);
    if (kv['rssi']) it.rssiDbm = parseInt(kv['rssi'], 10);
    res.push(it);
  }
  return res;
}

function keyValues(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(/^\s*([^:]+?)\s+:\s?(.*)$/);
    if (m) {
      const k = m[1]!.trim().toLowerCase();
      if (!(k in out)) out[k] = m[2]!.trim();
    }
  }
  return out;
}

export function netshAuthToSecurity(auth: string | undefined): Security {
  const a = (auth ?? '').toLowerCase();
  if (!a) return 'unknown';
  if (a.includes('open')) return 'open';
  if (a.includes('owe')) return 'owe';
  if (a.includes('wpa3') && a.includes('enterprise')) return 'wpa3-enterprise';
  if (a.includes('wpa3')) return 'wpa3-personal';
  if (a.includes('wpa2') && a.includes('enterprise')) return 'wpa2-enterprise';
  if (a.includes('wpa2')) return 'wpa2-personal';
  if (a.includes('wpa') && a.includes('enterprise')) return 'wpa-enterprise';
  if (a.includes('wpa')) return 'wpa-personal';
  if (a.includes('wep')) return 'wep';
  return 'unknown';
}

/** Parses `netsh wlan show networks mode=bssid`. Signal % is converted to approximate dBm. */
export function parseNetshNetworks(text: string): BssObservation[] {
  const out: BssObservation[] = [];
  let ssid = '';
  let auth: string | undefined;
  let cur: BssObservation | null = null;
  const flush = () => {
    if (cur) out.push(cur);
    cur = null;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^SSID \d+\s*:\s?(.*)$/i))) {
      flush();
      ssid = m[1]!.trim();
      auth = undefined;
    } else if ((m = line.match(/^Authentication\s*:\s*(.*)$/i))) {
      auth = m[1];
    } else if ((m = line.match(/^BSSID \d+\s*:\s*([0-9a-f:]{17})/i))) {
      flush();
      cur = { bssid: normalizeBssid(m[1]!), ssid, rssiDbm: -100, security: netshAuthToSecurity(auth), source: 'netsh' };
    } else if (cur && (m = line.match(/^Signal\s*:\s*(\d+)%/i))) {
      cur.linkQuality = parseInt(m[1]!, 10);
      cur.rssiDbm = qualityToDbm(cur.linkQuality);
    } else if (cur && (m = line.match(/^Rssi\s*:\s*(-?\d+)/i))) {
      cur.rssiDbm = parseInt(m[1]!, 10);
    } else if (cur && (m = line.match(/^Radio type\s*:\s*(.*)$/i))) {
      cur.phy = m[1]!.trim();
    } else if (cur && (m = line.match(/^Band\s*:\s*([\d.]+)/i))) {
      cur.band = m[1]!.startsWith('2.4') ? '2.4' : m[1]!.startsWith('6') ? '6' : '5';
    } else if (cur && (m = line.match(/^Channel\s*:\s*(\d+)/i))) {
      cur.channel = parseInt(m[1]!, 10);
      if (!cur.band) cur.band = bandFromChannel(cur.channel);
    } else if (cur && (m = line.match(/^Connected Stations\s*:\s*(\d+)/i))) {
      cur.stationCount = parseInt(m[1]!, 10);
    } else if (cur && (m = line.match(/^Channel Utilization\s*:\s*(\d+)\s*\((\d+)\s*%\)/i))) {
      cur.channelUtilization = parseInt(m[2]!, 10);
    }
  }
  flush();
  for (const o of out) if (o.channel && o.band) o.frequencyMHz = frequencyFromChannel(o.channel, o.band);
  return out;
}

export function netshNeedsLocation(text: string): boolean {
  return /location permission|ms-settings:privacy-location|location services/i.test(text);
}
