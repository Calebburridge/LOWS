import type { AnyRecord, ApRecord, Band, BssObservation, DeviceInfo, PointRecord, RecordKind, RecordOf, Security, WallMaterial, WallRecord } from './model';
import { makeRecord, newProject, uuid, type NewRecord } from './records';
import { Raster } from './raster';
import { encodePng, bytesToBase64 } from './png';
import { predictRssi, type SimAp } from './sim';
import { calibrateScale } from './geometry';
import { frequencyFromChannel } from './rf';
import { buildLowsFile, type LowsFile } from './fileformat';

/**
 * Generates the bundled demo project: a 60 × 34 m office floor with a concrete
 * warehouse wing (dead zone), a 2.4 GHz channel-plan mistake, co-channel
 * overlap, a neighbour network, sticky-client points and an iPad active-test
 * survey. RSSI is produced by the multi-wall path-loss model plus noise and
 * every value is labeled source: "sample" — it is not a real measurement.
 */
const PX_PER_M = 20;
const W_M = 64;
const H_M = 38;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface WallSpec {
  a: [number, number];
  b: [number, number];
  m: WallMaterial;
}

/** Walls in meters. Door gaps are simply missing segments. */
function wallSpecs(): WallSpec[] {
  const w: WallSpec[] = [];
  const W = (ax: number, ay: number, bx: number, by: number, m: WallMaterial) => w.push({ a: [ax, ay], b: [bx, by], m });
  // exterior
  W(2, 2, 62, 2, 'brick');
  W(62, 2, 62, 36, 'brick');
  W(62, 36, 2, 36, 'brick');
  W(2, 36, 2, 2, 'brick');
  // corridor north wall y=17 (door gaps per room)
  for (const [x0, x1] of [[2, 10], [11.2, 24], [25.2, 31.5], [32.7, 36.5], [37.7, 41.5], [42.7, 46.5], [47.7, 50]] as [number, number][]) W(x0, 17, x1, 17, 'drywall');
  // corridor south wall y=20
  for (const [x0, x1] of [[2, 7], [9.5, 17], [18.2, 27], [28.2, 40], [41.2, 50]] as [number, number][]) W(x0, 20, x1, 20, 'drywall');
  // north partitions
  W(22, 2, 22, 17, 'drywall');
  W(30, 2, 30, 17, 'glass'); // conference glass wall
  W(35, 2, 35, 17, 'drywall');
  W(40, 2, 40, 17, 'drywall');
  W(45, 2, 45, 17, 'brick'); // server room
  // south partitions
  W(14, 20, 14, 36, 'drywall');
  W(22, 20, 22, 36, 'drywall');
  W(34, 20, 34, 36, 'wood');
  // warehouse wing: concrete wall with door at y 18..19.6
  W(50, 2, 50, 18, 'concrete');
  W(50, 19.6, 50, 36, 'concrete');
  // shelving (metal)
  for (const x of [53, 56, 59]) W(x, 5, x, 15, 'metal');
  for (const x of [53, 56, 59]) W(x, 23, x, 33, 'metal');
  return w;
}

const ROOMS: { name: string; x: number; y: number; fill?: [number, number, number] }[] = [
  { name: 'OPEN OFFICE N', x: 12, y: 9 },
  { name: 'CONF A', x: 26, y: 9, fill: [236, 246, 255] },
  { name: 'OFC 1', x: 32.5, y: 9 },
  { name: 'OFC 2', x: 37.5, y: 9 },
  { name: 'OFC 3', x: 42.5, y: 9 },
  { name: 'SERVER', x: 47.5, y: 9, fill: [240, 240, 240] },
  { name: 'LOBBY', x: 8, y: 28 },
  { name: 'BREAK', x: 18, y: 28 },
  { name: 'TRAINING', x: 28, y: 28 },
  { name: 'OPEN OFFICE S', x: 42, y: 28 },
  { name: 'WAREHOUSE', x: 56, y: 19.2, fill: [247, 243, 235] },
  { name: 'CORRIDOR', x: 26, y: 18.5 },
];

