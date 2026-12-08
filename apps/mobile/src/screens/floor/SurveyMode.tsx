import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  type WlanStatusInfo,
  accuracyRadiusPx,
  fitGeoref,
  geoToPx,
  gpsUsable,
  placeAlongPath,
  metersPerPixelFor,
  type Georef,
  type PointRecord,
  type Pt,
  type RfScanResult,
  type SurveyRecord,
} from '@lows/core';
import { projectStore } from '../../state/project';
import { getPrefs, setPrefs, useAppPrefs } from '../../state/prefs';
import { nav, useNav } from '../../state/nav';
import { Badge, Button, Field, Notice, Row, Segmented, Sheet, T, Toggle, toast, confirm } from '../../ui/components';
import { MapView } from '../../ui/MapView';
import { useTheme } from '../../ui/theme';
import { useBlobUri } from '../../state/useBlobUri';
import { measurePoint, rfSource } from '../../measure/measure';
import { startGps, type GpsState } from '../../measure/location';
import { deviceInfo } from '../../platform/device';
import { desktop } from '../../platform/desktop';
import { pairedPeer } from '../../measure/lanClient';
import { FloorLayout, UndoButton, apMarkers, pointMarkers, type FloorData } from './common';
import { PointDetail } from './PointDetail';
import { ManualEntrySheet } from './ManualEntrySheet';

