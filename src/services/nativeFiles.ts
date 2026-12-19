import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

export type PickedTreeFile = {
  relativeDir: string;
  name: string;
  mimeType: string;
  size: number;
  uri: string;
};

export type CacheInfo = {
  thumbsBytes: number;
  exportsBytes: number;
  downloadsBytes: number;
  updatesBytes: number;
  stagingBytes: number;
  totalBytes: number;
};

export type MediaPermissionState = 'granted' | 'partial' | 'denied' | 'permanently_denied';

export type MediaPermissionsStatus = {
  photos: MediaPermissionState;
  videos: MediaPermissionState;
  media?: MediaPermissionState;
  photosGranted: boolean;
  videosGranted: boolean;
  mediaGranted?: boolean;
  photosHasItems?: boolean;
  videosHasItems?: boolean;
  photosCanAskAgain: boolean;
  videosCanAskAgain: boolean;
  mediaCanAskAgain?: boolean;
  diagnostic?: string;
};

export type DeviceDocFolder = {
  treeUri: string;
  docId: string;
  name: string;
};

export type DeviceDocItem = {
  id: string;
  uri: string;
  name: string;
  mimeType: string;
  size: number;
  dateModified: number;
  source: 'saf' | 'mediastore';
};

export type DeviceDocsResult = {
  folders: DeviceDocFolder[];
  items: DeviceDocItem[];
  persistedFoldersCount: number;
  scopedAccessLimited: boolean;
  warning?: string;
};

export type MicPermissionStatus = {
  status: 'granted' | 'denied' | 'permanently_denied';
  granted: boolean;
  canAskAgain: boolean;
};

export type PhoneBucket = {
  id: string;
  name: string;
  count: number;
};

export type PhoneMediaItem = {
  id: string;
  uri: string;
  name: string;
  mimeType: string;
  size: number;
  dateAdded: number;
  durationMs: number;
  bucketId: string;
  bucketName: string;
};

export type PhoneMediaPage = {
  permissionState: MediaPermissionState;
  items: PhoneMediaItem[];
  hasMore: boolean;
  totalCount: number;
};

export type UpdateDownloadProgress = {
  downloadedBytes: number;
  totalBytes: number;
  progress: number;
};

type NativeBridge = {
  pickDirectoryTree(): Promise<PickedTreeFile[]>;
  getFileInfo(uriOrPath: string): Promise<{ size: number; name: string }>;
  stageFileChunk(uriOrPath: string, offsetBytes: number, lengthBytes: number, destName: string): Promise<{ path: string; size: number }>;
  mergeFileChunks(chunkPathsJson: string, destName: string): Promise<{ path: string; size: number }>;
  stageContentUri(uri: string, destName: string): Promise<{ path: string; size: number }>;
  deleteLocalFile(localPath: string): Promise<boolean>;
  generateThumbnail(localPath: string, mimeType: string): Promise<{ path: string; width: number; height: number } | null>;
  createZipArchive(entriesJson: string, zipName: string): Promise<{ path: string; size: number }>;
  setWallpaper(localPath: string, target: 'home' | 'lock' | 'both'): Promise<boolean>;
  getCacheInfo(): Promise<CacheInfo>;
  clearCache(includeDownloads: boolean): Promise<boolean>;
  getAppVersion(): Promise<{ versionName: string; versionCode: number }>;
  canRequestPackageInstalls(): Promise<boolean>;
  downloadAndValidateApk(apkUrl: string): Promise<{ apkPath: string; size: number; canRequestPackageInstalls: boolean }>;
  launchApkInstaller(apkPath: string): Promise<'installer_launched' | 'permission_required'>;
  shareMultipleFiles(itemsJson: string, title: string): Promise<boolean>;
  scheduleTaskAlarm(taskId: string, title: string, subtitle: string, triggerAtMs: number, isAlarm: boolean): Promise<boolean>;
  cancelTaskAlarm(taskId: string): Promise<boolean>;
  stopRingingAlarm(): Promise<boolean>;
  setTransferForeground(active: boolean, title: string, detail: string): Promise<boolean>;
  getMediaPermissionStatus(): Promise<MediaPermissionsStatus>;
  requestMediaPermission(kind: 'photos' | 'videos' | 'both'): Promise<MediaPermissionsStatus>;
  getMicrophonePermissionStatus(): Promise<MicPermissionStatus>;
  requestMicrophonePermission(): Promise<MicPermissionStatus>;
  queryPhoneBuckets(kind: 'photo' | 'video'): Promise<PhoneBucket[]>;
  queryPhoneMedia(kind: 'photo' | 'video', bucketId: string | null, offset: number, limit: number): Promise<PhoneMediaPage>;
  getPhoneThumbnail(mediaId: string, kind: 'photo' | 'video', contentUri: string): Promise<string | null>;
  getPersistedDocumentFolders(): Promise<{ uri: string; name: string }[]>;
  queryDeviceDocuments(treeUriFilter: string | null, docIdFilter: string | null): Promise<DeviceDocsResult>;
  openDocumentUri(uri: string, mimeType: string, name: string): Promise<boolean>;
  speakText(text: string, languageTag: string): Promise<boolean>;
  stopSpeaking(): Promise<boolean>;
  syncLadduConfig(configJson: string): void;
  drainPendingNativeActions(): Promise<string>;
};

