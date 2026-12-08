import * as Location from 'expo-location';
import { desktop } from '../platform/desktop';

export interface Fix {
  lat: number;
  lon: number;
  accuracyM: number | null;
  altitude: number | null;
  at: number;
}

export type GpsState = { status: 'off' } | { status: 'denied'; message: string } | { status: 'unavailable'; message: string } | { status: 'searching' } | { status: 'ok'; fix: Fix };

/**
 * GPS helper. Never blocks the survey: every failure mode turns into a state
 * the UI shows next to the always-available "tap to place" workflow.
 * (Wi-Fi-only iPads have no GPS: they get coarse Wi-Fi location at best.)
 */
export async function startGps(onState: (s: GpsState) => void): Promise<() => void> {
  if (desktop()) {
    onState({ status: 'unavailable', message: 'GPS is not used on Windows — place points on the map.' });
    return () => undefined;
  }
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') {
      onState({ status: 'denied', message: 'Location permission denied — tap your position on the map instead. You can enable it in Settings › Expo Go › Location.' });
      return () => undefined;
    }
    const enabled = await Location.hasServicesEnabledAsync();
    if (!enabled) {
      onState({ status: 'unavailable', message: 'Location Services are off — tap your position on the map.' });
      return () => undefined;
    }
    onState({ status: 'searching' });
    const sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 }, (p) =>
      onState({ status: 'ok', fix: { lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy, altitude: p.coords.altitude, at: p.timestamp } }),
    );
    return () => sub.remove();
  } catch (e) {
    onState({ status: 'unavailable', message: `Location unavailable: ${(e as Error).message}` });
    return () => undefined;
  }
}

export async function currentFix(): Promise<Fix | null> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== 'granted') return null;
    const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    return { lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy, altitude: p.coords.altitude, at: p.timestamp };
  } catch {
    return null;
  }
}
