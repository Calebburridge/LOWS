/**
 * Real Wi-Fi measurements on Windows via the Native Wifi API (wlanapi.dll),
 * called through koffi FFI. Falls back to parsing `netsh wlan` output.
 *
 * Struct layouts (x64) are decoded by hand from raw memory copies:
 *   WLAN_INTERFACE_INFO        532 bytes  (GUID 16, WCHAR[256], state 4)
 *   WLAN_BSS_ENTRY             360 bytes  (IEs at ulIeOffset from entry start)
 *   WLAN_CONNECTION_ATTRIBUTES 604 bytes
 *
 * Windows 11 24H2+: WlanGetNetworkBssList / WlanScan return ERROR_ACCESS_DENIED
 * unless Location access is allowed for desktop apps. We detect that and
 * guide the user to ms-settings:privacy-location.
 */
import { execFile } from 'node:child_process';
import type * as Koffi from 'koffi';
import {
  bandFromFrequency,
  channelFromFrequency,
  normalizeBssid,
  parseIes,
  parseNetshInterfaces,
  parseNetshNetworks,
  netshAuthToSecurity,
  netshNeedsLocation,
  phyLabel,
  qualityToDbm,
  frequencyFromChannel,
  type BssObservation,
  type ConnectionInfo,
  type Security,
  type WlanStatusInfo,
} from '@lows/core';

const ERROR_ACCESS_DENIED = 5;
const ERROR_SERVICE_NOT_ACTIVE = 1062;
const ERROR_NDIS_DOT11_POWER_STATE_INVALID = 0x80342002;
const OPCODE_CURRENT_CONNECTION = 7;
const OPCODE_RSSI = 0x10000102;

export interface RawScan {
  status: WlanStatusInfo;
  scan: BssObservation[];
  connection?: ConnectionInfo;
  warnings: string[];
  cached: boolean;
  adapter?: string;
}

type Fn = (...args: unknown[]) => number;
interface Api {
  open: Fn;
  close: Fn;
  enumIf: Fn;
  scan: Fn;
  bssList: Fn;
  query: Fn;
  free: Fn;
  copy: (dest: Buffer, src: bigint, len: number) => void;
}

let api: Api | null | undefined;
let loadError = '';

function loadApi(): Api | null {
  if (api !== undefined) return api;
  if (process.platform !== 'win32') {
    loadError = 'Not Windows';
    return (api = null);
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi') as typeof Koffi;
    const wlan = koffi.load('wlanapi.dll');
    const k32 = koffi.load('kernel32.dll');
    api = {
      open: wlan.func('uint32_t __stdcall WlanOpenHandle(uint32_t dwClientVersion, void *pReserved, _Out_ uint32_t *pdwNegotiatedVersion, _Out_ void **phClientHandle)') as Fn,
      close: wlan.func('uint32_t __stdcall WlanCloseHandle(void *hClientHandle, void *pReserved)') as Fn,
      enumIf: wlan.func('uint32_t __stdcall WlanEnumInterfaces(void *hClientHandle, void *pReserved, _Out_ void **ppInterfaceList)') as Fn,
      scan: wlan.func('uint32_t __stdcall WlanScan(void *hClientHandle, const uint8_t *pInterfaceGuid, void *pDot11Ssid, void *pIeData, void *pReserved)') as Fn,
      bssList: wlan.func('uint32_t __stdcall WlanGetNetworkBssList(void *hClientHandle, const uint8_t *pInterfaceGuid, void *pDot11Ssid, int dot11BssType, int bSecurityEnabled, void *pReserved, _Out_ void **ppWlanBssList)') as Fn,
      query: wlan.func('uint32_t __stdcall WlanQueryInterface(void *hClientHandle, const uint8_t *pInterfaceGuid, int OpCode, void *pReserved, _Out_ uint32_t *pdwDataSize, _Out_ void **ppData, _Out_ int *pWlanOpcodeValueType)') as Fn,
      free: wlan.func('void __stdcall WlanFreeMemory(void *pMemory)') as Fn,
      copy: k32.func('void __stdcall RtlMoveMemory(_Out_ uint8_t *Destination, uintptr_t Source, size_t Length)') as unknown as Api['copy'],
    };
    return api;
  } catch (e) {
    loadError = (e as Error).message;
    return (api = null);
  }
}

function read(a: Api, ptr: bigint, len: number): Buffer {
  const b = Buffer.alloc(len);
  a.copy(b, ptr, len);
  return b;
}