function native(): NativeBridge {
  if (Platform.OS !== 'android') throw new Error('This native feature is available on Android only.');
  const mod = NativeModules.PattuVaultNative as NativeBridge | undefined;
  if (!mod) throw new Error('PattuVault native module is missing. Rebuild the Android app.');
  return mod;
}

const emitter = Platform.OS === 'android' && NativeModules.PattuVaultNative
  ? new NativeEventEmitter(NativeModules.PattuVaultNative)
  : null;

export const nativeFiles = {
  pickDirectoryTree: () => native().pickDirectoryTree(),
  getFileInfo: (uriOrPath: string) => native().getFileInfo(uriOrPath),
  stageFileChunk: (uriOrPath: string, offsetBytes: number, lengthBytes: number, destName: string) =>
    native().stageFileChunk(uriOrPath, offsetBytes, lengthBytes, destName),
  mergeFileChunks: (chunkPaths: string[], destName: string) =>
    native().mergeFileChunks(JSON.stringify(chunkPaths), destName),
  stageContentUri: (uri: string, destName: string) => native().stageContentUri(uri, destName),
  deleteLocalFile: (localPath: string) => native().deleteLocalFile(localPath),
  generateThumbnail: (localPath: string, mimeType: string) => native().generateThumbnail(localPath, mimeType),
  createZipArchive: (entries: { path: string; archivePath: string }[], zipName: string) =>
    native().createZipArchive(JSON.stringify(entries), zipName),
  setWallpaper: (localPath: string, target: 'home' | 'lock' | 'both' = 'both') => native().setWallpaper(localPath, target),
  getCacheInfo: () => native().getCacheInfo(),
  clearCache: (includeDownloads: boolean) => native().clearCache(includeDownloads),
  getAppVersion: (): Promise<{ versionName: string; versionCode: number } | null> =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.getAppVersion
      ? native().getAppVersion()
      : Promise.resolve(null),
  canRequestPackageInstalls: (): Promise<boolean> =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.canRequestPackageInstalls
      ? native().canRequestPackageInstalls()
      : Promise.resolve(false),
  downloadAndValidateApk: (apkUrl: string) => native().downloadAndValidateApk(apkUrl),
  launchApkInstaller: (apkPath: string) => native().launchApkInstaller(apkPath),
  shareMultipleFiles: (items: { path: string; mimeType: string }[], title = 'Share media') =>
    native().shareMultipleFiles(JSON.stringify(items), title),
  scheduleTaskAlarm: (taskId: string, title: string, subtitle: string, triggerAtMs: number, isAlarm: boolean) =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.scheduleTaskAlarm
      ? native().scheduleTaskAlarm(taskId, title, subtitle, triggerAtMs, isAlarm)
      : Promise.resolve(false),
  cancelTaskAlarm: (taskId: string) =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.cancelTaskAlarm
      ? native().cancelTaskAlarm(taskId)
      : Promise.resolve(false),
  stopRingingAlarm: () =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.stopRingingAlarm
      ? native().stopRingingAlarm()
      : Promise.resolve(false),
  setTransferForeground: (active: boolean, title = 'Pattu Cloud Backup', detail = 'Uploading in background…') =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.setTransferForeground
      ? native().setTransferForeground(active, title, detail)
      : Promise.resolve(false),
  getMediaPermissionStatus: (): Promise<MediaPermissionsStatus> =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.getMediaPermissionStatus
      ? native().getMediaPermissionStatus()
      : Promise.resolve({ photos: 'denied', videos: 'denied', photosGranted: false, videosGranted: false, photosCanAskAgain: false, videosCanAskAgain: false }),
  requestMediaPermission: (kind: 'photos' | 'videos' | 'both'): Promise<MediaPermissionsStatus> =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.requestMediaPermission
      ? native().requestMediaPermission(kind)
      : Promise.resolve({ photos: 'denied', videos: 'denied', photosGranted: false, videosGranted: false, photosCanAskAgain: false, videosCanAskAgain: false }),
  getMicrophonePermissionStatus: (): Promise<MicPermissionStatus> =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.getMicrophonePermissionStatus
      ? native().getMicrophonePermissionStatus()
      : Promise.resolve({ status: 'denied', granted: false, canAskAgain: false }),
  requestMicrophonePermission: (): Promise<MicPermissionStatus> =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.requestMicrophonePermission
      ? native().requestMicrophonePermission()
      : Promise.resolve({ status: 'denied', granted: false, canAskAgain: false }),
  queryPhoneBuckets: (kind: 'photo' | 'video') => native().queryPhoneBuckets(kind),
  queryPhoneMedia: (kind: 'photo' | 'video', bucketId: string | null, offset = 0, limit = 60) =>
    native().queryPhoneMedia(kind, bucketId, offset, limit),
  getPhoneThumbnail: (mediaId: string, kind: 'photo' | 'video', contentUri: string) =>
    native().getPhoneThumbnail(mediaId, kind, contentUri),
  getPersistedDocumentFolders: () =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.getPersistedDocumentFolders
      ? native().getPersistedDocumentFolders()
      : Promise.resolve([]),
  queryDeviceDocuments: (treeUriFilter: string | null = null, docIdFilter: string | null = null): Promise<DeviceDocsResult> =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.queryDeviceDocuments
      ? native().queryDeviceDocuments(treeUriFilter, docIdFilter)
      : Promise.resolve({ folders: [], items: [], persistedFoldersCount: 0, scopedAccessLimited: false }),
  openDocumentUri: (uri: string, mimeType: string, name: string) =>
    native().openDocumentUri(uri, mimeType, name),
  speakText: (text: string, languageTag = '') =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.speakText
      ? native().speakText(text, languageTag)
      : Promise.resolve(false),
  stopSpeaking: () =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.stopSpeaking
      ? native().stopSpeaking()
      : Promise.resolve(false),
  syncLadduConfig: (config: { provider: string; model: string; apiKey: string; userName: string; shareContext: boolean }) => {
    if (Platform.OS === 'android' && NativeModules.PattuVaultNative?.syncLadduConfig) {
      native().syncLadduConfig(JSON.stringify(config));
    }
  },
  drainPendingNativeActions: () =>
    Platform.OS === 'android' && NativeModules.PattuVaultNative?.drainPendingNativeActions
      ? native().drainPendingNativeActions()
      : Promise.resolve('[]'),
  onUpdateProgress: (cb: (e: UpdateDownloadProgress) => void) => emitter?.addListener('pvUpdateProgress', cb) ?? { remove: () => {} },
};
