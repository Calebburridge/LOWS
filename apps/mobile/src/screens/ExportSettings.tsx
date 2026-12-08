import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import {
  apsCsv,
  base64ToBytes,
  buildReportHtml,
  DEFAULT_REPORT_OPTIONS,
  LOWS_VERSION,
  METRICS,
  observationsCsv,
  pointsCsv,
  qrSvg,
  utf8Decode,
  validateThresholds,
  type MetricId,
  type ProjectSettings,
  type SignalThresholds,
} from '@lows/core';
import { SvgXml } from 'react-native-svg';
import { projectStore, useProject } from '../state/project';
import { setPrefs, useAppPrefs } from '../state/prefs';
import { Badge, Button, Card, Field, Notice, Row, Segmented, T, Toggle, confirm, toast } from '../ui/components';
import { space } from '../ui/theme';
import { Page } from './ProjectScreens';
import { files } from '../platform/files';
import { getStorage } from '../platform/storage';
import { desktop } from '../platform/desktop';
import { importLowsText, projectToFile } from '../state/importExport';
import { syncWithPeer } from '../measure/sync';
import { pairedPeer } from '../measure/lanClient';
import { nav } from '../state/nav';
import { PairCard } from './Pairing';

const slug = (s: string) => s.replace(/[^\w.-]+/g, '_').slice(0, 60);
const stamp = () => new Date().toISOString().slice(0, 10);

// ------------------------------------------------------------------ Export / share / sync

