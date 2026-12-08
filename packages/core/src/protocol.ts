import type { AnyRecord, BssObservation, ConnectionInfo, DeviceInfo, Id } from './model';
import type { ManifestEntry } from './sync';

/** LAN protocol between LOWS mobile (client) and LOWS for Windows (host). */
export const LAN_PORT = 47800;
export const PROTOCOL_VERSION = 1;

export interface HelloResponse {
  app: 'LOWS';
  protocol: number;
  version: string;
  deviceId: string;
  deviceName: string;
  /** true when the WLAN API is available on the host */
  rf: boolean;
}

export interface PairRequest {
  code: string;
  deviceId: string;
  deviceName: string;
}

export interface PairResponse {
  token: string;
  host: HelloResponse;
}

export type WlanStatus =
  | 'ok'
  | 'location-denied'
  | 'no-adapter'
  | 'adapter-off'
  | 'service-stopped'
  | 'unsupported'
  | 'error';

export interface WlanStatusInfo {
  status: WlanStatus;
  message: string;
  /** Interfaces found (description) */
  adapters: string[];
  method: 'native' | 'netsh' | 'none';
}

export interface RfScanResult {
  status: WlanStatusInfo;
  device: DeviceInfo;
  takenAt: number;
  /** Duration of the scan, ms */
  durationMs: number;
  connection?: ConnectionInfo;
  scan: BssObservation[];
  warnings: string[];
  /** true if results came from the OS cache rather than a fresh scan */
  cached: boolean;
}

export interface ProjectSummary {
  id: Id;
  name: string;
  updatedAt: number;
  records: number;
}

export interface ManifestResponse {
  entries: ManifestEntry[];
  blobs: Id[];
}

export interface PullRequest {
  projectId: Id;
  ids: Id[];
}

export interface PushRequest {
  projectId: Id;
  records: AnyRecord[];
}

export interface SyncSummary {
  sent: number;
  received: number;
  blobsSent: number;
  blobsReceived: number;
  conflicts: number;
}
