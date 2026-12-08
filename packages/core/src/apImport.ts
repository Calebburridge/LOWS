/**
 * Import an AP list exported from a wireless controller (CSV) into the AP
 * inventory, and analyze the radio settings it contains.
 *
 * The expected layout is the one used by Aruba-style controller exports:
 *
 *   Name,IP Address,Mode,Type,5GHz Channel,5GHz Power,5GHz Utilization,5GHz Noise,
 *   2.4GHz Channel,2.4GHz Power,2.4GHz Utilization,2.4GHz Noise
 *
 * Headers are matched loosely (case, spaces and punctuation ignored), columns
 * may come in any order, 6 GHz columns are understood too, and optional
 * MAC / Serial / Model columns are picked up when present.
 */
import type { ApRecord, Band, Id, RadioConfig } from './model';
import type { Issue } from './analysis';
import { makeRecord, touch } from './records';

// ---------------------------------------------------------------------------
// CSV reading

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF/LF, optional BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9.]/g, '');

const ALIASES: Record<'name' | 'ip' | 'mode' | 'type' | 'mac' | 'serial' | 'status', string[]> = {
  name: ['name', 'apname', 'accesspoint', 'ap'],
  ip: ['ipaddress', 'ip', 'apip', 'managementip'],
  mode: ['mode', 'apmode'],
  type: ['type', 'model', 'aptype', 'apmodel'],
  mac: ['mac', 'macaddress', 'wiredmac', 'ethernetmac', 'basemac'],
  serial: ['serial', 'serialnumber', 'serialno', 'sn'],
  status: ['status', 'state'],
};

const BAND_COL = /^(2\.4|2|5|6)ghz(channel|chan|power|txpower|eirp|utilization|util|channelutilization|noise|noisefloor)$/;

type RadioField = 'channel' | 'power' | 'util' | 'noise';

// ---------------------------------------------------------------------------
// Value parsing

const EMPTY = /^(|-|--|n\/?a|none|null|disabled|off)$/i;

/** First number in a string like "10 dBm", "-98 dBm", "38%". */
export function numberIn(v: string | undefined): number | undefined {
  if (v == null || EMPTY.test(v.trim())) return undefined;
  const m = /-?\d+(?:\.\d+)?/.exec(v);
  return m ? Number(m[0]) : undefined;
}

/**
 * Channel cells as controllers write them:
 *  - "36"      → 20 MHz
 *  - "52+" / "144-" → 40 MHz (secondary channel above / below; Aruba notation)
 *  - "36E"     → 80 MHz (Aruba)
 *  - "36S"     → 160 MHz (Aruba)
 *  - "36/80", "36 (80 MHz)", "36@80" → explicit width
 */
export function parseChannel(v: string | undefined): { channel: number; widthMHz?: number; label: string } | undefined {
  if (v == null || EMPTY.test(v.trim())) return undefined;
  const label = v.trim();
  const m = /^(\d{1,3})\s*([+-]|e|s)?(?:\s*(?:\/|@|\()\s*(20|40|80|160|320)\s*(?:mhz)?\)?)?/i.exec(label);
  if (!m) return undefined;
  const channel = Number(m[1]);
  const suffix = m[2]?.toLowerCase();
  const explicit = m[3] ? Number(m[3]) : undefined;
  const widthMHz = explicit ?? (suffix === '+' || suffix === '-' ? 40 : suffix === 'e' ? 80 : suffix === 's' ? 160 : 20);
  return { channel, widthMHz, label };
}

/** "515(indoor)" → { model: "515", environment: "indoor" } */
function splitType(v: string): { model?: string; environment?: string } {
  const t = v.trim();
  if (!t) return {};
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(t);
  return m ? { model: m[1]!.trim() || undefined, environment: m[2]!.trim() || undefined } : { model: t };
}

// ---------------------------------------------------------------------------
// Parsing the whole file

export interface ParsedAp {
  /** 1-based line in the file, for messages */
  line: number;
  name: string;
  ip?: string;
  mode?: string;
  model?: string;
  environment?: string;
  mac?: string;
  serial?: string;
  radios: RadioConfig[];
}

export interface ApCsvResult {
  aps: ParsedAp[];
  /** Columns that were recognized, in file order */
  columns: string[];
  /** Columns that were ignored */
  ignored: string[];
  warnings: string[];
  /** Fatal problem: nothing can be imported */
  error?: string;
}

