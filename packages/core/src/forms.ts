import type { RecordKind, Security } from './model';
import { SECURITY_LABEL } from './rf';

/**
 * Declarative form definitions for the network information store. The UI
 * renders these generically on every platform, so adding a field is a
 * one-line change here.
 */
export type FieldType = 'text' | 'multiline' | 'number' | 'select' | 'bool' | 'date' | 'list' | 'ip' | 'mac';

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  options?: { value: string; label: string }[];
  placeholder?: string;
  unit?: string;
  help?: string;
  required?: boolean;
  /** group heading shown above the field */
  section?: string;
}

const securityOptions = (Object.keys(SECURITY_LABEL) as Security[]).map((v) => ({ value: v, label: SECURITY_LABEL[v] }));
const opts = (...v: string[]) => v.map((x) => ({ value: x, label: x }));

export const PLATFORMS = ['UniFi', 'Meraki', 'Aruba Central', 'Aruba Instant On', 'Aruba (controller)', 'Cisco Catalyst 9800', 'Cisco Mobility Express', 'Juniper Mist', 'Ruckus', 'Fortinet FortiAP', 'Extreme', 'TP-Link Omada', 'Grandstream', 'EnGenius', 'Cambium', 'Other'];

export const FORMS: Partial<Record<RecordKind, { title: string; plural: string; icon: string; fields: FieldDef[] }>> = {
  ap: {
    title: 'Access point',
    plural: 'Access points',
    icon: 'access-point',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, placeholder: 'AP-2F-East', section: 'Identity' },
      { key: 'status', label: 'Status', type: 'select', options: opts('installed', 'planned', 'removed', 'spare') },
      { key: 'vendor', label: 'Vendor', type: 'text', placeholder: 'Ubiquiti' },
      { key: 'model', label: 'Model', type: 'text', placeholder: 'U7 Pro' },
      { key: 'serial', label: 'Serial', type: 'text' },
      { key: 'assetTag', label: 'Asset tag', type: 'text' },
      { key: 'mac', label: 'Base MAC', type: 'mac', placeholder: 'aa:bb:cc:dd:ee:f0', help: 'BSSIDs sharing the first 5 octets are attributed to this AP automatically.', section: 'Radio identity' },
      { key: 'bssids', label: 'BSSIDs / prefixes', type: 'list', placeholder: 'aa:bb:cc:dd:ee:f1', help: 'One per line. A prefix like aa:bb:cc:dd:ee matches all its BSSIDs.' },
      { key: 'firmware', label: 'Firmware', type: 'text', section: 'Management' },
      { key: 'ip', label: 'Management IP', type: 'ip' },
      { key: 'mode', label: 'Mode', type: 'text', placeholder: 'access', help: 'As reported by the controller (access, monitor, mesh…).' },
      { key: 'mountHeightM', label: 'Mount height', type: 'number', unit: 'm', section: 'Installation' },
      { key: 'mountType', label: 'Mount', type: 'select', options: opts('Ceiling', 'Wall', 'Desk', 'Above ceiling', 'Pole/outdoor') },
      { key: 'antenna', label: 'Antenna', type: 'text', placeholder: 'Internal omni' },
      { key: 'switchName', label: 'Switch', type: 'text', section: 'Wired' },
      { key: 'switchPort', label: 'Switch port', type: 'text', placeholder: 'Gi1/0/12' },
      { key: 'poe', label: 'PoE', type: 'select', options: opts('802.3af (15.4 W)', '802.3at (30 W)', '802.3bt Type 3 (60 W)', '802.3bt Type 4 (90 W)', 'Injector', 'DC') },
      { key: 'installDate', label: 'Install date', type: 'date' },
      { key: 'notes', label: 'Notes', type: 'multiline' },
    ],
  },
  ssid: {
    title: 'SSID',
    plural: 'SSIDs',
    icon: 'wifi',
    fields: [
      { key: 'name', label: 'SSID', type: 'text', required: true },
      { key: 'purpose', label: 'Purpose', type: 'select', options: opts('Corporate', 'Guest', 'IoT', 'Voice', 'BYOD', 'Medical devices', 'Management', 'Other') },
      { key: 'security', label: 'Security', type: 'select', options: securityOptions, section: 'Security' },
      { key: 'eapType', label: 'EAP method', type: 'select', options: opts('EAP-TLS', 'PEAP-MSCHAPv2', 'EAP-TTLS', 'EAP-FAST', 'TEAP', 'n/a') },
      { key: 'radiusServers', label: 'RADIUS servers', type: 'text', placeholder: 'NPS1 10.0.0.10, NPS2 10.0.0.11' },
      { key: 'pmf', label: 'PMF (802.11w)', type: 'select', options: opts('Required', 'Optional', 'Disabled') },
      { key: 'vlanId', label: 'VLAN', type: 'text', section: 'Network' },
      { key: 'bands', label: 'Bands', type: 'select', options: opts('2.4 + 5 GHz', '5 GHz only', '5 + 6 GHz', '2.4 + 5 + 6 GHz', '6 GHz only', '2.4 GHz only') },
      { key: 'roaming', label: 'Fast roaming', type: 'text', placeholder: '802.11k/v/r' },
      { key: 'minDataRate', label: 'Minimum data rate', type: 'text', placeholder: '12 Mbps' },
      { key: 'rateLimit', label: 'Rate limit', type: 'text' },
      { key: 'hidden', label: 'Hidden SSID', type: 'bool' },
      { key: 'captivePortal', label: 'Captive portal', type: 'bool' },
      { key: 'clientIsolation', label: 'Client isolation', type: 'bool' },
      { key: 'notes', label: 'Notes', type: 'multiline' },
    ],
  },
  vlan: {
    title: 'VLAN',
    plural: 'VLANs',
    icon: 'lan',
    fields: [
      { key: 'vlanId', label: 'VLAN ID', type: 'text', required: true },
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'purpose', label: 'Purpose', type: 'text' },
      { key: 'notes', label: 'Notes', type: 'multiline' },
    ],
  },
  subnet: {
    title: 'Subnet / DHCP scope',
    plural: 'Subnets & DHCP',
    icon: 'ip-network',
    fields: [
      { key: 'cidr', label: 'Subnet (CIDR)', type: 'text', required: true, placeholder: '10.20.0.0/22' },
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'vlanId', label: 'VLAN', type: 'text' },
      { key: 'gateway', label: 'Gateway', type: 'ip', help: 'Used as the latency-test gateway for this site.' },
      { key: 'dhcpServer', label: 'DHCP server', type: 'text', section: 'DHCP' },
      { key: 'dhcpRange', label: 'DHCP range', type: 'text', placeholder: '10.20.0.50 – 10.20.3.250' },
      { key: 'leaseTime', label: 'Lease time', type: 'text', placeholder: '8 h' },
      { key: 'dns', label: 'DNS servers', type: 'text' },
      { key: 'domain', label: 'Domain', type: 'text' },
      { key: 'ntp', label: 'NTP', type: 'text' },
      { key: 'notes', label: 'Notes', type: 'multiline' },
    ],
  },
  controller: {
    title: 'Controller / cloud',
    plural: 'Controllers & platforms',
    icon: 'server-network',
    fields: [
      { key: 'platform', label: 'Platform', type: 'select', options: opts(...PLATFORMS), required: true },
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'version', label: 'Version', type: 'text' },
      { key: 'url', label: 'URL', type: 'text' },
      { key: 'ip', label: 'IP', type: 'ip' },
      { key: 'hosting', label: 'Hosting', type: 'select', options: opts('Cloud', 'On-prem appliance', 'On-prem VM', 'Gateway-hosted', 'Embedded/virtual controller') },
      { key: 'licensing', label: 'Licensing / renewal', type: 'text' },
      { key: 'rfProfile', label: 'RF profile', type: 'text' },
      { key: 'notes', label: 'Notes', type: 'multiline' },
    ],
  },
  circuit: {
    title: 'ISP circuit',
    plural: 'ISP circuits',
    icon: 'web',
    fields: [
      { key: 'isp', label: 'Provider', type: 'text', required: true },
      { key: 'circuitId', label: 'Circuit ID', type: 'text' },
      { key: 'type', label: 'Type', type: 'select', options: opts('Fiber DIA', 'Cable', 'DSL', 'Fixed wireless', 'LTE/5G', 'Satellite', 'MPLS', 'Other') },
      { key: 'downMbps', label: 'Download', type: 'number', unit: 'Mbps' },
      { key: 'upMbps', label: 'Upload', type: 'number', unit: 'Mbps' },
      { key: 'publicIps', label: 'Public IPs', type: 'text' },
      { key: 'handoff', label: 'Handoff', type: 'text', placeholder: '1G copper, demarc in MDF' },
      { key: 'supportPhone', label: 'Support phone', type: 'text' },
      { key: 'accountRef', label: 'Account reference', type: 'text', help: 'Avoid storing passwords or full account numbers here.' },
      { key: 'contractEnd', label: 'Contract end', type: 'date' },
      { key: 'notes', label: 'Notes', type: 'multiline' },
    ],
  },
  switch: {
    title: 'Switch',
    plural: 'Switches',
    icon: 'switch',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'model', label: 'Model', type: 'text' },
      { key: 'ip', label: 'IP', type: 'ip' },
      { key: 'location', label: 'Location (IDF/MDF)', type: 'text' },
      { key: 'poeBudgetW', label: 'PoE budget', type: 'number', unit: 'W' },
      { key: 'uplink', label: 'Uplink', type: 'text' },
      { key: 'firmware', label: 'Firmware', type: 'text' },
      { key: 'notes', label: 'Notes', type: 'multiline' },
    ],
  },
  site: {
    title: 'Site',
    plural: 'Sites',
    icon: 'map-marker-radius',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'address', label: 'Address', type: 'multiline' },
      { key: 'contact', label: 'On-site contact', type: 'text' },
      { key: 'regulatoryDomain', label: 'Regulatory domain', type: 'text', placeholder: 'US / FCC' },
      { key: 'radiusM', label: 'Auto-detect radius', type: 'number', unit: 'm', help: 'GPS within this distance of the site location selects it automatically.' },
      { key: 'notes', label: 'Notes', type: 'multiline' },
    ],
  },
};

