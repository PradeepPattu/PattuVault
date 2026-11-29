import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TabKey, shadow } from '../theme';
import { IconName } from './kit';

export const TABS: { key: TabKey; label: string; icon: IconName; iconOn: IconName }[] = [
  { key: 'storage', label: 'Storage', icon: 'cloud-outline', iconOn: 'cloud' },
  { key: 'money', label: 'Money', icon: 'wallet-outline', iconOn: 'wallet' },
  { key: 'home', label: 'Home', icon: 'home-outline', iconOn: 'home' },
  { key: 'tasks', label: 'Tasks', icon: 'notifications-outline', iconOn: 'notifications' },
  { key: 'vault', label: 'Vault', icon: 'key-outline', iconOn: 'key' },
];

const BAR_H = 66;
const PAD = 6;
const ICON_ACTIVE = '#1C1C1E';
const ICON_IDLE = 'rgba(28,28,30,0.52)';
const SPRING = { useNativeDriver: true, damping: 17, stiffness: 210, mass: 0.85 } as const;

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
      onPressIn={() => Animated.spring(press, { toValue: 0.9, useNativeDriver: true, speed: 60 }).start()}
      onPressOut={() => Animated.spring(press, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 8 }).start()}
      style={{ width, height: BAR_H - PAD * 2, alignItems: 'center', justifyContent: 'center' }}
      accessibilityRole="button"
      accessibilityLabel={tab.label}
      accessibilityState={{ selected: active }}
    >
      <Animated.View style={{ alignItems: 'center', justifyContent: 'center', transform: [{ scale: Animated.multiply(scale, press) }] }}>
        <Ionicons name={active ? tab.iconOn : tab.icon} size={23} color={active ? ICON_ACTIVE : ICON_IDLE} />
      </Animated.View>
    </Pressable>
  );
}

export function NavBar({ active, onChange }: { active: TabKey; onChange: (t: TabKey) => void }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const barW = Math.min(width - 36, 368);
  const slot = (barW - PAD * 2) / TABS.length;
  const pillW = slot - 4;
  const pillH = BAR_H - PAD * 2;
  const activeIndex = Math.max(0, TABS.findIndex((t) => t.key === active));
  const indicatorX = useRef(new Animated.Value(activeIndex * slot)).current;

  useEffect(() => {
    Animated.spring(indicatorX, { toValue: activeIndex * slot, ...SPRING }).start();
  }, [activeIndex, slot, indicatorX]);

  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: Math.max(insets.bottom, 10) + 8, alignItems: 'center', zIndex: 45, elevation: 24 }}>
      <View style={[{ width: barW, height: BAR_H, borderRadius: BAR_H / 2 }, shadow(0.14, 24, 8, '#0F172A')]}>
        <View
          style={{
            flex: 1,
            borderRadius: BAR_H / 2,
            overflow: 'hidden',
            backgroundColor: 'transparent',
            borderWidth: 1,
            borderColor: 'rgba(15,23,42,0.10)',
          }}
        >
          <BlurView
            intensity={Platform.OS === 'ios' ? 58 : 20}
            blurReductionFactor={Platform.OS === 'ios' ? 1.5 : 4}
            tint={Platform.OS === 'ios' ? 'systemUltraThinMaterialLight' : 'default'}
            experimentalBlurMethod="dimezisBlurView"
            renderToHardwareTextureAndroid
            style={StyleSheet.absoluteFill}
          />
          <LinearGradient
            colors={['rgba(255,255,255,0.42)', 'rgba(255,255,255,0.04)', 'rgba(255,255,255,0.18)']}
            locations={[0, 0.48, 1]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                borderRadius: BAR_H / 2,
                borderWidth: 1.2,
                borderColor: 'rgba(255,255,255,0.78)',
              },
            ]}
          />
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: PAD,
              left: PAD + 2,
              width: pillW,
              height: pillH,
              borderRadius: pillH / 2,
              overflow: 'hidden',
              transform: [{ translateX: indicatorX }],
              backgroundColor: 'rgba(255,255,255,0.52)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.94)',
            }}
          >
            <LinearGradient
              colors={['rgba(255,255,255,0.78)', 'rgba(255,255,255,0.20)']}
              start={{ x: 0.5, y: 0 }}
              end={{ x: 0.5, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
          <View style={{ flex: 1, flexDirection: 'row', paddingHorizontal: PAD, alignItems: 'center' }}>
            {TABS.map((tab) => (
              <TabItem
                key={tab.key}
                tab={tab}
                active={tab.key === active}
                width={slot}
                onPress={() => {
                  if (tab.key !== active) Haptics.selectionAsync().catch(() => {});
                  onChange(tab.key);
                }}
              />
            ))}
          </View>
        </View>
      </View>
    </View>
  );
}
