import { describe, expect, it } from 'vitest';
import {
  analyzeFloor,
  apGroupKey,
  bandFromFrequency,
  buildLowsFile,
  buildReportHtml,
  buildSampleProject,
  channelFromFrequency,
  channelsCovered,
  coChannel,
  computeComparison,
  computeHeatmap,
  csvEscape,
  frequencyFromChannel,
  ImportError,
  makeRecord,
  manifest,
  matchAp,
  mergeRecords,
  metricValue,
  newProject,
  normalizeBssid,
  parseIes,
  parseLowsFile,
  parseNetshInterfaces,
  parseNetshNetworks,
  netshNeedsLocation,
  planSync,
  pointsCsv,
  observationsCsv,
  ProjectIndex,
  qualityToDbm,
  remapIds,
  securityFromAkms,
  tombstone,
  touch,
  uuid,
  validateField,
  coerceField,
  FORMS,
  imageSize,
  base64ToBytes,
  type AnyRecord,
  type PointRecord,
} from '../src';

describe('RF helpers', () => {
  it('maps frequencies and channels', () => {
    expect(channelFromFrequency(2412)).toBe(1);
    expect(channelFromFrequency(2484)).toBe(14);
    expect(channelFromFrequency(5180)).toBe(36);
    expect(channelFromFrequency(5955)).toBe(1);
    expect(channelFromFrequency(5935)).toBe(2);
    expect(bandFromFrequency(5955)).toBe('6');
    expect(bandFromFrequency(5745)).toBe('5');
    expect(frequencyFromChannel(149, '5')).toBe(5745);
    expect(frequencyFromChannel(37, '6')).toBe(6135);
  });
  it('co-channel logic incl. channel width', () => {
    expect(coChannel({ channel: 1, band: '2.4' }, { channel: 3, band: '2.4' })).toBe(true);
    expect(coChannel({ channel: 1, band: '2.4' }, { channel: 6, band: '2.4' })).toBe(false);
    expect(coChannel({ channel: 36, band: '5', widthMHz: 80 }, { channel: 44, band: '5', widthMHz: 20 })).toBe(true);
    expect(coChannel({ channel: 36, band: '5', widthMHz: 40 }, { channel: 44, band: '5', widthMHz: 40 })).toBe(false);
    expect(channelsCovered(44, '5', 80)).toEqual([36, 40, 44, 48]);
  });
  it('normalizes and groups BSSIDs', () => {
    expect(normalizeBssid('AA-BB-CC-DD-EE-FF')).toBe('aa:bb:cc:dd:ee:ff');
    expect(apGroupKey('24:5a:4c:11:a0:08')).toBe(apGroupKey('24:5a:4c:11:a0:01'));
    expect(apGroupKey('26:5a:4c:11:a0:08')).toBe(apGroupKey('24:5a:4c:11:a0:01')); // locally administered
  });
  it('converts Windows quality to dBm', () => {
    expect(qualityToDbm(100)).toBe(-50);
    expect(qualityToDbm(0)).toBe(-100);
    expect(qualityToDbm(70)).toBe(-65);
  });
  it('parses 802.11 information elements', () => {
    const ies = Uint8Array.from([
      0, 4, 0x43, 0x6f, 0x72, 0x70, // SSID "Corp"
      11, 5, 5, 0, 128, 0, 0, // BSS load: 5 stations, 50 %
      48, 20, 1, 0, 0x00, 0x0f, 0xac, 4, 1, 0, 0x00, 0x0f, 0xac, 4, 1, 0, 0x00, 0x0f, 0xac, 1, 0, 0, // RSN 802.1X
      54, 3, 0x12, 0x34, 0x01, // mobility domain (11r)
      61, 22, 36, 0x05, ...new Array(20).fill(0), // HT op: primary 36, secondary above, 40 MHz
      192, 5, 1, 42, 0, 0, 0, // VHT 80 MHz
      70, 5, 0x02, 0, 0, 0, 0, // RM caps (11k)
      127, 3, 0, 0, 0x08, // ext caps BSS transition (11v)
    ]);
    const p = parseIes(ies, true, '5');
    expect(p.ssid).toBe('Corp');
    expect(p.channel).toBe(36);
    expect(p.widthMHz).toBe(80);
    expect(p.security).toBe('wpa2-enterprise');
    expect(p.stationCount).toBe(5);
    expect(p.channelUtilization).toBe(50);
    expect(p.roaming).toEqual({ k: true, v: true, r: true });
    expect(p.standards).toContain('802.11ac');
  });
  it('maps AKMs to security labels', () => {
    expect(securityFromAkms([2, 8], false, true)).toBe('wpa2-wpa3-personal');
    expect(securityFromAkms([8], false, true)).toBe('wpa3-personal');
    expect(securityFromAkms([18], false, true)).toBe('owe');
    expect(securityFromAkms(null, true, true)).toBe('wpa-personal');
    expect(securityFromAkms(null, false, true)).toBe('wep');
    expect(securityFromAkms(null, false, false)).toBe('open');
  });
  it('parses netsh output and detects the location block', () => {
    const iface = `
There is 1 interface on the system:

    Name                   : Wi-Fi
    Description            : Intel(R) Wi-Fi 6E AX211 160MHz
    GUID                   : 1234
    Physical address       : aa:bb:cc:dd:ee:ff
    State                  : connected
    SSID                   : CorpNet
    AP BSSID               : 24:5a:4c:11:a0:08
    Band                   : 5 GHz
    Channel                : 36
    Radio type             : 802.11ax
    Authentication         : WPA2-Enterprise
    Receive rate (Mbps)    : 573.5
    Transmit rate (Mbps)   : 480
    Signal                 : 84%
    Rssi                   : -58
`;
    const i = parseNetshInterfaces(iface);
    expect(i[0]).toMatchObject({ ssid: 'CorpNet', channel: 36, band: '5', signalPct: 84, rssiDbm: -58, receiveRateMbps: 573.5 });
    const nets = `
SSID 1 : CorpNet
    Network type            : Infrastructure
    Authentication          : WPA2-Enterprise
    Encryption              : CCMP
    BSSID 1                 : 24:5a:4c:11:a0:08
         Signal             : 80%
         Radio type         : 802.11ax
         Band               : 5 GHz
         Channel            : 36
         Connected Stations : 7
    BSSID 2                 : 24:5a:4c:12:a0:00
         Signal             : 40%
         Radio type         : 802.11ax
         Channel            : 6

SSID 2 :
    Authentication          : Open
    BSSID 1                 : 11:22:33:44:55:66
         Signal             : 10%
         Channel            : 11
`;
    const obs = parseNetshNetworks(nets);
    expect(obs).toHaveLength(3);
    expect(obs[0]).toMatchObject({ ssid: 'CorpNet', rssiDbm: -60, band: '5', channel: 36, stationCount: 7, security: 'wpa2-enterprise', source: 'netsh' });
    expect(obs[1]).toMatchObject({ band: '2.4', channel: 6, rssiDbm: -80 });
    expect(obs[2]).toMatchObject({ ssid: '', security: 'open' });
    expect(netshNeedsLocation('Network shell commands need location permission to access WLAN information.')).toBe(true);
    expect(netshNeedsLocation(iface)).toBe(false);
  });
});