export function parseApInventoryCsv(text: string): ApCsvResult {
  const rows = parseCsv(text);
  const empty: ApCsvResult = { aps: [], columns: [], ignored: [], warnings: [] };
  if (!rows.length) return { ...empty, error: 'The file is empty.' };
  const header = rows[0]!.map((h) => h.trim());
  const col: Partial<Record<keyof typeof ALIASES, number>> = {};
  const radioCol: { band: Band; field: RadioField; idx: number }[] = [];
  const columns: string[] = [];
  const ignored: string[] = [];
  header.forEach((h, idx) => {
    const n = norm(h);
    const key = (Object.keys(ALIASES) as (keyof typeof ALIASES)[]).find((k) => ALIASES[k].includes(n));
    if (key && col[key] == null) {
      col[key] = idx;
      columns.push(h);
      return;
    }
    const b = BAND_COL.exec(n);
    if (b) {
      const band: Band = b[1] === '6' ? '6' : b[1] === '5' ? '5' : '2.4';
      const f = b[2]!;
      const field: RadioField = f.startsWith('chan') && !f.includes('util') ? 'channel' : f.includes('util') ? 'util' : f.startsWith('noise') ? 'noise' : 'power';
      radioCol.push({ band, field, idx });
      columns.push(h);
      return;
    }
    if (h) ignored.push(h);
  });
  if (col.name == null)
    return {
      ...empty,
      ignored,
      error: `No "Name" column found. The first row must be the header, e.g. Name,IP Address,Mode,Type,5GHz Channel,5GHz Power,… (found: ${header.slice(0, 6).join(', ')}${header.length > 6 ? ', …' : ''}).`,
    };

  const warnings: string[] = [];
  const byName = new Map<string, ParsedAp>();
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r]!;
    const cell = (i: number | undefined) => (i == null ? undefined : (cells[i] ?? '').trim() || undefined);
    const line = r + 1;
    const name = cell(col.name);
    if (!name) {
      warnings.push(`Line ${line}: no AP name — skipped.`);
      continue;
    }
    const radios = new Map<Band, RadioConfig>();
    for (const rc of radioCol) {
      const raw = cell(rc.idx);
      if (raw == null) continue;
      const radio = radios.get(rc.band) ?? { band: rc.band };
      if (rc.field === 'channel') {
        const ch = parseChannel(raw);
        if (ch) Object.assign(radio, { channel: ch.channel, widthMHz: ch.widthMHz, channelLabel: ch.label });
        else if (!EMPTY.test(raw)) warnings.push(`Line ${line} (${name}): ${rc.band} GHz channel “${raw}” not understood.`);
      } else {
        const n = numberIn(raw);
        if (n == null) continue;
        if (rc.field === 'power') radio.txPowerDbm = n;
        else if (rc.field === 'util') {
          if (n < 0 || n > 100) warnings.push(`Line ${line} (${name}): ${rc.band} GHz utilization ${n} % is out of range — ignored.`);
          else radio.utilizationPct = n;
        } else {
          if (n > 0 || n < -130) warnings.push(`Line ${line} (${name}): ${rc.band} GHz noise ${n} dBm is implausible — ignored.`);
          else radio.noiseDbm = n;
        }
      }
      radios.set(rc.band, radio);
    }
    const t = splitType(cell(col.type) ?? '');
    const ap: ParsedAp = {
      line,
      name,
      ip: cell(col.ip),
      mode: cell(col.mode),
      model: t.model,
      environment: t.environment,
      mac: cell(col.mac)?.toLowerCase(),
      serial: cell(col.serial),
      // A radio with nothing but an empty channel is treated as absent.
      radios: [...radios.values()].filter((x) => x.channel != null || x.txPowerDbm != null || x.utilizationPct != null || x.noiseDbm != null).sort((a, b) => Number(a.band) - Number(b.band)),
    };
    const key = name.toLowerCase();
    if (byName.has(key)) warnings.push(`Line ${line}: “${name}” appears more than once — the last row is used.`);
    byName.set(key, ap);
  }
  if (!byName.size) return { ...empty, columns, ignored, warnings, error: 'No AP rows found under the header.' };
  return { aps: [...byName.values()], columns, ignored, warnings };
}

