import qrcode from 'qrcode-generator';
import type { ApRecord, FloorRecord, Id, PointRecord, ProjectRecord } from './model';
import type { ProjectIndex } from './records';
import { computeHeatmap, metersPerPixelFor, type HeatmapResult } from './heatmap';
import { analyzeFloor, type Issue } from './analysis';
import { analyzeApInventory } from './apImport';

const SEV_ORDER: Record<Issue['severity'], number> = { critical: 0, warning: 1, info: 2 };
import { metricDef, strongestRssi, type MetricId } from './metrics';
import { BRAND, logoSvg } from './brand';
import { SECURITY_LABEL } from './rf';
import { formatDistance } from './geometry';

export interface ReportOptions {
  metrics: MetricId[];
  includeRawData: boolean;
  includeApLabels: boolean;
  includeNetwork: boolean;
  /** Only these floors (default: all floors with points) */
  floorIds?: Id[];
  title?: string;
  generatedAt?: number;
  appVersion?: string;
}

export const DEFAULT_REPORT_OPTIONS: ReportOptions = {
  metrics: ['rssi', 'secondary', 'coChannel', 'throughputDown', 'latency'],
  includeRawData: true,
  includeApLabels: false,
  includeNetwork: true,
};

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function qrSvg(text: string, cell = 3): string {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: cell, margin: 1, scalable: false });
}

interface FloorSection {
  floor: FloorRecord;
  path: string;
  points: PointRecord[];
  maps: HeatmapResult[];
  issues: Issue[];
}

/**
 * Builds a self-contained, print-ready HTML report (rendered to PDF by
 * expo-print on iOS and Chromium's printToPDF on Windows).
 * `planImages` maps floor-plan blob ids to data URIs.
 */
export function buildReportHtml(index: ProjectIndex, planImages: Record<Id, string>, opts: ReportOptions = DEFAULT_REPORT_OPTIONS): string {
  const project = index.project as ProjectRecord;
  const settings = project.settings;
  const generatedAt = opts.generatedAt ?? Date.now();
  const sections: FloorSection[] = [];
  for (const site of index.sites())
    for (const b of index.buildings(site.id))
      for (const f of index.floors(b.id)) {
        if (opts.floorIds && !opts.floorIds.includes(f.id)) continue;
        const pts = index.floorPoints(f.id);
        if (!opts.floorIds && pts.length === 0) continue;
        const aps = index.siteItems('ap', site.id);
        const ssids = index.siteItems('ssid', site.id);
        const maps = opts.metrics.map((m) => computeHeatmap({ floor: f, points: pts, aps, metric: m, filter: {}, settings, maxImagePx: 900 })).filter((h) => h.values.length > 0);
        const issues = analyzeFloor({ floor: f, points: pts, aps, ssids, settings });
        sections.push({ floor: f, path: `${site.name} › ${b.name} › ${f.name}`, points: pts, maps, issues });
      }
  const allIssues = sections.flatMap((s) => s.issues.map((i) => ({ ...i, path: s.path })));
  for (const site of index.sites()) for (const i of analyzeApInventory(index.siteItems('ap', site.id))) allIssues.push({ ...i, path: `${site.name} › AP inventory` });
  allIssues.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
  const crit = allIssues.filter((i) => i.severity === 'critical').length;
  const warn = allIssues.filter((i) => i.severity === 'warning').length;
  const totalPts = sections.reduce((s, x) => s + x.points.length, 0);
  const aps = index.all('ap');
  const sources = new Set<string>();
  const devices = new Set<string>();
  for (const s of sections)
    for (const p of s.points) {
      devices.add(`${p.device.name} (${p.device.platform})`);
      if (p.connection) sources.add(p.connection.source);
      for (const o of p.scan ?? []) sources.add(o.source);
      if (p.tests) sources.add('active-test');
    }
  const dates = sections.flatMap((s) => s.points.map((p) => p.timestamp));
  const range = dates.length ? `${fmtDate(Math.min(...dates))} – ${fmtDate(Math.max(...dates))}` : '—';

  const kpi = sections
    .map((s) => {
      const r = s.maps.find((m) => m.metric === 'rssi');
      const share = r?.stats.meetsTargetShare;
      return `<tr><td>${esc(s.path)}</td><td class="num">${s.points.length}</td><td class="num">${share != null ? pct(share) : '<span class="muted">no RF data</span>'}</td><td class="num">${s.issues.filter((i) => i.severity === 'critical').length}</td><td class="num">${s.issues.filter((i) => i.severity === 'warning').length}</td></tr>`;
    })
    .join('');

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(opts.title ?? project.name)} — Wi-Fi Survey Report</title>
<style>${CSS}</style></head><body>
<section class="cover page">
  <div class="cover-top">${logoSvg(72)}<div><div class="brand">LOWS</div><div class="muted">${esc(BRAND.longName)}</div></div></div>
  <h1>${esc(opts.title ?? project.name)}</h1>
  <div class="subtitle">Wi-Fi Site Survey &amp; Coverage Report</div>
  <table class="meta">
    ${settings.organizationName ? `<tr><th>Organization</th><td>${esc(settings.organizationName)}</td></tr>` : ''}
    ${settings.preparedBy ? `<tr><th>Prepared by</th><td>${esc(settings.preparedBy)}</td></tr>` : ''}
    <tr><th>Survey dates</th><td>${range}</td></tr>
    <tr><th>Generated</th><td>${fmtDate(generatedAt, true)}</td></tr>
    <tr><th>Scope</th><td>${sections.length} floor(s), ${totalPts} measurement points, ${aps.length} APs in inventory</td></tr>
  </table>
  <div class="kpis">
    <div class="kpi ${crit ? 'bad' : 'ok'}"><div class="v">${crit}</div><div>critical findings</div></div>
    <div class="kpi ${warn ? 'warn' : 'ok'}"><div class="v">${warn}</div><div>warnings</div></div>
    <div class="kpi"><div class="v">${totalPts}</div><div>points measured</div></div>
  </div>
