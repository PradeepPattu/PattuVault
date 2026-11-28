import type { ExpoConfig } from 'expo/config';

// The Google Android OAuth client id decides the redirect scheme Google accepts.
const clientId = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID ?? '';
const reverseScheme = clientId
  ? `com.googleusercontent.apps.${clientId.replace('.apps.googleusercontent.com', '')}`
  : undefined;

const config: ExpoConfig = {
  name: 'PattuVault',
  slug: 'pattuvault',
  version: '1.0.0',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  backgroundColor: '#FFFFFF',
  icon: './assets/icon.png',
  scheme: reverseScheme ? ['pattuvault', reverseScheme] : 'pattuvault',
  newArchEnabled: true,
  android: {
    package: 'com.pattu.pattuvault',
    // Keystore-bound secrets cannot survive Android Auto Backup, so a half-restored
    // install would be unreadable. Recovery goes through the encrypted Drive backup instead.
    allowBackup: false,
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#FFFFFF' },
    permissions: [
      'READ_CONTACTS',
      'USE_BIOMETRIC',
      'USE_FINGERPRINT',
      'POST_NOTIFICATIONS',
      'SCHEDULE_EXACT_ALARM',
      'RECEIVE_BOOT_COMPLETED',
      'VIBRATE',
    ],
  },
  plugins: [
    'expo-font',
    'expo-secure-store',
    'expo-local-authentication',
    'expo-document-picker',
    ['expo-contacts', { contactsPermission: 'PattuVault uses your contacts so you can pick who to call or who you lent money to.' }],
    ['expo-notifications', { color: '#5B5BD6' }],
    'expo-dev-client',
  ],
};
export default config;
