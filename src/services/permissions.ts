import * as Contacts from 'expo-contacts';
import * as Notifications from 'expo-notifications';
import { Alert, Linking, Platform } from 'react-native';
import { MediaPermissionState, nativeFiles } from './nativeFiles';
import { setupNotifications } from './notifications';
import { telegramStorage } from './telegram';

export interface PermissionEntry {
  state: 'granted' | 'partial' | 'denied' | 'permanently_denied';
  granted: boolean;
  canAskAgain: boolean;
}

export interface AppPermissionsSnapshot {
  media: PermissionEntry;
  notifications: PermissionEntry;
  contacts: PermissionEntry;
  exactAlarms: PermissionEntry;
  microphone: PermissionEntry;
}

function mapMedia(state: MediaPermissionState, canAskAgain: boolean): PermissionEntry {
  return {
    state,
    granted: state === 'granted' || state === 'partial',
    canAskAgain,
  };
}

export async function inspectAppPermissions(): Promise<AppPermissionsSnapshot> {
  const [notif, contacts, media, mic, exact] = await Promise.all([
    Notifications.getPermissionsAsync(),
    Contacts.getPermissionsAsync(),
    nativeFiles.getMediaPermissionStatus(),
    nativeFiles.getMicrophonePermissionStatus(),
    Platform.OS === 'android'
      ? telegramStorage.checkExactAlarmPermission().catch(() => false)
      : Promise.resolve(true),
  ]);

  const unifiedState: MediaPermissionState =
    media.media ??
    (media.photos === 'granted' && media.videos === 'granted'
      ? 'granted'
      : media.photos === 'partial' || media.videos === 'partial'
        ? 'partial'
        : media.photos === 'permanently_denied' && media.videos === 'permanently_denied'
          ? 'permanently_denied'
          : 'denied');
  const unifiedCanAsk = media.mediaCanAskAgain ?? (media.photosCanAskAgain || media.videosCanAskAgain);

  return {
    media: mapMedia(unifiedState, unifiedCanAsk),
    notifications: {
      state: notif.granted ? 'granted' : notif.canAskAgain ? 'denied' : 'permanently_denied',
      granted: notif.granted,
      canAskAgain: notif.canAskAgain,
    },
    contacts: {
      state: contacts.granted ? 'granted' : contacts.canAskAgain ? 'denied' : 'permanently_denied',
      granted: contacts.granted,
      canAskAgain: contacts.canAskAgain,
    },
    exactAlarms: {
      state: exact ? 'granted' : 'denied',
      granted: exact,
      canAskAgain: true,
    },
    microphone: {
      state: mic.status,
      granted: mic.granted,
      canAskAgain: mic.canAskAgain,
    },
  };
}

export async function grantMediaPermission() {
  const startedAt = Date.now();
  const res = await nativeFiles.requestMediaPermission('both');
  const elapsed = Date.now() - startedAt;
  const fullGranted = res.photos === 'granted' && res.videos === 'granted';
  if (!fullGranted && elapsed < 400) {
    Alert.alert(
      'Refresh Photos & Videos Permission',
      'Android skipped the permission prompt because part of Photos & Videos is already toggled.\n\nTo fix it:\n1. Tap Open Settings\n2. Tap Permissions → Photos and videos\n3. Select "Don\'t allow", then select "Always allow all"\n4. Return to PattuVault',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open Settings', onPress: () => void Linking.openSettings() },
      ]
    );
  }
  return res;
}

export async function grantNotificationsPermission() {
  return setupNotifications();
}

export async function grantContactsPermission() {
  return Contacts.requestPermissionsAsync();
}

export async function grantMicrophonePermission() {
  return nativeFiles.requestMicrophonePermission();
}

export async function grantExactAlarmPermission() {
  return telegramStorage.openExactAlarmSettings();
}
