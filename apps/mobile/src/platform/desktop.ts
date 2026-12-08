import { Platform } from 'react-native';
import type { DesktopBridge } from '@lows/core';

/** The LOWS Windows host bridge, if running inside the desktop app. */
export function desktop(): DesktopBridge | undefined {
  if (Platform.OS !== 'web') return undefined;
  return (globalThis as { lowsDesktop?: DesktopBridge }).lowsDesktop;
}

export const isDesktop = () => desktop() != null;