function wstr(b: Buffer, off: number, maxChars: number): string {
  const s = b.toString('utf16le', off, off + maxChars * 2);
  const z = s.indexOf('\0');
  return z >= 0 ? s.slice(0, z) : s;
}

function ssidAt(b: Buffer, off: number): string {
  const len = Math.min(32, b.readUInt32LE(off));
  return b.toString('utf8', off + 4, off + 4 + len).replace(/\0/g, '');
}

function macAt(b: Buffer, off: number): string {
  return normalizeBssid([...b.subarray(off, off + 6)].map((x) => x.toString(16).padStart(2, '0')).join(':'));
}

interface Iface {
  guid: Buffer;
  description: string;
  state: number;
}

/** DOT11_AUTH_ALGORITHM → Security */
function authToSecurity(auth: number, cipher: number): Security {
  switch (auth) {
    case 1:
      return cipher === 0 ? 'open' : 'wep';
    case 2:
      return 'wep';
    case 3:
      return 'wpa-enterprise';
    case 4:
      return 'wpa-personal';
    case 6:
      return 'wpa2-enterprise';
    case 7:
      return 'wpa2-personal';
    case 8:
      return 'wpa3-enterprise-192';
    case 9:
      return 'wpa3-personal';
    case 10:
      return 'owe';
    case 11:
      return 'wpa3-enterprise';
    default:
      return 'unknown';
  }
}

class WlanSession {
  private handle: bigint | null = null;
  constructor(private a: Api) {}

  open(): number {
    const ver = [0];
    const h: unknown[] = [null];
    const rc = this.a.open(2, null, ver, h);
    if (rc === 0) this.handle = BigInt(h[0] as bigint | number);
    return rc;
  }

  close() {
    if (this.handle != null) this.a.close(this.handle, null);
    this.handle = null;
  }

  interfaces(): { rc: number; list: Iface[] } {
    const out: unknown[] = [null];
    const rc = this.a.enumIf(this.handle, null, out);
    if (rc !== 0) return { rc, list: [] };
    const p = BigInt(out[0] as bigint);
    try {
      const head = read(this.a, p, 8);
      const n = head.readUInt32LE(0);
      const b = read(this.a, p, 8 + n * 532);
      const list: Iface[] = [];
      for (let i = 0; i < n; i++) {
        const off = 8 + i * 532;
        list.push({ guid: Buffer.from(b.subarray(off, off + 16)), description: wstr(b, off + 16, 256), state: b.readInt32LE(off + 16 + 512) });
      }
      return { rc, list };
    } finally {
      this.a.free(p);
    }
  }

  triggerScan(guid: Buffer): number {
    return this.a.scan(this.handle, guid, null, null, null);
  }

  bss(guid: Buffer): { rc: number; list: BssObservation[] } {
    const out: unknown[] = [null];
    const rc = this.a.bssList(this.handle, guid, null, 3 /* dot11_BSS_type_any */, 0, null, out);
    if (rc !== 0) return { rc, list: [] };
    const p = BigInt(out[0] as bigint);
    try {
      const head = read(this.a, p, 8);
      const total = head.readUInt32LE(0);
      const n = head.readUInt32LE(4);
      const b = read(this.a, p, Math.max(total, 8 + n * 360));
      const list: BssObservation[] = [];
      for (let i = 0; i < n; i++) {
        const e = 8 + i * 360;
        const freqMHz = Math.round(b.readUInt32LE(e + 92) / 1000);
        const band = bandFromFrequency(freqMHz);
        const cap = b.readUInt16LE(e + 88);
        const ieOff = b.readUInt32LE(e + 352);
        const ieSize = b.readUInt32LE(e + 356);
        const ies = ieSize > 0 && e + ieOff + ieSize <= b.length ? new Uint8Array(b.subarray(e + ieOff, e + ieOff + ieSize)) : new Uint8Array();
        const parsed = parseIes(ies, (cap & 0x10) !== 0, band);
        const ssid = ssidAt(b, e) || parsed.ssid || '';
        list.push({
          bssid: macAt(b, e + 40),
          ssid,
          rssiDbm: b.readInt32LE(e + 56),
          linkQuality: b.readUInt32LE(e + 60),
          frequencyMHz: freqMHz,
          band,
          channel: parsed.channel ?? channelFromFrequency(freqMHz),
          widthMHz: parsed.widthMHz ?? 20,
          phy: phyLabel(b.readInt32LE(e + 52)),
          security: parsed.security,
          stationCount: parsed.stationCount,
          channelUtilization: parsed.channelUtilization,
          apName: parsed.apName,
          roaming: parsed.roaming,
          source: 'os-wlan',
        });
      }
      return { rc, list };
    } finally {
      this.a.free(p);
    }
  }

