import { Ionicons } from '@expo/vector-icons';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import React, { ReactNode, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Image, Pressable, StyleProp, StyleSheet, Text, TextInput, TextInputProps, TextStyle, View, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { dateStr, initials, timeStr } from '../lib/format';
import { ACCENT, colors, hair, radius, shadow, withAlpha } from '../theme';
import { useUI } from '../state/ui';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

// ---------- typography ----------
const VARIANTS = {
  hero: { fontSize: 34, fontWeight: '800', letterSpacing: -1, color: colors.ink },
  title: { fontSize: 28, fontWeight: '800', letterSpacing: -0.8, color: colors.ink },
  h2: { fontSize: 19, fontWeight: '700', letterSpacing: -0.3, color: colors.ink },
  h3: { fontSize: 15.5, fontWeight: '700', letterSpacing: -0.15, color: colors.ink },
  body: { fontSize: 15, fontWeight: '500', color: colors.ink },
  small: { fontSize: 13, fontWeight: '500', color: colors.ink2 },
  cap: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.6, color: colors.muted },
} as const;
export function T({ v = 'body', c, style, children, ...rest }: { v?: keyof typeof VARIANTS; c?: string; style?: StyleProp<TextStyle>; children?: ReactNode; numberOfLines?: number; selectable?: boolean; adjustsFontSizeToFit?: boolean }) {
  return <Text {...rest} style={[VARIANTS[v] as TextStyle, c ? { color: c } : null, style]}>{children}</Text>;
}

// ---------- glass surfaces ----------
export function Card({ children, style, tint, onPress, pad = 18, r = radius.lg }: { children?: ReactNode; style?: StyleProp<ViewStyle>; tint?: string; onPress?: () => void; pad?: number; r?: number }) {
  const scale = useRef(new Animated.Value(1)).current;
  const body = (
    <View style={[styles.cardOuter, { borderRadius: r }, shadow(0.07, 22, 8)]}>
      <View style={{ borderRadius: r, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, backgroundColor: '#fff' }}>
        <LinearGradient colors={[tint ? withAlpha(tint, 0.13) : 'rgba(109,94,246,0.04)', 'rgba(255,255,255,0.0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
        <LinearGradient colors={['rgba(255,255,255,0.95)', 'rgba(255,255,255,0)']} style={styles.specular} />
        <View style={{ padding: pad }}>{children}</View>
      </View>
    </View>
  );
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <Pressable style={style} onPress={onPress} onPressIn={() => Animated.spring(scale, { toValue: 0.975, useNativeDriver: true, speed: 40 }).start()} onPressOut={() => Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 10 }).start()}>
      <Animated.View style={{ transform: [{ scale }] }}>{body}</Animated.View>
    </Pressable>
  );
}

// ---------- buttons ----------
export function Button({ title, onPress, variant = 'primary', accent = ACCENT, icon, loading, disabled, small, style }: { title: string; onPress: () => void; variant?: 'primary' | 'soft' | 'ghost' | 'danger'; accent?: string; icon?: IconName; loading?: boolean; disabled?: boolean; small?: boolean; style?: StyleProp<ViewStyle> }) {
  const scale = useRef(new Animated.Value(1)).current;
  const bg = variant === 'primary' ? accent : variant === 'danger' ? withAlpha(colors.danger, 0.1) : variant === 'soft' ? withAlpha(accent, 0.12) : 'transparent';
  const fg = variant === 'primary' ? '#fff' : variant === 'danger' ? colors.danger : accent;
  return (
    <Pressable disabled={disabled || loading} onPress={() => { Haptics.selectionAsync().catch(() => {}); onPress(); }}
      onPressIn={() => Animated.spring(scale, { toValue: 0.96, useNativeDriver: true, speed: 50 }).start()}
      onPressOut={() => Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 12 }).start()}>
      <Animated.View style={[{ transform: [{ scale }], opacity: disabled ? 0.45 : 1, backgroundColor: bg, borderRadius: radius.pill, height: small ? 40 : 54, paddingHorizontal: small ? 18 : 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }, variant === 'primary' && shadow(0.25, 16, 6, accent), style]}>
        {loading ? <ActivityIndicator color={fg} /> : icon ? <Ionicons name={icon} size={small ? 17 : 20} color={fg} /> : null}
        {!loading && <Text style={{ color: fg, fontSize: small ? 14 : 16, fontWeight: '700', letterSpacing: -0.2 }}>{title}</Text>}
      </Animated.View>
    </Pressable>
  );
}

