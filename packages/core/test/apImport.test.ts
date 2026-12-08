import { describe, expect, it } from 'vitest';
import { analyzeApInventory, applyApImport, makeRecord, numberIn, parseApInventoryCsv, parseChannel, parseCsv, planApImport, type ApRecord } from '../src';

// Synthetic data in the controller-export layout (names and IPs are made up).
const HEADER = 'Name,IP Address,Mode,Type,5GHz Channel,5GHz Power,5GHz Utilization,5GHz Noise,2.4GHz Channel,2.4GHz Power,2.4GHz Utilization,2.4GHz Noise';
const CSV = [
  HEADER,
  'Lobby-01,192.0.2.10,access,515(indoor),36,10 dBm,4%,-98 dBm,1,4 dBm,38%,-98 dBm',
  'Ward-02,192.0.2.11,access,315(indoor),52+,15 dBm,5%,-94 dBm,5,9 dBm,24%,-96 dBm',
  'Clinic-03,192.0.2.12,access,515(indoor),144-,22 dBm,6%,-98 dBm,6,15 dBm,69%,-97 dBm',
  'Lab-04,192.0.2.13,access,515(indoor),36E,15 dBm,49%,-82 dBm,11,9 dBm,61%,-98 dBm',
].join('\r\n');

describe('CSV reading', () => {
  it('handles quotes, embedded commas, CRLF, BOM and blank lines', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n1,2')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['1', '2'],
    ]);
  });

  it('reads numbers with units', () => {
    expect(numberIn('10 dBm')).toBe(10);
    expect(numberIn('-98 dBm')).toBe(-98);
    expect(numberIn('38%')).toBe(38);
    expect(numberIn('N/A')).toBeUndefined();
    expect(numberIn('')).toBeUndefined();
  });

  it('decodes controller channel notation into channel + width', () => {
    expect(parseChannel('36')).toMatchObject({ channel: 36, widthMHz: 20 });
    expect(parseChannel('52+')).toMatchObject({ channel: 52, widthMHz: 40, label: '52+' });
    expect(parseChannel('144-')).toMatchObject({ channel: 144, widthMHz: 40 });
    expect(parseChannel('36E')).toMatchObject({ channel: 36, widthMHz: 80 });
    expect(parseChannel('36S')).toMatchObject({ channel: 36, widthMHz: 160 });
    expect(parseChannel('100/80')).toMatchObject({ channel: 100, widthMHz: 80 });
    expect(parseChannel('N/A')).toBeUndefined();
    expect(parseChannel('auto')).toBeUndefined();
  });
});

describe('AP inventory CSV', () => {
  it('parses every column of the controller export', () => {
    const r = parseApInventoryCsv(CSV);
    expect(r.error).toBeUndefined();
    expect(r.warnings).toEqual([]);
    expect(r.aps).toHaveLength(4);
    const ward = r.aps.find((a) => a.name === 'Ward-02')!;
    expect(ward).toMatchObject({ ip: '192.0.2.11', mode: 'access', model: '315', environment: 'indoor' });
    expect(ward.radios).toEqual([
      { band: '2.4', channel: 5, widthMHz: 20, channelLabel: '5', txPowerDbm: 9, utilizationPct: 24, noiseDbm: -96 },
      { band: '5', channel: 52, widthMHz: 40, channelLabel: '52+', txPowerDbm: 15, utilizationPct: 5, noiseDbm: -94 },
    ]);
  });

  it('matches headers loosely and in any order, and ignores unknown columns', () => {
    const r = parseApInventoryCsv('ip address,AP Name,2.4 GHz channel,Uptime\n198.51.100.1,Hall,11,3d');
    expect(r.error).toBeUndefined();
    expect(r.ignored).toEqual(['Uptime']);
    expect(r.aps[0]).toMatchObject({ name: 'Hall', ip: '198.51.100.1', radios: [{ band: '2.4', channel: 11, widthMHz: 20 }] });
  });

  it('explains files it cannot use', () => {
    expect(parseApInventoryCsv('').error).toMatch(/empty/);
    expect(parseApInventoryCsv('Foo,Bar\n1,2').error).toMatch(/No "Name" column/);
    expect(parseApInventoryCsv(HEADER).error).toMatch(/No AP rows/);
  });

  it('warns about skipped rows, duplicates and impossible values', () => {
    const r = parseApInventoryCsv([HEADER, ',192.0.2.1,access', 'A,192.0.2.2,access,515,36,10 dBm,150%,5 dBm,zz,,,', 'A,192.0.2.3,access,515,40,,,,,,,'].join('\n'));
    expect(r.aps).toHaveLength(1);
    expect(r.aps[0]!.ip).toBe('192.0.2.3');
    expect(r.warnings.join('\n')).toMatch(/Line 2: no AP name/);
    expect(r.warnings.join('\n')).toMatch(/utilization 150 %/);
    expect(r.warnings.join('\n')).toMatch(/noise 5 dBm is implausible/);
    expect(r.warnings.join('\n')).toMatch(/channel “zz” not understood/);
    expect(r.warnings.join('\n')).toMatch(/appears more than once/);
  });
});

