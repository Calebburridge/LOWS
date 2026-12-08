import React, { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import {
  analyzeApInventory,
  analyzeFloor,
  CHANNEL_PLAN_FIELDS,
  coerceField,
  computeHeatmap,
  FORMS,
  SECURITY_LABEL,
  SITE_STORE_KINDS,
  type AnyRecord,
  type ChannelPlan,
  type Issue,
  type SiteStoreKind,
} from '@lows/core';
import { projectStore, useProject } from '../state/project';
import { nav, useNav } from '../state/nav';
import { Badge, Button, Card, Empty, Field, H, ListItem, Notice, Row, Segmented, Sheet, T, Toggle, toast, useIsWide } from '../ui/components';
import { SEVERITY_COLOR, space, useTheme } from '../ui/theme';
import { RecordForm } from './RecordForm';
import { ApCsvImport } from './ApCsvImport';
import { LocationsTree, detectLocation } from './Locations';
import { isDesktop } from '../platform/desktop';

export function Page({ children, title, right }: { children: React.ReactNode; title: string; right?: React.ReactNode }) {
  const t = useTheme();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: space(4), gap: space(3), maxWidth: 1100, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
      <Row style={{ justifyContent: 'space-between' }} wrap>
        <H level={1} style={{ marginBottom: 0 }}>
          {title}
        </H>
        {right}
      </Row>
      {children}
    </ScrollView>
  );
}

// ------------------------------------------------------------------ Overview

export function OverviewScreen() {
  const { index } = useProject();
  const wide = useIsWide();
  const [detect, setDetect] = useState<string | null>(null);
  const p = index.project!;
  const floors = index.all('floor');
  const stats = useMemo(() => {
    let issues = 0;
    let crit = 0;
    const rows: { id: string; name: string; path: string; points: number; share?: number; crit: number }[] = [];
    for (const s of index.sites())
      for (const b of index.buildings(s.id))
        for (const f of index.floors(b.id)) {
          const pts = index.floorPoints(f.id);
          if (!pts.length || !f.plan) {
            rows.push({ id: f.id, name: f.name, path: `${s.name} › ${b.name}`, points: pts.length, crit: 0 });
            continue;
          }
          const aps = index.siteItems('ap', s.id);
          const is = analyzeFloor({ floor: f, points: pts, aps, ssids: index.siteItems('ssid', s.id), settings: p.settings });
          const h = computeHeatmap({ floor: f, points: pts, aps, metric: 'rssi', filter: {}, settings: p.settings, maxImagePx: 16 });
          const c = is.filter((i) => i.severity === 'critical').length;
          issues += is.length;
          crit += c;
          rows.push({ id: f.id, name: f.name, path: `${s.name} › ${b.name}`, points: pts.length, share: h.stats.meetsTargetShare, crit: c });
        }
    for (const s of index.sites()) {
      const inv = analyzeApInventory(index.siteItems('ap', s.id));
      issues += inv.length;
      crit += inv.filter((i) => i.severity === 'critical').length;
    }
    return { issues, crit, rows };
  }, [index, p.settings]);

  return (
    <Page title={p.name} right={<Badge text={`${floors.length} floor(s) · ${index.all('point').length} points`} />}>
      {p.description ? <T dim>{p.description}</T> : null}
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: space(3) }}>
        <Card style={{ flex: 1, gap: 6 }}>
          <T bold size={16}>Locations</T>
          <LocationsTree />
        </Card>
        <View style={{ flex: 1, gap: space(3) }}>
          <Card style={{ gap: 6 }}>
            <T bold size={16}>Floors at a glance</T>
            {stats.rows.length === 0 ? <T faint>No floors yet.</T> : null}
            {stats.rows.map((r) => (
              <ListItem
                key={r.id}
                icon="layers-outline"
                title={r.name}
                subtitle={`${r.path} · ${r.points} pts${r.share != null ? ` · ${Math.round(r.share * 100)} % ≥ ${p.settings.thresholds.fair} dBm` : ''}`}
                right={r.crit ? <Badge text={`${r.crit} critical`} color="#fff" bg={SEVERITY_COLOR.critical} /> : undefined}
                onPress={() => nav({ view: 'floor', floorId: r.id, mode: r.points ? 'heatmap' : 'survey', selectedPointId: null, surveyId: null })}
              />
            ))}
          </Card>
          <Card style={{ gap: 8 }}>
            <T bold size={16}>Findings</T>
            <T>{stats.issues ? `${stats.issues} finding(s), ${stats.crit} critical.` : 'No findings yet.'}</T>
            <Button small icon="alert-circle-outline" title="Open issues list" onPress={() => nav({ view: 'issues' })} />
          </Card>
          {!isDesktop() ? (
            <Card style={{ gap: 8 }}>
              <T bold size={16}>Where am I?</T>
              <T dim size={13}>Uses GPS to pick the site/building you are at. Optional — everything works without GPS.</T>
              <Button small icon="crosshairs-gps" title="Detect site from GPS" onPress={async () => setDetect(await detectLocation())} />
              {detect ? <T size={13}>{detect}</T> : null}
            </Card>
          ) : null}
        </View>
      </View>
    </Page>
  );
}

