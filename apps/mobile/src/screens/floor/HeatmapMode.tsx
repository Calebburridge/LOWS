import React, { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  apsHeard,
  bandsIn,
  computeComparison,
  computeHeatmap,
  computePrediction,
  GRADE_LABEL,
  gradeRssi,
  metricDef,
  METRICS,
  sampleGrid,
  ssidsIn,
  type Band,
  type MetricFilter,
  type MetricId,
  type Pt,
} from '@lows/core';
import { nav, useNav } from '../../state/nav';
import { projectStore } from '../../state/project';
import { Badge, Card, Notice, Row, Segmented, T, Toggle, Button } from '../../ui/components';
import { Legend } from '../../ui/Legend';
import { MapView } from '../../ui/MapView';
import { useTheme } from '../../ui/theme';
import { useBlobUri } from '../../state/useBlobUri';
import { FloorLayout, UndoButton, apMarkers, pointMarkers, fmt, type FloorData } from './common';
import { exportHeatmapPng } from './exportPng';

type View_ = 'measured' | 'predicted' | 'compare';

export function HeatmapMode({ d }: { d: FloorData }) {
  const t = useTheme();
  const { floor, settings } = d;
  const planUri = useBlobUri(floor.plan?.blobId);
  const metric = useNav((s) => s.metric);
  const highlight = useNav((s) => s.highlight);
  const sel = useNav((s) => s.selectedPointId);
  const [band, setBand] = useState<Band | 'all'>('all');
  const [ssid, setSsid] = useState<string>('all');
  const [survey, setSurvey] = useState<string>('all');
  const [apKey, setApKey] = useState<string | undefined>(undefined);
  const [mode, setMode] = useState<View_>('measured');
  const [before, setBefore] = useState<string | undefined>(d.surveys[0]?.id);
  const [after, setAfter] = useState<string | undefined>(d.surveys[d.surveys.length - 1]?.id);
  const [predBand, setPredBand] = useState<Band>('5');
  const [readout, setReadout] = useState<{ p: Pt; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const points = useMemo(() => (survey === 'all' ? d.allPoints : d.allPoints.filter((p) => p.surveyId === survey)), [d.allPoints, survey]);
  const ssids = useMemo(() => ssidsIn(points), [points]);
  const bands = useMemo(() => bandsIn(points), [points]);
  const heard = useMemo(() => apsHeard(points, d.aps), [points, d.aps]);
  const filter: MetricFilter = { band, ssid, apKey };
  useEffect(() => {
    if (metric === 'apCoverage' && !apKey && heard[0]) setApKey(heard[0].key);
  }, [metric, apKey, heard]);

  const hm = useMemo(() => (mode === 'measured' ? computeHeatmap({ floor, points, aps: d.aps, metric, filter, settings }) : null), [mode, floor, points, d.aps, metric, band, ssid, apKey, settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const pred = useMemo(() => (mode === 'predicted' ? computePrediction(floor, d.aps, d.walls, predBand, settings) : null), [mode, floor, d.aps, d.walls, predBand, settings]);
  const cmp = useMemo(() => {
    if (mode !== 'compare' || !before || !after || before === after) return null;
    return computeComparison({ floor, aps: d.aps, metric: metric === 'rssi' || metric === 'secondary' || metric === 'apCoverage' ? metric : 'rssi', filter, settings }, d.allPoints.filter((p) => p.surveyId === before), d.allPoints.filter((p) => p.surveyId === after));
  }, [mode, before, after, floor, d.aps, d.allPoints, metric, band, ssid, apKey, settings]); // eslint-disable-line react-hooks/exhaustive-deps

  const def = metricDef(metric);
  const imageUri = mode === 'measured' ? hm?.imageUri : mode === 'predicted' ? pred?.imageUri : cmp?.imageUri;
  const scale = mode === 'measured' ? hm?.scale : mode === 'predicted' ? pred?.scale : cmp?.scale;

  const onTap = (p: Pt) => {
    const grid = mode === 'measured' ? hm?.grid : mode === 'predicted' ? pred?.grid : cmp?.grid;
    if (!grid) return;
    const v = sampleGrid(grid, p.x, p.y);
    if (Number.isNaN(v)) return setReadout({ p, text: 'No data here (beyond the coverage limit of real measurements).' });
    const unit = mode === 'compare' ? 'dB change' : mode === 'predicted' ? 'dBm (predicted)' : def.unit;
    const g = (mode === 'predicted' || def.kind === 'rf-dbm') && mode !== 'compare' ? ` · ${GRADE_LABEL[gradeRssi(v, settings.thresholds)]}` : '';
    setReadout({ p, text: `${v.toFixed(def.unit === 'dBm' || mode !== 'measured' ? 0 : 1)} ${unit}${g}` });
  };

  const setOpacity = (o: number) => projectStore.update(projectStore.project!, { settings: { ...settings, heatmap: { ...settings.heatmap, opacity: o } } });
  const togglePoints = (v: boolean) => projectStore.update(projectStore.project!, { settings: { ...settings, heatmap: { ...settings.heatmap, showPoints: v } } });
  const setPalette = (v: 'standard' | 'colorblind') => projectStore.update(projectStore.project!, { settings: { ...settings, heatmap: { ...settings.heatmap, palette: v } } });

  const legendDef = mode === 'compare' ? { ...def, short: 'Change', unit: 'dB', kind: 'rf-derived' as const } : mode === 'predicted' ? { ...def, short: `Predicted ${predBand} GHz`, unit: 'dBm', kind: 'rf-derived' as const } : def;

  const panel = (
    <>
      <Segmented small value={mode} onChange={setMode} options={[{ value: 'measured', label: 'Measured', icon: 'map-marker-radius' }, { value: 'predicted', label: 'Predicted', icon: 'flask-outline' }, { value: 'compare', label: 'Compare', icon: 'compare-horizontal' }]} />
      {mode === 'measured' ? (
        <>
          <T size={13} dim bold>Metric</T>
          <Segmented small value={metric} onChange={(m: MetricId) => nav({ metric: m })} options={METRICS.map((m) => ({ value: m.id, label: m.short }))} />
          <T faint size={12.5}>{def.description}</T>
          {metric === 'apCoverage' ? (
            heard.length ? <Segmented small label="Access point" value={apKey ?? ''} onChange={setApKey} options={heard.slice(0, 24).map((a) => ({ value: a.key, label: a.name }))} /> : <T faint>No APs heard in scans yet.</T>
          ) : null}
          <Segmented small label="Band" value={band} onChange={setBand} options={[{ value: 'all', label: 'All' }, ...bands.map((b) => ({ value: b, label: `${b} GHz` }))]} />
          {ssids.length ? <Segmented small label="SSID" value={ssid} onChange={setSsid} options={[{ value: 'all', label: 'All' }, ...ssids.slice(0, 16).map((s) => ({ value: s, label: s }))]} /> : null}
          {d.surveys.length > 1 ? <Segmented small label="Survey" value={survey} onChange={setSurvey} options={[{ value: 'all', label: 'All' }, ...d.surveys.map((s) => ({ value: s.id, label: s.name }))]} /> : null}
          {hm?.warnings.map((w) => <Notice key={w} kind="warning">{w}</Notice>)}
          {hm && hm.values.length ? (
            <Card style={{ gap: 4 }}>
              <T bold>Summary</T>
              <T size={13.5}>{hm.stats.pointCount} points · {Math.round(hm.stats.surveyedAreaM2)} m² with data</T>
              {hm.stats.meetsTargetShare != null ? <T size={13.5}>{Math.round(hm.stats.meetsTargetShare * 100)} % of surveyed area ≥ {settings.thresholds.fair} dBm</T> : null}
              <T size={13.5}>Range {fmt(hm.stats.min, def.unit, def.unit === 'dBm' ? 0 : 1)} … {fmt(hm.stats.max, def.unit, def.unit === 'dBm' ? 0 : 1)} · mean {fmt(hm.stats.mean, def.unit, 1)}</T>
              {hm.stats.gradeShare ? (
                <Row wrap>
                  {(['excellent', 'good', 'fair', 'poor', 'bad'] as const).map((g) => (
                    <Badge key={g} text={`${GRADE_LABEL[g]} ${Math.round((hm.stats.gradeShare![g] ?? 0) * 100)}%`} />
                  ))}
                </Row>
              ) : null}
            </Card>
          ) : null}
        </>
      ) : mode === 'predicted' ? (
        <>
          <Notice kind="info">Prediction from AP positions (installed + planned), transmit power and the walls you drew. It is a planning aid — always validate with a survey.</Notice>
          <Segmented small label="Band" value={predBand} onChange={setPredBand} options={[{ value: '2.4', label: '2.4 GHz' }, { value: '5', label: '5 GHz' }, { value: '6', label: '6 GHz' }]} />
          <T size={13.5}>{pred?.apCount ?? 0} APs on this floor · {d.walls.length} walls</T>
          {pred?.meetsTargetShare != null ? <T size={13.5}>{Math.round(pred.meetsTargetShare * 100)} % of the floor predicted ≥ {settings.thresholds.fair} dBm</T> : null}
          {!pred?.apCount ? <T faint>Place APs on the map (APs tab) to see a prediction. Add planned APs to try “what-if” placements.</T> : null}
        </>
      ) : (
        <>
          <T dim size={13}>Shows the change in signal between two surveys of this floor (after − before). Green = stronger after.</T>
          {d.surveys.length < 2 ? <Notice kind="info">Record at least two surveys on this floor to compare them.</Notice> : null}
          <Segmented small label="Before" value={before ?? ''} onChange={setBefore} options={d.surveys.map((s) => ({ value: s.id, label: s.name }))} />
          <Segmented small label="After" value={after ?? ''} onChange={setAfter} options={d.surveys.map((s) => ({ value: s.id, label: s.name }))} />
          {cmp?.meanDelta != null ? (
            <Card style={{ gap: 4 }}>
              <T size={13.5}>Mean change {cmp.meanDelta >= 0 ? '+' : ''}{cmp.meanDelta.toFixed(1)} dB</T>
              <T size={13.5}>{Math.round((cmp.improvedShare ?? 0) * 100)} % of overlapping area improved ≥ 3 dB, {Math.round((cmp.degradedShare ?? 0) * 100)} % got worse</T>
            </Card>
          ) : before && after && before !== after ? <T faint>The surveys don’t overlap in space (or lack RF data).</T> : null}
        </>
      )}
      <T size={13} dim bold>Display</T>
      <Segmented small value={String(settings.heatmap.opacity >= 0.8 ? 0.85 : settings.heatmap.opacity >= 0.55 ? 0.66 : 0.4)} onChange={(v) => setOpacity(Number(v))} options={[{ value: '0.4', label: 'Light' }, { value: '0.66', label: 'Medium' }, { value: '0.85', label: 'Strong' }]} />
      <Segmented small value={settings.heatmap.palette} onChange={setPalette} options={[{ value: 'standard', label: 'Green → red' }, { value: 'colorblind', label: 'Colorblind-safe' }]} />
      <Toggle label="Show measurement points" value={settings.heatmap.showPoints} onChange={togglePoints} />
      <Button
        title="Export PNG"
        icon="image-move"
        busy={busy}
        onPress={async () => {
          if (!imageUri || !planUri) return;
          setBusy(true);
          try {
            await exportHeatmapPng(planUri, imageUri, floor.plan!.width, floor.plan!.height, settings.heatmap.opacity, `${floor.name}-${mode === 'measured' ? metric : mode}.png`.replace(/[^\w.-]+/g, '_'), settings.heatmap.showPoints ? points.map((p) => ({ x: p.x, y: p.y })) : []);
          } finally {
            setBusy(false);
          }
        }}
        disabled={!imageUri}
      />
    </>
  );

  return (
    <FloorLayout
      title={floor.name}
      toolbarRight={<UndoButton />}
      panel={panel}
      map={
        <MapView
          planUri={planUri}
          planWidth={floor.plan!.width}
          planHeight={floor.plan!.height}
          fitKey={floor.id}
          heatmapUri={imageUri}
          heatmapOpacity={settings.heatmap.opacity}
          markers={settings.heatmap.showPoints && mode !== 'predicted' ? pointMarkers(mode === 'compare' ? d.allPoints.filter((p) => p.surveyId === after) : points, d.aps, settings, sel, highlight) : []}
          aps={apMarkers(d.aps, floor.id, null)}
          pins={readout ? [{ x: readout.p.x, y: readout.p.y, color: t.primary }] : []}
          onTap={onTap}
          onMarkerPress={(id) => nav({ selectedPointId: id === sel ? null : id })}
          accessibilityLabel={`Heatmap of ${legendDef.short} for ${floor.name}. Tap anywhere to read the value.`}
        >
          {scale ? (
            <View pointerEvents="none" style={{ position: 'absolute', left: 8, top: 8 }}>
              <Legend scale={scale} def={legendDef} compact />
            </View>
          ) : null}
          {readout ? (
            <View pointerEvents="none" style={{ position: 'absolute', left: 8, bottom: 8, backgroundColor: t.surface, padding: 8, borderRadius: 10, maxWidth: 260 }}>
              <T size={13} bold>{readout.text}</T>
            </View>
          ) : null}
        </MapView>
      }
    />
  );
}