describe('sample project, heatmaps & analysis', () => {
  const file = buildSampleProject({ deviceId: 'test', now: 1_750_000_000_000 });
  const idx = new ProjectIndex(file.records);
  const floor = idx.all('floor').find((f) => f.plan)!;
  const site = idx.sites().find((s) => s.name === 'Main Campus')!;
  const points = idx.floorPoints(floor.id);
  const aps = idx.siteItems('ap', site.id);
  const ssids = idx.siteItems('ssid', site.id);
  const settings = idx.project!.settings;

  it('is deterministic and self-consistent', () => {
    const again = buildSampleProject({ deviceId: 'test', now: 1_750_000_000_000 });
    const ptsA = file.records.filter((r) => r.kind === 'point') as PointRecord[];
    const ptsB = again.records.filter((r) => r.kind === 'point') as PointRecord[];
    expect(ptsA.map((p) => p.scan?.[0]?.rssiDbm)).toEqual(ptsB.map((p) => p.scan?.[0]?.rssiDbm));
    expect(points.length).toBeGreaterThan(100);
    const blob = file.blobs[floor.plan!.blobId]!;
    expect(imageSize(base64ToBytes(blob.base64))).toMatchObject({ width: floor.plan!.width, height: floor.plan!.height });
    expect(blob.base64.length).toBeLessThan(400_000); // compressed
  });
  it('labels every RF value honestly as sample data', () => {
    for (const p of points) for (const o of p.scan ?? []) expect(o.source).toBe('sample');
  });
  it('renders an RSSI heatmap with coverage stats', () => {
    const h = computeHeatmap({ floor, points, aps, metric: 'rssi', filter: {}, settings });
    expect(h.imageUri).toMatch(/^data:image\/png;base64,/);
    expect(h.warnings).toEqual([]);
    expect(h.stats.meetsTargetShare).toBeGreaterThan(0.5);
    expect(h.stats.meetsTargetShare).toBeLessThan(1);
  });
  it('filters by band and SSID', () => {
    const p = points.find((x) => x.scan?.length)!;
    const all = metricValue(p, 'rssi', aps, {}, -82)!;
    const b24 = metricValue(p, 'rssi', aps, { band: '2.4' }, -82);
    const iot = metricValue(p, 'rssi', aps, { ssid: 'IoT' }, -82);
    expect(all).toBeGreaterThanOrEqual(b24 ?? -999);
    expect(all).toBeGreaterThanOrEqual(iot ?? -999);
    expect(metricValue(p, 'rssi', aps, { ssid: 'NoSuchSSID' }, -82)).toBeUndefined();
  });
  it('never presents active tests as dBm', () => {
    const h = computeHeatmap({ floor, points, aps, metric: 'latency', filter: {}, settings });
    expect(h.scale.unit).toBe('ms');
  });
  it('finds the designed-in problems', () => {
    const issues = analyzeFloor({ floor, points, aps, ssids, settings });
    const titles = issues.map((i) => i.title).join(' | ');
    expect(titles).toMatch(/Dead zone|Weak coverage/);
    expect(titles).toMatch(/2\.4 GHz overlapping channels/);
    expect(titles).toMatch(/Sticky-client/);
    expect(titles).toMatch(/Open SSID/);
    expect(issues[0]!.severity).toBe('critical');
  });
  it('compares two surveys', () => {
    const half = points.filter((p) => p.x < 30 * 20);
    const boosted = half.map((p) => ({ ...p, scan: p.scan?.map((o) => ({ ...o, rssiDbm: o.rssiDbm + 6 })) }));
    const c = computeComparison({ floor, aps, metric: 'rssi', filter: {}, settings }, half, boosted);
    expect(c.meanDelta).toBeGreaterThan(4);
    expect(c.improvedShare).toBeGreaterThan(0.8);
  });
  it('builds a report and CSVs', () => {
    const planImages = { [floor.plan!.blobId]: 'data:image/png;base64,' + file.blobs[floor.plan!.blobId]!.base64 };
    const html = buildReportHtml(idx, planImages, { metrics: ['rssi', 'latency'], includeRawData: true, includeApLabels: true, includeNetwork: true, generatedAt: 0 });
    expect(html).toContain('Executive summary');
    expect(html).toContain('AP inventory');
    expect(html).toContain('<svg');
    expect(html).toContain('active test — not RF');
    const csv = pointsCsv(points, idx.all('floor'), idx.all('survey'), aps);
    expect(csv.split('\r\n').length).toBeGreaterThan(points.length);
    expect(observationsCsv(points, idx.all('floor'))).toContain('rssi_dbm');
  });
  it('handles a floor with zero, one and two points', () => {
    for (const n of [0, 1, 2]) {
      const h = computeHeatmap({ floor, points: points.slice(0, n), aps, metric: 'rssi', filter: {}, settings });
      if (n === 0) expect(h.imageUri).toBeNull();
      else expect(h.warnings.join(' ')).toMatch(/Only/);
      expect(() => analyzeFloor({ floor, points: points.slice(0, n), aps, ssids, settings })).not.toThrow();
    }
  });
  it('matches observations to inventory APs', () => {
    expect(matchAp('24:5a:4c:11:a0:09', aps)?.name).toBe('AP-101');
    expect(matchAp('9c:53:22:7e:11:40', aps)).toBeUndefined();
  });
});