// ------------------------------------------------------------------ Network store

const KIND_ICON: Record<SiteStoreKind, React.ComponentProps<typeof ListItem>['icon']> = { ap: 'access-point', ssid: 'wifi', vlan: 'lan', subnet: 'ip-network', controller: 'server-network', circuit: 'web', switch: 'switch' };

export function NetworkScreen() {
  const { index } = useProject();
  const siteSel = useNav((s) => s.siteId);
  const sites = index.sites();
  const site = sites.find((s) => s.id === siteSel) ?? sites[0];
  const [kind, setKind] = useState<SiteStoreKind | 'plan' | 'notes'>('ap');
  const [edit, setEdit] = useState<{ kind: SiteStoreKind; rec?: AnyRecord } | null>(null);
  const [importing, setImporting] = useState(false);
  if (!site) return <Page title="Network"><Empty icon="lan-disconnect" title="No sites yet" body="Add a site in Overview › Locations first." /></Page>;
  const items = kind === 'plan' || kind === 'notes' ? [] : (index.siteItems(kind, site.id) as AnyRecord[]);
  const summary = (r: AnyRecord): string => {
    switch (r.kind) {
      case 'ap':
        return [r.status, r.model, r.ip, r.floorId ? index.get('floor', r.floorId)?.name : 'not placed', ...(r.radios ?? []).filter((x) => x.enabled !== false && x.channel != null).map((x) => `${x.band} GHz ch ${x.channelLabel ?? x.channel}${x.utilizationPct != null ? ` ${x.utilizationPct}%` : ''}`)].filter(Boolean).join(' · ');
      case 'ssid':
        return [SECURITY_LABEL[r.security], r.vlanId ? `VLAN ${r.vlanId}` : '', r.bands, r.purpose].filter(Boolean).join(' · ');
      case 'vlan':
        return [r.purpose].filter(Boolean).join(' · ');
      case 'subnet':
        return [r.name, r.vlanId ? `VLAN ${r.vlanId}` : '', r.gateway ? `gw ${r.gateway}` : '', r.dhcpServer].filter(Boolean).join(' · ');
      case 'controller':
        return [r.name, r.version, r.hosting].filter(Boolean).join(' · ');
      case 'circuit':
        return [r.type, r.downMbps ? `${r.downMbps}/${r.upMbps ?? '?'} Mbps` : '', r.circuitId].filter(Boolean).join(' · ');
      case 'switch':
        return [r.model, r.ip, r.location].filter(Boolean).join(' · ');
      default:
        return '';
    }
  };
  const title = (r: AnyRecord) => (r.kind === 'vlan' ? `VLAN ${r.vlanId} — ${r.name}` : r.kind === 'subnet' ? r.cidr : r.kind === 'controller' ? r.platform : r.kind === 'circuit' ? r.isp : (r as { name?: string }).name ?? r.id);
  return (
    <Page title="Network information" right={sites.length > 1 ? <Segmented small value={site.id} onChange={(v) => nav({ siteId: v })} options={sites.map((s) => ({ value: s.id, label: s.name }))} /> : <Badge text={site.name} />}>
      <Segmented small value={kind} onChange={setKind} options={[...SITE_STORE_KINDS.map((k) => ({ value: k, label: `${FORMS[k]!.plural} (${index.siteItems(k, site.id).length})`, icon: KIND_ICON[k] })), { value: 'plan' as const, label: 'Channel plan & RF', icon: 'tune-vertical' as const }, { value: 'notes' as const, label: 'Site notes', icon: 'note-text-outline' as const }]} />
      {kind === 'plan' ? (
        <ChannelPlanEditor siteId={site.id} />
      ) : kind === 'notes' ? (
        <SiteNotes key={site.id} siteId={site.id} />
      ) : (
        <Card padded={false} style={{ padding: space(2) }}>
          {items.length === 0 ? <Empty icon={KIND_ICON[kind] ?? 'database-outline'} title={`No ${FORMS[kind]!.plural.toLowerCase()} yet`} /> : null}
          {items
            .slice()
            .sort((a, b) => title(a).localeCompare(title(b), undefined, { numeric: true }))
            .map((r) => (
              <ListItem key={r.id} icon={KIND_ICON[kind] ?? 'database-outline'} title={title(r)} subtitle={summary(r)} onPress={() => setEdit({ kind, rec: r })} />
            ))}
          <Row wrap style={{ margin: space(2) }}>
            <Button small icon="plus" kind="primary" title={`Add ${FORMS[kind]!.title}`} onPress={() => setEdit({ kind })} />
            {kind === 'ap' ? <Button small icon="file-upload-outline" title="Import CSV" onPress={() => setImporting(true)} /> : null}
          </Row>
        </Card>
      )}
      <Sheet visible={!!edit} onClose={() => setEdit(null)} title={edit ? `${edit.rec ? 'Edit' : 'New'} ${FORMS[edit.kind]!.title}` : ''} wide>
        {edit ? <RecordForm kind={edit.kind} record={edit.rec} siteId={site.id} onDone={() => setEdit(null)} /> : null}
      </Sheet>
      <Sheet visible={importing} onClose={() => setImporting(false)} title={`Import access points into ${site.name}`} wide>
        {importing ? <ApCsvImport siteId={site.id} onDone={() => setImporting(false)} /> : null}
      </Sheet>
    </Page>
  );
}

