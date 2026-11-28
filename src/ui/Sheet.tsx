import { BlurView } from 'expo-blur';
import React, { ReactNode, useEffect, useRef, useState } from 'react';
import { Animated, Dimensions, KeyboardAvoidingView, Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, shadow } from '../theme';
import { IconButton, T, Toasts, BusyOverlay } from './kit';

export function Sheet({ visible, onClose, title, children, footer }: { visible: boolean; onClose: () => void; title?: string; children: ReactNode; footer?: ReactNode }) {
  const [mounted, setMounted] = useState(visible);
  const y = useRef(new Animated.Value(Dimensions.get('window').height)).current;
  const fade = useRef(new Animated.Value(0)).current;
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (visible) {
      setMounted(true);
      Animated.parallel([
        Animated.spring(y, { toValue: 0, useNativeDriver: true, damping: 20, stiffness: 190, mass: 0.9 }),
        Animated.timing(fade, { toValue: 1, duration: 220, useNativeDriver: true }),
      ]).start();
    } else if (mounted) {
      Animated.parallel([
        Animated.timing(y, { toValue: Dimensions.get('window').height, duration: 220, useNativeDriver: true }),
        Animated.timing(fade, { toValue: 0, duration: 200, useNativeDriver: true }),
      ]).start(() => setMounted(false));
    }
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mounted) return null;
  return (
    <Modal transparent visible statusBarTranslucent navigationBarTranslucent animationType="none" onRequestClose={onClose}>
      <Animated.View style={{ flex: 1, backgroundColor: 'rgba(11,18,32,0.32)', opacity: fade }}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>
      <KeyboardAvoidingView behavior="padding" pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, top: 0, justifyContent: 'flex-end' }}>
        <Animated.View style={[{ maxHeight: '90%', borderTopLeftRadius: 32, borderTopRightRadius: 32, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.97)', transform: [{ translateY: y }] }, shadow(0.2, 30, -8)]}>
          <BlurView intensity={60} tint="light" style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }} />
          <View style={{ alignItems: 'center', paddingTop: 10 }}><View style={{ width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(15,23,42,0.14)' }} /></View>
          {title ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 22, paddingTop: 12, paddingBottom: 6 }}>
              <T v="title" style={{ fontSize: 24 }}>{title}</T>
              <IconButton icon="close" onPress={onClose} glass={false} color={colors.ink2} style={{ backgroundColor: colors.fill }} size={20} />
            </View>
          ) : null}
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 22, paddingTop: 12, paddingBottom: (footer ? 8 : insets.bottom + 22) }} showsVerticalScrollIndicator={false}>{children}</ScrollView>
          {footer ? <View style={{ paddingHorizontal: 22, paddingTop: 8, paddingBottom: insets.bottom + 16 }}>{footer}</View> : null}
        </Animated.View>
      </KeyboardAvoidingView>
      <Toasts />
      <BusyOverlay />
    </Modal>
  );
}
