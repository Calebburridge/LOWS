/**
 * Exposes `window.lowsDesktop` (DesktopBridge) to the shared LOWS UI.
 * Runs sandboxed: only contextBridge + ipcRenderer, no Node APIs leak.
 */
import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge } from '@lows/core';

const meta = ipcRenderer.sendSync('meta') as { version: string; deviceName: string };
const inv = <T>(ch: string, ...args: unknown[]) => ipcRenderer.invoke(ch, ...args) as Promise<T>;

const bridge: DesktopBridge = {
  platform: 'windows',
  version: meta.version,
  deviceName: meta.deviceName,
  storage: {
    listProjects: () => inv('storage:listProjects'),
    loadProject: (id) => inv('storage:loadProject', id),
    putRecords: (r) => inv('storage:putRecords', r),
    deleteProject: (id) => inv('storage:deleteProject', id),
    putBlob: (id, mime, b64) => inv('storage:putBlob', id, mime, b64),
    getBlob: (id) => inv('storage:getBlob', id),
    hasBlob: (id) => inv('storage:hasBlob', id),
    getKv: (k) => inv('storage:getKv', k),
    setKv: (k, v) => inv('storage:setKv', k, v),
  },
  wlan: {
    status: () => inv('wlan:status'),
    scan: (opts) => inv('wlan:scan', opts),
    openLocationSettings: () => inv('wlan:openLocationSettings'),
  },
  files: {
    save: (name, data, filters) => inv('files:save', name, data, filters),
    open: (filters) => inv('files:open', filters),
    printToPdf: (html, name) => inv('files:printToPdf', html, name),
    rasterizePdf: (b64) => inv('files:rasterizePdf', b64),
    reveal: (p) => inv('files:reveal', p),
  },
  server: {
    info: () => inv('server:info'),
    regenerateCode: () => inv('server:regenerateCode'),
    onRemoteChange: (cb) => {
      const h = (_e: unknown, pid: string) => cb(pid);
      ipcRenderer.on('server:remoteChange', h);
      return () => ipcRenderer.removeListener('server:remoteChange', h);
    },
  },
};

contextBridge.exposeInMainWorld('lowsDesktop', bridge);
