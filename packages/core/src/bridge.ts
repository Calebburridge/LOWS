import type { AnyRecord, Id } from './model';
import type { ProjectSummary, RfScanResult, WlanStatusInfo } from './protocol';

/**
 * API exposed by the LOWS Windows app (Electron preload) to the shared UI as
 * `window.lowsDesktop`. Absent on iOS/iPadOS and plain browsers.
 */
export interface DesktopBridge {
  platform: 'windows';
  version: string;
  deviceName: string;
  storage: {
    listProjects(): Promise<ProjectSummary[]>;
    loadProject(projectId: Id): Promise<AnyRecord[]>;
    putRecords(records: AnyRecord[]): Promise<void>;
    deleteProject(projectId: Id): Promise<void>;
    putBlob(id: Id, mime: string, base64: string): Promise<void>;
    getBlob(id: Id): Promise<{ mime: string; base64: string } | null>;
    hasBlob(id: Id): Promise<boolean>;
    getKv(key: string): Promise<string | null>;
    setKv(key: string, value: string): Promise<void>;
  };
  wlan: {
    status(): Promise<WlanStatusInfo>;
    /** Trigger a fresh scan (≈2–4 s) and return the BSS list + current connection. */
    scan(opts?: { fresh?: boolean }): Promise<RfScanResult>;
    openLocationSettings(): Promise<void>;
  };
  files: {
    /** Show a save dialog and write the file. Returns the path or null if cancelled. */
    save(name: string, data: { text?: string; base64?: string }, filters?: { name: string; extensions: string[] }[]): Promise<string | null>;
    /** Show an open dialog; returns file contents (base64) */
    open(filters?: { name: string; extensions: string[] }[]): Promise<{ name: string; base64: string; mime: string } | null>;
    printToPdf(html: string, name: string): Promise<string | null>;
    rasterizePdf(base64: string): Promise<{ base64: string; width: number; height: number } | null>;
    reveal(path: string): Promise<void>;
  };
  server: {
    info(): Promise<{ running: boolean; port: number; addresses: string[]; pairingCode: string; pairedDevices: { id: string; name: string; lastSeen: number }[] }>;
    regenerateCode(): Promise<string>;
    /** Called when a paired phone changed records so the UI can reload */
    onRemoteChange(cb: (projectId: Id) => void): () => void;
  };
}