</section>

<section class="page">
  <h2>Executive summary</h2>
  <p>This report shows measured Wi-Fi coverage and performance for each surveyed floor. Colors on the heatmaps run from <b>light green (excellent)</b> to <b>dark red (bad)</b>; areas with no usable signal or no nearby measurement have <b>no color</b> — LOWS never extrapolates more than ${esc(formatDistance(settings.heatmap.maxDistanceM, settings.unit, 0))} from a real measurement.</p>
  <table class="grid"><thead><tr><th>Floor</th><th>Points</th><th>Area ≥ ${settings.thresholds.fair} dBm</th><th>Critical</th><th>Warnings</th></tr></thead><tbody>${kpi || '<tr><td colspan="5" class="muted">No surveyed floors</td></tr>'}</tbody></table>
  <h3>Top findings</h3>
  ${allIssues.length ? `<ol class="findings">${allIssues.slice(0, 8).map((i) => `<li><span class="sev ${i.severity}">${i.severity}</span> <b>${esc(i.title)}</b> — <span class="muted">${esc(i.path)}</span><br>${esc(i.recommendation)}</li>`).join('')}</ol>` : '<p>No issues detected with the current thresholds.</p>'}
  <h3>Signal scale used</h3>
  ${thresholdTable(project)}
</section>

${sections.map((s) => floorHtml(s, planImages, project, aps)).join('\n')}

${aps.length ? apInventoryHtml(index, aps) : ''}
${opts.includeNetwork ? networkHtml(index) : ''}

<section class="page">
  <h2>Findings &amp; recommendations</h2>
  ${allIssues.length ? allIssues.map((i) => `<div class="issue"><div><span class="sev ${i.severity}">${i.severity}</span> <b>${esc(i.title)}</b> <span class="muted">· ${esc(i.path)} · ${esc(i.category)}</span></div><div>${esc(i.detail)}</div><div class="rec">→ ${esc(i.recommendation)}</div></div>`).join('') : '<p>No findings.</p>'}
</section>

<section class="page">
  <h2>Methodology &amp; data sources</h2>
  <p><b>Devices:</b> ${esc([...devices].join(', ') || '—')}</p>
  <p><b>Data sources present:</b> ${[...sources].map((s) => esc(SOURCE_LABEL[s] ?? s)).join('; ') || '—'}</p>
  <ul>
    <li><b>Measured RSSI</b> comes from the Windows Native Wifi API (dBm reported by the adapter driver), either directly or via a paired laptop.</li>
    <li><b>Manual entries</b> are values typed by the surveyor (e.g. from AirPort Utility’s Wi-Fi Scanner) and are labeled as such.</li>
    <li><b>Active tests</b> (latency, jitter, loss, throughput, DNS) measure network performance from the surveying device; they are not signal strength and are never shown in dBm.</li>
    <li>Heatmaps use bounded inverse-distance weighting (max ${esc(formatDistance(settings.heatmap.maxDistanceM, settings.unit, 0))} from a measurement, power ${settings.heatmap.idwPower}). Different adapters report RSSI differently (±3–6 dB is common), so compare surveys made with the same device.</li>
  </ul>
