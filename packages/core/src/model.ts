/**
 * LOWS data model.
 *
 * Everything persisted is a flat "record" with a stable id, a kind, the project
 * it belongs to and last-writer-wins metadata (updatedAt/updatedBy). Records are
 * stored identically on every platform (SQLite rows on iOS, SQLite/JSON on
 * Windows, the `.lows` file format) which makes sync and backup trivial.
 */

export type Id = string;
export type Unit = 'm' | 'ft';
export type Band = '2.4' | '5' | '6';

/** Where a value came from. Shown next to every number in the UI and reports. */
export type DataSource =
  /** Real RF measured by the OS WLAN stack (Windows Native Wifi API). */
  | 'os-wlan'
  /** Parsed from `netsh wlan` (percentage converted to approximate dBm). */
  | 'netsh'
  /** Measured by a paired device (the Windows laptop) on behalf of the device placing points. */
  | 'paired'
  /** Typed in by the surveyor (e.g. from AirPort Utility's Wi-Fi Scanner). */
  | 'manual'
  /** Active network test (latency, throughput, DNS) – not RF. */
  | 'active-test'
  /** A platform "strength" proxy (e.g. Android 0–100) – never shown as dBm. */
  | 'os-proxy'
  /** Synthetic data in the bundled sample project. */
  | 'sample'
  /** Predicted by the AP placement simulator. */
  | 'predicted';

export interface RecordBase {
  id: Id;
  kind: RecordKind;
  projectId: Id;
  createdAt: number;
  updatedAt: number;
  /** Device id that made the last change. Used as a deterministic LWW tie-breaker. */
  updatedBy: string;
  /** Tombstone – kept so deletions sync. */
  deleted?: boolean;
}

export type RecordKind =
  | 'project'
  | 'site'
  | 'building'
  | 'floor'
  | 'survey'
  | 'point'
  | 'ap'
  | 'ssid'
  | 'vlan'
  | 'subnet'
  | 'controller'
  | 'circuit'
  | 'switch'
  | 'note'
  | 'attachment'
  | 'wall';

// ---------------------------------------------------------------------------
// Settings & thresholds

export interface SignalThresholds {
  /** ≥ this is "excellent". Default -50. */
  excellent: number;
  /** ≥ this is "good". Default -60. */
  good: number;
  /** ≥ this is "fair" (voice/real-time minimum). Default -67. */
  fair: number;
  /** ≥ this is "poor". Default -75. */
  poor: number;
  /** ≥ this is "bad"; below it is "no usable signal" and is drawn with no color. Default -85. */
  bad: number;
}

export type PaletteId = 'standard' | 'colorblind';

export interface HeatmapSettings {
  /** Max distance (m) from a real measurement at which interpolated color is still drawn. */
  maxDistanceM: number;
  /** IDW power parameter. */
  idwPower: number;
  /** Max neighbours considered per cell. */
  neighbors: number;
  /** Target grid cell size in meters (auto-coarsened for huge floors). */
  cellSizeM: number;
  /** Overlay opacity 0..1 */
  opacity: number;
  palette: PaletteId;
  showPoints: boolean;
  /** Minimum RSSI for a BSS to count as "heard" in AP-count/overlap analysis. */
  overlapThresholdDbm: number;
  /** Required redundancy: second-strongest AP should be ≥ this (voice designs use -67). */
  secondaryTargetDbm: number;
  /** Minimum SNR target (dB) */
  snrTargetDb: number;
  /** Clip color to the convex hull of the measured points (+ buffer) */
  clipToSurveyArea?: boolean;
  clipBufferM?: number;
}

export interface ActiveTestSettings {
  /** HTTP(S) target used for latency/jitter/loss when not paired, e.g. https://www.google.com/generate_204 */
  latencyTarget: string;
  /** Throughput download URL (supports `{bytes}` placeholder) */
  downloadUrl: string;
  uploadUrl: string;
  /** Bytes to download per throughput test */
  downloadBytes: number;
  uploadBytes: number;
  pingCount: number;
  timeoutMs: number;
  /** DNS-over-HTTPS resolver used for DNS timing */
  dohUrl: string;
  dnsName: string;
  runThroughput: boolean;
}