export const SITE_STORE_KINDS = ['ap', 'ssid', 'vlan', 'subnet', 'controller', 'circuit', 'switch'] as const;
export type SiteStoreKind = (typeof SITE_STORE_KINDS)[number];

export const CHANNEL_PLAN_FIELDS: FieldDef[] = [
  { key: 'channels24', label: '2.4 GHz channels', type: 'text', placeholder: '1, 6, 11' },
  { key: 'width24', label: '2.4 GHz width', type: 'number', unit: 'MHz', placeholder: '20' },
  { key: 'channels5', label: '5 GHz channels', type: 'text', placeholder: '36–48, 149–165' },
  { key: 'width5', label: '5 GHz width', type: 'number', unit: 'MHz', placeholder: '40' },
  { key: 'channels6', label: '6 GHz channels', type: 'text', placeholder: 'PSC: 5, 21, 37 …' },
  { key: 'width6', label: '6 GHz width', type: 'number', unit: 'MHz', placeholder: '80' },
  { key: 'dfsEnabled', label: 'DFS channels enabled', type: 'bool' },
  { key: 'minBasicRateMbps', label: 'Minimum basic rate', type: 'number', unit: 'Mbps', placeholder: '12' },
  { key: 'minRssiDbm', label: 'Minimum RSSI (assisted roaming)', type: 'number', unit: 'dBm', placeholder: '-75' },
  { key: 'bandSteering', label: 'Band steering', type: 'text' },
  { key: 'txPowerPolicy', label: 'Transmit power policy', type: 'text', placeholder: 'Auto, 5 GHz 14–20 dBm, 2.4 GHz 8–14 dBm' },
  { key: 'notes', label: 'Notes', type: 'multiline' },
];

/** Coerce a raw string from a form into the field's value type. */
export function coerceField(f: FieldDef, raw: string | boolean | undefined): unknown {
  if (f.type === 'bool') return raw === true || raw === 'true';
  if (raw == null || raw === '') return undefined;
  const s = String(raw);
  if (f.type === 'number') {
    const n = Number(s.replace(',', '.'));
    return Number.isFinite(n) ? n : undefined;
  }
  if (f.type === 'list') return s.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
  return s;
}

export function validateField(f: FieldDef, raw: string | boolean | undefined): string | null {
  if (f.required && (raw == null || raw === '')) return `${f.label} is required`;
  if (raw == null || raw === '' || typeof raw === 'boolean') return null;
  const s = String(raw).trim();
  if (f.type === 'number' && !Number.isFinite(Number(s.replace(',', '.')))) return `${f.label} must be a number`;
  if (f.type === 'ip' && !/^(\d{1,3}\.){3}\d{1,3}$/.test(s) && !/^[0-9a-f:]+$/i.test(s)) return `${f.label} doesn't look like an IP address`;
  if (f.type === 'mac' && !/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(s)) return `${f.label} should look like aa:bb:cc:dd:ee:ff`;
  return null;
}
