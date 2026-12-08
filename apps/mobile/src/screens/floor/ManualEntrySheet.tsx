import React, { useEffect, useState } from 'react';
import { bandFromChannel, frequencyFromChannel, isValidBssid, normalizeBssid, type Band, type PointRecord } from '@lows/core';
import { projectStore } from '../../state/project';
import { Button, Field, Notice, Segmented, Sheet, T } from '../../ui/components';

/**
 * Manual RSSI entry — for points where the surveyor reads true dBm from another
 * tool (Apple AirPort Utility's Wi-Fi Scanner, a controller, a USB adapter).
 * Saved with source "manual" and shown as such everywhere.
 */
export function ManualEntrySheet({ point, onClose }: { point: PointRecord | null; onClose: () => void }) {
  const [rssi, setRssi] = useState('');
  const [noise, setNoise] = useState('');
  const [channel, setChannel] = useState('');
  const [bssid, setBssid] = useState('');
  const [ssid, setSsid] = useState('');
  const [band, setBand] = useState<Band | 'auto'>('auto');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!point) return;
    const c = point.connection;
    setRssi(c?.source === 'manual' && c.rssiDbm != null ? String(c.rssiDbm) : '');
    setNoise(c?.noiseDbm != null ? String(c.noiseDbm) : '');
    setChannel(c?.channel != null ? String(c.channel) : '');
    setBssid(c?.bssid ?? '');
    setSsid(c?.ssid ?? '');
    setBand(c?.band ?? 'auto');
    setNote(point.note ?? '');
    setErr(null);
  }, [point]);

  const save = () => {
    if (!point) return;
    const r = Number(rssi);
    if (!rssi || !Number.isFinite(r) || r > -10 || r < -120) return setErr('RSSI must be a negative dBm value, e.g. -63');
    const n = noise ? Number(noise) : undefined;
    if (n != null && (!Number.isFinite(n) || n > -40 || n < -130)) return setErr('Noise must be a dBm value like -92');
    const ch = channel ? parseInt(channel, 10) : undefined;
    if (ch != null && (!Number.isFinite(ch) || ch < 1 || ch > 233)) return setErr('Channel must be 1–233');
    if (bssid && !isValidBssid(bssid)) return setErr('BSSID should look like aa:bb:cc:dd:ee:ff');
    const b: Band | undefined = band !== 'auto' ? band : ch != null ? bandFromChannel(ch) : undefined;
    projectStore.update(
      point,
      {
        connection: {
          ...(point.connection?.source === 'manual' ? {} : {}),
          ssid: ssid || undefined,
          bssid: bssid ? normalizeBssid(bssid) : undefined,
          rssiDbm: Math.round(r),
          noiseDbm: n,
          channel: ch,
          band: b,
          frequencyMHz: ch != null && b ? frequencyFromChannel(ch, b) : undefined,
          source: 'manual',
        },
        note: note || undefined,
      },
      'manual values',
    );
    onClose();
  };

  return (
    <Sheet visible={!!point} onClose={onClose} title="Manual measurement" footer={<><Button kind="ghost" title="Cancel" onPress={onClose} /><Button kind="primary" title="Save" onPress={save} /></>}>
      <T dim style={{ marginBottom: 12 }}>Type the values shown by another tool. They are saved as “manual entry” and labeled that way in heatmaps and reports.</T>
      {err ? <Notice kind="danger">{err}</Notice> : null}
      <Field label="RSSI" unit="dBm" value={rssi} onChangeText={setRssi} keyboardType="numbers-and-punctuation" placeholder="-63" autoFocus />
      <Field label="Noise (optional)" unit="dBm" value={noise} onChangeText={setNoise} keyboardType="numbers-and-punctuation" placeholder="-92" help="Enables the SNR heatmap." />
      <Field label="Channel (optional)" value={channel} onChangeText={setChannel} keyboardType="numeric" placeholder="36" />
      <Segmented small label="Band" value={band} options={[{ value: 'auto', label: 'Auto' }, { value: '2.4', label: '2.4 GHz' }, { value: '5', label: '5 GHz' }, { value: '6', label: '6 GHz' }]} onChange={setBand} />
      <Field label="BSSID (optional)" value={bssid} onChangeText={setBssid} placeholder="aa:bb:cc:dd:ee:ff" mono />
      <Field label="SSID (optional)" value={ssid} onChangeText={setSsid} />
      <Field label="Note" value={note} onChangeText={setNote} multiline placeholder="Read from AirPort Utility Wi-Fi Scanner" />
    </Sheet>
  );
}
