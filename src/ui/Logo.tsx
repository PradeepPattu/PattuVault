import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { View } from 'react-native';
import { ACCENT, shadow } from '../theme';

export function Logo({ size = 84 }: { size?: number }) {
  return (
    <View style={[{ borderRadius: size * 0.3 }, shadow(0.3, 28, 12, ACCENT)]}>
      <LinearGradient colors={['#7A6CFF', '#4C46D8']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: size, height: size, borderRadius: size * 0.3, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="lock-closed" size={size * 0.46} color="#fff" />
      </LinearGradient>
    </View>
  );
}
