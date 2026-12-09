import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import {
  apGroupKey,
  apsHeard,
  calibrateScale,
  fitGeoref,
  formatDistance,
  metersPerPixelFor,
  perApStrongest,
  rotatePoint,
  scaleSanity,
  WALL_LOSS_DB,
  type ApRecord,
  type GeoAnchor,
  type Pt,
  type Unit,
  type WallMaterial,
} from '@lows/core';
import { projectStore } from '../../state/project';
import { nav, useNav } from '../../state/nav';
import { Badge, Button, Card, Field, Icon, ListItem, Notice, Row, Segmented, Sheet, T, confirm, toast } from '../../ui/components';
import { MapView, type LineOverlay } from '../../ui/MapView';
import { useTheme } from '../../ui/theme';
import { invalidateBlob, useBlobUri } from '../../state/useBlobUri';
import { currentFix } from '../../measure/location';
import { cropPlan, pickPlanImage, rotatePlan } from '../../platform/images';
import { getStorage } from '../../platform/storage';
import { uuid, touch, tombstone } from '@lows/core';
import { getPrefs, setPrefs, useAppPrefs } from '../../state/prefs';
import { FloorLayout, UndoButton, apMarkers, pointMarkers, type FloorData } from './common';
import { RecordForm } from '../RecordForm';

// ---------------------------------------------------------------- APs