describe('sync', () => {
  const p = newProject('P', 'devA', 1000);
  const site = makeRecord('site', p.id, 'devA', { name: 'S' }, 1000);
  it('last writer wins with deterministic tie-break, tombstones propagate', () => {
    const a = touch(site, { name: 'A-edit' }, 'devA', 2000);
    const b = touch(site, { name: 'B-edit' }, 'devB', 3000);
    const m = mergeRecords([p, a], [p, b]);
    expect((m.merged.find((r) => r.id === site.id) as typeof site).name).toBe('B-edit');
    expect(m.toLocal.map((r) => r.id)).toEqual([site.id]);
    const tie1 = touch(site, { name: 'x' }, 'devA', 5000);
    const tie2 = touch(site, { name: 'y' }, 'devB', 5000);
    const r1 = mergeRecords([tie1], [tie2]).merged[0] as typeof site;
    const r2 = mergeRecords([tie2], [tie1]).merged[0] as typeof site;
    expect(r1.name).toBe(r2.name);
    const del = tombstone(a, 'devA', 9000);
    expect(mergeRecords([del], [b]).merged[0]!.deleted).toBe(true);
  });
  it('touch is monotonic even with a slow clock', () => {
    const t = touch(site, { name: 'z' }, 'devA', 10);
    expect(t.updatedAt).toBeGreaterThan(site.updatedAt);
  });
  it('plans a manifest-based sync', () => {
    const newer = touch(site, { name: 'new' }, 'devA', 5000);
    const other = makeRecord('site', p.id, 'devB', { name: 'Other' }, 1000);
    const plan = planSync([p, newer], manifest([p, site, other]));
    expect(plan.send.map((r) => r.id)).toEqual([site.id]);
    expect(plan.request).toEqual([other.id]);
  });
});

