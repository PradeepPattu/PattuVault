import { Platform, StyleSheet } from 'react-native';

export const colors = {
  bg: '#FFFFFF',
  ink: '#0B1220',
  ink2: '#475467',
  muted: '#8E99A8',
  line: 'rgba(15,23,42,0.07)',
  hairline: 'rgba(255,255,255,0.95)',
  glass: 'rgba(255,255,255,0.66)',
  glassStrong: 'rgba(255,255,255,0.86)',
  fill: 'rgba(15,23,42,0.045)',
  danger: '#FF3B30',
  success: '#12B76A',
  warn: '#FF9F0A',
};

export type TabKey = 'storage' | 'money' | 'home' | 'tasks' | 'vault';
export const accents: Record<TabKey, string> = {
  storage: '#0A84FF',
  money: '#12B76A',
  home: '#6D5EF6',
  tasks: '#FF8A00',
  vault: '#F43F75',
};
export const ACCENT = accents.home;

export const radius = { sm: 12, md: 18, lg: 26, xl: 32, pill: 999 };

export const shadow = (opacity = 0.08, blur = 24, y = 10, color = '#1B2559') =>
  Platform.select({
    ios: { shadowColor: color, shadowOpacity: opacity, shadowRadius: blur, shadowOffset: { width: 0, height: y } },
    default: { elevation: Math.round(blur / 3), shadowColor: color },
  }) as object;

export const hair = StyleSheet.hairlineWidth;

export const withAlpha = (hex: string, a: number) => {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
