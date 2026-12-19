import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React, { ReactNode, useEffect, useRef, useState } from 'react';
import { Animated, Pressable, RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../state/store';
import { useUI } from '../state/ui';
import { ACCENT, colors, shadow, withAlpha } from '../theme';
import { Avatar, IconButton, IconName, T } from './kit';

// ---------- page scaffold: grid/back (left) · large title · actions/profile (right) ----------
export function Page({ title, subtitle, accent = ACCENT, children, onRefresh, refreshing, headerRight, headerLeft, hideAvatar }: { title?: string; subtitle?: string; accent?: string; children: ReactNode; onRefresh?: () => void; refreshing?: boolean; headerRight?: ReactNode; headerLeft?: ReactNode; hideAvatar?: boolean }) {
  const insets = useSafeAreaInsets();
  const profile = useApp((s) => s.profile);
  const { setDrawer, push } = useUI();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} overScrollMode="always" showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={accent} colors={[accent]} progressViewOffset={insets.top + 10} /> : undefined}
        contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: insets.bottom + 140 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          {headerLeft ?? <IconButton icon="grid-outline" onPress={() => setDrawer(true)} />}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {headerRight}
            <IconButton icon="sparkles-outline" color={ACCENT} onPress={() => push('laddu')} />
            {!hideAvatar && (
              <Pressable onPress={() => push('profile')} style={[{ borderRadius: 24, borderWidth: 2, borderColor: '#fff' }, shadow(0.15, 14, 5)]} accessibilityLabel="Profile">
                <Avatar name={profile?.name ?? '?'} uri={profile?.picture} size={42} accent={accent} />
              </Pressable>
            )}
          </View>
        </View>
        {title ? (
          <View style={{ marginTop: 22, marginBottom: 6, paddingHorizontal: 4 }}>
            <T v="hero">{title}</T>
            {subtitle ? <T v="small" style={{ marginTop: 4, fontSize: 14.5 }}>{subtitle}</T> : null}
          </View>
        ) : null}
        {children}
      </ScrollView>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: colors.bg, zIndex: 20 }} />
    </View>
  );
}

// ---------- full screen overlay with its own header (profile, backup, laddu ...) ----------
export function Overlay({ title, onClose, children, accent = ACCENT, scroll = true, right, footer }: { title: string; onClose: () => void; children: ReactNode; accent?: string; scroll?: boolean; right?: ReactNode; footer?: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const p = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.spring(p, { toValue: 1, useNativeDriver: true, damping: 20, stiffness: 180, mass: 0.9 }).start(); }, [p]);
  const close = () => Animated.timing(p, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => onClose());
  const Body: any = scroll ? ScrollView : View;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, zIndex: 50, opacity: p.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1], extrapolate: 'clamp' }), transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [height * 0.12, 0] }) }] }]}>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 20, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <IconButton icon="chevron-back" onPress={close} />
        <T v="h2" style={{ flex: 1, fontSize: 21 }} numberOfLines={1}>{title}</T>
        {right}
      </View>
      <Body style={{ flex: 1 }} {...(scroll ? { contentContainerStyle: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: footer ? 24 : insets.bottom + 40 }, keyboardShouldPersistTaps: 'handled', showsVerticalScrollIndicator: false } : {})}>
        {children}
      </Body>
      {footer ? <View style={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 12 }}>{footer}</View> : null}
    </Animated.View>
  );
}

