import { useColorScheme } from 'react-native';
import { BRAND } from '@lows/core';
import { useAppPrefs } from '../state/prefs';

export interface Theme {
  dark: boolean;
  bg: string;
  surface: string;
  surface2: string;
  border: string;
  text: string;
  textDim: string;
  textFaint: string;
  primary: string;
  primaryText: string;
  accent: string;
  danger: string;
  warning: string;
  success: string;
  info: string;
  mapBg: string;
  overlay: string;
}

const light: Theme = {
  dark: false,
  bg: '#F4F6FA',
  surface: '#FFFFFF',
  surface2: '#EEF1F6',
  border: '#D9DEE8',
  text: '#0B1530',
  textDim: '#475069',
  textFaint: '#5E6880',
  primary: '#0A7EA0',
  primaryText: '#FFFFFF',
  accent: BRAND.cyan,
  danger: '#C62828',
  warning: '#A15C00',
  success: '#1B7F3B',
  info: '#0A6A8A',
  mapBg: '#E3E7EF',
  overlay: 'rgba(11,21,48,0.45)',
};

const dark: Theme = {
  dark: true,
  bg: '#070D1F',
  surface: '#0F1A35',
  surface2: '#16244A',
  border: '#24345E',
  text: '#EAF0FF',
  textDim: '#AEB9D6',
  textFaint: '#8C98B8',
  primary: '#2CC7E4',
  primaryText: '#04111F',
  accent: BRAND.green,
  danger: '#FF6B6B',
  warning: '#F5B94A',
  success: '#7BE38A',
  info: '#6CCFF0',
  mapBg: '#0A1328',
  overlay: 'rgba(0,0,0,0.6)',
};

export function useTheme(): Theme {
  const sys = useColorScheme();
  const pref = useAppPrefs((p) => p.theme);
  const isDark = pref === 'system' ? sys === 'dark' : pref === 'dark';
  return isDark ? dark : light;
}

export const SEVERITY_COLOR = { critical: '#D32F2F', warning: '#E08A00', info: '#0A7EA0' } as const;

export const space = (n: number) => n * 4;
export const radius = { sm: 6, md: 10, lg: 14, xl: 20 };