export function ExportScreen() {
  const { index } = useProject();
  const p = index.project!;
  const [metrics, setMetrics] = useState<MetricId[]>(DEFAULT_REPORT_OPTIONS.metrics);
  const [raw, setRaw] = useState(true);
  const [labels, setLabels] = useState(false);
  const [network, setNetwork] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [syncStep, setSyncStep] = useState<string | null>(null);
  const peer = pairedPeer();
  const pairing = useAppPrefs((x) => x.pairing);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toast(`${label} failed: ${(e as Error).message}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const report = () =>
    run('Report', async () => {
      const planImages: Record<string, string> = {};
      for (const f of index.all('floor')) {
        if (!f.plan) continue;
        const b = await getStorage().getBlob(f.plan.blobId);
        if (b) planImages[f.plan.blobId] = `data:${b.mime};base64,${b.base64}`;
      }
      const html = buildReportHtml(index, planImages, { metrics, includeRawData: raw, includeApLabels: labels, includeNetwork: network, appVersion: LOWS_VERSION });
      const where = await files.exportPdf(html, `${slug(p.name)}-report-${stamp()}.pdf`);
      if (where) toast('Report ready', 'success');
    });

  const csv = (kind: 'points' | 'observations' | 'aps') =>
    run('CSV export', async () => {
      const floors = index.all('floor');
      const text = kind === 'points' ? pointsCsv(index.all('point'), floors, index.all('survey'), index.all('ap')) : kind === 'observations' ? observationsCsv(index.all('point'), floors) : apsCsv(index.all('ap'), floors);
      await files.exportFile(`${slug(p.name)}-${kind}-${stamp()}.csv`, 'text/csv', { text });
    });

  const backup = () =>
    run('Backup', async () => {
      const f = await projectToFile(p.id);
      await files.exportFile(`${slug(p.name)}-${stamp()}.lows`, 'application/json', { text: JSON.stringify(f) });
    });

  const importFile = (asCopy: boolean) =>
    run('Import', async () => {
      const doc = await files.pickDocument(['lows', 'json']);
      if (!doc) return;
      const res = await importLowsText(utf8Decode(base64ToBytes(doc.base64)), asCopy);
      for (const r of res) toast(`${r.name}: ${r.mode === 'merged' ? `merged — ${r.added} new, ${r.updated} updated` : `imported (${r.added} records)`}${r.warnings.length ? ` · ${r.warnings.length} warning(s)` : ''}`, r.warnings.length ? 'error' : 'success');
      await projectStore.reload();
    });

  const sync = () =>
    run('Sync', async () => {
      if (!peer) return;
      const s = await syncWithPeer(peer, setSyncStep);
      setSyncStep(null);
      toast(`Synced with ${pairing?.hostName ?? 'laptop'}: sent ${s.sent}, received ${s.received} records, ${s.blobsSent + s.blobsReceived} image(s)`, 'success');
    }).finally(() => setSyncStep(null));

  const toggleMetric = (m: MetricId) => setMetrics(metrics.includes(m) ? metrics.filter((x) => x !== m) : [...metrics, m]);

  return (
    <Page title="Export, backup & sync">
      <Card style={{ gap: 8 }}>
        <T bold size={16}>PDF report</T>
        <T dim size={13}>Cover page, executive summary, floor heatmaps with legends, AP inventory, network configuration, findings & recommendations, methodology and a raw-data appendix.</T>
        <T size={13} bold>Heatmaps to include</T>
        <Row wrap>
          {METRICS.filter((m) => m.id !== 'apCoverage').map((m) => (
            <Button key={m.id} small kind={metrics.includes(m.id) ? 'primary' : 'ghost'} title={m.short} onPress={() => toggleMetric(m.id)} />
          ))}
        </Row>
        <Toggle label="Raw data appendix" value={raw} onChange={setRaw} />
        <Toggle label="Network configuration section" value={network} onChange={setNetwork} />
        <Toggle label="Printable AP labels with QR codes" value={labels} onChange={setLabels} />
        <Button kind="primary" icon="file-pdf-box" title="Create PDF report" busy={busy === 'Report'} onPress={() => void report()} />
      </Card>

      <Card style={{ gap: 8 }}>
        <T bold size={16}>Raw data</T>
        <Row wrap>
          <Button icon="file-delimited" title="Points CSV" busy={busy === 'CSV export'} onPress={() => void csv('points')} />
          <Button icon="file-delimited-outline" title="BSS observations CSV" onPress={() => void csv('observations')} />
          <Button icon="access-point" title="AP inventory CSV" onPress={() => void csv('aps')} />
        </Row>
        <T faint size={12}>Heatmap PNGs: open a floor › Heatmaps › Export PNG.</T>
      </Card>

      <Card style={{ gap: 8 }}>
        <T bold size={16}>Backup, restore & move between devices</T>
        <T dim size={13}>A .lows file contains the whole project (plans, points, inventory). Import it on another device — if the project already exists there, changes are merged (newest edit wins per item).</T>
        <Row wrap>
          <Button kind="primary" icon="content-save-move" title="Export project (.lows)" busy={busy === 'Backup'} onPress={() => void backup()} />
          <Button icon="file-import" title="Import / merge .lows" busy={busy === 'Import'} onPress={() => void importFile(false)} />
          <Button kind="ghost" icon="content-copy" title="Import as copy" onPress={() => void importFile(true)} />
        </Row>
      </Card>

      {desktop() ? (
        <PairCard />
      ) : (
        <Card style={{ gap: 8 }}>
          <T bold size={16}>LAN sync with the Windows laptop</T>
          {peer ? (
            <>
              <T>Paired with <T bold>{pairing?.hostName}</T> ({pairing?.host}:{pairing?.port})</T>
              <Button kind="primary" icon="sync" title={syncStep ?? 'Sync this project now'} busy={busy === 'Sync'} onPress={() => void sync()} />
            </>
          ) : (
            <>
              <T dim>Not paired. Pair once and the laptop can also measure RSSI for every point you place on this device.</T>
              <Button icon="link-variant" title="Pair with laptop" onPress={() => nav({ screen: 'pair' })} />
            </>
          )}
        </Card>
      )}
    </Page>
  );
}

// ------------------------------------------------------------------ Settings

export function SettingsScreen() {
  const { index } = useProject();
  const p = index.project!;
  const prefs = useAppPrefs((x) => x);
  const s = p.settings;
  const [th, setTh] = useState<Record<keyof SignalThresholds, string>>(() => Object.fromEntries(Object.entries(s.thresholds).map(([k, v]) => [k, String(v)])) as Record<keyof SignalThresholds, string>);
  const [hm, setHm] = useState(() => ({ maxDistanceM: String(s.heatmap.maxDistanceM), cellSizeM: String(s.heatmap.cellSizeM), idwPower: String(s.heatmap.idwPower), overlap: String(s.heatmap.overlapThresholdDbm), secondary: String(s.heatmap.secondaryTargetDbm), clip: String(s.heatmap.clipBufferM ?? 2) }));
  const [tests, setTests] = useState(() => ({ ...s.tests, downloadBytes: String(s.tests.downloadBytes), uploadBytes: String(s.tests.uploadBytes), pingCount: String(s.tests.pingCount), timeoutMs: String(s.tests.timeoutMs) }));
  const [name, setName] = useState(p.name);
  const [org, setOrg] = useState(s.organizationName);
  const [by, setBy] = useState(s.preparedBy);
  const [surveyor, setSurveyor] = useState(prefs.surveyor);
  const [devName, setDevName] = useState(prefs.deviceName);
  const [err, setErr] = useState<string[]>([]);
  useEffect(() => setName(p.name), [p.name]);

  const update = (patch: Partial<ProjectSettings>, label = 'settings') => projectStore.update(p, { settings: { ...s, ...patch } }, label);

  const saveThresholds = () => {
    const t: SignalThresholds = { excellent: Number(th.excellent), good: Number(th.good), fair: Number(th.fair), poor: Number(th.poor), bad: Number(th.bad) };
    const e = validateThresholds(t);
    setErr(e);
    if (!e.length) {
      update({ thresholds: t }, 'thresholds');
      toast('Thresholds saved', 'success');
    }
  };
  const saveHeatmap = () => {
    const n = (v: string, lo: number, hi: number) => {
      const x = Number(v);
      return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : lo;
    };
    update({ heatmap: { ...s.heatmap, maxDistanceM: n(hm.maxDistanceM, 1, 50), cellSizeM: n(hm.cellSizeM, 0.1, 5), idwPower: n(hm.idwPower, 1, 5), overlapThresholdDbm: n(hm.overlap, -95, -50), secondaryTargetDbm: n(hm.secondary, -90, -40), clipBufferM: n(hm.clip, 0, 20) } }, 'heatmap settings');
    toast('Heatmap settings saved', 'success');
  };
  const saveTests = () => {
    update({ tests: { ...s.tests, latencyTarget: tests.latencyTarget.trim(), downloadUrl: tests.downloadUrl.trim(), uploadUrl: tests.uploadUrl.trim(), dohUrl: tests.dohUrl.trim(), dnsName: tests.dnsName.trim() || 'example.com', downloadBytes: Math.max(100_000, Number(tests.downloadBytes) || 5_000_000), uploadBytes: Math.max(100_000, Number(tests.uploadBytes) || 2_000_000), pingCount: Math.min(50, Math.max(1, Number(tests.pingCount) || 8)), timeoutMs: Math.min(10000, Math.max(300, Number(tests.timeoutMs) || 2000)), runThroughput: tests.runThroughput } }, 'test settings');
    toast('Test settings saved', 'success');
  };

  return (
    <Page title="Settings">
      <Card style={{ gap: 4 }}>
        <T bold size={16}>Project</T>
        <Field label="Project name" value={name} onChangeText={setName} />
        <Field label="Organization (report cover)" value={org} onChangeText={setOrg} />
        <Field label="Prepared by (report cover)" value={by} onChangeText={setBy} />
        <Segmented label="Units" value={s.unit} onChange={(u) => update({ unit: u }, 'units')} options={[{ value: 'ft', label: 'Feet' }, { value: 'm', label: 'Meters' }]} />
        <Button small kind="primary" title="Save project details" onPress={() => projectStore.update(p, { name: name.trim() || p.name, settings: { ...s, organizationName: org, preparedBy: by } }, 'project details')} />
      </Card>

      <Card style={{ gap: 4 }}>
        <T bold size={16}>Signal thresholds (RSSI)</T>
        <T dim size={13}>Defaults follow common enterprise design targets: −67 dBm for voice/real-time, −70…−75 for data. Colors run light green (excellent) → dark red (bad); weaker than “bad” is drawn with no color.</T>
        {err.length ? <Notice kind="danger">{err.join('\n')}</Notice> : null}
        <Row wrap gap={2}>
          {(['excellent', 'good', 'fair', 'poor', 'bad'] as const).map((k) => (
            <View key={k} style={{ width: 120 }}>
              <Field label={`${k[0]!.toUpperCase()}${k.slice(1)} ≥`} unit="dBm" value={th[k]} onChangeText={(v) => setTh({ ...th, [k]: v })} keyboardType="numbers-and-punctuation" />
            </View>
          ))}
        </Row>
        <Row wrap>
          <Button small kind="primary" title="Save thresholds" onPress={saveThresholds} />
          <Button small kind="ghost" title="Voice preset (−67)" onPress={() => setTh({ excellent: '-50', good: '-60', fair: '-67', poor: '-75', bad: '-85' })} />
          <Button small kind="ghost" title="Data preset (−72)" onPress={() => setTh({ excellent: '-55', good: '-65', fair: '-72', poor: '-78', bad: '-85' })} />
          <Button small kind="ghost" title="Location/RTLS (−65)" onPress={() => setTh({ excellent: '-50', good: '-58', fair: '-65', poor: '-72', bad: '-82' })} />
        </Row>
        <Segmented small label="Palette" value={s.heatmap.palette} onChange={(v) => update({ heatmap: { ...s.heatmap, palette: v } }, 'palette')} options={[{ value: 'standard', label: 'Green → red' }, { value: 'colorblind', label: 'Colorblind-safe (viridis)' }]} />
      </Card>

      <Card style={{ gap: 4 }}>
        <T bold size={16}>Heatmap interpolation</T>
        <T dim size={13}>Bounded inverse-distance weighting. Color is never drawn farther than the max distance from a real measurement, nor outside the walked area (+ buffer).</T>
        <Row wrap gap={2}>
          <View style={{ width: 170 }}><Field label="Max distance" unit="m" value={hm.maxDistanceM} onChangeText={(v) => setHm({ ...hm, maxDistanceM: v })} keyboardType="decimal-pad" /></View>
          <View style={{ width: 170 }}><Field label="Grid cell" unit="m" value={hm.cellSizeM} onChangeText={(v) => setHm({ ...hm, cellSizeM: v })} keyboardType="decimal-pad" /></View>
          <View style={{ width: 170 }}><Field label="IDW power" value={hm.idwPower} onChangeText={(v) => setHm({ ...hm, idwPower: v })} keyboardType="decimal-pad" /></View>
          <View style={{ width: 170 }}><Field label="Area buffer" unit="m" value={hm.clip} onChangeText={(v) => setHm({ ...hm, clip: v })} keyboardType="decimal-pad" /></View>
          <View style={{ width: 170 }}><Field label="Overlap threshold" unit="dBm" value={hm.overlap} onChangeText={(v) => setHm({ ...hm, overlap: v })} keyboardType="numbers-and-punctuation" help="AP count & co-channel" /></View>
          <View style={{ width: 170 }}><Field label="2nd-AP target" unit="dBm" value={hm.secondary} onChangeText={(v) => setHm({ ...hm, secondary: v })} keyboardType="numbers-and-punctuation" /></View>
        </Row>
        <Toggle label="Clip color to surveyed area" value={s.heatmap.clipToSurveyArea !== false} onChange={(v) => update({ heatmap: { ...s.heatmap, clipToSurveyArea: v } })} />
        <Button small kind="primary" title="Save heatmap settings" onPress={saveHeatmap} />
      </Card>

      <Card style={{ gap: 4 }}>
        <T bold size={16}>Active tests</T>
        <T dim size={13}>Used on every device (and the only measurements iPhone/iPad can make). When paired, latency and throughput run against the laptop over the LAN instead.</T>
        <Field label="Latency target (HTTP)" value={tests.latencyTarget} onChangeText={(v) => setTests({ ...tests, latencyTarget: v })} keyboardType="url" />
        <Field label="Download URL ({bytes} = size)" value={tests.downloadUrl} onChangeText={(v) => setTests({ ...tests, downloadUrl: v })} keyboardType="url" />
        <Field label="Upload URL (POST)" value={tests.uploadUrl} onChangeText={(v) => setTests({ ...tests, uploadUrl: v })} keyboardType="url" />
        <Field label="DNS-over-HTTPS resolver" value={tests.dohUrl} onChangeText={(v) => setTests({ ...tests, dohUrl: v })} keyboardType="url" />
        <Field label="DNS test domain" value={tests.dnsName} onChangeText={(v) => setTests({ ...tests, dnsName: v })} />
        <Row wrap gap={2}>
          <View style={{ width: 150 }}><Field label="Pings" value={tests.pingCount} onChangeText={(v) => setTests({ ...tests, pingCount: v })} keyboardType="numeric" /></View>
          <View style={{ width: 150 }}><Field label="Timeout" unit="ms" value={tests.timeoutMs} onChangeText={(v) => setTests({ ...tests, timeoutMs: v })} keyboardType="numeric" /></View>
          <View style={{ width: 180 }}><Field label="Download size" unit="B" value={tests.downloadBytes} onChangeText={(v) => setTests({ ...tests, downloadBytes: v })} keyboardType="numeric" /></View>
          <View style={{ width: 180 }}><Field label="Upload size" unit="B" value={tests.uploadBytes} onChangeText={(v) => setTests({ ...tests, uploadBytes: v })} keyboardType="numeric" /></View>
        </Row>
        <Toggle label="Run throughput test at each point" value={tests.runThroughput} onChange={(v) => setTests({ ...tests, runThroughput: v })} help="Throughput adds 2–5 s per point and uses data." />
        <Button small kind="primary" title="Save test settings" onPress={saveTests} />
      </Card>

      <Card style={{ gap: 4 }}>
        <T bold size={16}>This device</T>
        <Field label="Surveyor name" value={surveyor} onChangeText={setSurveyor} onSubmit={() => void setPrefs({ surveyor })} />
        <Field label="Device name" value={devName} onChangeText={setDevName} onSubmit={() => void setPrefs({ deviceName: devName })} />
        <Button small title="Save" onPress={() => { void setPrefs({ surveyor, deviceName: devName }); toast('Saved', 'success'); }} />
        <Segmented label="Appearance" value={prefs.theme} onChange={(v) => void setPrefs({ theme: v })} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
        <T faint size={12}>Storage: {getStorage().kind} · Device id {prefs.deviceId.slice(0, 8)} · LOWS {LOWS_VERSION}</T>
      </Card>

      {!desktop() ? (
        <Card style={{ gap: 6 }}>
          <T bold size={16}>Windows laptop (RF source & sync)</T>
          {prefs.pairing ? (
            <>
              <Row wrap>
                <Badge text="Paired" />
                <T>{prefs.pairing.hostName} · {prefs.pairing.host}:{prefs.pairing.port}</T>
              </Row>
              <Row wrap>
                <Button small title="Re-pair" onPress={() => nav({ screen: 'pair' })} />
                <Button small kind="danger" title="Unpair" onPress={async () => { if (await confirm('Unpair?', 'This device will stop using the laptop for RSSI and sync.', 'Unpair', true)) void setPrefs({ pairing: null }); }} />
              </Row>
            </>
          ) : (
            <Button icon="link-variant" title="Pair with LOWS on Windows" onPress={() => nav({ screen: 'pair' })} />
          )}
        </Card>
      ) : null}

      <Card style={{ gap: 6 }}>
        <T bold size={16}>Danger zone</T>
        <Button
          kind="danger"
          icon="delete-forever"
          title="Delete this project from this device"
          onPress={async () => {
            if (await confirm('Delete project?', `“${p.name}” will be permanently deleted from this device (other devices and exported .lows backups are not affected). This cannot be undone.`, 'Delete permanently', true)) {
              await getStorage().deleteProject(p.id);
              projectStore.close();
              nav({ screen: 'projects', floorId: null });
            }
          }}
        />
      </Card>
      <View style={{ height: space(6) }} />
    </Page>
  );
}

export function QrCode({ text, size = 180 }: { text: string; size?: number }) {
  const xml = qrSvg(text, 4).replace(/width="\d+"/, `width="${size}"`).replace(/height="\d+"/, `height="${size}"`);
  return <SvgXml xml={xml} width={size} height={size} />;
}
