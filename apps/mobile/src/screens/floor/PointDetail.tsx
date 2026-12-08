import React, { useState } from 'react';
import { View } from 'react-native';
import { GRADE_LABEL, gradeRssi, perApStrongest, SECURITY_LABEL, strongestRssi, type ApRecord, type PointRecord, type ProjectSettings, type DataSource } from '@lows/core';
import { Badge, Button, Card, IconButton, Row, T } from '../../ui/components';
import { useTheme } from '../../ui/theme';
import { fmt, timeAgo } from './common';

export const SOURCE_SHORT: Record<DataSource, string> = {
  'os-wlan': 'measured',
  netsh: 'netsh ≈',
  paired: 'measured (paired)',
  manual: 'manual entry',
  'active-test': 'active test',
  'os-proxy': 'OS proxy 0–100',
  sample: 'sample data',
  predicted: 'predicted',
};

export function PointDetail({ point: p, index, aps, settings, onMove, onManual, onRemeasure, onDelete, onClose }: { point: PointRecord; index: number; aps: ApRecord[]; settings: ProjectSettings; onMove: () => void; onManual: () => void; onRemeasure: () => void; onDelete: () => void; onClose: () => void }) {
  const t = useTheme();
  const [showScan, setShowScan] = useState(false);
  const rssi = strongestRssi(p, aps);
  const c = p.connection;
  const lat = p.tests?.lan ?? p.tests?.gateway ?? p.tests?.internet;
  const list = perApStrongest(p, aps);
  return (
    <Card style={{ gap: 8 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T bold size={16}>Point {index + 1}</T>
        <IconButton icon="close" label="Close point details" onPress={onClose} />
      </Row>
      <T faint size={12.5}>
        {new Date(p.timestamp).toLocaleString()} ({timeAgo(p.timestamp)}) · {p.device.name} · position: {p.positioning.method}
        {p.positioning.accuracyM ? ` ±${Math.round(p.positioning.accuracyM)} m` : ''}
      </T>
      {rssi != null ? (
        <Row wrap>
          <T bold size={22}>{rssi} dBm</T>
          <Badge text={GRADE_LABEL[gradeRssi(rssi, settings.thresholds)]} />
          <Badge text={SOURCE_SHORT[(c?.rssiDbm === rssi ? c?.source : list[0]?.obs.source) ?? 'manual']} color={t.info} />
        </Row>
      ) : (
        <T dim size={13}>No signal strength (dBm) at this point.</T>
      )}
      {c ? (
        <View>
          <T size={13.5}>
            {c.ssid ? `${c.ssid} · ` : ''}
            {c.bssid ?? ''}
            {c.channel ? ` · ch ${c.channel}` : ''}
            {c.band ? ` (${c.band} GHz)` : ''}
          </T>
          {c.rxRateMbps != null ? <T faint size={12.5}>Link rate {c.rxRateMbps}/{c.txRateMbps ?? '—'} Mbps · {c.phy ?? ''}{c.security ? ` · ${SECURITY_LABEL[c.security]}` : ''}</T> : null}
          {c.noiseDbm != null ? <T faint size={12.5}>Noise {c.noiseDbm} dBm · SNR {c.rssiDbm != null ? c.rssiDbm - c.noiseDbm : '—'} dB</T> : null}
          {c.proxyStrength != null ? <T faint size={12.5}>OS signal indicator {c.proxyStrength}/100 (not dBm)</T> : null}
        </View>
      ) : null}
      {p.tests ? (
        <View style={{ gap: 2 }}>
          {lat ? <T size={13.5}>Latency {fmt(lat.avgMs, 'ms', 1)} · jitter {fmt(lat.jitterMs, 'ms', 1)} · loss {fmt(lat.lossPct, '%', 1)} <T faint size={12}>({lat.method === 'http' ? 'HTTP RTT' : 'TCP probe'} to {p.tests.lan ? 'laptop' : p.tests.gateway ? 'gateway' : 'internet'})</T></T> : null}
          {p.tests.internet && p.tests.lan ? <T size={13.5}>Internet RTT {fmt(p.tests.internet.avgMs, 'ms', 1)}</T> : null}
          {p.tests.throughput ? <T size={13.5}>Throughput ↓ {fmt(p.tests.throughput.downMbps, 'Mbps', 1)} ↑ {fmt(p.tests.throughput.upMbps, 'Mbps', 1)} <T faint size={12}>({p.tests.throughput.endpoint})</T></T> : null}
          {p.tests.dns ? <T size={13.5}>DNS {p.tests.dns.ms != null ? `${p.tests.dns.ms} ms` : p.tests.dns.error} <T faint size={12}>(DoH)</T></T> : null}
        </View>
      ) : null}
      {p.network?.ipAddress ? <T faint size={12.5}>IP {p.network.ipAddress}{p.network.gateway ? ` · gateway ${p.network.gateway}${p.network.gatewaySource === 'assumed' ? ' (assumed)' : ''}` : ''}</T> : null}
      {p.warnings?.map((w) => (
        <T key={w} size={12.5} style={{ color: t.warning }}>
          ⚠ {w}
        </T>
      ))}
      {p.note ? <T size={13} dim>📝 {p.note}</T> : null}
      {list.length ? (
        <View>
          <Button small kind="ghost" title={showScan ? 'Hide APs heard' : `APs heard (${list.length})`} icon="format-list-bulleted" onPress={() => setShowScan(!showScan)} />
          {showScan
            ? list.slice(0, 30).map(({ key, obs }) => (
                <Row key={key} style={{ justifyContent: 'space-between', paddingVertical: 3 }}>
                  <T size={12.5} mono numberOfLines={1} style={{ flex: 1 }}>
                    {obs.apName ?? obs.bssid} {obs.ssid ? `· ${obs.ssid}` : ''}
                  </T>
                  <T size={12.5} faint>
                    {obs.band ?? '?'}G ch{obs.channel ?? '?'}{' '}
                  </T>
                  <T size={12.5} bold>
                    {obs.rssiDbm}
                  </T>
                </Row>
              ))
            : null}
        </View>
      ) : null}
      <Row wrap>
        <Button small title="Move" icon="cursor-move" onPress={onMove} />
        <Button small title="Re-measure" icon="refresh" onPress={onRemeasure} />
        <Button small title="Manual values" icon="pencil" onPress={onManual} />
        <Button small kind="danger" title="Delete" icon="delete" onPress={onDelete} />
      </Row>
    </Card>
  );
}