// ---------- left slide-in menu ----------
export interface DrawerItem { icon: IconName; label: string; onPress: () => void; color?: string; danger?: boolean }
export function Drawer({ items, open, onClose, footerItems }: { items: DrawerItem[]; open: boolean; onClose: () => void; footerItems?: DrawerItem[] }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const W = Math.min(width * 0.82, 340);
  const profile = useApp((s) => s.profile);
  const p = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) { setMounted(true); Animated.spring(p, { toValue: 1, useNativeDriver: true, damping: 19, stiffness: 190, mass: 0.9 }).start(); }
    else Animated.timing(p, { toValue: 0, duration: 210, useNativeDriver: true }).start(() => setMounted(false));
  }, [open, p]);
  if (!mounted) return null;
  const render = (it: DrawerItem) => (
    <Pressable key={it.label} onPress={it.onPress} android_ripple={{ color: colors.fill }} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, paddingHorizontal: 14, borderRadius: 18 }}>
      <View style={{ width: 38, height: 38, borderRadius: 13, backgroundColor: withAlpha(it.danger ? colors.danger : it.color ?? ACCENT, 0.12), alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={it.icon} size={20} color={it.danger ? colors.danger : it.color ?? ACCENT} />
      </View>
      <T v="h3" c={it.danger ? colors.danger : colors.ink}>{it.label}</T>
    </Pressable>
  );
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 80 }]} pointerEvents="box-none">
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(11,18,32,0.34)', opacity: p }]}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', top: 0, bottom: 0, left: 0, width: W, borderTopRightRadius: 34, borderBottomRightRadius: 34, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.97)', transform: [{ translateX: p.interpolate({ inputRange: [0, 1], outputRange: [-W, 0] }) }] }, shadow(0.25, 40, 0)]}>
        <BlurView intensity={70} tint="light" style={StyleSheet.absoluteFill} />
        <LinearGradient colors={[withAlpha(ACCENT, 0.1), 'rgba(255,255,255,0)']} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 220 }} />
        <View style={{ flex: 1, paddingTop: insets.top + 24, paddingHorizontal: 14, paddingBottom: insets.bottom + 16 }}>
          <View style={{ paddingHorizontal: 14, marginBottom: 20, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Avatar name={profile?.name ?? '?'} uri={profile?.picture} size={52} />
            <View style={{ flex: 1 }}>
              <T v="h2" numberOfLines={1}>{profile?.name}</T>
              <T v="small" numberOfLines={1}>{profile?.email}</T>
            </View>
          </View>
          <ScrollView showsVerticalScrollIndicator={false}>{items.map(render)}</ScrollView>
          <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingTop: 8 }}>{(footerItems ?? []).map(render)}</View>
        </View>
      </Animated.View>
    </View>
  );
}

// ---------- PIN keypad ----------
export function PinPad({ value, onChange, length = 4, shake = 0, onBiometric, disabled, accent = ACCENT }: { value: string; onChange: (v: string) => void; length?: number; shake?: number; onBiometric?: () => void; disabled?: boolean; accent?: string }) {
  const sx = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!shake) return;
    Animated.sequence([-12, 12, -9, 9, -5, 5, 0].map((v) => Animated.timing(sx, { toValue: v, duration: 50, useNativeDriver: true }))).start();
  }, [shake, sx]);
  const press = (d: string) => { if (!disabled && value.length < length) onChange(value + d); };
  const Key = PinKey;
  return (
    <View style={{ alignItems: 'center' }}>
      <Animated.View style={{ flexDirection: 'row', gap: 18, marginBottom: 34, height: 18, transform: [{ translateX: sx }] }}>
        {Array.from({ length }).map((_, i) => (
          <View key={i} style={{ width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: i < value.length ? accent : 'rgba(15,23,42,0.2)', backgroundColor: i < value.length ? accent : 'transparent' }} />
        ))}
      </Animated.View>
      {[['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']].map((row, r) => (
        <View key={r} style={{ flexDirection: 'row', gap: 22, marginBottom: 16 }}>{row.map((d) => <Key key={d} label={d} onPress={() => press(d)} />)}</View>
      ))}
      <View style={{ flexDirection: 'row', gap: 22 }}>
        {onBiometric ? <Key icon="finger-print" onPress={onBiometric} /> : <Key />}
        <Key label="0" onPress={() => press('0')} />
        <Key icon="backspace-outline" onPress={() => onChange(value.slice(0, -1))} />
      </View>
    </View>
  );
}

function PinKey({ label, icon, onPress }: { label?: string; icon?: IconName; onPress?: () => void }) {
  const s = useRef(new Animated.Value(1)).current;
  if (!label && !icon) return <View style={{ width: 78, height: 78 }} />;
  return (
    <Pressable onPress={onPress} onPressIn={() => Animated.spring(s, { toValue: 0.88, useNativeDriver: true, speed: 60 }).start()} onPressOut={() => Animated.spring(s, { toValue: 1, useNativeDriver: true, bounciness: 12 }).start()}>
      <Animated.View style={[{ width: 78, height: 78, borderRadius: 39, alignItems: 'center', justifyContent: 'center', transform: [{ scale: s }] }, label ? { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line } : null, label ? shadow(0.07, 14, 5) : null]}>
        {label ? <T style={{ fontSize: 29, fontWeight: '600' }}>{label}</T> : <Ionicons name={icon!} size={28} color={colors.ink2} />}
      </Animated.View>
    </Pressable>
  );
}