export function IconButton({ icon, onPress, color = colors.ink, size = 22, glass = true, style, badge }: { icon: IconName; onPress: () => void; color?: string; size?: number; glass?: boolean; style?: StyleProp<ViewStyle>; badge?: boolean }) {
  const scale = useRef(new Animated.Value(1)).current;
  return (
    <Pressable onPress={onPress} hitSlop={8} onPressIn={() => Animated.spring(scale, { toValue: 0.88, useNativeDriver: true, speed: 50 }).start()} onPressOut={() => Animated.spring(scale, { toValue: 1, useNativeDriver: true, bounciness: 14 }).start()}>
      <Animated.View style={[{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', transform: [{ scale }] }, glass && { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line }, glass && shadow(0.07, 14, 5), style]}>
        <Ionicons name={icon} size={size} color={color} />
        {badge ? <View style={{ position: 'absolute', top: 9, right: 10, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.danger, borderWidth: 1.5, borderColor: '#fff' }} /> : null}
      </Animated.View>
    </Pressable>
  );
}

// ---------- inputs ----------
export function Field({ label, value, onChangeText, secure, right, error, style, multiline, accent = ACCENT, ...rest }: TextInputProps & { label?: string; secure?: boolean; right?: ReactNode; error?: string; accent?: string }) {
  const [focus, setFocus] = useState(false);
  const [hidden, setHidden] = useState(!!secure);
  return (
    <View style={[{ marginBottom: 14 }, style as ViewStyle]}>
      {label ? <T v="cap" style={{ marginBottom: 7, marginLeft: 4 }}>{label.toUpperCase()}</T> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 18, backgroundColor: focus ? '#fff' : colors.fill, borderWidth: 1.5, borderColor: error ? colors.danger : focus ? accent : 'transparent', paddingHorizontal: 16, minHeight: 54 }}>
        <TextInput {...rest} value={value} onChangeText={onChangeText} multiline={multiline} secureTextEntry={hidden} placeholderTextColor={colors.muted}
          onFocus={(e) => { setFocus(true); rest.onFocus?.(e); }} onBlur={(e) => { setFocus(false); rest.onBlur?.(e); }}
          style={{ flex: 1, fontSize: 16, fontWeight: '500', color: colors.ink, paddingVertical: multiline ? 14 : 12, minHeight: multiline ? 90 : undefined, textAlignVertical: multiline ? 'top' : 'center' }} />
        {secure ? <Pressable hitSlop={10} onPress={() => setHidden(!hidden)}><Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={21} color={colors.muted} /></Pressable> : right}
      </View>
      {error ? <T v="small" c={colors.danger} style={{ marginTop: 5, marginLeft: 4 }}>{error}</T> : null}
    </View>
  );
}

export function DateTimeField({ label, value, onChange, mode = 'datetime', accent = ACCENT, clearable, onClear, placeholder = 'Select' }: { label: string; value?: Date; onChange: (d: Date) => void; mode?: 'date' | 'datetime'; accent?: string; clearable?: boolean; onClear?: () => void; placeholder?: string }) {
  const pick = () => {
    const base = value ?? new Date();
    DateTimePickerAndroid.open({ value: base, mode: 'date', onChange: (e, d) => {
      if (e.type !== 'set' || !d) return;
      if (mode === 'date') return onChange(d);
      DateTimePickerAndroid.open({ value: d, mode: 'time', is24Hour: false, onChange: (e2, t) => { if (e2.type === 'set' && t) onChange(t); } });
    } });
  };
  return (
    <View style={{ marginBottom: 14 }}>
      <T v="cap" style={{ marginBottom: 7, marginLeft: 4 }}>{label.toUpperCase()}</T>
      <Pressable onPress={pick} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 18, backgroundColor: colors.fill, paddingHorizontal: 16, height: 54 }}>
        <Ionicons name={mode === 'date' ? 'calendar-outline' : 'time-outline'} size={20} color={accent} />
        <T style={{ flex: 1, color: value ? colors.ink : colors.muted }}>{value ? (mode === 'date' ? dateStr(value) : `${dateStr(value)} · ${timeStr(value)}`) : placeholder}</T>
        {clearable && value ? <Pressable hitSlop={10} onPress={onClear}><Ionicons name="close-circle" size={20} color={colors.muted} /></Pressable> : null}
      </Pressable>
    </View>
  );
}

