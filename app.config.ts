import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'PattuVault',
  slug: 'pattuvault',
  version: '1.0.0',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  backgroundColor: '#FFFFFF',
  icon: './assets/icon.png',
  scheme: 'pattuvault',
  newArchEnabled: true,
  android: {
    package: 'com.pattu.pattuvault',
    // Keystore-bound secrets cannot survive Android Auto Backup, so a half-restored
    // install would be unreadable. Recovery goes through encrypted Telegram backup instead.
    allowBackup: false,
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#06081C' },
    permissions: [
      'READ_CONTACTS',
      'READ_MEDIA_IMAGES',
      'READ_MEDIA_VIDEO',
      'READ_MEDIA_VISUAL_USER_SELECTED',
      'RECORD_AUDIO',
      'USE_BIOMETRIC',
      'USE_FINGERPRINT',
      'POST_NOTIFICATIONS',
      'SCHEDULE_EXACT_ALARM',
      'SET_WALLPAPER',
      'RECEIVE_BOOT_COMPLETED',
      'USE_FULL_SCREEN_INTENT',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_DATA_SYNC',
      'FOREGROUND_SERVICE_MEDIA_PLAYBACK',
      'WAKE_LOCK',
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