export interface ProjectSettings {
  unit: Unit;
  thresholds: SignalThresholds;
  heatmap: HeatmapSettings;
  tests: ActiveTestSettings;
  /** Report branding */
  organizationName: string;
  preparedBy: string;
}

// ---------------------------------------------------------------------------
// Hierarchy

export interface ProjectRecord extends RecordBase {
  kind: 'project';
  name: string;
  description?: string;
  settings: ProjectSettings;
  /** Format version of the records when written. */
  schemaVersion: number;
}

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface SiteRecord extends RecordBase {
  kind: 'site';
  name: string;
  address?: string;
  location?: GeoPoint;
  /** Radius used for GPS auto-detection. */
  radiusM?: number;
  contact?: string;
  regulatoryDomain?: string;
  notes?: string;
  /** Channel plan & RF policy */
  channelPlan?: ChannelPlan;
}

export interface ChannelPlan {
  channels24?: string;
  channels5?: string;
  channels6?: string;
  width24?: number;
  width5?: number;
  width6?: number;
  dfsEnabled?: boolean;
  minBasicRateMbps?: number;
  bandSteering?: string;
  minRssiDbm?: number;
  txPowerPolicy?: string;
  notes?: string;
}

export interface BuildingRecord extends RecordBase {
  kind: 'building';
  siteId: Id;
  name: string;
  address?: string;
  location?: GeoPoint;
  radiusM?: number;
  construction?: string;
  notes?: string;
}

export interface Pt {
  x: number;
  y: number;
}

export interface ScaleCalibration {
  /** In plan image pixels */
  a: Pt;
  b: Pt;
  /** Real distance entered by the user */
  distance: number;
  unit: Unit;
  /** Derived: meters per image pixel */
  metersPerPixel: number;
  calibratedAt: number;
}

export interface GeoAnchor {
  px: Pt;
  geo: GeoPoint;
  label?: string;
}

export interface FloorPlan {
  blobId: Id;
  mime: string;
  width: number;
  height: number;
  /** Original file name */
  fileName?: string;
  /** If we downscaled a huge plan, the factor applied (orig px * factor = stored px) */
  downscale?: number;
}

export interface FloorRecord extends RecordBase {
  kind: 'floor';
  buildingId: Id;
  name: string;
  /** Floor number/elevation label for ordering */
  level: number;
  plan?: FloorPlan;
  scale?: ScaleCalibration;
  anchors?: GeoAnchor[];
  ceilingHeightM?: number;
  notes?: string;
}

export type SurveyMode = 'stop-and-go' | 'continuous' | 'paired' | 'manual' | 'predictive';

export interface SurveyRecord extends RecordBase {
  kind: 'survey';
  floorId: Id;
  name: string;
  mode: SurveyMode;
  surveyor?: string;
  deviceName?: string;
  startedAt: number;
  notes?: string;
  /** e.g. "Before AP replacement" — for comparisons/timelines */
  tag?: string;
}

// ---------------------------------------------------------------------------
// Measurements

export type PositionMethod = 'manual' | 'gps' | 'walk-interpolated' | 'sample';

export interface Positioning {
  method: PositionMethod;
  /** Estimated position accuracy in meters (GPS horizontal accuracy, or user-declared for manual) */
  accuracyM?: number;
  geo?: GeoPoint & { altitude?: number | null };
}

export interface DeviceInfo {
  id: string;
  name: string;
  platform: 'ios' | 'ipados' | 'android' | 'windows' | 'web' | 'unknown';
  model?: string;
  osVersion?: string;
  appVersion?: string;
  /** Wi-Fi adapter description (Windows) */
  adapter?: string;
}

export type Security =
  | 'open'
  | 'owe'
  | 'wep'
  | 'wpa-personal'
  | 'wpa2-personal'
  | 'wpa3-personal'
  | 'wpa2-wpa3-personal'
  | 'wpa-enterprise'
  | 'wpa2-enterprise'
  | 'wpa3-enterprise'
  | 'wpa3-enterprise-192'
  | 'wpa2-wpa3-enterprise'
  | 'unknown';

