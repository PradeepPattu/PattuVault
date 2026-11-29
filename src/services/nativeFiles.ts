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

export type UpdateDownloadProgress = {
  downloadedBytes: number;
  totalBytes: number;
  progress: number;
};

type NativeBridge = {
  pickDirectoryTree(): Promise<PickedTreeFile[]>;
  stageContentUri(uri: string, destName: string): Promise<{ path: string; size: number }>;
  deleteLocalFile(localPath: string): Promise<boolean>;
  generateThumbnail(localPath: string, mimeType: string): Promise<{ path: string; width: number; height: number } | null>;
  createZipArchive(entriesJson: string, zipName: string): Promise<{ path: string; size: number }>;
  setWallpaper(localPath: string, target: 'home' | 'lock' | 'both'): Promise<boolean>;
  getCacheInfo(): Promise<CacheInfo>;
  clearCache(includeDownloads: boolean): Promise<boolean>;
  downloadAndValidateApk(apkUrl: string): Promise<{ apkPath: string; size: number; canRequestPackageInstalls: boolean }>;
  launchApkInstaller(apkPath: string): Promise<'installer_launched' | 'permission_required'>;
  shareMultipleFiles(itemsJson: string, title: string): Promise<boolean>;
  scheduleTaskAlarm(taskId: string, title: string, subtitle: string, triggerAtMs: number, isAlarm: boolean): Promise<boolean>;
  cancelTaskAlarm(taskId: string): Promise<boolean>;
  stopRingingAlarm(): Promise<boolean>;
  setTransferForeground(active: boolean, title: string, detail: string): Promise<boolean>;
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
  stageContentUri: (uri: string, destName: string) => native().stageContentUri(uri, destName),
  deleteLocalFile: (localPath: string) => native().deleteLocalFile(localPath),
  generateThumbnail: (localPath: string, mimeType: string) => native().generateThumbnail(localPath, mimeType),
  createZipArchive: (entries: { path: string; archivePath: string }[], zipName: string) =>
    native().createZipArchive(JSON.stringify(entries), zipName),
  setWallpaper: (localPath: string, target: 'home' | 'lock' | 'both' = 'both') => native().setWallpaper(localPath, target),
  getCacheInfo: () => native().getCacheInfo(),
  clearCache: (includeDownloads: boolean) => native().clearCache(includeDownloads),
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
  onUpdateProgress: (cb: (e: UpdateDownloadProgress) => void) => emitter?.addListener('pvUpdateProgress', cb) ?? { remove: () => {} },
};
