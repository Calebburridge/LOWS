import type { ApRecord, Band, BssObservation, Pt, WallMaterial, WallRecord } from './model';
import { segmentsIntersect } from './geometry';

/**
 * Simple predictive model for AP placement "what-if" planning.
 * Log-distance path loss with per-wall attenuation (Multi-Wall model):
 *   RSSI = Ptx + Gant − PL(1 m) − 10·n·log10(d) − Σ wall loss
 * Defaults per band are typical indoor-office values; real surveys always win.
 */
export const WALL_LOSS_DB: Record<WallMaterial, Record<Band, number>> = {
  drywall: { '2.4': 3, '5': 4, '6': 5 },
  wood: { '2.4': 4, '5': 6, '6': 7 },
  glass: { '2.4': 2, '5': 4, '6': 5 },
  brick: { '2.4': 8, '5': 12, '6': 14 },
  concrete: { '2.4': 12, '5': 18, '6': 22 },
  metal: { '2.4': 20, '5': 26, '6': 30 },
  elevator: { '2.4': 25, '5': 30, '6': 32 },
};

export const PATH_LOSS_EXPONENT: Record<Band, number> = { '2.4': 3.0, '5': 3.2, '6': 3.3 };

const CENTER_MHZ: Record<Band, number> = { '2.4': 2437, '5': 5500, '6': 6500 };

/** Free-space path loss at 1 m (dB) */
export function fspl1m(mhz: number): number {
  return 20 * Math.log10(mhz) - 27.55;
}

export interface SimAp {
  id: string;
  name: string;
  x: number;
  y: number;
  band: Band;
  txPowerDbm: number;
  antennaGainDbi: number;
  channel?: number;
}

export function predictRssi(ap: SimAp, at: Pt, metersPerPixel: number, walls: WallRecord[], mountHeightDeltaM = 2): number {
  const dxy = Math.hypot(ap.x - at.x, ap.y - at.y) * metersPerPixel;
  const d = Math.max(1, Math.hypot(dxy, mountHeightDeltaM));
  const n = PATH_LOSS_EXPONENT[ap.band];
  let loss = fspl1m(CENTER_MHZ[ap.band]) + 10 * n * Math.log10(d);
  for (const w of walls) {
    if (w.deleted) continue;
    if (segmentsIntersect({ x: ap.x, y: ap.y }, at, w.a, w.b)) loss += WALL_LOSS_DB[w.material][ap.band];
  }
  return ap.txPowerDbm + ap.antennaGainDbi - loss;
}

/** Build simulated APs from inventory records that have a map position. */
export function simApsFromInventory(aps: ApRecord[], floorId: string, band: Band, includeStatuses: ApRecord['status'][] = ['installed', 'planned']): SimAp[] {
  return aps
    .filter((a) => !a.deleted && a.floorId === floorId && a.x != null && a.y != null && includeStatuses.includes(a.status))
    .map((a) => {
      const radio = a.radios?.find((r) => r.band === band && r.enabled !== false);
      return {
        id: a.id,
        name: a.name,
        x: a.x!,
        y: a.y!,
        band,
        txPowerDbm: radio?.txPowerDbm ?? (band === '2.4' ? 14 : 17),
        antennaGainDbi: band === '2.4' ? 3 : 5,
        channel: radio?.channel,
      };
    })
    .filter((a) => {
      const radio = aps.find((x) => x.id === a.id)?.radios?.find((r) => r.band === band);
      return !radio || radio.enabled !== false;
    });
}

/** Generate synthetic scan observations at a point (used by the predictive survey and the sample project). */
export function simulateScan(simAps: SimAp[], at: Pt, metersPerPixel: number, walls: WallRecord[], bssidFor: (ap: SimAp) => string, ssid: string, floorDbm = -95): BssObservation[] {
  const out: BssObservation[] = [];
  for (const ap of simAps) {
    const rssi = Math.round(predictRssi(ap, at, metersPerPixel, walls));
    if (rssi < floorDbm) continue;
    out.push({ bssid: bssidFor(ap), ssid, rssiDbm: rssi, band: ap.band, channel: ap.channel, source: 'predicted' });
  }
  return out;
}