  private queryRaw(guid: Buffer, opcode: number): { rc: number; data?: Buffer } {
    const size = [0];
    const out: unknown[] = [null];
    const type = [0];
    const rc = this.a.query(this.handle, guid, opcode, null, size, out, type);
    if (rc !== 0) return { rc };
    const p = BigInt(out[0] as bigint);
    try {
      return { rc, data: read(this.a, p, size[0] as number) };
    } finally {
      this.a.free(p);
    }
  }

  connection(guid: Buffer): ConnectionInfo | undefined {
    const { data } = this.queryRaw(guid, OPCODE_CURRENT_CONNECTION);
    if (!data || data.length < 604) return undefined;
    const state = data.readInt32LE(0);
    if (state !== 1 /* connected */) return undefined;
    const c: ConnectionInfo = {
      ssid: ssidAt(data, 520),
      bssid: macAt(data, 560),
      phy: phyLabel(data.readInt32LE(568)),
      signalQuality: data.readUInt32LE(576),
      rxRateMbps: data.readUInt32LE(580) / 1000,
      txRateMbps: data.readUInt32LE(584) / 1000,
      security: authToSecurity(data.readInt32LE(596), data.readInt32LE(600)),
      source: 'os-wlan',
    };
    const rssi = this.queryRaw(guid, OPCODE_RSSI);
    if (rssi.data && rssi.data.length >= 4) {
      const v = rssi.data.readInt32LE(0);
      if (v < 0 && v > -120) c.rssiDbm = v;
    }
    if (c.rssiDbm == null && c.signalQuality != null) {
      // documented linear mapping 0 → -100 dBm, 100 → -50 dBm; flagged as derived below
      c.rssiDbm = qualityToDbm(c.signalQuality);
    }
    return c;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let lastScanAt = 0;

/** Native scan. `fresh` triggers WlanScan and waits for results (≈3 s). */
export async function nativeScan(fresh: boolean): Promise<RawScan | null> {
  const a = loadApi();
  if (!a) return null;
  const s = new WlanSession(a);
  const warnings: string[] = [];
  const rcOpen = s.open();
  if (rcOpen !== 0) {
    if (rcOpen === ERROR_SERVICE_NOT_ACTIVE) return fail('service-stopped', 'The WLAN AutoConfig service is not running. Start it in Services (WlanSvc) and try again.');
    return fail('error', `WlanOpenHandle failed (error ${rcOpen}).`);
  }
  try {
    const { rc, list } = s.interfaces();
    if (rc !== 0) return fail('error', `WlanEnumInterfaces failed (error ${rc}).`);
    if (!list.length) return fail('no-adapter', 'No Wi-Fi adapter found. Plug in or enable a Wi-Fi adapter.');
    const iface = list.find((i) => i.state === 1) ?? list[0]!;
    const adapters = list.map((i) => i.description);
    let cached = true;
    if (fresh) {
      const rcScan = s.triggerScan(iface.guid);
      if (rcScan === ERROR_ACCESS_DENIED) return locationDenied(adapters);
      if (rcScan === ERROR_NDIS_DOT11_POWER_STATE_INVALID || rcScan === (ERROR_NDIS_DOT11_POWER_STATE_INVALID | 0)) return fail('adapter-off', 'Wi-Fi is turned off. Turn Wi-Fi on (radio) and try again.', adapters);
      if (rcScan === 0) {
        cached = false;
        // Windows completes a scan within ~4 s; results also update progressively.
        const since = Date.now() - lastScanAt;
        await sleep(since < 5000 ? 2000 : 3500);
        lastScanAt = Date.now();
      } else warnings.push(`WlanScan returned ${rcScan}; using the most recent cached results.`);
    }
    const bss = s.bss(iface.guid);
    if (bss.rc === ERROR_ACCESS_DENIED) return locationDenied(adapters);
    if (bss.rc !== 0) return fail('error', `WlanGetNetworkBssList failed (error ${bss.rc}).`, adapters);
    const connection = s.connection(iface.guid);
    if (connection?.bssid) {
      const self = bss.list.find((o) => o.bssid === connection.bssid);
      if (self) {
        connection.channel = self.channel;
        connection.frequencyMHz = self.frequencyMHz;
        connection.band = self.band;
        connection.widthMHz = self.widthMHz;
      }
    }
    return { status: { status: 'ok', message: `Native Wifi API · ${iface.description}`, adapters, method: 'native' }, scan: dedupe(bss.list), connection, warnings, cached, adapter: iface.description };
  } finally {
    s.close();
  }

  function fail(status: WlanStatusInfo['status'], message: string, adapters: string[] = []): RawScan {
    return { status: { status, message, adapters, method: 'native' }, scan: [], warnings, cached: true };
  }
  function locationDenied(adapters: string[]): RawScan {
    return fail('location-denied', 'Windows is blocking Wi-Fi scan results because Location access is off for desktop apps. Open Settings › Privacy & security › Location and turn on “Location services” and “Let desktop apps access your location”, then scan again.', adapters);
  }
}

/** Some drivers report the same BSSID twice (e.g. per PHY); keep the strongest. */
function dedupe(list: BssObservation[]): BssObservation[] {
  const m = new Map<string, BssObservation>();
  for (const o of list) {
    const prev = m.get(o.bssid);
    if (!prev || o.rssiDbm > prev.rssiDbm) m.set(o.bssid, o);
  }
  return [...m.values()].sort((a, b) => b.rssiDbm - a.rssiDbm);
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (_err, stdout, stderr) => resolve(`${stdout ?? ''}${stderr ?? ''}`));
  });
}