function ChannelPlanEditor({ siteId }: { siteId: string }) {
  const { index } = useProject();
  const site = index.get('site', siteId)!;
  const [raw, setRaw] = useState<Record<string, string | boolean>>(() => Object.fromEntries(CHANNEL_PLAN_FIELDS.map((f) => [f.key, f.type === 'bool' ? !!(site.channelPlan as Record<string, unknown> | undefined)?.[f.key] : String((site.channelPlan as Record<string, unknown> | undefined)?.[f.key] ?? '')])));
  const save = () => {
    const cp: Record<string, unknown> = {};
    for (const f of CHANNEL_PLAN_FIELDS) cp[f.key] = coerceField(f, raw[f.key]);
    projectStore.update(site, { channelPlan: cp as ChannelPlan }, 'edit channel plan');
    toast('Channel plan saved', 'success');
  };
  return (
    <Card>
      <T dim style={{ marginBottom: 10 }}>Design intent for this site. LOWS compares what it measures against this (e.g. 2.4 GHz on 1/6/11, 20 MHz).</T>
      {CHANNEL_PLAN_FIELDS.map((f) =>
        f.type === 'bool' ? (
          <Toggle key={f.key} label={f.label} value={raw[f.key] === true} onChange={(v) => setRaw({ ...raw, [f.key]: v })} />
        ) : (
          <Field key={f.key} label={f.label} unit={f.unit} placeholder={f.placeholder} value={String(raw[f.key] ?? '')} onChangeText={(v) => setRaw({ ...raw, [f.key]: v })} multiline={f.type === 'multiline'} keyboardType={f.type === 'number' ? 'numbers-and-punctuation' : 'default'} />
        ),
      )}
      <Button kind="primary" title="Save channel plan" onPress={save} />
    </Card>
  );
}

function SiteNotes({ siteId }: { siteId: string }) {
  const { index } = useProject();
  const notes = index.all('note').filter((n) => n.siteId === siteId);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const site = index.get('site', siteId)!;
  const [draft, setDraft] = useState(site.notes ?? '');
  const dirty = draft !== (site.notes ?? '');
  return (
    <View style={{ gap: space(3) }}>
      <Card style={{ gap: 6 }}>
        <Field label="Site notes" value={draft} onChangeText={setDraft} multiline placeholder="Access instructions, IDF locations, change windows, contacts…" />
        <Row>
          <Button small kind="primary" title={dirty ? 'Save notes' : 'Saved'} disabled={!dirty} onPress={() => projectStore.update(site, { notes: draft }, 'edit site notes')} />
          {dirty ? <Button small kind="ghost" title="Discard" onPress={() => setDraft(site.notes ?? '')} /> : null}
        </Row>
      </Card>
      <Card style={{ gap: 6 }}>
        <T bold>Notes log</T>
        {notes.map((n) => (
          <ListItem key={n.id} icon="note-outline" title={n.title} subtitle={`${new Date(n.createdAt).toLocaleDateString()} · ${n.body ?? ''}`} onLongPress={() => projectStore.remove(n, 'delete note')} />
        ))}
        <Field label="Title" value={title} onChangeText={setTitle} />
        <Field label="Details" value={body} onChangeText={setBody} multiline />
        <Button small title="Add note" icon="plus" disabled={!title.trim()} onPress={() => { projectStore.create('note', { siteId, title: title.trim(), body: body.trim() || undefined }, 'add note'); setTitle(''); setBody(''); }} />
        <T faint size={12}>Long-press a note to delete it.</T>
      </Card>
    </View>
  );
}

