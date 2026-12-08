import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Font from 'expo-font';
import * as Crypto from 'expo-crypto';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SvgXml } from 'react-native-svg';
import { logoSvg, setRandomSource, uuid } from '@lows/core';
import { getStorage } from './platform/storage';
import { desktop } from './platform/desktop';
import { defaultDeviceName } from './platform/device';
import { getPrefs, loadPrefs, setPrefs } from './state/prefs';
import { nav, useNav, type ProjectView } from './state/nav';
import { projectStore, useProject, useSaving } from './state/project';
import { ConfirmHost, Icon, IconButton, T, ToastHost, useIsWide, type IconName } from './ui/components';
import { space, useTheme } from './ui/theme';
import { ProjectsScreen, openProject } from './screens/ProjectsScreen';
import { PairScreen } from './screens/Pairing';
import { IssuesScreen, NetworkScreen, OverviewScreen, Page } from './screens/ProjectScreens';
import { ExportScreen, SettingsScreen } from './screens/ExportSettings';
import { LocationsTree } from './screens/Locations';
import { FloorScreen } from './screens/floor/FloorScreen';
import { ExportPngHost } from './screens/floor/exportPng';

async function bootstrap() {
  if (Platform.OS !== 'web') setRandomSource((b) => void Crypto.getRandomValues(b));
  await Font.loadAsync(MaterialCommunityIcons.font).catch(() => undefined);
  await getStorage().init();
  const p = await loadPrefs();
  if (!p.deviceId) await setPrefs({ deviceId: uuid(), deviceName: p.deviceName || defaultDeviceName() });
  if (p.lastProjectId) {
    const list = await getStorage().listProjects();
    if (list.some((x) => x.id === p.lastProjectId)) await openProject(p.lastProjectId).catch(() => undefined);
  }
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    bootstrap()
      .then(() => setReady(true))
      .catch((e: Error) => setErr(e.message));
  }, []);
  // A paired phone changed this project via LAN sync → reload it.
  useEffect(
    () =>
      desktop()?.server.onRemoteChange((pid) => {
        if (pid === projectStore.projectId) void projectStore.reload();
      }),
    [],
  );
  return (
    <SafeAreaProvider>
      <Root ready={ready} err={err} />
    </SafeAreaProvider>
  );
}

function Root({ ready, err }: { ready: boolean; err: string | null }) {
  const t = useTheme();
  const screen = useNav((s) => s.screen);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={['top', 'left', 'right']}>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      {err ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space(6), gap: space(3) }}>
          <T bold size={20}>LOWS could not start</T>
          <T dim selectable>{err}</T>
          <T faint size={12}>Your data has not been changed. Restart the app; if this keeps happening, see the troubleshooting section of the user guide.</T>
        </View>
      ) : !ready ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space(4) }}>
          <SvgXml xml={logoSvg(84)} width={84} height={84} />
          <ActivityIndicator color={t.primary} />
        </View>
      ) : screen === 'pair' ? (
        <PairScreen />
      ) : screen === 'project' && projectStore.projectId ? (
        <ProjectShell />
      ) : (
        <ProjectsScreen />
      )}
      <ToastHost />
      <ConfirmHost />
      <ExportPngHost />
    </SafeAreaView>
  );
}

const VIEWS: { view: ProjectView; label: string; icon: IconName }[] = [
  { view: 'overview', label: 'Overview', icon: 'view-dashboard-outline' },
  { view: 'locations', label: 'Floors', icon: 'layers-outline' },
  { view: 'issues', label: 'Issues', icon: 'alert-circle-outline' },
  { view: 'network', label: 'Network', icon: 'lan' },
  { view: 'export', label: 'Export', icon: 'export-variant' },
  { view: 'settings', label: 'Settings', icon: 'cog-outline' },
];