/** Fallback: parse `netsh wlan` (English UI). Signal % → approximate dBm. */
export async function netshScan(): Promise<RawScan> {
  const warnings: string[] = [];
  const ifText = await run('netsh', ['wlan', 'show', 'interfaces']);
  const netText = await run('netsh', ['wlan', 'show', 'networks', 'mode=bssid']);
  if (netshNeedsLocation(netText) || netshNeedsLocation(ifText)) {
    return { status: { status: 'location-denied', message: 'Windows is blocking Wi-Fi scan results because Location access is off. Open Settings › Privacy & security › Location and allow desktop apps.', adapters: [], method: 'netsh' }, scan: [], warnings, cached: true };
  }
  if (/service .*not running|wlansvc/i.test(ifText) && !/Name\s*:/i.test(ifText)) {
    return { status: { status: 'service-stopped', message: 'The WLAN AutoConfig service is not running.', adapters: [], method: 'netsh' }, scan: [], warnings, cached: true };
  }
  const ifs = parseNetshInterfaces(ifText);
  if (!ifs.length) return { status: { status: 'no-adapter', message: 'No Wi-Fi adapter found (netsh).', adapters: [], method: 'netsh' }, scan: [], warnings, cached: true };
  const scan = parseNetshNetworks(netText);
  if (scan.some((o) => o.linkQuality != null)) warnings.push('netsh reports signal as a percentage; dBm values are converted (≈ quality/2 − 100) and are approximate.');
  const it = ifs.find((i) => /connected/i.test(i.state ?? '') && !/disconnected/i.test(i.state ?? '')) ?? ifs[0]!;
  let connection: ConnectionInfo | undefined;
  if (it.ssid) {
    connection = {
      ssid: it.ssid,
      bssid: it.bssid ? normalizeBssid(it.bssid) : undefined,
      rssiDbm: it.rssiDbm ?? (it.signalPct != null ? qualityToDbm(it.signalPct) : undefined),
      signalQuality: it.signalPct,
      channel: it.channel,
      band: it.band,
      frequencyMHz: it.channel && it.band ? frequencyFromChannel(it.channel, it.band) : undefined,
      phy: it.radioType,
      rxRateMbps: it.receiveRateMbps,
      txRateMbps: it.transmitRateMbps,
      security: netshAuthToSecurity(it.authentication),
      source: 'netsh',
    };
  }
  return { status: { status: scan.length || connection ? 'ok' : 'error', message: `netsh fallback · ${it.description ?? it.name ?? 'Wi-Fi'}`, adapters: ifs.map((i) => i.description ?? i.name ?? 'Wi-Fi'), method: 'netsh' }, scan, connection, warnings, cached: true, adapter: it.description };
}

/** Native first; netsh if the FFI layer is unavailable or fails unexpectedly. */
export async function scanWifi(fresh = true): Promise<RawScan> {
  let native: RawScan | null = null;
  try {
    native = await nativeScan(fresh);
  } catch (e) {
    loadError = (e as Error).message;
  }
  if (native && native.status.status !== 'error') return native;
  const fb = await netshScan();
  if (native) fb.warnings.unshift(`Native Wifi API failed (${native.status.message}); used netsh instead.`);
  else if (loadError) fb.warnings.unshift(`Native Wifi API unavailable (${loadError}); used netsh instead.`);
  return fb;
}

export async function wlanStatus(): Promise<WlanStatusInfo> {
  const r = await scanWifi(false);
  return r.status;
}