</section>

${opts.includeRawData ? rawHtml(sections, aps) : ''}
${opts.includeApLabels && aps.length ? labelsHtml(aps) : ''}
<footer class="muted">Generated by LOWS ${esc(opts.appVersion ?? '')} · ${fmtDate(generatedAt, true)}</footer>
</body></html>`;
  return html;
}

const SOURCE_LABEL: Record<string, string> = {
  'os-wlan': 'Measured RSSI (Windows Native Wifi API)',
  netsh: 'Measured via netsh (signal % converted to approx. dBm)',
  paired: 'Measured RSSI from paired laptop',
  manual: 'Manually entered values',
  'active-test': 'Active network tests (not RF)',
  'os-proxy': 'Platform signal proxy (0–100, not dBm)',
  sample: 'Synthetic sample data',
  predicted: 'Predicted (simulation)',
};

function thresholdTable(p: ProjectRecord): string {
  const t = p.settings.thresholds;
  const rows: [string, string, string][] = [
    ['Excellent', `≥ ${t.excellent} dBm`, 'Max data rates'],
    ['Good', `${t.excellent - 1} … ${t.good} dBm`, 'Reliable data, video'],
    ['Fair', `${t.good - 1} … ${t.fair} dBm`, 'Common minimum for voice / real-time'],
    ['Poor', `${t.fair - 1} … ${t.poor} dBm`, 'Basic data only; roaming & retries likely'],
    ['Bad', `${t.poor - 1} … ${t.bad} dBm`, 'Unreliable'],
    ['No color', `< ${t.bad} dBm or no data`, 'No usable signal / not measured'],
  ];
  return `<table class="grid"><thead><tr><th>Grade</th><th>RSSI</th><th>Meaning</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</tbody></table>`;
}

function floorHtml(s: FloorSection, planImages: Record<Id, string>, project: ProjectRecord, aps: ApRecord[]): string {
  const f = s.floor;
  const plan = f.plan ? planImages[f.plan.blobId] : undefined;
  const w = f.plan?.width ?? 1000;
  const h = f.plan?.height ?? 800;
  const { mpp, assumed } = metersPerPixelFor(f);
  const floorAps = aps.filter((a) => a.floorId === f.id && a.x != null && a.y != null && !a.deleted);
  const markers = (showPts: boolean) => `<svg class="ov" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    ${showPts ? s.points.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="${Math.max(w, h) / 220}" fill="#fff" stroke="#111" stroke-width="${Math.max(w, h) / 900}"/>`).join('') : ''}
    ${floorAps.map((a) => `<g><rect x="${a.x! - Math.max(w, h) / 120}" y="${a.y! - Math.max(w, h) / 120}" width="${Math.max(w, h) / 60}" height="${Math.max(w, h) / 60}" rx="${Math.max(w, h) / 300}" fill="${a.status === 'planned' ? '#ffffff' : BRAND.navy}" stroke="${BRAND.cyan}" stroke-width="${Math.max(w, h) / 500}"/><text x="${a.x}" y="${a.y! - Math.max(w, h) / 70}" font-size="${Math.max(w, h) / 70}" text-anchor="middle" fill="#0B1530" stroke="#fff" stroke-width="${Math.max(w, h) / 600}" paint-order="stroke">${esc(a.name)}</text></g>`).join('')}
  </svg>`;
  const figs = s.maps
    .map((m) => {
      const d = metricDef(m.metric);
      const st = m.stats;
      const statLine = [
        `${st.pointCount} pts`,
        st.mean != null ? `mean ${st.mean.toFixed(1)} ${d.unit}` : '',
        st.meetsTargetShare != null ? `${pct(st.meetsTargetShare)} of surveyed area ≥ ${project.settings.thresholds.fair} dBm` : '',
        `${Math.round(st.surveyedAreaM2)} m² with data`,
      ]
        .filter(Boolean)
        .join(' · ');
      return `<div class="fig"><div class="figtitle">${esc(d.label)} <span class="tag ${d.kind}">${d.kind === 'active-test' ? 'active test — not RF' : d.kind === 'rf-dbm' ? 'RF · dBm' : d.kind === 'count' ? 'RF · count' : 'RF derived'}</span></div>
      <div class="map" style="aspect-ratio:${w}/${h}">
        ${plan ? `<img class="plan" src="${plan}">` : '<div class="noplan">No floor plan</div>'}
        ${m.imageUri ? `<img class="heat" src="${m.imageUri}" style="opacity:${project.settings.heatmap.opacity}">` : ''}
        ${markers(true)}
      </div>
      <div class="legend">${m.scale.legend.map((l) => `<span><i style="background:${l.color};${l.color === 'transparent' ? 'border:1px dashed #999' : ''}"></i>${esc(l.label)}</span>`).join('')}</div>
      <div class="muted small">${esc(statLine)}${m.warnings.length ? ' · ' + esc(m.warnings.join(' ')) : ''}</div></div>`;
    })
    .join('');
  return `<section class="page">
  <h2>${esc(s.path)}</h2>
  <p class="muted">${s.points.length} points · scale ${assumed ? '<b>not set (estimated)</b>' : `${(1 / mpp).toFixed(1)} px/m`} · ${floorAps.length} APs placed</p>
  ${figs || '<p class="muted">No heatmap data for the selected metrics.</p>'}
  ${s.issues.length ? `<h3>Findings on this floor</h3><ul class="findings">${s.issues.map((i) => `<li><span class="sev ${i.severity}">${i.severity}</span> <b>${esc(i.title)}</b>: ${esc(i.detail)}</li>`).join('')}</ul>` : ''}
</section>`;
}

