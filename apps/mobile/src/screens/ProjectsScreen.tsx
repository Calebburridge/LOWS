import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { base64ToBytes, logoSvg, LOWS_VERSION, newProject, utf8Decode, type ProjectSummary } from '@lows/core';
import { getStorage } from '../platform/storage';
import { projectStore } from '../state/project';
import { getPrefs, setPrefs, useAppPrefs } from '../state/prefs';
import { nav } from '../state/nav';
import { backupAll, importLowsText, installSample } from '../state/importExport';
import { files } from '../platform/files';
import { desktop } from '../platform/desktop';
import { lan, pairedPeer } from '../measure/lanClient';
import { downloadProject } from '../measure/sync';
import { Button, Card, Field, IconButton, ListItem, Notice, Row, Sheet, T, confirm, toast } from '../ui/components';
import { space, useTheme } from '../ui/theme';
import { timeAgo } from './floor/common';

export async function openProject(id: string) {
  await projectStore.open(id);
  if (!projectStore.project) throw new Error('This project is empty or damaged.');
  await setPrefs({ lastProjectId: id });
  nav({ screen: 'project', view: 'overview', floorId: null, siteId: null, selectedPointId: null, selectedApId: null, highlight: [] });
}

export function ProjectsScreen() {
  const t = useTheme();
  const pairing = useAppPrefs((p) => p.pairing);
  const [list, setList] = useState<ProjectSummary[] | null>(null);
  const [remote, setRemote] = useState<ProjectSummary[] | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(() => {
    getStorage().listProjects().then((l) => setList(l.sort((a, b) => b.updatedAt - a.updatedAt))).catch((e) => toast((e as Error).message, 'error'));
  }, []);
  useEffect(refresh, [refresh]);
  useEffect(() => desktop()?.server.onRemoteChange(() => refresh()), [refresh]);

  const guard = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toast(`${label}: ${(e as Error).message}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const create = () =>
    guard('Create', async () => {
      const nm = name.trim();
      if (!nm) throw new Error('Enter a project name');
      const p = newProject(nm, getPrefs().deviceId);
      p.settings.preparedBy = getPrefs().surveyor;
      await getStorage().putRecords([p]);
      setNewOpen(false);
      setName('');
      await openProject(p.id);
    });

  const importFile = () =>
    guard('Import', async () => {
      const doc = await files.pickDocument(['lows', 'json']);
      if (!doc) return;
      const res = await importLowsText(utf8Decode(base64ToBytes(doc.base64)));
      refresh();
      for (const r of res) toast(`${r.name}: ${r.mode === 'merged' ? 'merged' : 'imported'}${r.warnings.length ? ` (${r.warnings.length} warning(s))` : ''}`, r.warnings.length ? 'error' : 'success');
      if (res.length === 1) await openProject(res[0]!.projectId);
    });

  const sample = () =>
    guard('Sample', async () => {
      const id = await installSample();
      refresh();
      await openProject(id);
    });

  const listRemote = () =>
    guard('Laptop', async () => {
      const peer = pairedPeer();
      if (!peer) return;
      setRemote(await lan.projects(peer));
    });

  const download = (p: ProjectSummary) =>
    guard('Download', async () => {
      const peer = pairedPeer();
      if (!peer) return;
      await downloadProject(peer, p.id, (s) => setBusy(s));
      refresh();
      await openProject(p.id);
    });

  const del = async (p: ProjectSummary) => {
    if (await confirm('Delete project?', `“${p.name}” will be permanently deleted from this device. Exported .lows files and copies on other devices are not affected. This cannot be undone.`, 'Delete permanently', true)) {
      await getStorage().deleteProject(p.id);
      refresh();
    }
  };

  const local = new Set(list?.map((p) => p.id));
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: space(4), gap: space(3), maxWidth: 820, width: '100%', alignSelf: 'center' }}>
      <Row gap={3} style={{ marginTop: space(4) }}>
        <SvgXml xml={logoSvg(56)} width={56} height={56} />
        <View style={{ flex: 1 }}>
          <T bold size={28}>LOWS</T>
          <T dim>Low Orbiting Wireless Scanner · Wi-Fi site surveys & heatmaps</T>
        </View>
      </Row>

      <Row wrap>
        <Button kind="primary" icon="plus" title="New project" onPress={() => setNewOpen(true)} />
        <Button icon="file-import" title="Import .lows" busy={busy === 'Import'} onPress={() => void importFile()} />
        <Button kind="ghost" icon="flask-outline" title="Open sample project" busy={busy === 'Sample'} onPress={() => void sample()} />
      </Row>

      <Card padded={false}>
        {list == null ? (
          <T dim style={{ padding: space(4) }}>Loading…</T>
        ) : list.length === 0 ? (
          <View style={{ padding: space(4), gap: 6 }}>
            <T bold>No projects yet</T>
            <T dim>Create a project for a customer or campus, or open the sample project to explore heatmaps, analysis and reports with realistic data.</T>
          </View>
        ) : (
          list.map((p) => (
            <ListItem
              key={p.id}
              icon="folder-outline"
              title={p.name}
              subtitle={`Updated ${timeAgo(p.updatedAt)} · ${p.records} items`}
              onPress={() => void guard('Open', () => openProject(p.id))}
              right={<IconButton icon="delete-outline" label={`Delete ${p.name}`} onPress={() => void del(p)} />}
            />
          ))
        )}
      </Card>

      {!desktop() ? (
        <Card style={{ gap: 6 }}>
          <T bold size={16}>Windows laptop</T>
          {pairing ? (
            <>
              <T dim>Paired with {pairing.hostName}. Open projects that exist on the laptop:</T>
              <Row wrap>
                <Button icon="laptop" title="Projects on laptop" busy={busy === 'Laptop'} onPress={() => void listRemote()} />
                <Button kind="ghost" title="Pairing…" onPress={() => nav({ screen: 'pair' })} />
              </Row>
              {remote?.map((p) => (
                <ListItem key={p.id} icon="laptop" title={p.name} subtitle={local.has(p.id) ? 'Also on this device — open it and use Sync' : `${p.records} items · not on this device`} right={!local.has(p.id) ? <Button small title="Download" busy={busy != null && busy !== 'Laptop'} onPress={() => void download(p)} /> : undefined} />
              ))}
              {remote && !remote.length ? <T faint>No projects on the laptop.</T> : null}
            </>
          ) : (
            <>
              <T dim>iPhone/iPad cannot measure Wi-Fi signal strength. Pair with LOWS on a Windows laptop to record real RSSI while you tap points here.</T>
              <Button icon="link-variant" title="Pair with laptop" onPress={() => nav({ screen: 'pair' })} />
            </>
          )}
        </Card>
      ) : (
        <Notice kind="info">To use an iPad as the map while this laptop measures: open a project, then Export & sync › Pair an iPhone / iPad.</Notice>
      )}

      <Row wrap>
        <Button
          small
          kind="ghost"
          icon="archive-arrow-down-outline"
          title="Back up all projects"
          busy={busy === 'Backup'}
          onPress={() =>
            void guard('Backup', async () => {
              await files.exportFile(`lows-backup-${new Date().toISOString().slice(0, 10)}.lows`, 'application/json', { text: await backupAll() });
            })
          }
        />
      </Row>
      <T faint size={12}>LOWS {LOWS_VERSION} · data is stored only on this device ({getStorage().kind}); no cloud, no account.</T>

      <Sheet
        visible={newOpen}
        onClose={() => setNewOpen(false)}
        title="New project"
        footer={
          <>
            <Button kind="ghost" title="Cancel" onPress={() => setNewOpen(false)} />
            <Button kind="primary" title="Create" busy={busy === 'Create'} onPress={() => void create()} />
          </>
        }
      >
        <Field label="Project name" value={name} onChangeText={setName} autoFocus placeholder="Acme Corp — HQ survey 2026" onSubmit={() => void create()} />
        <T dim size={13}>A project holds the organization’s sites, buildings and floors, surveys, AP inventory and network details.</T>
      </Sheet>
    </ScrollView>
  );
}
