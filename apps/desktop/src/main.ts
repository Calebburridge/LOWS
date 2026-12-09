/**
 * LOWS for Windows — Electron main process.
 *
 * Hosts the shared LOWS UI (Expo web export, served from app://lows/) and
 * gives it a native bridge (see preload.ts / DesktopBridge in @lows/core):
 * crash-safe file storage, real Wi-Fi scans (wlanapi.dll), file dialogs,
 * PDF printing / rasterizing, and the LAN service for iPhone/iPad pairing.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell } from 'electron';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, release, tmpdir } from 'node:os';
import { basename, extname, join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { LOWS_VERSION, type AnyRecord, type DeviceInfo, type RfScanResult } from '@lows/core';
import { FileStore } from './storage';
import { scanWifi, type RawScan } from './wlan';
import { LanServer } from './server';

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

// Separate data folder for testing (e.g. LOWS_USER_DATA=%TEMP%\lows-test). Set before
// taking the single-instance lock, which is per data folder, so a test copy can
// run next to the normal app.
if (process.env.LOWS_USER_DATA) app.setPath('userData', process.env.LOWS_USER_DATA);
if (!app.requestSingleInstanceLock()) app.quit();

const appRoot = app.getAppPath();
const webDir = join(appRoot, 'web');
const pdfjsDir = join(appRoot, 'pdfjs');
const store = new FileStore(join(app.getPath('userData'), 'data'));
const deviceName = hostname();
let win: BrowserWindow | null = null;

function hostId(): string {
  try {
    const prefs = JSON.parse(store.getKv('prefs') ?? '{}') as { deviceId?: string };
    if (prefs.deviceId) return prefs.deviceId;
  } catch {
    /* fall through */
  }
  let id = store.getKv('hostId');
  if (!id) {
    id = randomUUID();
    store.setKv('hostId', id);
  }
  return id;
}

// ---------------------------------------------------------------- Wi-Fi scanning (serialized)
let scanning: Promise<RawScan> | null = null;
let lastStatus: RawScan['status'] | null = null;
async function scanOnce(fresh: boolean): Promise<RfScanResult> {
  const t0 = Date.now();
  if (!scanning) scanning = scanWifi(fresh).finally(() => (scanning = null));
  const r = await scanning;
  lastStatus = r.status;
  const device: DeviceInfo = { id: hostId(), name: deviceName, platform: 'windows', osVersion: `Windows ${release()}`, appVersion: LOWS_VERSION, adapter: r.adapter };
  return { status: r.status, device, takenAt: Date.now(), durationMs: Date.now() - t0, connection: r.connection, scan: r.scan, warnings: r.warnings, cached: r.cached };
}

// ---------------------------------------------------------------- LAN server
const lanServer = new LanServer({
  store,
  deviceName,
  hostId,
  scan: scanOnce,
  rfAvailable: () => lastStatus?.status === 'ok',
  onRemoteChange: (projectId) => win?.webContents.send('server:remoteChange', projectId),
});

// ---------------------------------------------------------------- app:// protocol
function serveFrom(root: string, rel: string) {
  const file = normalize(join(root, rel));
  if (!file.startsWith(normalize(root + sep)) && file !== normalize(root)) return new Response('Forbidden', { status: 403 });
  return net.fetch(pathToFileURL(file).toString());
}

function registerProtocol() {
  protocol.handle('app', (req) => {
    const url = new URL(req.url);
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (rel.startsWith('pdfjs/')) return serveFrom(pdfjsDir, rel.slice(6));
    if (!rel || !existsSync(join(webDir, rel))) rel = 'index.html'; // SPA fallback
    return serveFrom(webDir, rel);
  });
}

function hardenSession() {
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    if (!details.url.startsWith('app://')) return cb({ responseHeaders: details.responseHeaders });
    cb({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self' app:; script-src 'self' app: 'wasm-unsafe-eval'; style-src 'self' app: 'unsafe-inline'; img-src 'self' app: data: blob:; font-src 'self' app: data:; connect-src 'self' app: data: blob: http: https:; worker-src 'self' app: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        ],
      },
    });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    title: 'LOWS',
    backgroundColor: '#0B1530',
    icon: join(appRoot, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://')) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    }
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => console.error('[lows] load failed', code, desc, url));
  // Data is saved on every change, so recovering from a renderer crash is just a reload.
  const crashes: number[] = [];
  win.webContents.on('render-process-gone', (_e, d) => {
    console.error('[lows] renderer gone', d.reason);
    if (d.reason === 'clean-exit') return;
    const now = Date.now();
    crashes.push(now);
    if (crashes.filter((t) => now - t < 60_000).length <= 3) win?.webContents.reload();
  });
  win.webContents.on('unresponsive', () => console.error('[lows] renderer unresponsive'));
  void win.loadURL('app://lows/');
  win.on('closed', () => (win = null));
}