// ---------------------------------------------------------------------------
// Merging into the inventory

export interface ApImportPlan {
  create: ParsedAp[];
  update: { ap: ApRecord; row: ParsedAp }[];
  /** Inventory APs on this site that are not in the file (left untouched) */
  missing: ApRecord[];
}

/** APs are matched to the existing inventory of the site by name (case-insensitive). */
export function planApImport(existing: ApRecord[], parsed: ParsedAp[]): ApImportPlan {
  const live = existing.filter((a) => !a.deleted);
  const byName = new Map(live.map((a) => [a.name.trim().toLowerCase(), a]));
  const plan: ApImportPlan = { create: [], update: [], missing: [] };
  const seen = new Set<Id>();
  for (const row of parsed) {
    const hit = byName.get(row.name.toLowerCase());
    if (hit) {
      plan.update.push({ ap: hit, row });
      seen.add(hit.id);
    } else plan.create.push(row);
  }
  plan.missing = live.filter((a) => !seen.has(a.id));
  return plan;
}

function mergeRadios(old: RadioConfig[] | undefined, fresh: RadioConfig[]): RadioConfig[] {
  const out = new Map<Band, RadioConfig>((old ?? []).map((r) => [r.band, r]));
  for (const r of fresh) {
    const prev = out.get(r.band);
    // Controller values replace what was there; anything the file doesn't say is kept.
    out.set(r.band, { ...prev, ...r, enabled: prev?.enabled ?? true });
  }
  return [...out.values()].sort((a, b) => Number(a.band) - Number(b.band));
}

function rowFields(row: ParsedAp, source: string, now: number): Partial<ApRecord> {
  const f: Partial<ApRecord> = { statsAt: now, statsSource: source };
  if (row.ip) f.ip = row.ip;
  if (row.mode) f.mode = row.mode;
  if (row.model) f.model = row.environment ? `${row.model} (${row.environment})` : row.model;
  if (row.mac) f.mac = row.mac;
  if (row.serial) f.serial = row.serial;
  return f;
}

/** Turn a plan into records ready to write. Placement, BSSIDs, notes etc. of existing APs are kept. */
export function applyApImport(plan: ApImportPlan, opts: { projectId: Id; siteId: Id; deviceId: string; source: string; now?: number }): ApRecord[] {
  const now = opts.now ?? Date.now();
  const out: ApRecord[] = [];
  for (const row of plan.create) {
    out.push(
      makeRecord(
        'ap',
        opts.projectId,
        opts.deviceId,
        { siteId: opts.siteId, name: row.name, status: 'installed', ...rowFields(row, opts.source, now), radios: mergeRadios(undefined, row.radios) },
        now,
      ),
    );
  }
  for (const { ap, row } of plan.update) out.push(touch(ap, { ...rowFields(row, opts.source, now), radios: mergeRadios(ap.radios, row.radios) }, opts.deviceId, now));
  return out;
}

// ---------------------------------------------------------------------------
// Analysis of controller-reported radio settings

/** Channel utilization at or above this is flagged (same as the BSS Load rule). */
export const UTIL_WARN_PCT = 60;
/** A reported noise floor above this suggests non-Wi-Fi interference. */
export const NOISE_WARN_DBM = -85;
/** 2.4 GHz should run at least this much below 5 GHz to match cell sizes. */
export const BAND_POWER_DELTA_DB = 3;

