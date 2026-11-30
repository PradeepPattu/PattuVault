import * as Contacts from 'expo-contacts';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { MediaPermissionState, nativeFiles } from './nativeFiles';
import { setupNotifications } from './notifications';
import { telegramStorage } from './telegram';

export interface PermissionEntry {
  state: 'granted' | 'partial' | 'denied' | 'permanently_denied';
  granted: boolean;
  canAskAgain: boolean;
}

export interface AppPermissionsSnapshot {
  photos: PermissionEntry;
  videos: PermissionEntry;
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

  return {
    photos: mapMedia(media.photos, media.photosCanAskAgain),
    videos: mapMedia(media.videos, media.videosCanAskAgain),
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

export async function grantPhotosPermission() {
  return nativeFiles.requestMediaPermission('photos');
}

export async function grantVideosPermission() {
  return nativeFiles.requestMediaPermission('videos');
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