// ---------------------------------------------------------------- IPC
type Filters = { name: string; extensions: string[] }[] | undefined;
const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf', '.json': 'application/json', '.lows': 'application/json', '.csv': 'text/csv' };

function registerIpc() {
  ipcMain.on('meta', (e) => {
    e.returnValue = { version: LOWS_VERSION, deviceName };
  });
  ipcMain.handle('storage:listProjects', () => store.listProjects());
  ipcMain.handle('storage:loadProject', (_e, id: string) => store.loadProject(id));
  ipcMain.handle('storage:putRecords', (_e, recs: AnyRecord[]) => store.putRecords(recs));
  ipcMain.handle('storage:deleteProject', (_e, id: string) => store.deleteProject(id));
  ipcMain.handle('storage:putBlob', (_e, id: string, mime: string, b64: string) => store.putBlob(id, mime, b64));
  ipcMain.handle('storage:getBlob', (_e, id: string) => store.getBlob(id));
  ipcMain.handle('storage:hasBlob', (_e, id: string) => store.hasBlob(id));
  ipcMain.handle('storage:getKv', (_e, k: string) => store.getKv(k));
  ipcMain.handle('storage:setKv', (_e, k: string, v: string) => store.setKv(k, v));

  ipcMain.handle('wlan:status', async () => (await scanOnce(false)).status);
  ipcMain.handle('wlan:scan', (_e, opts?: { fresh?: boolean }) => scanOnce(opts?.fresh !== false));
  ipcMain.handle('wlan:openLocationSettings', () => shell.openExternal('ms-settings:privacy-location'));

  ipcMain.handle('files:save', async (_e, name: string, data: { text?: string; base64?: string }, filters: Filters) => {
    if (!win) return null;
    const r = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('documents'), basename(name)), filters: [...(filters ?? []), { name: 'All files', extensions: ['*'] }] });
    if (r.canceled || !r.filePath) return null;
    writeFileSync(r.filePath, data.base64 != null ? Buffer.from(data.base64, 'base64') : Buffer.from(data.text ?? '', 'utf8'));
    return r.filePath;
  });
  ipcMain.handle('files:open', async (_e, filters: Filters) => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
    const p = r.filePaths[0];
    if (r.canceled || !p) return null;
    return { name: basename(p), base64: readFileSync(p).toString('base64'), mime: MIME[extname(p).toLowerCase()] ?? 'application/octet-stream' };
  });
  ipcMain.handle('files:printToPdf', async (_e, html: string, name: string) => {
    if (!win) return null;
    const dir = mkdtempSync(join(tmpdir(), 'lows-report-'));
    const file = join(dir, 'report.html');
    writeFileSync(file, html, 'utf8');
    const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
    try {
      await pw.loadFile(file);
      const pdf = await pw.webContents.printToPDF({ printBackground: true, pageSize: 'Letter', preferCSSPageSize: true });
      const r = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('documents'), basename(name)), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
      if (r.canceled || !r.filePath) return null;
      writeFileSync(r.filePath, pdf);
      void shell.openPath(r.filePath);
      return r.filePath;
    } finally {
      pw.destroy();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  ipcMain.handle('files:rasterizePdf', async (_e, base64: string) => {
    const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, offscreen: false } });
    try {
      pw.webContents.on('did-fail-load', (_ev, code, desc, url) => console.error('[pdf] load failed', code, desc, url));
      await pw.loadURL('app://lows/pdfjs/raster.html');
      // the module script may still be evaluating when the load event fires
      await pw.webContents.executeJavaScript('new Promise((ok, no) => { const t0 = Date.now(); const t = () => (window.renderFirstPage ? ok(true) : Date.now() - t0 > 10000 ? no(new Error("PDF engine failed to load")) : setTimeout(t, 50)); t(); })', true);
      const r = (await pw.webContents.executeJavaScript(`window.renderFirstPage(${JSON.stringify(base64)})`, true)) as { base64: string; width: number; height: number } | { error: string };
      if ('error' in r) throw new Error(r.error);
      return r;
    } finally {
      pw.destroy();
    }
  });
  ipcMain.handle('files:reveal', (_e, p: string) => shell.showItemInFolder(p));

  ipcMain.handle('server:info', () => ({
    running: lanServer.running,
    port: lanServer.port,
    addresses: lanServer.addresses(),
    pairingCode: lanServer.pairingCode,
    pairedDevices: lanServer.paired().map((p) => ({ id: p.id, name: p.name, lastSeen: p.lastSeen })),
    error: lanServer.error,
  }));
  ipcMain.handle('server:regenerateCode', () => lanServer.regenerateCode());
}

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  hardenSession();
  registerProtocol();
  registerIpc();
  createWindow();
  await lanServer.start();
  // warm up: learn whether RF scanning works (also surfaces the 24H2 location prompt state)
  void scanOnce(false).catch(() => undefined);
});

app.on('window-all-closed', () => {
  lanServer.stop();
  app.quit();
});