describe('importing into the inventory', () => {
  const existing = (): ApRecord =>
    makeRecord('ap', 'p1', 'dev', {
      siteId: 's1',
      name: 'lobby-01',
      status: 'installed',
      floorId: 'f1',
      x: 120,
      y: 80,
      mac: 'aa:bb:cc:dd:ee:f0',
      notes: 'above ceiling tile',
      radios: [
        { band: '5', channel: 149, widthMHz: 20, txPowerDbm: 18, enabled: true },
        { band: '6', channel: 37, widthMHz: 80, txPowerDbm: 14, enabled: false },
      ],
    }, 1000);

  it('updates by name (case-insensitive), creates the rest, and keeps placement and other fields', () => {
    const old = existing();
    const parsed = parseApInventoryCsv(CSV).aps;
    const plan = planApImport([old], parsed);
    expect(plan.update.map((u) => u.ap.id)).toEqual([old.id]);
    expect(plan.create.map((c) => c.name)).toEqual(['Ward-02', 'Clinic-03', 'Lab-04']);
    expect(plan.missing).toEqual([]);

    const recs = applyApImport(plan, { projectId: 'p1', siteId: 's1', deviceId: 'dev', source: 'aps.csv', now: 5000 });
    expect(recs).toHaveLength(4);
    const upd = recs.find((r) => r.id === old.id)!;
    expect(upd).toMatchObject({ name: 'lobby-01', floorId: 'f1', x: 120, y: 80, mac: 'aa:bb:cc:dd:ee:f0', notes: 'above ceiling tile', ip: '192.0.2.10', model: '515 (indoor)', mode: 'access', statsAt: 5000, statsSource: 'aps.csv', updatedAt: 5000 });
    expect(upd.radios).toEqual([
      { band: '2.4', channel: 1, widthMHz: 20, channelLabel: '1', txPowerDbm: 4, utilizationPct: 38, noiseDbm: -98, enabled: true },
      { band: '5', channel: 36, widthMHz: 20, channelLabel: '36', txPowerDbm: 10, utilizationPct: 4, noiseDbm: -98, enabled: true },
      { band: '6', channel: 37, widthMHz: 80, txPowerDbm: 14, enabled: false },
    ]);
    const created = recs.find((r) => r.name === 'Ward-02')!;
    expect(created).toMatchObject({ kind: 'ap', projectId: 'p1', siteId: 's1', status: 'installed', ip: '192.0.2.11' });
    expect(created.floorId).toBeUndefined();
  });

  it('is idempotent: importing the same file twice creates nothing new', () => {
    const first = applyApImport(planApImport([], parseApInventoryCsv(CSV).aps), { projectId: 'p1', siteId: 's1', deviceId: 'dev', source: 'aps.csv', now: 1 });
    const plan = planApImport(first, parseApInventoryCsv(CSV).aps);
    expect(plan.create).toHaveLength(0);
    expect(plan.update).toHaveLength(4);
  });

  it('lists inventory APs that are not in the file without touching them', () => {
    const plan = planApImport([existing()], parseApInventoryCsv([HEADER, 'Other,192.0.2.99,access,515,36,10,1%,-95,1,4,1%,-95'].join('\n')).aps);
    expect(plan.missing.map((a) => a.name)).toEqual(['lobby-01']);
    expect(applyApImport(plan, { projectId: 'p1', siteId: 's1', deviceId: 'dev', source: 'x', now: 2 })).toHaveLength(1);
  });
});

describe('inventory analysis', () => {
  const aps = applyApImport(planApImport([], parseApInventoryCsv(CSV).aps), { projectId: 'p1', siteId: 's1', deviceId: 'dev', source: 'aps.csv', now: 1 });
  const issues = analyzeApInventory(aps);
  const find = (re: RegExp) => issues.find((i) => re.test(i.title));

  it('flags 2.4 GHz channels outside 1/6/11', () => {
    const i = find(/overlapping channels/)!;
    expect(i.severity).toBe('warning');
    expect(i.detail).toMatch(/Channel 5 /);
    expect(i.detail).toMatch(/Ward-02/);
    expect(i.detail).not.toMatch(/Lobby-01/);
  });

  it('flags high utilization per band using controller values', () => {
    const i = find(/High 2\.4 GHz channel utilization/)!;
    expect(i.title).toMatch(/2 APs, max 69 %/);
    expect(i.detail).toMatch(/Clinic-03, Lab-04/);
    expect(find(/High 5 GHz/)).toBeUndefined();
  });

  it('flags an elevated noise floor', () => {
    const i = find(/noise floor/)!;
    expect(i.title).toMatch(/5 GHz noise floor \(1 AP, up to -82 dBm\)/);
    expect(i.detail).toMatch(/Lab-04/);
  });

  it('flags 2.4 GHz power that is not below 5 GHz', () => {
    expect(find(/2\.4 GHz power not below 5 GHz/)).toBeUndefined();
    const hot = analyzeApInventory(
      applyApImport(planApImport([], parseApInventoryCsv([HEADER, 'Hot,192.0.2.20,access,515,36,15 dBm,1%,-95,6,15 dBm,1%,-95'].join('\n')).aps), { projectId: 'p', siteId: 's', deviceId: 'd', source: 'x' }),
    );
    expect(hot.map((i) => i.title)).toEqual(['2.4 GHz power not below 5 GHz (1 AP)']);
  });

  it('ignores removed and spare APs and disabled radios', () => {
    expect(analyzeApInventory(aps.map((a) => ({ ...a, status: 'spare' as const })))).toEqual([]);
    expect(analyzeApInventory(aps.map((a) => ({ ...a, radios: a.radios?.map((r) => ({ ...r, enabled: false })) })))).toEqual([]);
  });
});