function apInventoryHtml(index: ProjectIndex, aps: ApRecord[]): string {
  const rows = aps
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => {
      const f = index.get('floor', a.floorId);
      const radios = (a.radios ?? []).map((r) => `${r.band} GHz: ch ${r.channel ?? '?'} / ${r.widthMHz ?? '?'} MHz / ${r.txPowerDbm ?? '?'} dBm${r.utilizationPct != null ? ` · util ${r.utilizationPct} %` : ''}${r.noiseDbm != null ? ` · noise ${r.noiseDbm} dBm` : ''}${r.enabled === false ? ' (off)' : ''}`).join('<br>') + (a.statsAt ? `<br><span class="muted">util/noise from controller, ${esc(new Date(a.statsAt).toLocaleDateString())}</span>` : '');
      return `<tr><td><b>${esc(a.name)}</b><br><span class="muted">${esc(a.status)}</span></td><td>${esc([a.vendor, a.model].filter(Boolean).join(' '))}</td><td class="mono">${esc(a.mac ?? '')}<br>${esc(a.serial ?? '')}</td><td>${esc(a.ip ?? '')}<br>${esc(a.firmware ?? '')}</td><td>${esc(f?.name ?? '')}</td><td>${esc([a.switchName, a.switchPort].filter(Boolean).join(' '))}<br>${esc(a.poe ?? '')}</td><td class="small">${radios}</td></tr>`;
    })
    .join('');
  return `<section class="page"><h2>AP inventory</h2><table class="grid small"><thead><tr><th>Name</th><th>Model</th><th>MAC / serial</th><th>IP / firmware</th><th>Floor</th><th>Switch / PoE</th><th>Radios</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

function networkHtml(index: ProjectIndex): string {
  const parts: string[] = [];
  for (const site of index.sites()) {
    const ssids = index.siteItems('ssid', site.id);
    const vlans = index.siteItems('vlan', site.id);
    const subnets = index.siteItems('subnet', site.id);
    const ctl = index.siteItems('controller', site.id);
    const circuits = index.siteItems('circuit', site.id);
    if (!ssids.length && !vlans.length && !subnets.length && !ctl.length && !circuits.length && !site.channelPlan) continue;
    parts.push(`<h3>${esc(site.name)}</h3>`);
    if (ssids.length)
      parts.push(`<table class="grid small"><thead><tr><th>SSID</th><th>Purpose</th><th>Security</th><th>EAP</th><th>VLAN</th><th>Bands</th><th>Roaming</th></tr></thead><tbody>${ssids.map((s) => `<tr><td><b>${esc(s.name)}</b>${s.hidden ? ' (hidden)' : ''}</td><td>${esc(s.purpose)}</td><td>${esc(SECURITY_LABEL[s.security] ?? s.security)}</td><td>${esc(s.eapType)}</td><td>${esc(s.vlanId)}</td><td>${esc(s.bands)}</td><td>${esc(s.roaming)}</td></tr>`).join('')}</tbody></table>`);
    if (vlans.length || subnets.length)
      parts.push(`<table class="grid small"><thead><tr><th>VLAN</th><th>Name</th><th>Subnet</th><th>Gateway</th><th>DHCP</th><th>DNS</th></tr></thead><tbody>${subnets.map((n) => `<tr><td>${esc(n.vlanId)}</td><td>${esc(n.name ?? vlans.find((v) => v.vlanId === n.vlanId)?.name)}</td><td class="mono">${esc(n.cidr)}</td><td class="mono">${esc(n.gateway)}</td><td>${esc([n.dhcpServer, n.dhcpRange].filter(Boolean).join(' · '))}</td><td>${esc(n.dns)}</td></tr>`).join('')}${vlans.filter((v) => !subnets.some((n) => n.vlanId === v.vlanId)).map((v) => `<tr><td>${esc(v.vlanId)}</td><td>${esc(v.name)}</td><td colspan="4" class="muted">${esc(v.purpose)}</td></tr>`).join('')}</tbody></table>`);
    if (ctl.length) parts.push(`<p><b>Platform:</b> ${ctl.map((c) => esc([c.platform, c.name, c.version, c.hosting].filter(Boolean).join(' · '))).join('; ')}</p>`);
    if (site.channelPlan) {
      const c = site.channelPlan;
      parts.push(`<p><b>Channel plan:</b> 2.4 GHz ${esc(c.channels24 ?? '—')} @ ${esc(c.width24 ?? '—')} MHz · 5 GHz ${esc(c.channels5 ?? '—')} @ ${esc(c.width5 ?? '—')} MHz · 6 GHz ${esc(c.channels6 ?? '—')} @ ${esc(c.width6 ?? '—')} MHz${c.minBasicRateMbps ? ` · min basic rate ${esc(c.minBasicRateMbps)} Mbps` : ''}</p>`);
    }
    if (circuits.length) parts.push(`<p><b>Internet:</b> ${circuits.map((c) => esc(`${c.isp} ${c.type ?? ''} ${c.downMbps ?? '?'}/${c.upMbps ?? '?'} Mbps ${c.circuitId ? '· ' + c.circuitId : ''}`)).join('; ')}</p>`);
  }
  return parts.length ? `<section class="page"><h2>Network configuration</h2>${parts.join('')}</section>` : '';
}

function rawHtml(sections: FloorSection[], aps: ApRecord[]): string {
  const MAX = 600;
  const rows: string[] = [];
  let count = 0;
  for (const s of sections)
    for (const p of s.points) {
      if (count++ >= MAX) break;
      const lat = p.tests?.lan ?? p.tests?.gateway ?? p.tests?.internet;
      const r = strongestRssi(p, aps);
      rows.push(`<tr><td>${esc(s.floor.name)}</td><td>${fmtDate(p.timestamp, true)}</td><td class="num">${Math.round(p.x)},${Math.round(p.y)}</td><td>${esc(p.positioning.method)}${p.positioning.accuracyM ? ` ±${Math.round(p.positioning.accuracyM)}m` : ''}</td><td class="num">${r != null ? r : '—'}</td><td>${esc(p.connection?.source ?? (p.scan?.[0]?.source ?? ''))}</td><td class="num">${p.scan?.length ?? 0}</td><td class="num">${lat?.avgMs != null ? lat.avgMs.toFixed(0) : '—'}</td><td class="num">${p.tests?.throughput?.downMbps != null ? p.tests.throughput.downMbps.toFixed(0) : '—'}</td><td>${esc(p.device.name)}</td></tr>`);
    }
  const total = sections.reduce((s, x) => s + x.points.length, 0);
  return `<section class="page"><h2>Appendix: raw measurements</h2><p class="muted small">${total > MAX ? `First ${MAX} of ${total} points. Export CSV for the full data set.` : `${total} points.`} RSSI in dBm; latency = HTTP RTT in ms; throughput in Mbps.</p>
  <table class="grid tiny"><thead><tr><th>Floor</th><th>Time</th><th>x,y px</th><th>Position</th><th>RSSI</th><th>Source</th><th>BSS</th><th>RTT</th><th>Down</th><th>Device</th></tr></thead><tbody>${rows.join('')}</tbody></table></section>`;
}

function labelsHtml(aps: ApRecord[]): string {
  return `<section class="page"><h2>AP labels</h2><div class="labels">${aps
    .map((a) => `<div class="label">${qrSvg(JSON.stringify({ lows: 'ap', id: a.id, name: a.name, mac: a.mac ?? '' }), 3)}<div><b>${esc(a.name)}</b><br>${esc([a.vendor, a.model].filter(Boolean).join(' '))}<br><span class="mono">${esc(a.mac ?? '')}</span><br>${esc(a.switchName ?? '')} ${esc(a.switchPort ?? '')}</div></div>`)
    .join('')}</div></section>`;
}

function pct(v: number): string {
  return `${Math.round(v * 100)} %`;
}

function fmtDate(t: number, time = false): string {
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, '0');
  const s = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return time ? `${s} ${pad(d.getHours())}:${pad(d.getMinutes())}` : s;
}

const CSS = `
@page { size: letter; margin: 14mm 12mm; }
* { box-sizing: border-box; }
body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #111827; font-size: 10.5pt; line-height: 1.4; margin: 0; }
.page { page-break-after: always; padding: 4mm 0; }
h1 { font-size: 28pt; margin: 18mm 0 2mm; color: ${BRAND.navy}; }
h2 { font-size: 16pt; color: ${BRAND.navy}; border-bottom: 2px solid ${BRAND.cyan}; padding-bottom: 2mm; }
h3 { font-size: 12pt; margin-top: 6mm; color: ${BRAND.navy2}; }
.subtitle { font-size: 14pt; color: #4b5563; margin-bottom: 10mm; }
.cover-top { display: flex; gap: 12px; align-items: center; }
.brand { font-size: 22pt; font-weight: 800; letter-spacing: 2px; color: ${BRAND.navy}; }
.muted { color: #6b7280; } .small { font-size: 8.5pt; } .tiny { font-size: 7.5pt; }
.mono { font-family: ui-monospace, Consolas, monospace; font-size: 8.5pt; }
table.meta th { text-align: left; padding: 2mm 6mm 2mm 0; color: #6b7280; font-weight: 600; }
table.grid { width: 100%; border-collapse: collapse; margin: 3mm 0; }
table.grid th, table.grid td { border-bottom: 1px solid #e5e7eb; padding: 1.6mm 2mm; text-align: left; vertical-align: top; }
table.grid th { background: #f3f4f6; font-weight: 600; }
td.num { text-align: right; font-variant-numeric: tabular-nums; }
.kpis { display: flex; gap: 6mm; margin-top: 14mm; }
.kpi { flex: 1; border: 1px solid #e5e7eb; border-radius: 3mm; padding: 5mm; }
.kpi .v { font-size: 24pt; font-weight: 800; }
.kpi.bad .v { color: ${BRAND.red}; } .kpi.warn .v { color: #b7791f; } .kpi.ok .v { color: #15803d; }
.fig { page-break-inside: avoid; margin: 4mm 0 8mm; }
.figtitle { font-weight: 700; margin-bottom: 2mm; }
.tag { font-size: 7.5pt; font-weight: 600; padding: 0.5mm 2mm; border-radius: 2mm; background: #e0f2fe; color: #075985; margin-left: 2mm; }
.tag.active-test { background: #fef3c7; color: #92400e; }
.map { position: relative; width: 100%; max-height: 170mm; border: 1px solid #d1d5db; background: #fff; }
.map img, .map svg.ov { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
.map img.heat { image-rendering: auto; }
.noplan { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #9ca3af; }
.legend { display: flex; flex-wrap: wrap; gap: 3mm; margin-top: 2mm; font-size: 8.5pt; }
.legend i { display: inline-block; width: 4mm; height: 3mm; border-radius: 0.6mm; margin-right: 1mm; vertical-align: middle; }
.sev { font-size: 7.5pt; text-transform: uppercase; font-weight: 700; padding: 0.4mm 1.6mm; border-radius: 1.5mm; }
.sev.critical { background: #fee2e2; color: #991b1b; } .sev.warning { background: #fef3c7; color: #92400e; } .sev.info { background: #e0f2fe; color: #075985; }
.findings li { margin-bottom: 2.5mm; }
.issue { border-left: 3px solid #e5e7eb; padding: 1mm 0 1mm 3mm; margin: 3mm 0; page-break-inside: avoid; }
.issue .rec { color: #065f46; margin-top: 1mm; }
.labels { display: grid; grid-template-columns: repeat(2, 1fr); gap: 4mm; }
.label { display: flex; gap: 3mm; border: 1px dashed #9ca3af; padding: 3mm; border-radius: 2mm; page-break-inside: avoid; font-size: 9pt; }
footer { margin-top: 6mm; font-size: 8pt; }
`;