const byName = (a: ApRecord, b: ApRecord) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** Collapsible list heading: chevron, title and count. */
function SectionHeader({ title, count, open, onToggle, searching }: { title: string; count: string; open: boolean; onToggle: () => void; searching?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onToggle}
      disabled={searching}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${open ? 'Collapse' : 'Expand'} ${title}`}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name={open ? 'chevron-down' : 'chevron-right'} size={18} color={t.textDim} />
      <T size={13} dim bold>{`${title} (${count})`}</T>
    </Pressable>
  );
}

export function ApMode({ d }: { d: FloorData }) {
  const { floor, settings } = d;
  const planUri = useBlobUri(floor.plan?.blobId);
  const selected = useNav((s) => s.selectedApId);
  const [placing, setPlacing] = useState(false);
  const [edit, setEdit] = useState<ApRecord | null>(null);
  const ap = d.aps.find((a) => a.id === selected);
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState<{ x: number; y: number; key: string } | null>(null);
  const q = query.trim().toLowerCase();
  const matches = (a: ApRecord) => !q || a.name.toLowerCase().includes(q) || (a.ip ?? '').toLowerCase().includes(q) || (a.model ?? '').toLowerCase().includes(q);
  const onFloorAll = d.aps.filter((a) => a.floorId === floor.id);
  const unplacedAll = d.aps.filter((a) => a.floorId == null || a.x == null);
  const apSort = useAppPrefs((p) => p.apSort);
  const apCollapsed = useAppPrefs((p) => p.apCollapsed);
  const order = (a: ApRecord, b: ApRecord) => (apSort === 'za' ? -byName(a, b) : byName(a, b));
  const onFloor = onFloorAll.filter(matches).sort(order);
  const unplaced = unplacedAll.filter(matches).sort(order);
  // While searching, every section with matches is shown even if collapsed.
  const isOpen = (id: string) => !!q || !apCollapsed.includes(id);
  const toggle = (id: string) => void setPrefs({ apCollapsed: apCollapsed.includes(id) ? apCollapsed.filter((x) => x !== id) : [...apCollapsed, id] });
  const pick = (a: ApRecord) => {
    nav({ selectedApId: a.id });
    if (a.floorId === floor.id && a.x != null && a.y != null) {
      setPlacing(false);
      setFocus({ x: a.x, y: a.y, key: `${a.id}:${Date.now()}` });
    } else setPlacing(true);
  };

  const onTap = (p: Pt) => {
    if (ap && placing) {
      projectStore.update(ap, { floorId: floor.id, x: p.x, y: p.y }, 'place AP');
      setPlacing(false);
      toast(`${ap.name} placed`);
    }
  };

  const addAp = (status: 'installed' | 'planned') => {
    const n = d.aps.length + 1;
    const rec = projectStore.create('ap', { siteId: d.site.id, name: `${status === 'planned' ? 'NEW' : 'AP'}-${String(n).padStart(2, '0')}`, status, floorId: floor.id, radios: [{ band: '2.4', channel: 1, widthMHz: 20, txPowerDbm: 8, enabled: true }, { band: '5', channel: 36, widthMHz: 40, txPowerDbm: 14, enabled: true }] }, 'add AP');
    nav({ selectedApId: rec.id });
    setPlacing(true);
    toast('Tap the map where the AP is mounted');
  };

  // Suggest inventory entries from scan data: BSSID groups not yet in the inventory,
  // located at the weighted centroid of the 3 strongest readings.
  const suggestions = useMemo(() => {
    const heard = apsHeard(d.allPoints, d.aps).filter((h) => h.key.startsWith('grp:') && h.maxRssi >= -65);
    return heard.map((h) => {
      const readings = d.allPoints
        .map((p) => ({ p, r: perApStrongest(p, d.aps).find((x) => x.key === h.key)?.obs.rssiDbm }))
        .filter((x): x is { p: (typeof d.allPoints)[number]; r: number } => x.r != null)
        .sort((a, b) => b.r - a.r)
        .slice(0, 3);
      const w = readings.map((x) => Math.pow(10, x.r / 10));
      const sw = w.reduce((a, b) => a + b, 0) || 1;
      const x = readings.reduce((s, it, i) => s + it.p.x * w[i]!, 0) / sw;
      const y = readings.reduce((s, it, i) => s + it.p.y * w[i]!, 0) / sw;
      return { ...h, x, y };
    });
  }, [d]);

  const panel = (
    <>
      <Row wrap>
        <Button small kind="primary" icon="plus" title="Add installed AP" onPress={() => addAp('installed')} />
        <Button small icon="plus-circle-outline" title="Add planned AP" onPress={() => addAp('planned')} />
      </Row>
      {placing ? <Notice kind="info">Tap the map to place {ap?.name}.</Notice> : null}
      {ap ? (
        <Card style={{ gap: 6 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <T bold size={16}>{ap.name}</T>
            <Badge text={ap.status} />
          </Row>
          <T faint size={12.5}>{[ap.vendor, ap.model, ap.mac].filter(Boolean).join(' · ') || 'No details yet'}</T>
          {ap.radios?.map((r) => <T key={r.band} size={13}>{r.band} GHz · ch {r.channel ?? '?'} · {r.widthMHz ?? '?'} MHz · {r.txPowerDbm ?? '?'} dBm{r.enabled === false ? ' (off)' : ''}</T>)}
          <Row wrap>
            <Button small icon="cursor-move" title={ap.x != null && ap.floorId === floor.id ? 'Move' : 'Place on map'} onPress={() => setPlacing(true)} />
            <Button small icon="pencil" title="Edit details" onPress={() => setEdit(ap)} />
            {ap.floorId === floor.id && ap.x != null ? <Button small icon="map-marker-off" title="Unplace" onPress={() => projectStore.update(ap, { x: undefined, y: undefined }, 'unplace AP')} /> : null}
            <Button small kind="danger" icon="delete" title="Delete" onPress={async () => { if (await confirm('Delete AP?', `${ap.name} will be removed from the inventory.`, 'Delete', true)) { projectStore.remove(ap, 'delete AP'); nav({ selectedApId: null }); } }} />
          </Row>
        </Card>
      ) : null}
      {onFloorAll.length + unplacedAll.length > 0 ? (
        <>
          <Field label="Search APs" value={query} onChangeText={setQuery} placeholder="Name, IP or model" help={q ? undefined : 'Finds APs on this floor and APs not placed on any map yet.'} />
          <Segmented small label="Sort by name" value={apSort} onChange={(v) => void setPrefs({ apSort: v })} options={[{ value: 'az', label: 'A → Z', icon: 'sort-alphabetical-ascending' }, { value: 'za', label: 'Z → A', icon: 'sort-alphabetical-descending' }]} />
        </>
      ) : null}
      {q && !onFloor.length && !unplaced.length ? <Notice kind="info">{`No APs on this floor or unplaced match “${query.trim()}”.`}</Notice> : null}
      {!q || onFloor.length ? <SectionHeader title="On this floor" count={q ? `${onFloor.length} of ${onFloorAll.length}` : String(onFloor.length)} open={isOpen('floor')} onToggle={() => toggle('floor')} searching={!!q} /> : null}
      {isOpen('floor') && onFloor.map((a) => (
        <ListItem key={a.id} icon={a.status === 'planned' ? 'access-point-plus' : 'access-point'} title={a.name} subtitle={[a.status, a.model, a.ip, a.x == null ? 'not placed' : undefined].filter(Boolean).join(' · ')} selected={a.id === selected} onPress={() => pick(a)} />
      ))}
      {unplaced.length ? (
        <>
          <SectionHeader title="Not placed on a map" count={q ? `${unplaced.length} of ${unplacedAll.length}` : String(unplaced.length)} open={isOpen('unplaced')} onToggle={() => toggle('unplaced')} searching={!!q} />
          {isOpen('unplaced') && unplaced.map((a) => <ListItem key={a.id} icon="access-point-off" title={a.name} subtitle={[a.model, a.ip].filter(Boolean).join(' · ')} selected={a.id === selected} onPress={() => pick(a)} />)}
        </>
      ) : null}
      {suggestions.length ? (
        <>
          <SectionHeader title="Detected in scans, not in inventory" count={String(Math.min(suggestions.length, 12))} open={!apCollapsed.includes('scans')} onToggle={() => toggle('scans')} />
          {!apCollapsed.includes('scans') ? <T faint size={12}>Estimated location = weighted centroid of the 3 strongest readings. Check it on site.</T> : null}
          {!apCollapsed.includes('scans') && suggestions.slice(0, 12).map((s) => (
            <ListItem
              key={s.key}
              icon="radar"
              title={s.name}
              subtitle={`${s.bssids.length} BSSID(s) · strongest ${s.maxRssi} dBm`}
              right={<Button small title="Add" onPress={() => { const rec = projectStore.create('ap', { siteId: d.site.id, name: s.name.startsWith('AP ') ? `AP-${d.aps.length + 1}` : s.name, status: 'installed', floorId: floor.id, x: s.x, y: s.y, bssids: [apGroupKey(s.bssids[0]!)] }, 'add AP from scan'); nav({ selectedApId: rec.id }); }} />}
            />
          ))}
        </>
      ) : null}
    </>
  );

  return (
    <>
      <FloorLayout
        title={floor.name}
        toolbarRight={<UndoButton />}
        panel={panel}
        map={<MapView planUri={planUri} planWidth={floor.plan!.width} planHeight={floor.plan!.height} fitKey={floor.id} focus={focus} markers={pointMarkers(d.allPoints, d.aps, settings, null, []).map((m) => ({ ...m, color: '#C5CBD8', hollow: true }))} aps={apMarkers(d.aps, floor.id, selected)} onTap={onTap} onApPress={(id) => { nav({ selectedApId: id }); setPlacing(false); }} />}
      />
      <Sheet visible={!!edit} onClose={() => setEdit(null)} title={edit?.name ?? 'AP'} wide>
        {edit ? <RecordForm kind="ap" record={edit} siteId={d.site.id} onDone={() => setEdit(null)} /> : null}
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------- Scale

export function ScaleMode({ d }: { d: FloorData }) {
  const t = useTheme();
  const { floor, settings } = d;
  const planUri = useBlobUri(floor.plan?.blobId);
  const [a, setA] = useState<Pt | null>(null);
  const [b, setB] = useState<Pt | null>(null);
  const [dist, setDist] = useState('');
  const [unit, setUnit] = useState<Unit>(settings.unit);
  const [err, setErr] = useState<string | null>(null);
  const cur = floor.scale;
  const onTap = (p: Pt) => {
    if (!a || (a && b)) {
      setA(p);
      setB(null);
    } else setB(p);
  };
  const save = () => {
    try {
      const cal = calibrateScale(a!, b!, Number(dist.replace(',', '.')), unit);
      const warn = scaleSanity(cal, floor.plan!.width, floor.plan!.height);
      projectStore.update(floor, { scale: cal }, 'set scale');
      setA(null);
      setB(null);
      setDist('');
      setErr(null);
      toast(warn ? `Scale saved — ${warn}` : 'Scale saved', warn ? 'error' : 'success');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const lines: LineOverlay[] = [];
  if (cur && !a) lines.push({ a: cur.a, b: cur.b, color: t.primary, label: `${cur.distance} ${cur.unit}` });
  if (a && b) lines.push({ a, b, color: '#E5484D', width: 4 });
  const mpp = cur?.metersPerPixel;
  const panel = (
    <>
      <T dim>Draw a line along something whose real length you know (a long wall, a corridor, door-to-door), then enter that length. Longer lines give a more accurate scale.</T>
      {cur ? (
        <Card style={{ gap: 4 }}>
          <T bold>Current scale</T>
          <T size={13.5}>{(1 / mpp!).toFixed(2)} px per meter · plan is {formatDistance(floor.plan!.width * mpp!, settings.unit)} × {formatDistance(floor.plan!.height * mpp!, settings.unit)}</T>
          {scaleSanity(cur, floor.plan!.width, floor.plan!.height) ? <T size={13} style={{ color: t.warning }}>{scaleSanity(cur, floor.plan!.width, floor.plan!.height)}</T> : null}
          <T faint size={12}>Re-calibrating keeps all points where they are; only distances and heatmap reach change.</T>
        </Card>
      ) : (
        <Notice kind="warning">No scale yet — heatmap distances are estimates until you set it.</Notice>
      )}
      <T size={13.5} bold>{!a ? '1. Tap the start of the reference line' : !b ? '2. Tap the end of the line' : '3. Enter the real length'}</T>
      {a && b ? (
        <>
          {err ? <Notice kind="danger">{err}</Notice> : null}
          <Field label="Real distance" value={dist} onChangeText={setDist} keyboardType="decimal-pad" unit={unit} autoFocus onSubmit={save} />
          <Segmented small value={unit} onChange={setUnit} options={[{ value: 'ft', label: 'feet' }, { value: 'm', label: 'meters' }]} />
          <Row>
            <Button kind="primary" title="Save scale" onPress={save} disabled={!dist} />
            <Button kind="ghost" title="Start over" onPress={() => { setA(null); setB(null); }} />
          </Row>
        </>
      ) : null}
    </>
  );
  return <FloorLayout title={floor.name} toolbarRight={<UndoButton />} panel={panel} map={<MapView planUri={planUri} planWidth={floor.plan!.width} planHeight={floor.plan!.height} fitKey={floor.id} lines={lines} pins={[a, b].filter((p): p is Pt => !!p).map((p, i) => ({ ...p, color: '#E5484D', label: i ? 'B' : 'A' }))} onTap={onTap} accessibilityLabel="Scale calibration map. Tap two points." />} />;
}

// ---------------------------------------------------------------- Georeference

export function GeorefMode({ d }: { d: FloorData }) {
  const { floor } = d;
  const planUri = useBlobUri(floor.plan?.blobId);
  const [pending, setPending] = useState<Pt | null>(null);
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [busy, setBusy] = useState(false);
  const anchors = useMemo(() => floor.anchors ?? [], [floor.anchors]);
  const fit = useMemo(() => {
    try {
      return anchors.length >= 2 ? fitGeoref(anchors) : null;
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [anchors]);
  const add = (geo: { lat: number; lon: number }) => {
    if (!pending) return;
    const next: GeoAnchor[] = [...anchors, { px: pending, geo, label: `Anchor ${anchors.length + 1}` }];
    projectStore.update(floor, { anchors: next }, 'add GPS anchor');
    setPending(null);
    setLat('');
    setLon('');
  };
  const anchorFromGps = async () => {
    setBusy(true);
    const f = await currentFix();
    setBusy(false);
    if (!f) return toast('No GPS fix (permission denied or unavailable). Enter coordinates instead.', 'error');
    if ((f.accuracyM ?? 99) > 15) toast(`GPS accuracy is ±${Math.round(f.accuracyM ?? 0)} m — use anchors outdoors or at windows, or type coordinates from a map.`, 'error');
    add({ lat: f.lat, lon: f.lon });
  };
  const panel = (
    <>
      <T dim>Anchors tie the floor plan to GPS so LOWS can show your GPS position on the map and detect the site automatically. Add 2–3 anchors far apart (building corners). Stand on the spot and use GPS, or type coordinates from an online map.</T>
      {fit && 'error' in fit ? <Notice kind="warning">{fit.error}</Notice> : fit ? <Notice kind="success">{`${fit.kind === 'affine' ? 'Affine' : 'Similarity'} fit · residual ${fit.rmsErrorM.toFixed(1)} m · ${fit.metersPerPixel.toFixed(3)} m/px`}</Notice> : null}
      {anchors.map((an, i) => (
        <ListItem key={i} icon="map-marker" title={an.label ?? `Anchor ${i + 1}`} subtitle={`${an.geo.lat.toFixed(6)}, ${an.geo.lon.toFixed(6)}`} right={<Button small kind="ghost" title="Remove" onPress={() => projectStore.update(floor, { anchors: anchors.filter((_, j) => j !== i) }, 'remove anchor')} />} />
      ))}
      {pending ? (
        <Card style={{ gap: 6 }}>
          <T bold>New anchor at the red pin</T>
          <Button kind="primary" icon="crosshairs-gps" title="Use my current GPS position" busy={busy} onPress={() => void anchorFromGps()} />
          <T faint size={12}>or enter coordinates:</T>
          <Field label="Latitude" value={lat} onChangeText={setLat} keyboardType="numbers-and-punctuation" placeholder="39.739236" />
          <Field label="Longitude" value={lon} onChangeText={setLon} keyboardType="numbers-and-punctuation" placeholder="-104.990251" />
          <Row>
            <Button title="Add anchor" disabled={!Number.isFinite(parseFloat(lat)) || !Number.isFinite(parseFloat(lon)) || Math.abs(parseFloat(lat)) > 90 || Math.abs(parseFloat(lon)) > 180} onPress={() => add({ lat: parseFloat(lat), lon: parseFloat(lon) })} />
            <Button kind="ghost" title="Cancel" onPress={() => setPending(null)} />
          </Row>
        </Card>
      ) : (
        <T size={13.5} bold>Tap the map where you are standing (or a known landmark).</T>
      )}
    </>
  );
  return <FloorLayout title={floor.name} toolbarRight={<UndoButton />} panel={panel} map={<MapView planUri={planUri} planWidth={floor.plan!.width} planHeight={floor.plan!.height} fitKey={floor.id} pins={[...anchors.map((a, i) => ({ ...a.px, color: '#0A84FF', label: String(i + 1) })), ...(pending ? [{ ...pending, color: '#E5484D' }] : [])]} onTap={setPending} />} />;
}

// ---------------------------------------------------------------- Walls

const MATERIALS: WallMaterial[] = ['drywall', 'glass', 'wood', 'brick', 'concrete', 'metal', 'elevator'];
const WALL_COLOR: Record<WallMaterial, string> = { drywall: '#7A8194', glass: '#3FA9F5', wood: '#9C6B3C', brick: '#B5523B', concrete: '#4B4F5C', metal: '#9AA3B5', elevator: '#222' };

export function WallsMode({ d }: { d: FloorData }) {
  const { floor } = d;
  const planUri = useBlobUri(floor.plan?.blobId);
  const [mat, setMat] = useState<WallMaterial>('drywall');
  const [start, setStart] = useState<Pt | null>(null);
  const [chain, setChain] = useState(true);
  const onTap = (p: Pt) => {
    if (!start) return setStart(p);
    projectStore.create('wall', { floorId: floor.id, a: start, b: p, material: mat }, 'add wall');
    setStart(chain ? p : null);
  };
  const lines: LineOverlay[] = d.walls.map((w) => ({ a: w.a, b: w.b, color: WALL_COLOR[w.material], width: 5 }));
  const panel = (
    <>
      <T dim>Walls are only used by the AP placement simulator (Heatmaps › Predicted). Trace the walls that matter most: exterior, concrete/brick cores, elevators, metal.</T>
      <Segmented small label="Material (loss 2.4 / 5 / 6 GHz)" value={mat} onChange={setMat} options={MATERIALS.map((m) => ({ value: m, label: `${m} ${WALL_LOSS_DB[m]['2.4']}/${WALL_LOSS_DB[m]['5']}/${WALL_LOSS_DB[m]['6']} dB` }))} />
      <Segmented small value={chain ? 'chain' : 'single'} onChange={(v) => setChain(v === 'chain')} options={[{ value: 'chain', label: 'Connected walls' }, { value: 'single', label: 'Single segments' }]} />
      <T size={13.5} bold>{start ? 'Tap the end of the wall' : 'Tap the start of a wall'}</T>
      <Row wrap>
        {start ? <Button small title="Finish" onPress={() => setStart(null)} /> : null}
        <Button small kind="ghost" title={`Clear all walls (${d.walls.length})`} disabled={!d.walls.length} onPress={async () => { if (await confirm('Clear walls?', `Remove all ${d.walls.length} walls on this floor?`, 'Clear', true)) void projectStore.write(d.walls.map((w) => tombstone(w, getPrefs().deviceId)), 'clear walls'); }} />
      </Row>
    </>
  );
  return <FloorLayout title={floor.name} toolbarRight={<UndoButton />} panel={panel} map={<MapView planUri={planUri} planWidth={floor.plan!.width} planHeight={floor.plan!.height} fitKey={floor.id} lines={lines} pins={start ? [{ ...start, color: WALL_COLOR[mat] }] : []} aps={apMarkers(d.aps, floor.id, null)} onTap={onTap} />} />;
}

// ---------------------------------------------------------------- Plan

export async function replacePlan(floorId: string, source: 'library' | 'camera' | 'file' | 'blank') {
  const floor = projectStore.getIndex().get('floor', floorId);
  if (!floor) return;
  let img: { base64: string; mime: string; width: number; height: number; name?: string; downscale?: number; metersPerPixel?: number } | null;
  if (source === 'blank') {
    const { blankPlan } = await import('./blankPlan');
    img = blankPlan();
  } else img = await pickPlanImage(source);
  if (!img) return;
  const hasData = projectStore.getIndex().floorPoints(floorId).length > 0;
  if (floor.plan && hasData && !(await confirm('Replace floor plan?', 'Existing points keep their pixel positions. Only replace with the same drawing at the same size/orientation, or points will be misplaced.', 'Replace', true))) return;
  const id = uuid();
  await getStorage().putBlob(id, img.mime, img.base64);
  const scale = img.metersPerPixel ? calibrateScale({ x: 0, y: 0 }, { x: 1000, y: 0 }, 1000 * img.metersPerPixel, 'm') : floor.plan && floor.plan.width === img.width ? floor.scale : undefined;
  projectStore.update(floor, { plan: { blobId: id, mime: img.mime, width: img.width, height: img.height, fileName: img.name, downscale: img.downscale }, scale }, 'replace plan');
  if (img.downscale) toast(`Large plan downscaled to ${img.width}×${img.height} px to keep the app fast.`);
}

export function PlanMode({ d }: { d: FloorData }) {
  const { floor, settings } = d;
  const planUri = useBlobUri(floor.plan?.blobId);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(floor.name);
  const [level, setLevel] = useState(String(floor.level));
  const { mpp, assumed } = metersPerPixelFor(floor);
  const [crop, setCrop] = useState<{ a: Pt | null; b: Pt | null } | null>(null);
  const cropRect = crop?.a && crop.b ? normRect(crop.a, crop.b, floor.plan!.width, floor.plan!.height) : null;

  const applyCrop = async () => {
    if (!planUri || !floor.plan || !cropRect) return;
    const idx = projectStore.getIndex();
    const inside = (p: Pt) => p.x >= cropRect.x && p.y >= cropRect.y && p.x <= cropRect.x + cropRect.width && p.y <= cropRect.y + cropRect.height;
    const pts = idx.floorPoints(floor.id);
    const aps = idx.all('ap').filter((a) => a.floorId === floor.id && a.x != null);
    const outPts = pts.filter((p) => !inside(p)).length;
    const outAps = aps.filter((a) => !inside({ x: a.x!, y: a.y! })).length;
    if (outPts || outAps) return toast(`The selection would cut off ${outPts} point(s) and ${outAps} AP(s). Make the rectangle larger.`, 'error');
    setBusy(true);
    try {
      const img = await cropPlan(planUri, floor.plan.mime, cropRect);
      const id = uuid();
      await getStorage().putBlob(id, img.mime, img.base64);
      const sh = (p: Pt) => ({ x: p.x - cropRect.x, y: p.y - cropRect.y });
      const dev = getPrefs().deviceId;
      const recs = [
        ...pts.map((p) => touch(p, sh(p), dev)),
        ...aps.map((a) => touch(a, sh({ x: a.x!, y: a.y! }), dev)),
        ...idx.walls(floor.id).map((wl) => touch(wl, { a: sh(wl.a), b: sh(wl.b) }, dev)),
      ];
      await projectStore.write(recs);
      projectStore.update(floor, { plan: { ...floor.plan, blobId: id, width: img.width, height: img.height }, scale: floor.scale ? { ...floor.scale, a: sh(floor.scale.a), b: sh(floor.scale.b) } : undefined, anchors: floor.anchors?.map((an) => ({ ...an, px: sh(an.px) })) });
      invalidateBlob(id);
      setCrop(null);
      toast('Cropped — points, APs, walls, scale and anchors kept their positions');
    } catch (e) {
      toast(`Crop failed: ${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const rotate = async () => {
    if (!planUri || !floor.plan) return;
    setBusy(true);
    try {
      const img = await rotatePlan(planUri, floor.plan.mime);
      const id = uuid();
      await getStorage().putBlob(id, img.mime, img.base64);
      const w = floor.plan.width;
      const h = floor.plan.height;
      const rp = (p: Pt) => rotatePoint(p, w, h, 90);
      const idx = projectStore.getIndex();
      const dev = getPrefs().deviceId;
      const recs = [
        ...idx.floorPoints(floor.id).map((p) => touch(p, rp(p), dev)),
        ...idx.all('ap').filter((a) => a.floorId === floor.id && a.x != null).map((a) => touch(a, rp({ x: a.x!, y: a.y! }), dev)),
        ...idx.walls(floor.id).map((wl) => touch(wl, { a: rp(wl.a), b: rp(wl.b) }, dev)),
      ];
      await projectStore.write(recs);
      projectStore.update(floor, { plan: { ...floor.plan, blobId: id, width: img.width, height: img.height }, scale: floor.scale ? { ...floor.scale, a: rp(floor.scale.a), b: rp(floor.scale.b) } : undefined, anchors: floor.anchors?.map((an) => ({ ...an, px: rp(an.px) })) });
      invalidateBlob(id);
      toast('Rotated 90° — points, APs, walls, scale and anchors moved with it');
    } catch (e) {
      toast(`Rotate failed: ${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const panel = (
    <>
      <Field label="Floor name" value={name} onChangeText={setName} onSubmit={() => projectStore.update(floor, { name: name.trim() || floor.name })} />
      <Field label="Level (for ordering)" value={level} onChangeText={setLevel} keyboardType="numbers-and-punctuation" onSubmit={() => projectStore.update(floor, { level: Number(level) || 0 })} />
      <Button small title="Save name & level" onPress={() => projectStore.update(floor, { name: name.trim() || floor.name, level: Number(level) || 0 }, 'rename floor')} />
      <Card style={{ gap: 4 }}>
        <T bold>Plan image</T>
        <T size={13}>{floor.plan!.width} × {floor.plan!.height} px · {floor.plan!.mime}{floor.plan!.fileName ? ` · ${floor.plan!.fileName}` : ''}</T>
        {floor.plan!.downscale ? <T faint size={12}>Downscaled to {Math.round(floor.plan!.downscale * 100)} % on import.</T> : null}
        <T size={13}>{assumed ? 'Scale not set' : `${formatDistance(floor.plan!.width * mpp, settings.unit)} × ${formatDistance(floor.plan!.height * mpp, settings.unit)}`}</T>
      </Card>
      <Row wrap>
        <Button small icon="rotate-right" title="Rotate 90°" busy={busy} onPress={() => void rotate()} />
        <Button small icon="crop" title={crop ? 'Cancel crop' : 'Crop'} kind={crop ? 'primary' : 'secondary'} onPress={() => setCrop(crop ? null : { a: null, b: null })} />
        <Button small icon="image" title="Replace from Photos" onPress={() => void replacePlan(floor.id, 'library').catch((e) => toast((e as Error).message, 'error'))} />
        <Button small icon="file-image" title="Replace from file" onPress={() => void replacePlan(floor.id, 'file').catch((e) => toast((e as Error).message, 'error'))} />
      </Row>
      {crop ? (
        <Card style={{ gap: 6 }}>
          <T bold>Crop</T>
          <T dim size={13}>{!crop.a ? 'Tap one corner of the area to keep.' : !crop.b ? 'Now tap the opposite corner.' : `Keep ${cropRect!.width} × ${cropRect!.height} px. Tap again to start over.`}</T>
          <Button small kind="primary" icon="check" title="Apply crop" disabled={!cropRect || cropRect.width < 50 || cropRect.height < 50} busy={busy} onPress={() => void applyCrop()} />
        </Card>
      ) : null}
      <T faint size={12}>Rotating and cropping move every point, AP, wall, scale line and anchor with the plan.</T>
      <View style={{ height: 8 }} />
      <Button
        kind="danger"
        icon="delete"
        title="Delete this floor"
        onPress={async () => {
          const n = d.allPoints.length;
          if (await confirm('Delete floor?', `“${floor.name}” and its ${d.surveys.length} survey(s) with ${n} point(s), walls and notes will be deleted. You can undo right after; exported backups are not affected.`, 'Delete floor', true)) {
            projectStore.remove(floor, 'delete floor');
            nav({ floorId: null, view: 'overview' });
          }
        }}
      />
    </>
  );
  return <FloorLayout title={floor.name} toolbarRight={<UndoButton />} panel={panel} map={
        <MapView
          planUri={planUri}
          planWidth={floor.plan!.width}
          planHeight={floor.plan!.height}
          fitKey={floor.id + floor.plan!.blobId}
          markers={pointMarkers(d.allPoints, d.aps, settings, null, [])}
          aps={apMarkers(d.aps, floor.id, null)}
          lines={cropRect ? rectLines(cropRect) : []}
          pins={crop ? [crop.a, crop.b].filter((p): p is Pt => !!p).map((p) => ({ ...p, color: '#0A84FF' })) : []}
          onTap={crop ? (p) => setCrop(!crop.a || crop.b ? { a: p, b: null } : { ...crop, b: p }) : undefined}
        />
      } />;
}

function normRect(a: Pt, b: Pt, w: number, h: number) {
  const x0 = Math.max(0, Math.round(Math.min(a.x, b.x)));
  const y0 = Math.max(0, Math.round(Math.min(a.y, b.y)));
  const x1 = Math.min(w, Math.round(Math.max(a.x, b.x)));
  const y1 = Math.min(h, Math.round(Math.max(a.y, b.y)));
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

function rectLines(r: { x: number; y: number; width: number; height: number }): LineOverlay[] {
  const c = [
    { x: r.x, y: r.y },
    { x: r.x + r.width, y: r.y },
    { x: r.x + r.width, y: r.y + r.height },
    { x: r.x, y: r.y + r.height },
  ];
  return c.map((p, i) => ({ a: p, b: c[(i + 1) % 4]!, color: '#0A84FF', width: 3, dashed: true }));
}