/** One BSS (radio/SSID pair) observed at a point. */
export interface BssObservation {
  bssid: string;
  ssid: string;
  rssiDbm: number;
  channel?: number;
  frequencyMHz?: number;
  band?: Band;
  widthMHz?: number;
  phy?: string;
  security?: Security;
  /** Windows 0–100 link quality */
  linkQuality?: number;
  /** From the BSS Load IE when the AP advertises it */
  stationCount?: number;
  /** 0–100 % from the BSS Load IE */
  channelUtilization?: number;
  /** AP name advertised in a vendor IE (Cisco/Aruba/etc.) */
  apName?: string;
  roaming?: { k?: boolean; v?: boolean; r?: boolean };
  source: DataSource;
}

export interface ConnectionInfo {
  ssid?: string;
  bssid?: string;
  rssiDbm?: number;
  noiseDbm?: number;
  channel?: number;
  frequencyMHz?: number;
  band?: Band;
  widthMHz?: number;
  phy?: string;
  rxRateMbps?: number;
  txRateMbps?: number;
  signalQuality?: number;
  security?: Security;
  /** Proxy strength (0–100) from a platform that does not expose dBm */
  proxyStrength?: number;
  source: DataSource;
}

export interface LatencyResult {
  target: string;
  /** What was measured. HTTP RTT includes TCP/TLS/HTTP; never presented as ICMP ping. */
  method: 'http' | 'tcp-probe' | 'icmp';
  samplesMs: number[];
  sent: number;
  received: number;
  avgMs?: number;
  minMs?: number;
  maxMs?: number;
  jitterMs?: number;
  lossPct: number;
}

export interface ThroughputResult {
  endpoint: string;
  downMbps?: number;
  upMbps?: number;
  downBytes?: number;
  upBytes?: number;
  durationMs?: number;
  error?: string;
}

export interface DnsResult {
  resolver: string;
  name: string;
  ms?: number;
  method: 'doh' | 'os';
  error?: string;
}

export interface NetworkInfoSnapshot {
  type?: string;
  isConnected?: boolean;
  isInternetReachable?: boolean | null;
  ipAddress?: string;
  subnet?: string;
  gateway?: string;
  gatewaySource?: 'site-config' | 'assumed' | 'os';
}

export interface ActiveTests {
  gateway?: LatencyResult;
  internet?: LatencyResult;
  lan?: LatencyResult;
  throughput?: ThroughputResult;
  dns?: DnsResult;
}

export interface PointRecord extends RecordBase {
  kind: 'point';
  surveyId: Id;
  floorId: Id;
  /** Map position in floor-plan image pixels */
  x: number;
  y: number;
  timestamp: number;
  positioning: Positioning;
  device: DeviceInfo;
  surveyor?: string;
  connection?: ConnectionInfo;
  scan?: BssObservation[];
  tests?: ActiveTests;
  network?: NetworkInfoSnapshot;
  note?: string;
  /** Measurement problems encountered (adapter disconnected, permission denied, …) */
  warnings?: string[];
}

// ---------------------------------------------------------------------------
// Network information store

export type ApStatus = 'installed' | 'planned' | 'removed' | 'spare';

export interface RadioConfig {
  band: Band;
  channel?: number;
  widthMHz?: number;
  txPowerDbm?: number;
  enabled?: boolean;
  /** Channel exactly as the controller wrote it (e.g. "52+", "36E"). */
  channelLabel?: string;
  /** Channel utilization reported by the AP/controller (%). Not measured by LOWS. */
  utilizationPct?: number;
  /** Noise floor reported by the AP/controller (dBm). Not measured by LOWS. */
  noiseDbm?: number;
}