// ---------- small pieces ----------
export function Chips<K extends string>({ options, value, onChange, accent = ACCENT }: { options: { key: K; label: string; icon?: IconName }[]; value: K; onChange: (k: K) => void; accent?: string }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable key={o.key} onPress={() => onChange(o.key)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 38, borderRadius: 19, backgroundColor: on ? accent : colors.fill }}>
            {o.icon ? <Ionicons name={o.icon} size={15} color={on ? '#fff' : colors.ink2} /> : null}
            <Text style={{ fontSize: 13.5, fontWeight: '700', color: on ? '#fff' : colors.ink2 }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Segmented<K extends string>({ options, value, onChange, accent = ACCENT }: { options: { key: K; label: string }[]; value: K; onChange: (k: K) => void; accent?: string }) {
  return (
    <View style={{ flexDirection: 'row', backgroundColor: colors.fill, borderRadius: 16, padding: 4 }}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable key={o.key} onPress={() => onChange(o.key)} style={[{ flex: 1, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }, on && { backgroundColor: '#fff' }, on && shadow(0.1, 8, 2)]}>
            <Text style={{ fontSize: 13.5, fontWeight: '700', color: on ? accent : colors.ink2 }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Avatar({ name, uri, size = 44, accent = ACCENT }: { name: string; uri?: string; size?: number; accent?: string }) {
  const [bad, setBad] = useState(false);
  if (uri && !bad) return <Image source={{ uri }} onError={() => setBad(true)} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.fill }} />;
  return (
    <LinearGradient colors={[accent, withAlpha(accent, 0.6)]} style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.38 }}>{initials(name)}</Text>
    </LinearGradient>
  );
}

export function IconBadge({ icon, color, size = 44 }: { icon: IconName; color: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.34, backgroundColor: withAlpha(color, 0.12), alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={size * 0.5} color={color} />
    </View>
  );
}

export function EmptyState({ icon, title, text, action, accent = ACCENT }: { icon: IconName; title: string; text: string; action?: { label: string; onPress: () => void }; accent?: string }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 36, paddingHorizontal: 24, gap: 10 }}>
      <IconBadge icon={icon} color={accent} size={68} />
      <T v="h2" style={{ marginTop: 6, textAlign: 'center' }}>{title}</T>
      <T v="small" style={{ textAlign: 'center', lineHeight: 19 }}>{text}</T>
      {action ? <View style={{ marginTop: 10 }}><Button title={action.label} onPress={action.onPress} accent={accent} small /></View> : null}
    </View>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 22, marginBottom: 12, paddingHorizontal: 4 }}>
      <T v="h2">{children}</T>
      {right}
    </View>
  );
}

export function Row({ icon, color = ACCENT, title, sub, right, onPress, danger, last }: { icon?: IconName; color?: string; title: string; sub?: string; right?: ReactNode; onPress?: () => void; danger?: boolean; last?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} android_ripple={{ color: colors.fill }} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13, borderBottomWidth: last ? 0 : hair, borderColor: colors.line }}>
      {icon ? <IconBadge icon={icon} color={danger ? colors.danger : color} size={40} /> : null}
      <View style={{ flex: 1 }}>
        <T v="h3" c={danger ? colors.danger : colors.ink} numberOfLines={1}>{title}</T>
        {sub ? <T v="small" numberOfLines={2} style={{ marginTop: 2 }}>{sub}</T> : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null)}
    </Pressable>
  );
}