describe('file format', () => {
  const file = buildSampleProject({ deviceId: 'test', now: 1 });
  it('round-trips', () => {
    const { file: back, warnings } = parseLowsFile(JSON.stringify(file));
    expect(warnings).toEqual([]);
    expect(back.records.length).toBe(file.records.length);
  });
  it('rejects garbage with friendly errors', () => {
    expect(() => parseLowsFile('{not json')).toThrow(ImportError);
    expect(() => parseLowsFile('{"hello":1}')).toThrow(/not a LOWS project/);
    expect(() => parseLowsFile(JSON.stringify({ format: 'lows-project', version: 99 }))).toThrow(/newer LOWS/);
    expect(() => parseLowsFile(JSON.stringify({ ...file, records: [] }))).toThrow(/no project record/);
  });
  it('skips individually corrupt records and reports them', () => {
    const recs = [...file.records] as unknown[];
    recs.push({ kind: 'point', id: 'bad', projectId: file.projectId });
    const { file: back, warnings } = parseLowsFile(JSON.stringify({ ...file, records: recs }));
    expect(back.records.length).toBe(file.records.length);
    expect(warnings.join()).toMatch(/Skipped record/);
  });
  it('migrates v0 files', () => {
    const pid = uuid();
    const v0 = {
      format: 'lows-project',
      exportedAt: 1,
      projectId: pid,
      records: [
        { id: pid, kind: 'project', projectId: pid, updatedAt: 1, name: 'Old', settings: { unit: 'm' } },
        { id: 'pt', kind: 'point', projectId: pid, updatedAt: 1, surveyId: 's', floorId: 'f', x: 1, y: 2, timestamp: 1, rssi: -61, ssid: 'X' },
      ],
    };
    const { file: f } = parseLowsFile(JSON.stringify(v0));
    const pt = f.records.find((r) => r.kind === 'point') as PointRecord;
    expect(pt.connection).toMatchObject({ rssiDbm: -61, ssid: 'X', source: 'manual' });
    const proj = f.records.find((r) => r.kind === 'project') as AnyRecord & { settings: { thresholds: { fair: number }; unit: string } };
    expect(proj.settings.thresholds.fair).toBe(-67);
    expect(proj.settings.unit).toBe('m');
  });
  it('remaps ids for import-as-copy while keeping references', () => {
    const copy = remapIds(file, uuid);
    const idx = new ProjectIndex(copy.records);
    expect(copy.projectId).not.toBe(file.projectId);
    const floor = idx.all('floor').find((f) => f.plan)!;
    expect(idx.floorPoints(floor.id).length).toBeGreaterThan(100);
    expect(idx.get('building', floor.buildingId)).toBeDefined();
  });
  it('rebuilds a file with blobs', () => {
    const f2 = buildLowsFile(file.projectId, file.records, file.blobs);
    expect(Object.keys(f2.blobs)).toHaveLength(1);
  });
});

describe('forms & CSV', () => {
  it('validates and coerces fields', () => {
    const fields = FORMS.ap!.fields;
    const mac = fields.find((f) => f.key === 'mac')!;
    expect(validateField(mac, 'zz')).toMatch(/aa:bb/);
    expect(validateField(mac, 'aa:bb:cc:dd:ee:ff')).toBeNull();
    const name = fields.find((f) => f.key === 'name')!;
    expect(validateField(name, '')).toMatch(/required/);
    const list = fields.find((f) => f.key === 'bssids')!;
    expect(coerceField(list, 'a\nb, c')).toEqual(['a', 'b', 'c']);
    const h = fields.find((f) => f.key === 'mountHeightM')!;
    expect(coerceField(h, '3,5')).toBe(3.5);
  });
  it('escapes CSV and blocks formula injection', () => {
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvEscape(-67)).toBe('-67');
    expect(csvEscape(undefined)).toBe('');
  });
});

describe('ProjectIndex cascade', () => {
  it('collects descendants when deleting a floor with data', () => {
    const file = buildSampleProject({ deviceId: 't', now: 1 });
    const idx = new ProjectIndex(file.records);
    const floor = idx.all('floor').find((f) => f.plan)!;
    const d = idx.descendants(floor.id);
    expect(d.filter((r) => r.kind === 'point').length).toBe(idx.floorPoints(floor.id).length);
    expect(d.some((r) => r.kind === 'survey')).toBe(true);
    expect(d.some((r) => r.kind === 'wall')).toBe(true);
  });
});
