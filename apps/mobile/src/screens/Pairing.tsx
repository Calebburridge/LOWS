import React, { useCallback, useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { LAN_PORT, type HelloResponse } from '@lows/core';
import { Button, Card, Field, Notice, Row, T, toast } from '../ui/components';
import { space, useTheme } from '../ui/theme';
import { desktop } from '../platform/desktop';
import { codeFromQr, lan, parseHostInput } from '../measure/lanClient';
import { getPrefs, setPrefs } from '../state/prefs';
import { nav } from '../state/nav';
import { projectStore } from '../state/project';
import { defaultDeviceName } from '../platform/device';
import { QrCode, } from './ExportSettings';

type ServerInfo = Awaited<ReturnType<NonNullable<ReturnType<typeof desktop>>['server']['info']>>;

/** Windows: shows the LAN server address + pairing code/QR for iPhone/iPad. */
export function PairCard() {
  const d = desktop();
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const refresh = useCallback(() => {
    d?.server.info().then(setInfo).catch(() => setInfo(null));
  }, [d]);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [refresh]);
  if (!d) return null;
  const addr = info?.addresses[0];
  const qr = addr && info ? `lows://${addr}:${info.port}?code=${info.pairingCode}` : null;
  return (
    <Card style={{ gap: 8 }}>
      <T bold size={16}>Pair an iPhone / iPad</T>
      {!info?.running ? (
        <Notice kind="warning">The LAN service is not running. Allow LOWS through Windows Firewall (private networks) and restart the app.</Notice>
      ) : (
        <Row wrap gap={6} style={{ alignItems: 'flex-start' }}>
          {qr ? (
            <View style={{ backgroundColor: '#fff', padding: 8, borderRadius: 8 }}>
              <QrCode text={qr} size={170} />
            </View>
          ) : null}
          <View style={{ gap: 6, flex: 1, minWidth: 240 }}>
            <T dim>In LOWS on the iPhone/iPad: Settings › Pair with LOWS on Windows, then scan this code or type:</T>
            <T>Address</T>
            {info.addresses.length ? info.addresses.map((a) => <T key={a} mono bold selectable>{a}:{info.port}</T>) : <T dim>No network address — connect this PC to Wi-Fi.</T>}
            <T>Pairing code</T>
            <T mono bold size={28} selectable>{info.pairingCode}</T>
            <Row wrap>
              <Button small kind="ghost" icon="refresh" title="New code" onPress={() => void d.server.regenerateCode().then(refresh)} />
            </Row>
            <T faint size={12}>Both devices must be on the same network (guest Wi-Fi often blocks device-to-device traffic). Data never leaves your LAN.</T>
          </View>
        </Row>
      )}
      {info?.pairedDevices.length ? (
        <View style={{ gap: 2 }}>
          <T bold size={13}>Paired devices</T>
          {info.pairedDevices.map((p) => (
            <T key={p.id} dim size={13}>{p.name} · last seen {p.lastSeen ? new Date(p.lastSeen).toLocaleString() : 'never'}</T>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

/** iPhone/iPad: pair with the laptop (QR or typed address + 6-digit code). */
export function PairScreen() {
  const t = useTheme();
  const [host, setHost] = useState(() => {
    const p = getPrefs().pairing;
    return p ? `${p.host}:${p.port}` : '';
  });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [hello, setHello] = useState<HelloResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [perm, requestPerm] = useCameraPermissions();
  const back = () => nav({ screen: projectStore.projectId ? 'project' : 'projects' });

  const test = async (h = host) => {
    const peer = parseHostInput(h);
    if (!peer) return setErr('Enter the address shown on the laptop, e.g. 192.168.1.20:47800');
    setBusy(true);
    setErr(null);
    try {
      setHello(await lan.hello(peer));
    } catch (e) {
      setHello(null);
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pair = async (h = host, c = code) => {
    const peer = parseHostInput(h);
    if (!peer) return setErr('Enter the laptop address.');
    if (!/^\d{6}$/.test(c.trim())) return setErr('Enter the 6-digit pairing code shown on the laptop.');
    setBusy(true);
    setErr(null);
    try {
      const r = await lan.pair(peer, c.trim(), getPrefs().deviceName || defaultDeviceName());
      await setPrefs({ pairing: { host: peer.host, port: peer.port, token: r.token, hostName: r.host.deviceName } });
      toast(`Paired with ${r.host.deviceName}${r.host.rf ? ' — laptop RSSI will be recorded at each point' : ''}`, 'success');
      back();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onScan = (data: string) => {
    setScanning(false);
    const c = codeFromQr(data);
    const peer = parseHostInput(data);
    if (!peer) return setErr('That QR code is not a LOWS pairing code.');
    const h = `${peer.host}:${peer.port}`;
    setHost(h);
    if (c) {
      setCode(c);
      void pair(h, c);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ padding: space(4), gap: space(3), maxWidth: 640, width: '100%', alignSelf: 'center' }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <T bold size={24}>Pair with LOWS on Windows</T>
          <Button small kind="ghost" title="Close" onPress={back} />
        </Row>
        <T dim>iPhone and iPad cannot read Wi-Fi signal strength (Apple provides no API). Pair with LOWS running on a Windows laptop you carry along: each time you tap a point here, the laptop records real RSSI, channels and every nearby AP. Pairing also enables LAN sync.</T>
        {scanning ? (
          <View style={{ height: 320, borderRadius: 12, overflow: 'hidden' }}>
            <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(e) => onScan(e.data)} />
            <Button kind="ghost" title="Cancel scan" onPress={() => setScanning(false)} />
          </View>
        ) : Platform.OS !== 'web' ? (
          <Button
            kind="primary"
            icon="qrcode-scan"
            title="Scan QR code on laptop"
            onPress={async () => {
              const p = perm?.granted ? perm : await requestPerm();
              if (p.granted) setScanning(true);
              else setErr('Camera permission denied — type the address and code instead.');
            }}
          />
        ) : null}
        <Card style={{ gap: 4 }}>
          <Field label="Laptop address" value={host} onChangeText={setHost} placeholder={`192.168.1.20:${LAN_PORT}`} keyboardType="url" help="Shown on the laptop in Export & sync › Pair an iPhone / iPad." />
          <Field label="Pairing code" value={code} onChangeText={setCode} placeholder="123456" keyboardType="numeric" onSubmit={() => void pair()} />
          {err ? <Notice kind="danger">{err}</Notice> : null}
          {hello ? <Notice kind="success">Found {hello.deviceName} (LOWS {hello.version}){hello.rf ? ' · Wi-Fi scanning available' : ' · Wi-Fi scanning NOT available on that PC'}</Notice> : null}
          <Row wrap>
            <Button kind="primary" icon="link-variant" title="Pair" busy={busy} onPress={() => void pair()} />
            <Button kind="ghost" icon="lan-connect" title="Test connection" onPress={() => void test()} />
          </Row>
        </Card>
        <T faint size={12}>If it cannot connect: same Wi-Fi network on both devices; on iPhone allow LOWS/Expo Go under Settings › Privacy › Local Network; on Windows allow LOWS through the firewall for private networks.</T>
      </View>
    </View>
  );
}