export interface ApRecord extends RecordBase {
  kind: 'ap';
  siteId: Id;
  name: string;
  status: ApStatus;
  vendor?: string;
  model?: string;
  mac?: string;
  /** Comma/newline-separated BSSIDs or prefixes used to attribute observations to this AP */
  bssids?: string[];
  serial?: string;
  firmware?: string;
  ip?: string;
  floorId?: Id;
  x?: number;
  y?: number;
  mountHeightM?: number;
  mountType?: string;
  antenna?: string;
  switchName?: string;
  switchPort?: string;
  poe?: string;
  installDate?: string;
  radios?: RadioConfig[];
  /** AP mode from the controller, e.g. "access", "monitor". */
  mode?: string;
  /** When radio utilization/noise were last imported from a controller export (ms). */
  statsAt?: number;
  /** Where those stats came from, e.g. the CSV file name. */
  statsSource?: string;
  assetTag?: string;
  notes?: string;
}

export interface SsidRecord extends RecordBase {
  kind: 'ssid';
  siteId: Id;
  name: string;
  security: Security;
  eapType?: string;
  radiusServers?: string;
  vlanId?: string;
  bands?: string;
  hidden?: boolean;
  captivePortal?: boolean;
  roaming?: string;
  pmf?: string;
  minDataRate?: string;
  clientIsolation?: boolean;
  rateLimit?: string;
  purpose?: string;
  notes?: string;
}

export interface VlanRecord extends RecordBase {
  kind: 'vlan';
  siteId: Id;
  vlanId: string;
  name: string;
  purpose?: string;
  notes?: string;
}

export interface SubnetRecord extends RecordBase {
  kind: 'subnet';
  siteId: Id;
  cidr: string;
  name?: string;
  vlanId?: string;
  gateway?: string;
  dhcpServer?: string;
  dhcpRange?: string;
  leaseTime?: string;
  dns?: string;
  domain?: string;
  ntp?: string;
  notes?: string;
}

export interface ControllerRecord extends RecordBase {
  kind: 'controller';
  siteId: Id;
  platform: string;
  name?: string;
  version?: string;
  url?: string;
  ip?: string;
  hosting?: string;
  licensing?: string;
  rfProfile?: string;
  notes?: string;
}

export interface CircuitRecord extends RecordBase {
  kind: 'circuit';
  siteId: Id;
  isp: string;
  circuitId?: string;
  type?: string;
  downMbps?: number;
  upMbps?: number;
  publicIps?: string;
  handoff?: string;
  supportPhone?: string;
  accountRef?: string;
  contractEnd?: string;
  notes?: string;
}

export interface SwitchRecord extends RecordBase {
  kind: 'switch';
  siteId: Id;
  name: string;
  model?: string;
  ip?: string;
  location?: string;
  poeBudgetW?: number;
  uplink?: string;
  firmware?: string;
  notes?: string;
}

export interface NoteRecord extends RecordBase {
  kind: 'note';
  siteId?: Id;
  floorId?: Id;
  title: string;
  body?: string;
  x?: number;
  y?: number;
}

export interface AttachmentRecord extends RecordBase {
  kind: 'attachment';
  siteId?: Id;
  parentId?: Id;
  name: string;
  blobId: Id;
  mime: string;
  caption?: string;
}

export type WallMaterial = 'drywall' | 'glass' | 'wood' | 'brick' | 'concrete' | 'metal' | 'elevator';

export interface WallRecord extends RecordBase {
  kind: 'wall';
  floorId: Id;
  a: Pt;
  b: Pt;
  material: WallMaterial;
}

export type AnyRecord =
  | ProjectRecord
  | SiteRecord
  | BuildingRecord
  | FloorRecord
  | SurveyRecord
  | PointRecord
  | ApRecord
  | SsidRecord
  | VlanRecord
  | SubnetRecord
  | ControllerRecord
  | CircuitRecord
  | SwitchRecord
  | NoteRecord
  | AttachmentRecord
  | WallRecord;

export type RecordOf<K extends RecordKind> = Extract<AnyRecord, { kind: K }>;

/** Binary blob (floor plans, photos). Content addressed by id. */
export interface BlobRef {
  id: Id;
  mime: string;
  size?: number;
}

export const SCHEMA_VERSION = 1;