function ProjectShell() {
  const t = useTheme();
  const wide = useIsWide();
  const { index } = useProject();
  const saving = useSaving();
  const view = useNav((s) => s.view);
  const floorId = useNav((s) => s.floorId);
  const p = index.project;
  if (!p) return null;
  const close = () => {
    projectStore.close();
    void setPrefs({ lastProjectId: null });
    nav({ screen: 'projects', floorId: null });
  };
  const floorName = floorId ? index.get('floor', floorId)?.name : undefined;

  const content =
    view === 'floor' && floorId ? (
      <FloorScreen key={floorId} floorId={floorId} />
    ) : view === 'network' ? (
      <NetworkScreen />
    ) : view === 'issues' ? (
      <IssuesScreen />
    ) : view === 'export' ? (
      <ExportScreen />
    ) : view === 'settings' ? (
      <SettingsScreen />
    ) : view === 'locations' ? (
      <Page title="Sites, buildings & floors">
        <LocationsTree />
      </Page>
    ) : (
      <OverviewScreen />
    );

  const header = (
    <View style={[styles.header, { backgroundColor: t.surface, borderBottomColor: t.border }]}>
      {!wide && view === 'floor' ? (
        <IconButton icon="chevron-left" label="Back to floors" onPress={() => nav({ view: 'locations' })} />
      ) : (
        <IconButton icon="folder-multiple-outline" label="All projects" onPress={close} />
      )}
      <View style={{ flex: 1 }}>
        <T bold numberOfLines={1}>{p.name}</T>
        {!wide && view === 'floor' && floorName ? <T dim size={12} numberOfLines={1}>{floorName}</T> : null}
      </View>
      <SaveState saving={saving} />
    </View>
  );

  if (wide) {
    return (
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View style={[styles.sidebar, { backgroundColor: t.surface, borderRightColor: t.border }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="All projects" onPress={close} style={{ flexDirection: 'row', alignItems: 'center', gap: space(2), padding: space(3) }}>
            <SvgXml xml={logoSvg(32)} width={32} height={32} />
            <View style={{ flex: 1 }}>
              <T bold numberOfLines={1}>{p.name}</T>
              <T faint size={11}>All projects</T>
            </View>
            <SaveState saving={saving} />
          </Pressable>
          <ScrollView contentContainerStyle={{ paddingHorizontal: space(2), paddingBottom: space(6) }}>
            {VIEWS.filter((v) => v.view !== 'locations').map((v) => (
              <NavItem key={v.view} {...v} active={view === v.view} onPress={() => nav({ view: v.view })} />
            ))}
            <T faint size={11} bold style={{ marginTop: space(4), marginBottom: space(1), marginLeft: space(2), textTransform: 'uppercase', letterSpacing: 1 }}>
              Sites & floors
            </T>
            <LocationsTree compact />
          </ScrollView>
        </View>
        <View style={{ flex: 1 }}>{content}</View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      {header}
      <View style={{ flex: 1 }}>{content}</View>
      {view !== 'floor' ? (
        <SafeAreaView edges={['bottom']} style={[styles.tabs, { backgroundColor: t.surface, borderTopColor: t.border }]}>
          {VIEWS.map((v) => (
            <Pressable key={v.view} accessibilityRole="tab" accessibilityLabel={v.label} accessibilityState={{ selected: view === v.view }} onPress={() => nav({ view: v.view })} style={styles.tab}>
              <Icon name={v.icon} size={22} color={view === v.view ? t.primary : t.textDim} />
              <T size={10.5} style={{ color: view === v.view ? t.primary : t.textDim }}>{v.label}</T>
            </Pressable>
          ))}
        </SafeAreaView>
      ) : (
        <SafeAreaView edges={['bottom']} style={{ backgroundColor: t.surface }} />
      )}
    </View>
  );
}

function NavItem({ label, icon, active, onPress }: { label: string; icon: IconName; active: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active }} onPress={onPress} style={({ pressed }) => [styles.navItem, { backgroundColor: active ? t.surface2 : 'transparent', opacity: pressed ? 0.7 : 1 }]}>
      <Icon name={icon} size={20} color={active ? t.primary : t.textDim} />
      <T bold={active} style={{ color: active ? t.text : t.textDim }}>{label}</T>
    </Pressable>
  );
}

function SaveState({ saving }: { saving: boolean }) {
  const t = useTheme();
  const err = projectStore.lastError;
  return (
    <View accessibilityLabel={err ? err : saving ? 'Saving' : 'All changes saved'} style={{ paddingHorizontal: space(2) }}>
      <Icon name={err ? 'content-save-alert' : saving ? 'content-save-outline' : 'check-circle-outline'} size={18} color={err ? t.danger : saving ? t.textDim : t.success} />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space(1), paddingHorizontal: space(1), paddingVertical: space(1), borderBottomWidth: StyleSheet.hairlineWidth },
  sidebar: { width: 280, borderRightWidth: StyleSheet.hairlineWidth },
  navItem: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(3), paddingVertical: space(2.5), borderRadius: 10, marginVertical: 1 },
  tabs: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, alignItems: 'center', paddingVertical: space(1.5), gap: 2, minHeight: 50, justifyContent: 'center' },
});