// ------------------------------------------------------------------ Issues

export function IssuesScreen() {
  const { index } = useProject();
  const p = index.project!;
  const [sev, setSev] = useState<'all' | Issue['severity']>('all');
  const all = useMemo(() => {
    const out: (Issue & { path: string })[] = [];
    for (const s of index.sites()) {
      for (const i of analyzeApInventory(index.siteItems('ap', s.id))) out.push({ ...i, path: `${s.name} › AP inventory` });
      for (const b of index.buildings(s.id))
        for (const f of index.floors(b.id)) {
          const pts = index.floorPoints(f.id);
          if (!pts.length) continue;
          for (const i of analyzeFloor({ floor: f, points: pts, aps: index.siteItems('ap', s.id), ssids: index.siteItems('ssid', s.id), settings: p.settings })) out.push({ ...i, path: `${s.name} › ${b.name} › ${f.name}` });
        }
    }
    const order = { critical: 0, warning: 1, info: 2 } as const;
    return out.sort((a, b) => order[a.severity] - order[b.severity]);
  }, [index, p.settings]);
  const list = sev === 'all' ? all : all.filter((i) => i.severity === sev);
  return (
    <Page title="Issues & recommendations">
      <T dim>Generated automatically from your measurements, the AP settings in your inventory, and the thresholds in Settings. Tap an issue to see it on the map.</T>
      <Segmented small value={sev} onChange={setSev} options={[{ value: 'all', label: `All (${all.length})` }, { value: 'critical', label: `Critical (${all.filter((i) => i.severity === 'critical').length})` }, { value: 'warning', label: `Warnings (${all.filter((i) => i.severity === 'warning').length})` }, { value: 'info', label: `Info (${all.filter((i) => i.severity === 'info').length})` }]} />
      {list.length === 0 ? <Empty icon="check-decagram" title="Nothing to report" body="Survey some points or import your AP list (Network › Access points › Import CSV) — or everything meets your thresholds." /> : null}
      {list.map((i) => (
        <Card key={i.id} style={{ gap: 4, borderLeftWidth: 4, borderLeftColor: SEVERITY_COLOR[i.severity] }}>
          <Row wrap>
            <Badge text={i.severity.toUpperCase()} color="#fff" bg={SEVERITY_COLOR[i.severity]} />
            <Badge text={i.category} />
            <T faint size={12.5}>{i.path}</T>
          </Row>
          <T bold size={16}>{i.title}</T>
          <T dim>{i.detail}</T>
          <T style={{ marginTop: 2 }}>→ {i.recommendation}</T>
          {i.floorId ? <Button small icon="map-search" title={i.pointIds.length ? `Show ${i.pointIds.length} point(s) on map` : 'Open floor'} onPress={() => nav({ view: 'floor', floorId: i.floorId!, mode: i.metric ? 'heatmap' : 'survey', metric: i.metric ?? 'rssi', highlight: i.pointIds, selectedPointId: null, surveyId: null })} style={{ alignSelf: 'flex-start', marginTop: 4 }} /> : i.id.startsWith('inv-') ? <Button small icon="access-point" title="Open AP inventory" onPress={() => nav({ view: 'network' })} style={{ alignSelf: 'flex-start', marginTop: 4 }} /> : null}
        </Card>
      ))}
      {all.length ? <Notice kind="info">Recommendations follow common enterprise design guidance (Cisco, HPE Aruba, Juniper Mist, Ubiquiti) — see RESEARCH.md. Validate changes with a follow-up survey and use Heatmaps › Compare.</Notice> : null}
    </Page>
  );
}