const list = (aps: { name: string }[], max = 8) => {
  const names = aps.map((a) => a.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return names.length > max ? `${names.slice(0, max).join(', ')} and ${names.length - max} more` : names.join(', ');
};

/**
 * Findings from the AP inventory itself (controller settings and stats), per
 * site. These don't depend on survey points, so they have no floor or points.
 */
export function analyzeApInventory(aps: ApRecord[]): Issue[] {
  const live = aps.filter((a) => !a.deleted && a.status !== 'removed' && a.status !== 'spare');
  const issues: Issue[] = [];
  const add = (i: Omit<Issue, 'id' | 'pointIds'>) => issues.push({ ...i, id: `inv-${issues.length}-${i.title}`, pointIds: [] });
  const radio = (a: ApRecord, band: Band) => a.radios?.find((r) => r.band === band && r.enabled !== false);

  const offPlan = live.filter((a) => {
    const c = radio(a, '2.4')?.channel;
    return c != null && c !== 1 && c !== 6 && c !== 11;
  });
  if (offPlan.length) {
    const chans = [...new Set(offPlan.map((a) => radio(a, '2.4')!.channel!))].sort((a, b) => a - b);
    add({
      severity: 'warning',
      category: 'interference',
      title: `2.4 GHz overlapping channels configured (${offPlan.length} AP${offPlan.length > 1 ? 's' : ''})`,
      detail: `Channel${chans.length > 1 ? 's' : ''} ${chans.join(', ')} overlap${chans.length > 1 ? '' : 's'} 1/6/11, causing adjacent-channel interference with neighbors on those channels: ${list(offPlan)}.`,
      recommendation: 'Restrict the 2.4 GHz channel plan (RF/ARM profile) to 1, 6 and 11 only, then let the controller re-plan.',
    });
  }

  const wide24 = live.filter((a) => (radio(a, '2.4')?.widthMHz ?? 20) >= 40);
  if (wide24.length)
    add({
      severity: 'warning',
      category: 'interference',
      title: `40 MHz on 2.4 GHz (${wide24.length} AP${wide24.length > 1 ? 's' : ''})`,
      detail: `A 40 MHz channel uses most of the 2.4 GHz band: ${list(wide24)}.`,
      recommendation: 'Set 2.4 GHz to 20 MHz on every AP.',
    });

  for (const band of ['2.4', '5', '6'] as Band[]) {
    const busy = live.filter((a) => (radio(a, band)?.utilizationPct ?? 0) >= UTIL_WARN_PCT);
    if (!busy.length) continue;
    const max = Math.max(...busy.map((a) => radio(a, band)!.utilizationPct!));
    add({
      severity: max >= 80 ? 'critical' : 'warning',
      category: 'capacity',
      title: `High ${band} GHz channel utilization (${busy.length} AP${busy.length > 1 ? 's' : ''}, max ${max} %)`,
      detail: `Controller-reported utilization is ${UTIL_WARN_PCT} % or more on: ${list(busy)}.`,
      recommendation:
        band === '2.4'
          ? 'Move capable clients to 5/6 GHz (band steering), disable the lowest 2.4 GHz data rates (1, 2, 5.5 Mb/s), consider turning off 2.4 GHz on some APs where coverage overlaps, and look for non-Wi-Fi interference.'
          : 'Add capacity (more APs on narrower channels), check for clients stuck at low data rates, and look for interference on these channels.',
    });
  }

  for (const band of ['2.4', '5', '6'] as Band[]) {
    const noisy = live.filter((a) => (radio(a, band)?.noiseDbm ?? -200) > NOISE_WARN_DBM);
    if (!noisy.length) continue;
    const max = Math.max(...noisy.map((a) => radio(a, band)!.noiseDbm!));
    add({
      severity: 'warning',
      category: 'interference',
      title: `Elevated ${band} GHz noise floor (${noisy.length} AP${noisy.length > 1 ? 's' : ''}, up to ${max} dBm)`,
      detail: `A noise floor above ${NOISE_WARN_DBM} dBm lowers SNR for every client of: ${list(noisy)}.`,
      recommendation: 'Look for non-Wi-Fi interference near these APs (microwave ovens, wireless video, Bluetooth/Zigbee hubs, faulty equipment) with a spectrum analyzer, and check the AP-reported values again at a different time of day.',
    });
  }

  const unbalanced = live.filter((a) => {
    const p24 = radio(a, '2.4')?.txPowerDbm;
    const p5 = radio(a, '5')?.txPowerDbm;
    return p24 != null && p5 != null && p24 > p5 - BAND_POWER_DELTA_DB;
  });
  if (unbalanced.length)
    add({
      severity: 'info',
      category: 'roaming',
      title: `2.4 GHz power not below 5 GHz (${unbalanced.length} AP${unbalanced.length > 1 ? 's' : ''})`,
      detail: `2.4 GHz travels farther than 5 GHz at the same power, so these APs have a larger 2.4 GHz cell that pulls clients onto the slower band: ${list(unbalanced)}.`,
      recommendation: 'Run 2.4 GHz about 3–6 dB below 5 GHz (or cap 2.4 GHz max power in the RF profile) so both cells are a similar size.',
    });

  return issues;
}