const WALL_STYLE: Record<WallMaterial, { t: number; c: [number, number, number] }> = {
  brick: { t: 0.35, c: [70, 60, 60] },
  concrete: { t: 0.4, c: [60, 60, 66] },
  drywall: { t: 0.15, c: [95, 99, 110] },
  glass: { t: 0.12, c: [80, 160, 210] },
  wood: { t: 0.15, c: [140, 105, 70] },
  metal: { t: 0.25, c: [150, 155, 165] },
  elevator: { t: 0.3, c: [40, 40, 40] },
};

export function drawSamplePlan(): { width: number; height: number; png: Uint8Array } {
  const data = drawSamplePlanRaster();
  return { width: W_M * PX_PER_M, height: H_M * PX_PER_M, png: encodePng(W_M * PX_PER_M, H_M * PX_PER_M, data) };
}

/** Raw RGBA of the sample plan (used by the README preview generator). */
export function drawSamplePlanRaster(): Uint8ClampedArray {
  const width = W_M * PX_PER_M;
  const height = H_M * PX_PER_M;
  const r = new Raster(width, height, [252, 252, 250]);
  const P = (m: number) => m * PX_PER_M;
  // floor fill + room tints
  r.fillRect(P(2), P(2), P(62), P(36), [255, 255, 255]);
  r.fillRect(P(2), P(17), P(50), P(20), [246, 247, 249]);
  r.fillRect(P(30), P(2), P(35), P(17), [236, 246, 255]);
  r.fillRect(P(45), P(2), P(50), P(17), [240, 240, 240]);
  r.fillRect(P(50), P(2), P(62), P(36), [247, 243, 235]);
  // light 1 m grid hint every 5 m
  for (let x = 5; x < 62; x += 5) r.line(P(x), P(2), P(x), P(36), 1, [242, 243, 245]);
  for (let y = 5; y < 36; y += 5) r.line(P(2), P(y), P(62), P(y), 1, [242, 243, 245]);
  for (const s of wallSpecs()) {
    const st = WALL_STYLE[s.m];
    r.line(P(s.a[0]), P(s.a[1]), P(s.b[0]), P(s.b[1]), Math.max(2, st.t * PX_PER_M), st.c);
  }
  for (const room of ROOMS) {
    const sc = 2;
    const tw = r.textWidth(room.name, sc);
    r.text(room.name, P(room.x) - tw / 2, P(room.y) - 7, sc, [110, 116, 130]);
  }
  // scale bar 10 m bottom-left
  r.fillRect(P(3), P(37), P(13), P(37) + 4, [30, 30, 30]);
  r.text('10 M', P(13) + 8, P(37) - 5, 2, [30, 30, 30]);
  return r.data;
}

interface ApSpec {
  name: string;
  x: number;
  y: number;
  ch24: number;
  ch5: number;
  status: ApRecord['status'];
  n: number;
}

const AP_SPECS: ApSpec[] = [
  { name: 'AP-101', x: 12, y: 9, ch24: 1, ch5: 36, status: 'installed', n: 1 },
  { name: 'AP-102', x: 26, y: 10, ch24: 6, ch5: 52, status: 'installed', n: 2 },
  { name: 'AP-103', x: 40, y: 9.5, ch24: 11, ch5: 149, status: 'installed', n: 3 },
  { name: 'AP-104', x: 8, y: 28, ch24: 6, ch5: 157, status: 'installed', n: 4 },
  { name: 'AP-105', x: 28, y: 28, ch24: 3, ch5: 44, status: 'installed', n: 5 },
  { name: 'AP-106', x: 42, y: 28, ch24: 6, ch5: 100, status: 'installed', n: 6 },
  { name: 'AP-107', x: 56, y: 19, ch24: 1, ch5: 116, status: 'planned', n: 7 },
];