export function SurveyMode({ d }: { d: FloorData }) {
  const t = useTheme();
  const { floor, settings } = d;
  const planUri = useBlobUri(floor.plan?.blobId);
  const sel = useNav((s) => s.selectedPointId);
  const highlight = useNav((s) => s.highlight);
  const surveyId = useNav((s) => s.surveyId);
  const prefs = useAppPrefs((p) => p);
  const survey = d.surveys.find((s) => s.id === surveyId) ?? d.surveys[d.surveys.length - 1];
  const [busy, setBusy] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [manualFor, setManualFor] = useState<PointRecord | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [gps, setGps] = useState<GpsState>({ status: 'off' });
  const [newSurvey, setNewSurvey] = useState(false);
  const busyRef = useRef(false);
  const src = rfSource();

  const points = useMemo(() => (survey ? d.allPoints.filter((p) => p.surveyId === survey.id) : []), [d.allPoints, survey]);
  const otherPoints = useMemo(() => d.allPoints.filter((p) => p.surveyId !== survey?.id), [d.allPoints, survey]);

  // keep the screen awake while surveying
  useEffect(() => {
    void activateKeepAwakeAsync('survey').catch(() => undefined);
    return () => {
      void Promise.resolve(deactivateKeepAwake('survey')).catch(() => undefined);
    };
  }, []);

  // GPS (never blocks manual placement)
  const georef: Georef | null = useMemo(() => {
    if (!floor.anchors || floor.anchors.length < 2) return null;
    try {
      return fitGeoref(floor.anchors);
    } catch {
      return null;
    }
  }, [floor.anchors]);
  useEffect(() => {
    if (!prefs.useGps) {
      setGps({ status: 'off' });
      return;
    }
    let stop: (() => void) | null = null;
    let alive = true;
    void startGps((s) => alive && setGps(s)).then((fn) => {
      stop = fn;
      if (!alive) fn();
    });
    return () => {
      alive = false;
      stop?.();
    };
  }, [prefs.useGps]);

  const { mpp } = metersPerPixelFor(floor);
  const gpsPx = gps.status === 'ok' && georef ? { ...geoToPx(georef, gps.fix), radiusPx: accuracyRadiusPx(gps.fix.accuracyM ?? 50, georef.metersPerPixel || mpp), good: gpsUsable(gps.fix.accuracyM) } : null;

  const ensureSurvey = (): SurveyRecord => {
    if (survey) return survey;
    const s = projectStore.create('survey', { floorId: floor.id, name: `Survey ${new Date().toLocaleDateString()}`, mode: desktop() ? 'stop-and-go' : src === 'paired' ? 'paired' : 'manual', surveyor: getPrefs().surveyor, deviceName: deviceInfo().name, startedAt: Date.now() });
    nav({ surveyId: s.id });
    return s;
  };

  async function placeAndMeasure(at: Pt, method: 'manual' | 'gps') {
    if (busyRef.current) return toast('Still measuring the previous point…');
    const s = ensureSurvey();
    const fix = gps.status === 'ok' ? gps.fix : null;
    const point = projectStore.create(
      'point',
      {
        surveyId: s.id,
        floorId: floor.id,
        x: at.x,
        y: at.y,
        timestamp: Date.now(),
        positioning: method === 'gps' && fix ? { method: 'gps', accuracyM: fix.accuracyM ?? undefined, geo: { lat: fix.lat, lon: fix.lon, altitude: fix.altitude } } : { method: 'manual', geo: fix ? { lat: fix.lat, lon: fix.lon, altitude: fix.altitude } : undefined },
        device: deviceInfo(),
        surveyor: getPrefs().surveyor || undefined,
      },
      'place point',
    );
    nav({ selectedPointId: point.id });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    if (manualMode) {
      setManualFor(point);
      return;
    }
    if (!prefs.scanOnPlace) return;
    busyRef.current = true;
    setBusy('Measuring…');
    try {
      const r = await measurePoint(settings, d.subnets, { tests: prefs.autoRunTests, rf: true }, setBusy);
      const updated = projectStore.update(point, { connection: r.connection, scan: r.scan, tests: r.tests, network: r.network, warnings: r.warnings.length ? r.warnings : undefined, device: deviceInfo(r.adapter) });
      void Haptics.notificationAsync(r.warnings.length ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      const rssi = updated.connection?.rssiDbm ?? updated.scan?.[0]?.rssiDbm;
      toast(`Point ${points.length + 1} saved${rssi != null ? ` · ${rssi} dBm` : ''}${r.tests?.internet?.avgMs != null ? ` · ${r.tests.internet.avgMs} ms` : ''}`, 'success', { label: 'Undo', onPress: () => projectStore.remove(updated) });
    } catch (e) {
      toast(`Measurement failed: ${(e as Error).message}. The point was kept — use Re-measure.`, 'error');
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  const onTap = (p: Pt) => {
    if (p.x < 0 || p.y < 0 || p.x > (floor.plan?.width ?? 0) || p.y > (floor.plan?.height ?? 0)) return toast('That is outside the floor plan.');
    if (walk.active) return walkWaypoint(p);
    if (moving) {
      const pt = d.allPoints.find((x) => x.id === moving);
      if (pt) projectStore.update(pt, { x: p.x, y: p.y, positioning: { ...pt.positioning, method: 'manual' } }, 'move point');
      setMoving(null);
      return;
    }
    void placeAndMeasure(p, 'manual');
  };

  // ---- Continuous ("walk") mode — Windows: scan continuously, click waypoints
  const [walk, setWalk] = useState<{ active: boolean; waypoints: (Pt & { t: number })[]; samples: { t: number; data: RfScanResult }[] }>({ active: false, waypoints: [], samples: [] });
  const walkRef = useRef(walk);
  walkRef.current = walk;
  useEffect(() => {
    if (!walk.active) return;
    let stop = false;
    const loop = async () => {
      while (!stop) {
        try {
          const r = await desktop()!.wlan.scan({ fresh: true });
          const mid = r.takenAt - r.durationMs / 2;
          if (!stop) setWalk((w) => ({ ...w, samples: [...w.samples, { t: mid, data: r }] }));
        } catch {
          await new Promise((res) => setTimeout(res, 1000));
        }
      }
    };
    void loop();
    return () => {
      stop = true;
    };
  }, [walk.active]);

  function walkWaypoint(p: Pt) {
    const w = walkRef.current;
    const wp = { ...p, t: Date.now() };
    const waypoints = [...w.waypoints, wp];
    if (waypoints.length >= 2) {
      const prev = waypoints[waypoints.length - 2]!;
      const seg = w.samples.filter((s) => s.t >= prev.t && s.t <= wp.t);
      const { placed } = placeAlongPath([prev, wp], seg);
      const s = ensureSurvey();
      const recs = placed.map((pl) => projectStore.create('point', { surveyId: s.id, floorId: floor.id, x: pl.x, y: pl.y, timestamp: Math.round(pl.t), positioning: { method: 'walk-interpolated' }, device: deviceInfo(pl.data.device.adapter), surveyor: getPrefs().surveyor || undefined, connection: pl.data.connection, scan: pl.data.scan, warnings: pl.data.warnings.length ? pl.data.warnings : undefined }));
      toast(`${recs.length} scan(s) placed along the segment`);
    }
    setWalk({ ...w, waypoints, samples: w.samples.filter((s) => s.t >= wp.t) });
  }

  const selected = d.allPoints.find((p) => p.id === sel);
  const georefNote = !georef ? 'Add 2+ GPS anchors (GPS tab) to show your GPS position on this plan.' : null;

  const panel = (
    <>
      <Row style={{ justifyContent: 'space-between' }} wrap>
        <View style={{ flex: 1 }}>
          <T bold>{survey ? survey.name : 'No survey yet'}</T>
          <T faint size={12.5}>
            {points.length} points{otherPoints.length ? ` · ${otherPoints.length} in other surveys` : ''}
          </T>
        </View>
        <Button small title="New survey" icon="plus" onPress={() => setNewSurvey(true)} />
      </Row>
      {d.surveys.length > 1 ? <Segmented small value={survey?.id ?? ''} options={d.surveys.map((s) => ({ value: s.id, label: s.name }))} onChange={(v) => nav({ surveyId: v })} /> : null}

      {src === 'desktop' ? (
        <WlanStatusNotice />
      ) : src === 'paired' ? (
        <Notice kind="success" icon="laptop">{`Paired with ${prefs.pairing?.hostName ?? 'laptop'} — it records RSSI for each point you place.`}</Notice>
      ) : (
        <Notice kind="info">iPhone/iPad can’t read Wi-Fi signal strength. Points record latency, throughput, DNS and network details. For dBm, pair with the LOWS Windows laptop (Settings) or enter values manually.</Notice>
      )}

      <T dim size={13}>
        {walk.active ? 'Walking: click the map each time you pass a landmark. Scans between clicks are placed along the line.' : moving ? 'Tap the new location for the selected point.' : manualMode ? 'Tap the map, then type the values (e.g. from AirPort Utility’s Wi-Fi Scanner).' : 'Tap your position on the map to place a point and measure.'}
      </T>
      {busy ? <Badge text={busy} color={t.primary} /> : null}

      <View style={{ gap: 6 }}>
        <T size={13} dim bold>
          Position
        </T>
        {gps.status === 'ok' ? (
          <Row wrap>
            <Badge text={`GPS ±${Math.round(gps.fix.accuracyM ?? 0)} m`} color={gpsUsable(gps.fix.accuracyM) ? t.success : t.warning} />
            {gpsPx ? <Button small title="Place at GPS" icon="crosshairs-gps" disabled={!gpsUsable(gps.fix.accuracyM, 15)} onPress={() => void placeAndMeasure(gpsPx, 'gps')} /> : null}
          </Row>
        ) : gps.status === 'searching' ? (
          <T faint size={12.5}>Searching for GPS… (tap to place any time)</T>
        ) : gps.status === 'denied' || gps.status === 'unavailable' ? (
          <T faint size={12.5}>{gps.message}</T>
        ) : (
          <T faint size={12.5}>GPS off — manual placement.</T>
        )}
        {gps.status === 'ok' && georefNote ? <T faint size={12}>{georefNote}</T> : null}
        {gps.status === 'ok' && !gpsUsable(gps.fix.accuracyM, 15) ? <T faint size={12}>GPS accuracy is too coarse indoors to place points — tap your position instead.</T> : null}
      </View>

      <Toggle label="Measure when placing" value={prefs.scanOnPlace} onChange={(v) => void setPrefs({ scanOnPlace: v })} />
      <Toggle label="Run active tests (latency, throughput, DNS)" value={prefs.autoRunTests} onChange={(v) => void setPrefs({ autoRunTests: v })} help="Turn off for faster RF-only points on Windows." />
      <Toggle label="Manual entry mode" value={manualMode} onChange={setManualMode} help="Each tap opens a form for RSSI/channel/BSSID you read elsewhere." />
      {!desktop() ? <Toggle label="Use GPS" value={prefs.useGps} onChange={(v) => void setPrefs({ useGps: v })} /> : null}

      {desktop() ? (
        <Row wrap>
          {!walk.active ? (
            <Button title="Start walk (continuous)" icon="walk" onPress={() => { setWalk({ active: true, waypoints: [], samples: [] }); toast('Click your starting point, then click each time you reach a landmark.'); }} />
          ) : (
            <Button kind="danger" title={`Stop walk (${walk.samples.length} scans)`} icon="stop" onPress={() => { setWalk({ active: false, waypoints: [], samples: [] }); toast('Walk finished'); }} />
          )}
        </Row>
      ) : null}

      {selected ? (
        <PointDetail
          point={selected}
          index={d.allPoints.indexOf(selected)}
          aps={d.aps}
          settings={settings}
          onMove={() => setMoving(selected.id)}
          onManual={() => setManualFor(selected)}
          onRemeasure={async () => {
            setBusy('Re-measuring…');
            try {
              const r = await measurePoint(settings, d.subnets, { tests: prefs.autoRunTests, rf: true }, setBusy);
              projectStore.update(selected, { connection: r.connection ?? selected.connection, scan: r.scan, tests: r.tests, network: r.network, warnings: r.warnings.length ? r.warnings : undefined, timestamp: Date.now() }, 're-measure');
            } finally {
              setBusy(null);
            }
          }}
          onDelete={async () => {
            if (await confirm('Delete point?', 'This removes the measurement. You can undo right after.', 'Delete', true)) {
              projectStore.remove(selected, 'delete point');
              nav({ selectedPointId: null });
            }
          }}
          onClose={() => nav({ selectedPointId: null })}
        />
      ) : null}
    </>
  );

  return (
    <>
      <FloorLayout
        title={floor.name}
        toolbarRight={<UndoButton />}
        map={
          <MapView
            planUri={planUri}
            planWidth={floor.plan!.width}
            planHeight={floor.plan!.height}
            fitKey={floor.id}
            markers={[...pointMarkers(otherPoints, d.aps, settings, sel, highlight).map((m) => ({ ...m, hollow: true, color: '#9AA3B5' })), ...pointMarkers(points, d.aps, settings, sel, highlight, true)]}
            aps={apMarkers(d.aps, floor.id, null)}
            gps={gpsPx}
            path={walk.waypoints}
            onTap={onTap}
            onMarkerPress={(id) => (moving ? undefined : nav({ selectedPointId: id === sel ? null : id }))}
            accessibilityLabel={`Survey map for ${floor.name}. Tap to place a measurement point. ${points.length} points.`}
          />
        }
        panel={panel}
      />
      <ManualEntrySheet point={manualFor} onClose={() => setManualFor(null)} />
      <NewSurveySheet visible={newSurvey} onClose={() => setNewSurvey(false)} floorId={floor.id} />
    </>
  );
}

function NewSurveySheet({ visible, onClose, floorId }: { visible: boolean; onClose: () => void; floorId: string }) {
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const create = () => {
    const s = projectStore.create('survey', { floorId, name: name.trim() || `Survey ${new Date().toLocaleString()}`, tag: tag.trim() || undefined, mode: desktop() ? 'stop-and-go' : pairedPeer() ? 'paired' : 'manual', surveyor: getPrefs().surveyor || undefined, deviceName: deviceInfo().name, startedAt: Date.now() }, 'new survey');
    nav({ surveyId: s.id, selectedPointId: null });
    setName('');
    setTag('');
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="New survey" footer={<Button kind="primary" title="Create" onPress={create} />}>
      <T dim style={{ marginBottom: 12 }}>Use a new survey for each visit (e.g. “Before AP swap”, “After AP swap”) so you can compare them later.</T>
      <Field label="Name" value={name} onChangeText={setName} placeholder="2nd floor validation" autoFocus />
      <Field label="Tag (optional)" value={tag} onChangeText={setTag} placeholder="Before / After / Troubleshooting" />
    </Sheet>
  );
}

/** Windows: live Wi-Fi scanner status with one-click fixes (e.g. 24H2 location consent). */
function WlanStatusNotice() {
  const [st, setSt] = useState<WlanStatusInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async () => {
    const d = desktop();
    if (!d) return;
    setBusy(true);
    try {
      setSt(await d.wlan.status());
    } catch (e) {
      setSt({ status: 'error', message: (e as Error).message, adapters: [], method: 'none' });
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void check();
  }, []);
  if (!st) return <Notice kind="info" icon="wifi">Checking the Wi-Fi adapter…</Notice>;
  if (st.status === 'ok')
    return (
      <Notice kind="success" icon="wifi">
        {`Wi-Fi scanner active (${st.method === 'native' ? 'Native Wifi API' : 'netsh, approximate dBm'}) — each point records real RSSI for every BSSID in range.`}
      </Notice>
    );
  return (
    <View style={{ gap: 6 }}>
      <Notice kind="warning" icon="wifi-off">{st.message}</Notice>
      <Row wrap>
        {st.status === 'location-denied' ? <Button small kind="primary" icon="map-marker-check" title="Open Location settings" onPress={() => void desktop()?.wlan.openLocationSettings()} /> : null}
        <Button small icon="refresh" title="Scan again" busy={busy} onPress={() => void check()} />
      </Row>
    </View>
  );
}
