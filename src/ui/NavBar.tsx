import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { BlurView } from 'expo-blur';
import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TabKey, colors, shadow } from '../theme';
import { IconName } from './kit';

export const TABS: { key: TabKey; label: string; icon: IconName; iconOn: IconName }[] = [
  { key: 'storage', label: 'Storage', icon: 'cloud-outline', iconOn: 'cloud' },
  { key: 'money', label: 'Money', icon: 'wallet-outline', iconOn: 'wallet' },
  { key: 'home', label: 'Home', icon: 'home-outline', iconOn: 'home' },
  { key: 'tasks', label: 'Tasks', icon: 'notifications-outline', iconOn: 'notifications' },
  { key: 'vault', label: 'Vault', icon: 'key-outline', iconOn: 'key' },
];

const BAR_H = 66;
const PAD = 7;
const ICON = '#25282D';
const MUTED = '#747A82';
const SPRING = { useNativeDriver: true, damping: 15, stiffness: 190, mass: 0.85 } as const;

function TabItem({ tab, active, width, onPress }: { tab: (typeof TABS)[number]; active: boolean; width: number; onPress: () => void }) {
  const selected = useRef(new Animated.Value(active ? 1 : 0)).current;
  const press = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.spring(selected, { toValue: active ? 1 : 0, ...SPRING }).start();
  }, [active, selected]);
  const scale = selected.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] });
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => Animated.spring(press, { toValue: 0.92, useNativeDriver: true, speed: 60 }).start()}
      onPressOut={() => Animated.spring(press, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 8 }).start()}
      style={{ width, height: BAR_H - PAD * 2, alignItems: 'center', justifyContent: 'center' }}
      accessibilityRole="button" accessibilityLabel={tab.label} accessibilityState={{ selected: active }}
    >
      <Animated.View style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', transform: [{ scale: Animated.multiply(scale, press) }], backgroundColor: active ? 'rgba(255,255,255,0.92)' : 'transparent', borderWidth: active ? 1 : 0, borderColor: 'rgba(255,255,255,0.96)', ...(active ? shadow(0.13, 14, 5, '#68717D') : {}) }}>
        <Ionicons name={active ? tab.iconOn : tab.icon} size={24} color={active ? ICON : MUTED} />
      </Animated.View>
    </Pressable>
  );
}

export function NavBar({ active, onChange }: { active: TabKey; onChange: (t: TabKey) => void }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const barW = Math.min(width - 30, 390);
  const slot = (barW - PAD * 2) / TABS.length;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: Math.max(insets.bottom, 10) + 7, alignItems: 'center' }}>
      <View style={[{ width: barW, height: BAR_H, borderRadius: BAR_H / 2, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.68)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.94)' }, shadow(0.16, 24, 9, '#68717D')]}>
        <BlurView intensity={48} tint="light" experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(255,255,255,0.48)' }]} />
        <View style={{ flex: 1, flexDirection: 'row', paddingHorizontal: PAD, alignItems: 'center' }}>
          {TABS.map((tab) => (
            <TabItem key={tab.key} tab={tab} active={tab.key === active} width={slot} onPress={() => { if (tab.key !== active) Haptics.selectionAsync().catch(() => {}); onChange(tab.key); }} />
          ))}
        </View>
      </View>
    </View>
  );
}
