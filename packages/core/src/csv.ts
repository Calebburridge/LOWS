import type { ApRecord, FloorRecord, PointRecord, SurveyRecord } from './model';
import { strongestRssi } from './metrics';
import { metersPerPixelFor } from './heatmap';

export function csvEscape(v: unknown): string {
  if (v == null) return '';
  const s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : String(v);
  // guard against spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\r\n') + '\r\n';
}

/** One row per measurement point. */
export function pointsCsv(points: PointRecord[], floors: FloorRecord[], surveys: SurveyRecord[], aps: ApRecord[]): string {
  const F = new Map(floors.map((f) => [f.id, f]));
  const S = new Map(surveys.map((s) => [s.id, s]));
  const header = [
    'point_id', 'timestamp_iso', 'floor', 'survey', 'x_px', 'y_px', 'x_m', 'y_m', 'scale_set',
    'position_method', 'position_accuracy_m', 'lat', 'lon',
    'device', 'platform', 'surveyor',
    'strongest_rssi_dbm', 'conn_ssid', 'conn_bssid', 'conn_rssi_dbm', 'conn_rssi_source', 'conn_noise_dbm', 'conn_channel', 'conn_band', 'conn_rx_mbps', 'conn_tx_mbps', 'conn_proxy_strength',
    'bss_count', 'lan_rtt_ms', 'gw_rtt_ms', 'inet_rtt_ms', 'jitter_ms', 'loss_pct', 'latency_method', 'down_mbps', 'up_mbps', 'dns_ms', 'dns_method',
    'ip', 'note', 'warnings',
  ];
  const rows = points
    .filter((p) => !p.deleted)
    .map((p) => {
      const f = F.get(p.floorId);
      const mpp = f ? metersPerPixelFor(f) : { mpp: NaN, assumed: true };
      const lat = p.tests?.lan ?? p.tests?.gateway ?? p.tests?.internet;
      return [
        p.id, new Date(p.timestamp).toISOString(), f?.name, S.get(p.surveyId)?.name, round(p.x), round(p.y), round(p.x * mpp.mpp, 2), round(p.y * mpp.mpp, 2), mpp.assumed ? 'no' : 'yes',
        p.positioning.method, p.positioning.accuracyM, p.positioning.geo?.lat, p.positioning.geo?.lon,
        p.device.name, p.device.platform, p.surveyor,
        strongestRssi(p, aps), p.connection?.ssid, p.connection?.bssid, p.connection?.rssiDbm, p.connection?.source, p.connection?.noiseDbm, p.connection?.channel, p.connection?.band, p.connection?.rxRateMbps, p.connection?.txRateMbps, p.connection?.proxyStrength,
        p.scan?.length ?? 0, p.tests?.lan?.avgMs, p.tests?.gateway?.avgMs, p.tests?.internet?.avgMs, lat?.jitterMs, lat?.lossPct, lat?.method, p.tests?.throughput?.downMbps, p.tests?.throughput?.upMbps, p.tests?.dns?.ms, p.tests?.dns?.method,
        p.network?.ipAddress, p.note, p.warnings?.join('; '),
      ];
    });
  return toCsv(header, rows);
}

/** Long format: one row per BSS heard per point (ideal for pivot tables). */
export function observationsCsv(points: PointRecord[], floors: FloorRecord[]): string {
  const F = new Map(floors.map((f) => [f.id, f]));
  const header = ['point_id', 'timestamp_iso', 'floor', 'x_px', 'y_px', 'bssid', 'ssid', 'rssi_dbm', 'source', 'band', 'channel', 'frequency_mhz', 'width_mhz', 'phy', 'security', 'link_quality', 'station_count', 'channel_util_pct', 'ap_name', '802.11k', '802.11v', '802.11r'];
  const rows: unknown[][] = [];
  for (const p of points) {
    if (p.deleted) continue;
    for (const o of p.scan ?? []) {
      rows.push([p.id, new Date(p.timestamp).toISOString(), F.get(p.floorId)?.name, round(p.x), round(p.y), o.bssid, o.ssid, o.rssiDbm, o.source, o.band, o.channel, o.frequencyMHz, o.widthMHz, o.phy, o.security, o.linkQuality, o.stationCount, o.channelUtilization, o.apName, o.roaming?.k, o.roaming?.v, o.roaming?.r]);
    }
  }
  return toCsv(header, rows);
}

export function apsCsv(aps: ApRecord[], floors: FloorRecord[]): string {
  const F = new Map(floors.map((f) => [f.id, f]));
  const header = ['name', 'status', 'vendor', 'model', 'mac', 'bssids', 'serial', 'firmware', 'ip', 'floor', 'x_px', 'y_px', 'mount_height_m', 'mount_type', 'switch', 'port', 'poe', 'install_date', 'radios', 'asset_tag', 'notes'];
  const rows = aps
    .filter((a) => !a.deleted)
    .map((a) => [a.name, a.status, a.vendor, a.model, a.mac, (a.bssids ?? []).join(' '), a.serial, a.firmware, a.ip, a.floorId ? F.get(a.floorId)?.name : '', round(a.x), round(a.y), a.mountHeightM, a.mountType, a.switchName, a.switchPort, a.poe, a.installDate, (a.radios ?? []).map((r) => `${r.band}GHz ch${r.channel ?? '?'}/${r.widthMHz ?? '?'}MHz ${r.txPowerDbm ?? '?'}dBm${r.utilizationPct != null ? ` util ${r.utilizationPct}%` : ''}${r.noiseDbm != null ? ` noise ${r.noiseDbm}dBm` : ''}${r.enabled === false ? ' (off)' : ''}`).join(' | '), a.assetTag, a.notes]);
  return toCsv(header, rows);
}

function round(v: number | undefined, d = 1): number | undefined {
  if (v == null || !Number.isFinite(v)) return undefined;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}