const SSIDS: { name: string; sec: Security; bands: Band[]; idx: number }[] = [
  { name: 'CorpNet', sec: 'wpa2-wpa3-enterprise', bands: ['2.4', '5'], idx: 0 },
  { name: 'Guest', sec: 'open', bands: ['2.4', '5'], idx: 1 },
  { name: 'IoT', sec: 'wpa2-personal', bands: ['2.4'], idx: 2 },
];

function bssid(n: number, band: Band, idx: number) {
  const last = (band === '2.4' ? 0x00 : 0x08) + idx;
  return `24:5a:4c:1${n}:a0:${last.toString(16).padStart(2, '0')}`;
}

export interface SampleOptions {
  deviceId: string;
  now?: number;
}

export function buildSampleProject(opts: SampleOptions): LowsFile {
  const dev = opts.deviceId;
  const now = opts.now ?? Date.now();
  const rnd = mulberry32(58_0_8);
  const gauss = () => {
    const u = Math.max(1e-9, rnd());
    const v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const project = newProject('Sample — Administration Building', dev, now);
  project.description = 'Demo project with synthetic data (source: sample). Explore heatmaps, issues and the report, then delete it.';
  project.settings.organizationName = 'Example Organization';
  project.settings.preparedBy = 'LOWS sample';
  const pid = project.id;
  const all: AnyRecord[] = [project];
  const R = <K extends RecordKind>(kind: K, data: NewRecord<K>): RecordOf<K> => {
    const rec = makeRecord(kind, pid, dev, data, now);
    all.push(rec);
    return rec;
  };

  const site = R('site', {
    name: 'Main Campus',
    address: '100 Example Way',
    location: { lat: 39.7392, lon: -104.9903 },
    radiusM: 300,
    regulatoryDomain: 'US / FCC',
    channelPlan: { channels24: '1, 6, 11', width24: 20, channels5: '36–64, 100–144, 149–165', width5: 40, dfsEnabled: true, minBasicRateMbps: 12, minRssiDbm: -75, bandSteering: 'Prefer 5 GHz', txPowerPolicy: 'Auto; 5 GHz 14–20 dBm, 2.4 GHz 8–14 dBm' },
  });
  const site2 = R('site', { name: 'North Clinic', location: { lat: 39.78, lon: -104.97 }, radiusM: 200, notes: 'Not surveyed yet.' });
  const building = R('building', { siteId: site.id, name: 'Administration', location: { lat: 39.7392, lon: -104.9903 }, radiusM: 80, construction: 'Steel frame, brick exterior, concrete warehouse wing' });
  const b2 = R('building', { siteId: site2.id, name: 'Clinic' });
  R('floor', { buildingId: b2.id, name: 'Ground', level: 0 });

  const plan = drawSamplePlan();
  const blobId = uuid();
  const cal = calibrateScale({ x: 3 * PX_PER_M, y: 37 * PX_PER_M }, { x: 13 * PX_PER_M, y: 37 * PX_PER_M }, 10, 'm', now);
  const floor = R('floor', {
    buildingId: building.id,
    name: 'Level 1',
    level: 1,
    plan: { blobId, mime: 'image/png', width: plan.width, height: plan.height, fileName: 'sample-level1.png' },
    scale: cal,
    anchors: [
      { px: { x: 2 * PX_PER_M, y: 2 * PX_PER_M }, geo: { lat: 39.73935, lon: -104.99066 }, label: 'NW corner' },
      { px: { x: 62 * PX_PER_M, y: 36 * PX_PER_M }, geo: { lat: 39.73904, lon: -104.98996 }, label: 'SE corner' },
    ],
    ceilingHeightM: 3,
  });

  const walls: WallRecord[] = wallSpecs().map((s) =>
    R('wall', { floorId: floor.id, a: { x: s.a[0] * PX_PER_M, y: s.a[1] * PX_PER_M }, b: { x: s.b[0] * PX_PER_M, y: s.b[1] * PX_PER_M }, material: s.m }),
  );

  AP_SPECS.forEach((a) =>
    R('ap', {
      siteId: site.id,
      name: a.name,
      status: a.status,
      vendor: 'Ubiquiti',
      model: a.status === 'planned' ? 'U7 Pro (proposed)' : 'U6 Pro',
      mac: `24:5a:4c:1${a.n}:a0:00`,
      serial: a.status === 'planned' ? undefined : `F4E2${(1000 + a.n * 37).toString(16).toUpperCase()}`,
      firmware: a.status === 'planned' ? undefined : '6.6.77',
      ip: a.status === 'planned' ? undefined : `10.10.99.${10 + a.n}`,
      floorId: floor.id,
      x: a.x * PX_PER_M,
      y: a.y * PX_PER_M,
      mountHeightM: 3,
      mountType: 'Ceiling',
      switchName: 'IDF1-SW1',
      switchPort: a.status === 'planned' ? undefined : `Gi1/0/${10 + a.n}`,
      poe: '802.3at (30 W)',
      installDate: a.status === 'planned' ? undefined : '2022-06-15',
      radios: [
        { band: '2.4', channel: a.ch24, widthMHz: 20, txPowerDbm: 6, enabled: true },
        { band: '5', channel: a.ch5, widthMHz: 40, txPowerDbm: 12, enabled: true },
      ],
    }),
  );

  for (const s of SSIDS)
    R('ssid', {
      siteId: site.id,
      name: s.name,
      security: s.sec,
      purpose: s.name === 'CorpNet' ? 'Corporate' : s.name === 'Guest' ? 'Guest' : 'IoT',
      eapType: s.name === 'CorpNet' ? 'EAP-TLS' : undefined,
      radiusServers: s.name === 'CorpNet' ? 'NPS-01 10.10.1.20, NPS-02 10.10.1.21' : undefined,
      vlanId: s.name === 'CorpNet' ? '10' : s.name === 'Guest' ? '20' : '30',
      bands: s.bands.length === 2 ? '2.4 + 5 GHz' : '2.4 GHz only',
      roaming: s.name === 'CorpNet' ? '802.11k/v/r' : '802.11k/v',
      pmf: s.name === 'CorpNet' ? 'Required' : 'Optional',
      captivePortal: s.name === 'Guest',
      clientIsolation: s.name !== 'CorpNet',
    });
  for (const [vid, name, cidr, purpose] of [
    ['10', 'Corporate', '10.10.0.0/22', 'Staff devices'],
    ['20', 'Guest', '172.20.0.0/22', 'Internet only'],
    ['30', 'IoT', '10.30.0.0/24', 'Printers, sensors, TVs'],
    ['99', 'Management', '10.10.99.0/24', 'APs, switches'],
  ] as const) {
    R('vlan', { siteId: site.id, vlanId: vid, name, purpose });
    const base = cidr.split('/')[0]!.split('.').slice(0, 3).join('.');
    R('subnet', { siteId: site.id, cidr, name, vlanId: vid, gateway: `${base}.1`, dhcpServer: vid === '20' ? 'Gateway' : 'DC-01 (Windows DHCP)', dhcpRange: `${base}.50 – ${base}.250`, leaseTime: vid === '20' ? '2 h' : '8 h', dns: vid === '20' ? '1.1.1.1, 9.9.9.9' : '10.10.1.10, 10.10.1.11' });
  }
  R('controller', { siteId: site.id, platform: 'UniFi', name: 'UniFi Network (Cloud Gateway)', version: '9.x', hosting: 'Gateway-hosted', ip: '10.10.99.1', rfProfile: 'High-density office' });
  R('circuit', { siteId: site.id, isp: 'Example Fiber Co.', type: 'Fiber DIA', downMbps: 1000, upMbps: 1000, circuitId: 'EXF-000000', handoff: '1G copper, demarc in MDF', supportPhone: '555-0100' });
  R('switch', { siteId: site.id, name: 'IDF1-SW1', model: 'USW-Pro-48-PoE', ip: '10.10.99.2', location: 'IDF 1 (server room)', poeBudgetW: 600, uplink: '10G SFP+ to MDF' });

  // --- simulated survey
  const wallsPx = walls;
  const mpp = 1 / PX_PER_M;
  const simFor = (spec: ApSpec, band: Band): SimAp => ({ id: spec.name, name: spec.name, x: spec.x * PX_PER_M, y: spec.y * PX_PER_M, band, txPowerDbm: band === '2.4' ? 6 : 12, antennaGainDbi: band === '2.4' ? 3 : 5, channel: band === '2.4' ? spec.ch24 : spec.ch5 });
  const neighbor: { sim: SimAp; bssid: string; ssid: string; sec: Security }[] = [
    { sim: { id: 'nb24', name: 'nb', x: -4 * PX_PER_M, y: 10 * PX_PER_M, band: '2.4', txPowerDbm: 20, antennaGainDbi: 3, channel: 6 }, bssid: '9c:53:22:7e:11:40', ssid: 'Suite200-WiFi', sec: 'wpa2-personal' },
    { sim: { id: 'nb5', name: 'nb', x: -4 * PX_PER_M, y: 10 * PX_PER_M, band: '5', txPowerDbm: 20, antennaGainDbi: 5, channel: 36 }, bssid: '9c:53:22:7e:11:48', ssid: 'Suite200-WiFi', sec: 'wpa2-personal' },
  ];
  const laptop: DeviceInfo = { id: 'sample-laptop', name: 'SURVEY-LAPTOP', platform: 'windows', model: 'Sample laptop', adapter: 'Intel Wi-Fi 7 BE200 (sample)', appVersion: '0.1.0' };
  const survey1 = R('survey', { floorId: floor.id, name: 'Baseline survey', mode: 'stop-and-go', surveyor: 'Sample Surveyor', deviceName: laptop.name, startedAt: now - 3 * 86400_000, tag: 'Before' });

  const installed = AP_SPECS.filter((a) => a.status === 'installed');
  const points: PointRecord[] = [];
  let t = survey1.startedAt;
  let idx = 0;
  for (let ym = 4; ym <= 34.5; ym += 3.4) {
    const row: number[] = [];
    for (let xm = 4; xm <= 60.5; xm += 3.5) row.push(xm);
    if (Math.round((ym - 4) / 3.4) % 2 === 1) row.reverse(); // serpentine walk
    for (const xm of row) {
      const x = (xm + (rnd() - 0.5) * 1.2) * PX_PER_M;
      const y = (ym + (rnd() - 0.5) * 1.2) * PX_PER_M;
      const at = { x, y };
      const scan: BssObservation[] = [];
      for (const spec of installed)
        for (const band of ['2.4', '5'] as Band[]) {
          const base = predictRssi(simFor(spec, band), at, mpp, wallsPx, 2);
          for (const s of SSIDS) {
            if (!s.bands.includes(band)) continue;
            const rssi = Math.round(base + gauss() * 2.2);
            if (rssi < -92) continue;
            const ch = band === '2.4' ? spec.ch24 : spec.ch5;
            scan.push({
              bssid: bssid(spec.n, band, s.idx),
              ssid: s.name,
              rssiDbm: rssi,
              channel: ch,
              band,
              frequencyMHz: frequencyFromChannel(ch, band),
              widthMHz: band === '2.4' ? 20 : 40,
              phy: '802.11ax',
              security: s.sec,
              linkQuality: Math.max(0, Math.min(100, 2 * (rssi + 100))),
              stationCount: Math.round(3 + rnd() * 14),
              channelUtilization: Math.round((band === '2.4' ? 38 : 14) + rnd() * 18 + (spec.n === 2 && band === '2.4' ? 22 : 0)),
              apName: spec.name,
              roaming: { k: true, v: true, r: s.name === 'CorpNet' },
              source: 'sample',
            });
          }
        }
      for (const nb of neighbor) {
        const rssi = Math.round(predictRssi(nb.sim, at, mpp, wallsPx, 2) + gauss() * 2.5);
        if (rssi >= -92) scan.push({ bssid: nb.bssid, ssid: nb.ssid, rssiDbm: rssi, channel: nb.sim.channel, band: nb.sim.band, frequencyMHz: frequencyFromChannel(nb.sim.channel!, nb.sim.band), widthMHz: 20, phy: '802.11ac', security: nb.sec, source: 'sample' });
      }
      scan.sort((a, b) => b.rssiDbm - a.rssiDbm);
      // connection: CorpNet, prefer 5 GHz within 8 dB; some points sticky
      const corp = scan.filter((o) => o.ssid === 'CorpNet').map((o) => ({ o, score: o.rssiDbm + (o.band === '5' ? 8 : 0) })).sort((a, b) => b.score - a.score);
      let conn = corp[0]?.o;
      const sticky = idx % 11 === 5 && corp.length > 2;
      if (sticky) {
        const weaker = corp.find((c) => c.o.band === '5' && conn && c.o.rssiDbm <= conn.rssiDbm - 11 && c.o.bssid.slice(0, 14) !== conn.bssid.slice(0, 14));
        if (weaker) conn = weaker.o;
      }
      const p: PointRecord = R('point', {
        surveyId: survey1.id,
        floorId: floor.id,
        x,
        y,
        timestamp: (t += 25_000 + Math.round(rnd() * 15_000)),
        positioning: { method: 'manual', accuracyM: 1 },
        device: laptop,
        surveyor: 'Sample Surveyor',
        scan,
      });
      if (conn && conn.rssiDbm >= -88) {
        const rssi = conn.rssiDbm;
        const rate = rssi >= -55 ? 574 : rssi >= -60 ? 430 : rssi >= -65 ? 287 : rssi >= -70 ? 172 : rssi >= -75 ? 86 : rssi >= -80 ? 34 : 8;
        p.connection = { ssid: 'CorpNet', bssid: conn.bssid, rssiDbm: rssi, noiseDbm: -93 + Math.round(gauss() * 1.5), channel: conn.channel, band: conn.band, widthMHz: conn.widthMHz, phy: '802.11ax', rxRateMbps: rate, txRateMbps: Math.round(rate * 0.8), signalQuality: conn.linkQuality, security: 'wpa2-wpa3-enterprise', source: 'sample' };
        const rtt = Array.from({ length: 8 }, () => Math.max(1, 2 + Math.max(0, -62 - rssi) * 0.9 + Math.abs(gauss()) * (rssi < -72 ? 12 : 2.5)));
        const lossN = rssi < -80 ? Math.round(1 + rnd() * 2) : rssi < -76 ? (rnd() < 0.4 ? 1 : 0) : 0;
        const got = rtt.slice(0, 8 - lossN);
        const avg = got.reduce((s, v) => s + v, 0) / got.length;
        let jit = 0;
        for (let i = 1; i < got.length; i++) jit += Math.abs(got[i]! - got[i - 1]!);
        const down = 400 / (1 + Math.exp(-(rssi + 68) / 4.5)) * (0.85 + rnd() * 0.3);
        p.tests = {
          lan: { target: 'http://SURVEY-LAPTOP:47800/api/ping', method: 'http', samplesMs: got.map((v) => Math.round(v * 10) / 10), sent: 8, received: got.length, avgMs: Math.round(avg * 10) / 10, minMs: Math.min(...got), maxMs: Math.max(...got), jitterMs: Math.round((jit / Math.max(1, got.length - 1)) * 10) / 10, lossPct: Math.round((lossN / 8) * 1000) / 10 },
          throughput: { endpoint: 'LAN (LOWS desktop)', downMbps: Math.round(down * 10) / 10, upMbps: Math.round(down * 0.62 * 10) / 10, durationMs: 3000 },
        };
        p.network = { type: 'wifi', isConnected: true, isInternetReachable: true, ipAddress: `10.10.${Math.floor(idx / 200)}.${50 + (idx % 200)}`, subnet: '255.255.252.0', gateway: '10.10.0.1', gatewaySource: 'site-config' };
      } else {
        p.warnings = ['Not associated to CorpNet at this point'];
        p.network = { type: 'wifi', isConnected: false };
      }
      points.push(p);
      idx++;
    }
  }

  // --- iPad active-test survey (no RF; shows what iOS can measure) + one manual RSSI entry
  const ipad: DeviceInfo = { id: 'sample-ipad', name: 'Surveyor iPad', platform: 'ipados', model: 'iPad Air (sample)', appVersion: '0.1.0' };
  const survey2 = R('survey', { floorId: floor.id, name: 'iPad walk-through (active tests)', mode: 'manual', surveyor: 'Sample Surveyor', deviceName: ipad.name, startedAt: now - 86400_000 });
  let t2 = survey2.startedAt;
  const ipadSpots: [number, number][] = [[6, 6], [16, 12], [26, 6], [38, 13], [47, 18.5], [55, 18.8], [58, 30], [44, 32], [30, 33], [18, 31], [6, 33], [10, 18.5]];
  ipadSpots.forEach(([xm, ym], i) => {
    const near = points.reduce((best, p) => (Math.hypot(p.x - xm * PX_PER_M, p.y - ym * PX_PER_M) < Math.hypot(best.x - xm * PX_PER_M, best.y - ym * PX_PER_M) ? p : best), points[0]!);
    const ref = near.tests;
    const p: PointRecord = R('point', {
      surveyId: survey2.id,
      floorId: floor.id,
      x: xm * PX_PER_M,
      y: ym * PX_PER_M,
      timestamp: (t2 += 40_000),
      positioning: { method: 'manual', accuracyM: 1.5 },
      device: ipad,
      surveyor: 'Sample Surveyor',
      network: { type: 'wifi', isConnected: !!ref, isInternetReachable: !!ref, ipAddress: ref ? `10.10.1.${120 + i}` : undefined, gateway: '10.10.0.1', gatewaySource: 'site-config' },
    });
    if (ref?.lan) {
      p.tests = {
        lan: { ...ref.lan, samplesMs: ref.lan.samplesMs.map((v) => Math.round((v * 1.15 + 1.5) * 10) / 10), avgMs: ref.lan.avgMs != null ? Math.round((ref.lan.avgMs * 1.15 + 1.5) * 10) / 10 : undefined },
        internet: { target: 'https://www.google.com/generate_204', method: 'http', samplesMs: [], sent: 8, received: 8, avgMs: (ref.lan.avgMs ?? 5) + 18, jitterMs: (ref.lan.jitterMs ?? 1) + 1.2, lossPct: ref.lan.lossPct },
        throughput: ref.throughput ? { ...ref.throughput, downMbps: Math.round((ref.throughput.downMbps ?? 0) * 0.8) } : undefined,
        dns: { resolver: 'https://cloudflare-dns.com/dns-query', name: 'example.com', ms: 22 + Math.round(rnd() * 12), method: 'doh' },
      };
    } else {
      p.tests = { lan: { target: 'http://SURVEY-LAPTOP:47800/api/ping', method: 'http', samplesMs: [], sent: 8, received: 0, lossPct: 100 } };
      p.warnings = ['No network connection — tests failed'];
    }
    if (i === 3) {
      p.connection = { ssid: 'CorpNet', bssid: bssid(3, '5', 0), rssiDbm: -58, channel: 149, band: '5', source: 'manual' };
      p.note = 'RSSI read from AirPort Utility Wi-Fi Scanner';
    }
    points.push(p);
  });

  return buildLowsFile(pid, all, { [blobId]: { mime: 'image/png', base64: bytesToBase64(plan.png) } }, 'LOWS 0.1.0 sample', now);
}