export function Bar({ value, color = ACCENT, height = 8 }: { value: number; color?: string; height?: number }) {
  const w = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.timing(w, { toValue: Math.max(0, Math.min(1, value)), duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(); }, [value, w]);
  return (
    <View style={{ height, borderRadius: height, backgroundColor: colors.fill, overflow: 'hidden' }}>
      <Animated.View style={{ height, borderRadius: height, backgroundColor: color, width: w.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }} />
    </View>
  );
}

export function Ring({ size = 150, stroke = 14, segments, children }: { size?: number; stroke?: number; segments: { value: number; color: string }[]; children?: ReactNode }) {
  const [t, setT] = useState(0);
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const id = anim.addListener(({ value }) => setT(value));
    Animated.timing(anim, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    return () => anim.removeListener(id);
  }, [anim]);
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.fill} strokeWidth={stroke} fill="none" />
        {segments.filter((s) => s.value > 0).map((s, i) => {
          const len = Math.max(0, s.value * c * t - 3);
          const el = <Circle key={i} cx={size / 2} cy={size / 2} r={r} stroke={s.color} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={`${len} ${c}`} strokeDashoffset={-offset * c * t} rotation={-90} origin={`${size / 2}, ${size / 2}`} />;
          offset += s.value;
          return el;
        })}
      </Svg>
      {children}
    </View>
  );
}

export function Toasts() {
  const toast = useUI((s) => s.toast);
  const insets = useSafeAreaInsets();
  const y = useRef(new Animated.Value(-400)).current;
  const [shown, setShown] = useState(toast);
  useEffect(() => {
    if (toast) { setShown(toast); y.setValue(-400); Animated.spring(y, { toValue: 0, useNativeDriver: true, damping: 15, stiffness: 170 }).start(); }
    else Animated.timing(y, { toValue: -400, duration: 180, useNativeDriver: true }).start(({ finished }) => { if (finished) setShown(null); });
  }, [toast, y]);
  if (!shown) return null;
  const color = shown.kind === 'error' ? colors.danger : shown.kind === 'ok' ? colors.success : ACCENT;
  return (
    <Animated.View style={{ position: 'absolute', top: insets.top + 10, left: 16, right: 16, zIndex: 999, elevation: 30, transform: [{ translateY: y }] }}>
      <Pressable onPress={() => useUI.getState().dismissToast()} style={[{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: '#fff', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 14, borderWidth: 1, borderColor: colors.line }, shadow(0.2, 24, 10)]}>
        <Ionicons name={shown.kind === 'error' ? 'alert-circle' : shown.kind === 'ok' ? 'checkmark-circle' : 'information-circle'} size={22} color={color} style={{ marginTop: 1 }} />
        <T v="h3" style={{ flex: 1, lineHeight: 20 }}>{shown.msg}</T>
        <Pressable accessibilityRole="button" accessibilityLabel="Close notification" hitSlop={10} onPress={() => useUI.getState().dismissToast()} style={{ padding: 2, marginTop: -2 }}>
          <Ionicons name="close" size={19} color={colors.muted} />
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}

/** Full-screen "please wait" used while heavy crypto runs (the native spinner keeps turning). */
export function BusyOverlay() {
  const busy = useUI((s) => s.busy);
  if (!busy) return null;
  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 1000, backgroundColor: 'rgba(255,255,255,0.94)', alignItems: 'center', justifyContent: 'center', padding: 32 }}>
      <ActivityIndicator size="large" color={ACCENT} />
      <T v="h3" style={{ marginTop: 18, textAlign: 'center' }}>{busy}</T>
    </View>
  );
}

const styles = StyleSheet.create({
  cardOuter: { backgroundColor: '#fff' },
  specular: { position: 'absolute', top: 0, left: 0, right: 0, height: 40 },
});
