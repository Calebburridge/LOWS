import React, { useState } from 'react';
import { View } from 'react-native';
import { detectNearest, type BuildingRecord, type FloorRecord, type SiteRecord } from '@lows/core';
import { projectStore, useProject } from '../state/project';
import { nav, useNav } from '../state/nav';
import { Button, Field, IconButton, ListItem, Row, Sheet, T, confirm, toast } from '../ui/components';
import { currentFix } from '../measure/location';
import { isDesktop } from '../platform/desktop';

type Edit = { kind: 'site'; rec?: SiteRecord } | { kind: 'building'; siteId: string; rec?: BuildingRecord } | { kind: 'floor'; buildingId: string; rec?: FloorRecord };

/** Organization → Site → Building → Floor tree with add/rename/delete. */
export function LocationsTree({ compact, onNavigate }: { compact?: boolean; onNavigate?: () => void }) {
  const { index } = useProject();
  const floorId = useNav((s) => s.floorId);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [name, setName] = useState('');
  const [extra, setExtra] = useState('');
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const open = (e: Edit) => {
    setEdit(e);
    setName(e.rec?.name ?? '');
    setExtra(e.kind === 'floor' ? String(e.rec?.level ?? index.floors(e.buildingId).length + 1) : e.kind === 'site' ? (e.rec?.address ?? '') : (e.rec?.address ?? ''));
    const loc = e.kind !== 'floor' ? e.rec?.location : undefined;
    setLat(loc ? String(loc.lat) : '');
    setLon(loc ? String(loc.lon) : '');
  };

  const save = () => {
    if (!edit) return;
    const nm = name.trim();
    if (!nm) return toast('Enter a name', 'error');
    const location = lat && lon && Number.isFinite(+lat) && Number.isFinite(+lon) ? { lat: +lat, lon: +lon } : undefined;
    if (edit.kind === 'site') {
      if (edit.rec) projectStore.update(edit.rec, { name: nm, address: extra || undefined, location }, 'edit site');
      else nav({ siteId: projectStore.create('site', { name: nm, address: extra || undefined, location, radiusM: 300 }, 'add site').id });
    } else if (edit.kind === 'building') {
      if (edit.rec) projectStore.update(edit.rec, { name: nm, address: extra || undefined, location }, 'edit building');
      else projectStore.create('building', { siteId: edit.siteId, name: nm, address: extra || undefined, location, radiusM: 100 }, 'add building');
    } else {
      const level = Number(extra) || 0;
      if (edit.rec) projectStore.update(edit.rec, { name: nm, level }, 'edit floor');
      else {
        const f = projectStore.create('floor', { buildingId: edit.buildingId, name: nm, level }, 'add floor');
        nav({ view: 'floor', floorId: f.id, mode: 'plan', selectedPointId: null });
        onNavigate?.();
      }
    }
    setEdit(null);
  };

  const fillGps = async () => {
    const f = await currentFix();
    if (!f) return toast('No GPS fix available', 'error');
    setLat(f.lat.toFixed(6));
    setLon(f.lon.toFixed(6));
  };

  const del = async (rec: SiteRecord | BuildingRecord | FloorRecord) => {
    const n = index.descendants(rec.id).filter((r) => r.kind === 'point').length;
    if (await confirm(`Delete ${rec.kind}?`, `“${rec.name}”${n ? ` and ${n} measurement point(s)` : ''} and everything inside it will be deleted. You can undo right after.`, 'Delete', true)) {
      projectStore.remove(rec, `delete ${rec.kind}`);
      if (floorId && (rec.id === floorId || index.descendants(rec.id).some((r) => r.id === floorId))) nav({ floorId: null, view: 'overview' });
    }
  };

  const sites = index.sites();
  return (
    <View>
      {sites.map((s) => (
        <View key={s.id}>
          <ListItem
            icon={collapsed[s.id] ? 'chevron-right' : 'map-marker-radius'}
            title={s.name}
            subtitle={compact ? undefined : `${index.buildings(s.id).length} building(s)`}
            onPress={() => setCollapsed({ ...collapsed, [s.id]: !collapsed[s.id] })}
            right={
              <Row gap={0}>
                <IconButton icon="pencil-outline" label={`Edit site ${s.name}`} size={18} onPress={() => open({ kind: 'site', rec: s })} />
                <IconButton icon="plus" label={`Add building to ${s.name}`} size={18} onPress={() => open({ kind: 'building', siteId: s.id })} />
              </Row>
            }
          />
          {!collapsed[s.id] &&
            index.buildings(s.id).map((b) => (
              <View key={b.id} style={{ paddingLeft: 16 }}>
                <ListItem
                  icon="office-building"
                  title={b.name}
                  onPress={() => setCollapsed({ ...collapsed, [b.id]: !collapsed[b.id] })}
                  right={
                    <Row gap={0}>
                      <IconButton icon="pencil-outline" label={`Edit building ${b.name}`} size={18} onPress={() => open({ kind: 'building', siteId: s.id, rec: b })} />
                      <IconButton icon="plus" label={`Add floor to ${b.name}`} size={18} onPress={() => open({ kind: 'floor', buildingId: b.id })} />
                    </Row>
                  }
                />
                {!collapsed[b.id] &&
                  index.floors(b.id).map((f) => {
                    const n = index.floorPoints(f.id).length;
                    return (
                      <View key={f.id} style={{ paddingLeft: 16 }}>
                        <ListItem
                          icon="layers-outline"
                          title={f.name}
                          subtitle={`${f.plan ? '' : 'no plan · '}${n} pts${f.scale ? '' : f.plan ? ' · no scale' : ''}`}
                          selected={f.id === floorId}
                          onPress={() => {
                            nav({ view: 'floor', floorId: f.id, siteId: s.id, selectedPointId: null, selectedApId: null, highlight: [], surveyId: null, mode: f.plan ? (n ? 'heatmap' : 'survey') : 'plan' });
                            onNavigate?.();
                          }}
                          onLongPress={() => open({ kind: 'floor', buildingId: b.id, rec: f })}
                          right={<IconButton icon="pencil-outline" label={`Edit floor ${f.name}`} size={18} onPress={() => open({ kind: 'floor', buildingId: b.id, rec: f })} />}
                        />
                      </View>
                    );
                  })}
              </View>
            ))}
        </View>
      ))}
      <Button small kind="ghost" icon="plus" title="Add site / campus" onPress={() => open({ kind: 'site' })} style={{ marginTop: 6, alignSelf: 'flex-start' }} />
      {!sites.length ? <T faint size={12.5} style={{ marginTop: 6 }}>Start with a site (campus or address), then add buildings and floors.</T> : null}

      <Sheet
        visible={!!edit}
        onClose={() => setEdit(null)}
        title={`${edit?.rec ? 'Edit' : 'New'} ${edit?.kind ?? ''}`}
        footer={
          <>
            {edit?.rec ? <Button kind="danger" title="Delete" onPress={() => { const r = edit.rec!; setEdit(null); void del(r); }} /> : null}
            <Button kind="ghost" title="Cancel" onPress={() => setEdit(null)} />
            <Button kind="primary" title="Save" onPress={save} />
          </>
        }
      >
        <Field label="Name" value={name} onChangeText={setName} autoFocus placeholder={edit?.kind === 'site' ? 'Main Campus' : edit?.kind === 'building' ? 'Building A' : 'Level 2'} onSubmit={save} />
        {edit?.kind === 'floor' ? (
          <Field label="Level number" value={extra} onChangeText={setExtra} keyboardType="numbers-and-punctuation" help="Used for ordering (0 = ground, -1 = basement)." />
        ) : (
          <>
            <Field label="Address (optional)" value={extra} onChangeText={setExtra} />
            <T dim size={13} style={{ marginBottom: 6 }}>Location (optional) — lets LOWS detect this {edit?.kind} from GPS.</T>
            <Row gap={2}>
              <View style={{ flex: 1 }}>
                <Field label="Latitude" value={lat} onChangeText={setLat} keyboardType="numbers-and-punctuation" />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="Longitude" value={lon} onChangeText={setLon} keyboardType="numbers-and-punctuation" />
              </View>
            </Row>
            {!isDesktop() ? <Button small icon="crosshairs-gps" title="Use my current location" onPress={() => void fillGps()} /> : null}
          </>
        )}
      </Sheet>
    </View>
  );
}

/** GPS auto-detect: which site/building am I at? Never required. */
export async function detectLocation(): Promise<string> {
  const idx = projectStore.getIndex();
  const fix = await currentFix();
  if (!fix) return 'No GPS fix (permission denied, Location Services off, or no GPS in this device).';
  const site = detectNearest(idx.sites(), fix, fix.accuracyM ?? 0);
  if (!site) return `You are not within any site’s radius (GPS ±${Math.round(fix.accuracyM ?? 0)} m). Add a location to your sites to enable detection.`;
  const b = detectNearest(idx.buildings(site.item.id), fix, fix.accuracyM ?? 0);
  nav({ siteId: site.item.id });
  return `You are at ${site.item.name}${b ? ` › ${b.item.name}` : ''} (±${Math.round(fix.accuracyM ?? 0)} m).`;
}
