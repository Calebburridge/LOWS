import { useSyncExternalStore } from 'react';
import { getStorage } from '../platform/storage';

/** Device-local preferences (not synced): theme, surveyor, pairing. */
export interface AppPrefs {
  theme: 'system' | 'light' | 'dark';
  surveyor: string;
  deviceName: string;
  deviceId: string;
  pairing: { host: string; port: number; token: string; hostName: string } | null;
  lastProjectId: string | null;
  autoRunTests: boolean;
  useGps: boolean;
  scanOnPlace: boolean;
  /** AP lists on a floor: name order */
  apSort: 'az' | 'za';
  /** AP list sections the user collapsed ('floor' | 'unplaced' | 'scans') */
  apCollapsed: string[];
}

const DEFAULT: AppPrefs = {
  theme: 'system',
  surveyor: '',
  deviceName: '',
  deviceId: '',
  pairing: null,
  lastProjectId: null,
  autoRunTests: true,
  useGps: true,
  scanOnPlace: true,
  apSort: 'az',
  apCollapsed: [],
};

let prefs: AppPrefs = DEFAULT;
const listeners = new Set<() => void>();

export async function loadPrefs(): Promise<AppPrefs> {
  const raw = await getStorage().getKv('prefs');
  if (raw) {
    try {
      prefs = { ...DEFAULT, ...(JSON.parse(raw) as Partial<AppPrefs>) };
    } catch {
      prefs = DEFAULT;
    }
  }
  listeners.forEach((l) => l());
  return prefs;
}

export function getPrefs(): AppPrefs {
  return prefs;
}

export async function setPrefs(patch: Partial<AppPrefs>): Promise<void> {
  prefs = { ...prefs, ...patch };
  listeners.forEach((l) => l());
  await getStorage().setKv('prefs', JSON.stringify(prefs));
}

export function useAppPrefs<T>(sel: (p: AppPrefs) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => sel(prefs),
    () => sel(prefs),
  );
}
