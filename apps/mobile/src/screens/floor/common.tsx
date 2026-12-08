import React, { useMemo, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import {
  gradeRssi,
  paletteColors,
  strongestRssi,
  type ApRecord,
  type FloorRecord,
  type PointRecord,
  type ProjectSettings,
  type SiteRecord,
} from '@lows/core';
import { useProject } from '../../state/project';
import { nav, useNav, type FloorMode } from '../../state/nav';
import { Segmented, useIsWide, IconButton, Row, T } from '../../ui/components';
import type { ApMarker, Marker } from '../../ui/MapView';
import { space, useTheme } from '../../ui/theme';

export function useFloorData(floorId: string) {
  const { index, version } = useProject();
  return useMemo(() => {
    const floor = index.get('floor', floorId);
    const building = floor ? index.get('building', floor.buildingId) : undefined;
    const site = building ? index.get('site', building.siteId) : undefined;
    const surveys = floor ? index.surveys(floor.id) : [];
    const allPoints = floor ? index.floorPoints(floor.id) : [];
    const aps = site ? index.siteItems('ap', site.id) : [];
    const ssids = site ? index.siteItems('ssid', site.id) : [];
    const subnets = site ? index.siteItems('subnet', site.id) : [];
    const walls = floor ? index.walls(floor.id) : [];
    const settings = index.project!.settings;
    return { floor, building, site, surveys, allPoints, aps, ssids, subnets, walls, settings, index, version };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, version, floorId]);
}

export type FloorData = ReturnType<typeof useFloorData> & { floor: FloorRecord; site: SiteRecord };

const MODES: { value: FloorMode; label: string; icon: React.ComponentProps<typeof Segmented>['options'][number]['icon'] }[] = [
  { value: 'survey', label: 'Survey', icon: 'crosshairs-gps' },
  { value: 'heatmap', label: 'Heatmaps', icon: 'blur' },
  { value: 'aps', label: 'APs', icon: 'access-point' },
  { value: 'scale', label: 'Scale', icon: 'ruler' },
  { value: 'georef', label: 'GPS', icon: 'earth' },
  { value: 'walls', label: 'Walls', icon: 'wall' },
  { value: 'plan', label: 'Plan', icon: 'image-edit-outline' },
];

/** Map + side panel (iPad landscape / Windows) or map + bottom sheet (iPhone). */
export function FloorLayout({ title, map, panel, toolbarRight }: { title: string; map: ReactNode; panel: ReactNode; toolbarRight?: ReactNode }) {
  const t = useTheme();
  const wide = useIsWide();
  const mode = useNav((s) => s.mode);
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ paddingHorizontal: space(3), paddingTop: space(2), paddingBottom: space(2), borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border, backgroundColor: t.surface, gap: space(2) }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <T bold size={17} numberOfLines={1} style={{ flex: 1 }}>
            {title}
          </T>
          {toolbarRight}
        </Row>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <Segmented small value={mode} options={MODES} onChange={(m) => nav({ mode: m })} />
        </ScrollView>
      </View>
      <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column' }}>
        <View style={{ flex: 1, minHeight: 240 }}>{map}</View>
        <View style={wide ? { width: 360, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: t.border, backgroundColor: t.surface } : { maxHeight: '46%', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border, backgroundColor: t.surface }}>
          <ScrollView contentContainerStyle={{ padding: space(4), gap: space(3) }} keyboardShouldPersistTaps="handled">
            {panel}
          </ScrollView>
        </View>
      </View>
    </View>
  );
}

export function UndoButton() {
  const { store } = useProject();
  return <IconButton icon="undo" label={store.canUndo() ? `Undo ${store.undoLabel()}` : 'Nothing to undo'} disabled={!store.canUndo()} onPress={() => void store.undo()} />;
}

/** Point markers colored by strongest RSSI grade; hollow when the point has no RF data. */
export function pointMarkers(points: PointRecord[], aps: ApRecord[], settings: ProjectSettings, selectedId: string | null, highlight: string[], showLabels = false): Marker[] {
  const colors = paletteColors(settings.heatmap.palette);
  const gradeColor: Record<string, string> = { excellent: colors[0]!, good: colors[1]!, fair: colors[2]!, poor: colors[3]!, bad: colors[5]!, none: '#9AA3B5' };
  return points.map((p, i) => {
    const r = strongestRssi(p, aps);
    return {
      id: p.id,
      x: p.x,
      y: p.y,
      color: r == null ? (p.tests ? '#5B6CFF' : '#9AA3B5') : gradeColor[gradeRssi(r, settings.thresholds)]!,
      hollow: r == null,
      selected: p.id === selectedId,
      highlight: highlight.includes(p.id),
      label: showLabels ? String(i + 1) : undefined,
    };
  });
}

export function apMarkers(aps: ApRecord[], floorId: string, selectedId: string | null): ApMarker[] {
  return aps.filter((a) => a.floorId === floorId && a.x != null && a.y != null && a.status !== 'removed').map((a) => ({ id: a.id, x: a.x!, y: a.y!, name: a.name, planned: a.status === 'planned', selected: a.id === selectedId }));
}

export function fmt(v: number | undefined | null, unit = '', digits = 0): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)}${unit ? ' ' + unit : ''}`;
}

export function timeAgo(t: number): string {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}
