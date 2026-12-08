import { Platform } from 'react-native';
import * as Device from 'expo-device';
import { LOWS_VERSION, type DeviceInfo } from '@lows/core';
import { getPrefs } from '../state/prefs';
import { desktop } from './desktop';

export function deviceInfo(adapter?: string): DeviceInfo {
  const p = getPrefs();
  const d = desktop();
  let platform: DeviceInfo['platform'] = 'unknown';
  if (d) platform = 'windows';
  else if (Platform.OS === 'ios') platform = Platform.isPad ? 'ipados' : 'ios';
  else if (Platform.OS === 'android') platform = 'android';
  else if (Platform.OS === 'web') platform = 'web';
  return {
    id: p.deviceId,
    name: p.deviceName || d?.deviceName || Device.deviceName || Device.modelName || 'This device',
    platform,
    model: Device.modelName ?? undefined,
    osVersion: Device.osVersion ?? undefined,
    appVersion: LOWS_VERSION,
    adapter,
  };
}

export function defaultDeviceName(): string {
  return desktop()?.deviceName || Device.deviceName || Device.modelName || 'LOWS device';
}
