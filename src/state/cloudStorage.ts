import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { InteractionManager, Platform } from 'react-native';
import { create } from 'zustand';
import { fromB64, toB64, utf8Decode, utf8Encode } from '../lib/bytes';
import { uid } from '../lib/crypto';
import { DeviceDocItem, nativeFiles, PhoneMediaItem } from '../services/nativeFiles';
import { StorageChannelInfo, telegramStorage } from '../services/telegram';

export const CLOUD_DB_KEY = 'pattuvault.cloud-storage.v1';
const LEGACY_STORAGE_KEY = 'pattuvault.unified-storage.v2';
export const DISPLAY_CAPACITY_BYTES = 100 * 1024 ** 4; // 100 TB UI display capacity (not Telegram server quota)
const CHUNK_THRESHOLD_BYTES = 1800 * 1024 * 1024; // 1.76 GiB per Telegram part (works for both 2 GB free & 4 GB Premium limits)

export interface CloudFileChunk {
  index: number;
  total: number;
  size: number;
  telegramMessageId: string;
  telegramFileId?: number;
  telegramRemoteId?: string;
  telegramUniqueId?: string;
}

export type StorageScope = 'photos' | 'files';
export type UploadStatus = 'pending' | 'uploading' | 'paused' | 'backed_up' | 'failed';
export type FileKindGroup = 'photo' | 'video' | 'document' | 'other';

export interface CloudFolder {
  id: string;
  name: string;
  parentId: string | null;
  scope: StorageScope;
  createdAt: number;
  favorite?: boolean;
  telegramMessageId?: string;
}

export interface CloudFile {
  id: string;
  telegramMessageId?: string;
  telegramFileId?: number;
  telegramRemoteId?: string;
  telegramUniqueId?: string;
  thumbFileId?: number;
  folderId: string | null;
  scope: StorageScope;
  name: string;
  mimeType: string;
  size: number;
  createdAt: number;
  uploadStatus: UploadStatus;
  localPath?: string;
  sourceMediaId?: string;
  stagedTemp?: boolean;
  localThumbPath?: string;
  chunks?: CloudFileChunk[];
  error?: string;
}

export interface UploadRuntime {
  fileId: string;
  tempMessageId?: string;
  tdFileId?: number;
  chunkBaseBytes?: number;
  uploadedBytes: number;
  totalBytes: number;
  progress: number;
  speedBps: number;
  remainingBytes: number;
}

export interface DownloadRuntime {
  fileId: string;
  tdFileId?: number;
  status: 'downloading' | 'paused' | 'completed' | 'failed';
  downloadedBytes: number;
  totalBytes: number;
  progress: number;
  localPath?: string;
  error?: string;
}

interface PersistedDb {
  version: 1;
  indexMessageId?: string;
  folders: CloudFolder[];
  files: CloudFile[];
  deletedFileIds?: string[];
  deletedMessageIds?: string[];
  deletedFolderIds?: string[];
  pendingCloudDeletes?: string[];
}

export function classifyMime(mimeType: string): FileKindGroup {
  const m = (mimeType || '').toLowerCase();
  if (m.startsWith('image/')) return 'photo';
  if (m.startsWith('video/')) return 'video';
  if (
    m.startsWith('application/pdf') ||
    m.startsWith('text/') ||
    m.includes('document') ||
    m.includes('spreadsheet') ||
    m.includes('presentation') ||
    m.includes('msword') ||
    m.includes('excel') ||
    m.includes('powerpoint')
  ) {
    return 'document';
  }
  return 'other';
}

const EXT_MIME_MAP: Record<string, string> = {
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  pdf: 'application/pdf',
  apk: 'application/vnd.android.package-archive',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
};

function inferPickedMime(name: string | undefined, mime: string | undefined): string {
  const clean = (mime || '').trim();
  if (clean && clean !== 'application/octet-stream') return clean;
  const ext = (name || '').split('.').pop()?.toLowerCase() ?? '';
  return EXT_MIME_MAP[ext] || clean || 'application/octet-stream';
}

export function scopeForMime(mimeType: string): StorageScope {
  const g = classifyMime(mimeType);
  return g === 'photo' || g === 'video' ? 'photos' : 'files';
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n < 1024 ** 4) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  return `${(n / 1024 ** 4).toFixed(2)} TB`;
}

function encodeMeta(prefix: string, payload: unknown): string {
  return `${prefix}${toB64(utf8Encode(JSON.stringify(payload)))}`;
}

function decodeMeta<T>(raw: string, prefix: string): T | null {
  if (!raw.startsWith(prefix)) return null;
  try {
    return JSON.parse(utf8Decode(fromB64(raw.slice(prefix.length)))) as T;
  } catch {
    return null;
  }
}

function folderPathFor(folders: CloudFolder[], folderId: string | null): string {
  if (!folderId) return '';
  const map = new Map(folders.map((f) => [f.id, f]));
  const names: string[] = [];
  let cur: string | null = folderId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const folder = map.get(cur);
    if (!folder) break;
    names.unshift(folder.name);
    cur = folder.parentId;
  }
  return names.join('/');
}

interface CloudStorageState {
  hydrated: boolean;
  syncing: boolean;
  queueRunning: boolean;
  channelInfo: StorageChannelInfo | null;
  indexMessageId?: string;
  folders: CloudFolder[];
  files: CloudFile[];
  deletedFileIds: string[];
  deletedMessageIds: string[];
  deletedFolderIds: string[];
  pendingCloudDeletes: string[];
  uploads: Record<string, UploadRuntime>;
  downloads: Record<string, DownloadRuntime>;

  hydrate: () => Promise<void>;
  refreshChannelInfo: () => Promise<StorageChannelInfo | null>;
  ensureChannel: () => Promise<StorageChannelInfo>;
  syncFromChannel: () => Promise<{ added: number; updated: number }>;
  publishIndexSnapshot: () => Promise<void>;

  createFolder: (name: string, parentId: string | null, scope: StorageScope) => CloudFolder;
  renameFolder: (folderId: string, newName: string) => void;
  moveFolder: (folderId: string, newParentId: string | null) => void;
  toggleFolderFavorite: (folderId: string) => void;
  deleteFolder: (folderId: string, deleteCloudOriginals: boolean) => Promise<void>;

  addPickedFiles: (targetFolderId: string | null, scope?: StorageScope, pickerType?: string | string[]) => Promise<number>;
  addPickedFolder: (targetParentId: string | null, scope: StorageScope) => Promise<number>;
  addPhoneMediaToQueue: (items: PhoneMediaItem[], targetFolderId?: string | null) => { added: number; skipped: number };
  addDeviceDocumentsToQueue: (items: DeviceDocItem[], targetFolderId?: string | null) => { added: number; skipped: number };

  startBackup: () => Promise<void>;
  pauseUpload: (fileId: string) => Promise<void>;
  resumeUpload: (fileId: string) => void;
  cancelUpload: (fileId: string) => Promise<void>;
  retryUpload: (fileId: string) => void;
  pauseAllUploads: () => Promise<void>;
  resumeAllUploads: () => void;
  cancelAllUploads: () => Promise<void>;
  retryFailedUploads: () => void;

  renameFile: (fileId: string, newName: string) => Promise<void>;
  moveFile: (fileId: string, newFolderId: string | null) => Promise<void>;
  copyFiles: (fileIds: string[], targetFolderId: string | null) => Promise<number>;
  queueFilesForBackup: (fileIds: string[]) => Promise<number>;
  deleteFiles: (fileIds: string[], deleteCloudOriginals: boolean) => Promise<void>;

  downloadFile: (fileId: string) => Promise<string | null>;
  pauseDownload: (fileId: string) => Promise<void>;
  retryDownload: (fileId: string) => Promise<string | null>;
  downloadFolderAsZip: (folderId: string, folderName: string) => Promise<string | null>;
  ensureThumbnail: (fileId: string) => Promise<void>;
  restoreFolders: (folders: CloudFolder[]) => Promise<void>;
  clearLocalThumbPaths: () => void;
  resetAll: () => Promise<void>;
}

let listenersAttached = false;
let pumpActive = false;
const speedTrackers = new Map<string, { lastBytes: number; lastAt: number; emaBps: number }>();
const lastUploadUiAt = new Map<string, number>();
const lastDownloadUiAt = new Map<string, number>();
const inFlightThumbIds = new Set<string>();
const thumbQueue: string[] = [];
let activeThumbWorkers = 0;
const pendingThumbPaths = new Map<string, string>();
let thumbFlushTimer: ReturnType<typeof setTimeout> | null = null;
const localThumbQueue: string[] = [];
let localThumbActive = false;
const tdFileToUploadFileId = new Map<number, string>();
const tdFileToDownloadFileId = new Map<number, string>();
const pendingUploadWaiters = new Map<string, {
  fileId: string;
  resolve: (ev: { messageId: string; fileId: number; remoteId: string; uniqueId: string; thumbFileId: number; thumbPath: string; size: number }) => void;
  reject: (err: Error) => void;
}>();
const pendingDownloadWaiters = new Map<number, {
  resolve: (localPath: string) => void;
  reject: (err: Error) => void;
}>();

let autoUploadTimer: ReturnType<typeof setTimeout> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSave(get: () => CloudStorageState) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const s = get();
    if (!s.hydrated) return;
    const payload: PersistedDb = {
      version: 1,
      indexMessageId: s.indexMessageId,
      folders: s.folders,
      files: s.files,
      deletedFileIds: s.deletedFileIds,
      deletedMessageIds: s.deletedMessageIds,
      deletedFolderIds: s.deletedFolderIds,
      pendingCloudDeletes: s.pendingCloudDeletes,
    };
    AsyncStorage.setItem(CLOUD_DB_KEY, JSON.stringify(payload)).catch(() => {});
  }, 450);
}

function saveImmediate(get: () => CloudStorageState) {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  const s = get();
  const payload: PersistedDb = {
    version: 1,
    indexMessageId: s.indexMessageId,
    folders: s.folders,
    files: s.files,
    deletedFileIds: s.deletedFileIds,
    deletedMessageIds: s.deletedMessageIds,
    deletedFolderIds: s.deletedFolderIds,
    pendingCloudDeletes: s.pendingCloudDeletes,
  };
  return AsyncStorage.setItem(CLOUD_DB_KEY, JSON.stringify(payload)).catch(() => {});
}

export const useCloudStorage = create<CloudStorageState>((set, get) => {
  function attachNativeListeners() {
    if (listenersAttached || Platform.OS !== 'android') return;
    listenersAttached = true;

    telegramStorage.onFileUpdate((ev) => {
      const s = get();
      // Match upload by tdFileId
      const matchedUploadFileId = tdFileToUploadFileId.get(ev.fileId);
      const uploadEntry = matchedUploadFileId
        ? s.uploads[matchedUploadFileId]
        : Object.values(s.uploads).find((u) => u.tdFileId === ev.fileId);
      if (uploadEntry) {
        const chunkBase = uploadEntry.chunkBaseBytes ?? 0;
        const partTotal = Math.max(ev.size || 0, ev.expectedSize || 0);
        const total = Math.max(uploadEntry.totalBytes || 0, chunkBase + partTotal);
        const uploaded = Math.max(0, Math.min(total || (chunkBase + ev.uploadedSize), chunkBase + Math.max(0, ev.uploadedSize || 0)));
        const now = Date.now();
        const isDone = (ev.isUploadingCompleted || (partTotal > 0 && (ev.uploadedSize || 0) >= partTotal)) && uploaded >= total;
        const lastUi = lastUploadUiAt.get(uploadEntry.fileId) ?? 0;
        if (!isDone && now - lastUi < 200) {
          // Throttle non-terminal upload progress UI emissions to keep JS/UI responsive & save battery
        } else {
          lastUploadUiAt.set(uploadEntry.fileId, now);
          const tracker = speedTrackers.get(uploadEntry.fileId) ?? { lastBytes: uploaded, lastAt: now, emaBps: 0 };
          const dt = (now - tracker.lastAt) / 1000;
          let speedBps = tracker.emaBps;
          if (dt >= 0.25) {
            const inst = Math.max(0, (uploaded - tracker.lastBytes) / dt);
            speedBps = tracker.emaBps > 0 ? tracker.emaBps * 0.65 + inst * 0.35 : inst;
            speedTrackers.set(uploadEntry.fileId, { lastBytes: uploaded, lastAt: now, emaBps: speedBps });
          }
          const progress = total > 0 ? Math.min(1, uploaded / total) : 0;
          set((prev) => ({
            uploads: {
              ...prev.uploads,
              [uploadEntry.fileId]: {
                ...uploadEntry,
                uploadedBytes: uploaded,
                totalBytes: total,
                progress,
                speedBps,
                remainingBytes: Math.max(0, total - uploaded),
              },
            },
          }));
        }
      }

      // Match download by tdFileId
      const matchedDlFileId = tdFileToDownloadFileId.get(ev.fileId);
      const dlEntry = matchedDlFileId
        ? s.downloads[matchedDlFileId]
        : Object.values(s.downloads).find((d) => d.tdFileId === ev.fileId);
      if (dlEntry) {
        const total = Math.max(ev.expectedSize || 0, ev.size || 0, dlEntry.totalBytes || 0);
        const doneBytes = Math.max(0, ev.downloadedSize || ev.downloadedPrefixSize || 0);
        const completed = ev.isDownloadingCompleted && !!ev.localPath;
        const now = Date.now();
        const lastUi = lastDownloadUiAt.get(dlEntry.fileId) ?? 0;
        if (completed || now - lastUi >= 180) {
          lastDownloadUiAt.set(dlEntry.fileId, now);
          const progress = completed ? 1 : total > 0 ? Math.min(1, doneBytes / total) : 0;
          const nextStatus: DownloadRuntime['status'] = completed
            ? 'completed'
            : ev.isDownloadingActive
              ? 'downloading'
              : dlEntry.status === 'paused'
                ? 'paused'
                : dlEntry.status;

          set((prev) => ({
            downloads: {
              ...prev.downloads,
              [dlEntry.fileId]: {
                ...dlEntry,
                status: nextStatus,
                downloadedBytes: completed ? total : doneBytes,
                totalBytes: total,
                progress,
                localPath: completed ? ev.localPath : dlEntry.localPath,
              },
            },
            files: completed
              ? prev.files.map((f) => (f.id === dlEntry.fileId ? { ...f, localPath: ev.localPath } : f))
              : prev.files,
          }));
        }
        if (completed) {
          lastDownloadUiAt.delete(dlEntry.fileId);
          scheduleSave(get);
          const waiter = pendingDownloadWaiters.get(ev.fileId);
          if (waiter) {
            pendingDownloadWaiters.delete(ev.fileId);
            waiter.resolve(ev.localPath);
          }
        }
      }

      // Match thumbnail download (batched into state every 120ms to prevent tile re-render storms)
      if (ev.isDownloadingCompleted && ev.localPath) {
        const thumbFile = s.files.find((f) => f.thumbFileId === ev.fileId && !f.localThumbPath);
        if (thumbFile) {
          inFlightThumbIds.delete(thumbFile.id);
          pendingThumbPaths.set(thumbFile.id, ev.localPath);
          if (!thumbFlushTimer) {
            thumbFlushTimer = setTimeout(() => {
              thumbFlushTimer = null;
              if (!pendingThumbPaths.size) return;
              const updates = new Map(pendingThumbPaths);
              pendingThumbPaths.clear();
              set((prev) => ({
                files: prev.files.map((f) => {
                  const p = updates.get(f.id);
                  return p && !f.localThumbPath ? { ...f, localThumbPath: p } : f;
                }),
              }));
              scheduleSave(get);
            }, 120);
          }
        }
      }
    });

    telegramStorage.onSendSucceeded((ev) => {
      const waiter = pendingUploadWaiters.get(ev.oldMessageId);
      if (!waiter) return;
      pendingUploadWaiters.delete(ev.oldMessageId);
      waiter.resolve({
        messageId: ev.messageId,
        fileId: ev.fileId,
        remoteId: ev.remoteId,
        uniqueId: ev.uniqueId,
        thumbFileId: ev.thumbFileId,
        thumbPath: ev.thumbPath,
        size: ev.size,
      });
    });

    telegramStorage.onSendFailed((ev) => {
      const waiter = pendingUploadWaiters.get(ev.oldMessageId);
      if (!waiter) return;
      pendingUploadWaiters.delete(ev.oldMessageId);
      waiter.reject(new Error(ev.errorMessage || 'Telegram upload failed.'));
    });

    NetInfo.addEventListener((netState) => {
      if (netState.isConnected) {
        triggerAutoUpload(600);
        void flushPendingCloudDeletes();
      }
    });
  }

  async function flushPendingCloudDeletes() {
    if (Platform.OS !== 'android') return;
    const pending = get().pendingCloudDeletes;
    if (!pending.length) return;
    try {
      const status = await telegramStorage.getStatus();
      if (!status.authorized || !status.nativeLibraryReady) return;
      await get().ensureChannel();
      await telegramStorage.deleteMessages(pending);
      const removedSet = new Set(pending);
      set((prev) => ({
        pendingCloudDeletes: prev.pendingCloudDeletes.filter((id) => !removedSet.has(id)),
      }));
      await saveImmediate(get);
    } catch { /* retain in pendingCloudDeletes until next online flush */ }
  }

  function triggerAutoUpload(delayMs = 300) {
    if (Platform.OS !== 'android' || pumpActive) return;
    if (autoUploadTimer) clearTimeout(autoUploadTimer);
    autoUploadTimer = setTimeout(() => {
      autoUploadTimer = null;
      if (pumpActive) return;
      const hasPending = get().files.some((f) => f.uploadStatus === 'pending');
      if (!hasPending) return;
      void (async () => {
        try {
          const net = await NetInfo.fetch();
          if (!net.isConnected) return;
          const status = await telegramStorage.getStatus();
          if (!status.authorized || !status.nativeLibraryReady) return;
          await pumpQueue();
        } catch { /* stay pending until next connectivity / user retry */ }
      })();
    }, delayMs);
  }

  function scheduleLocalThumbnails(fileIds: string[]) {
    if (Platform.OS !== 'android' || !fileIds.length) return;
    for (const id of fileIds) {
      if (!localThumbQueue.includes(id)) localThumbQueue.push(id);
    }
    if (localThumbActive) return;
    localThumbActive = true;

    const run = async () => {
      try {
        while (localThumbQueue.length > 0) {
          await new Promise<void>((resolve) => {
            InteractionManager.runAfterInteractions(() => setTimeout(resolve, 45));
          });
          const id = localThumbQueue.shift();
          if (!id) continue;
          const target = get().files.find((f) => f.id === id);
          if (!target || target.localThumbPath || !target.localPath) continue;
          if (!target.mimeType.startsWith('image/') && !target.mimeType.startsWith('video/')) continue;
          const generated = await nativeFiles.generateThumbnail(target.localPath, target.mimeType).catch(() => null);
          if (generated?.path) {
            set((prev) => ({
              files: prev.files.map((f) => (f.id === id && !f.localThumbPath ? { ...f, localThumbPath: generated.path } : f)),
            }));
            scheduleSave(get);
          }
        }
      } finally {
        localThumbActive = false;
      }
    };
    void run();
  }

  async function pumpQueue() {
    if (pumpActive) return;
    pumpActive = true;
    set({ queueRunning: true });
    const pendingCountInitial = get().files.filter((f) => f.uploadStatus === 'pending').length;
    if (pendingCountInitial > 0) {
      void nativeFiles.setTransferForeground(
        true,
        'Pattu Cloud Upload',
        `Uploading ${pendingCountInitial} item(s) in background…`
      );
    }
    try {
      while (true) {
        // Yield a frame before each queue step so scrolling & tab switches stay smooth
        await new Promise((r) => setTimeout(r, 20));
        const net = await NetInfo.fetch().catch(() => ({ isConnected: true }));
        if (net.isConnected === false) break;
        const nextFile = get().files.find((f) => f.uploadStatus === 'pending');
        if (!nextFile) break;

        // Avoid duplicate upload if message ID already exists
        if (nextFile.telegramMessageId) {
          set((prev) => ({
            files: prev.files.map((f) => (f.id === nextFile.id ? { ...f, uploadStatus: 'backed_up', error: undefined } : f)),
          }));
          scheduleSave(get);
          continue;
        }

        if (!nextFile.localPath) {
          set((prev) => ({
            files: prev.files.map((f) =>
              f.id === nextFile.id ? { ...f, uploadStatus: 'failed', error: 'Local source file is missing.' } : f
            ),
          }));
          scheduleSave(get);
          continue;
        }

        let tdFileIdForMap: number | undefined;
        try {
          await get().ensureChannel();

          const remainingNow = get().files.filter((f) => f.uploadStatus === 'pending').length;
          void nativeFiles.setTransferForeground(
            true,
            'Pattu Cloud Upload',
            `Uploading ${nextFile.name} (${remainingNow} left)`
          );

          set((prev) => ({
            files: prev.files.map((f) => (f.id === nextFile.id ? { ...f, uploadStatus: 'uploading', error: undefined } : f)),
            uploads: {
              ...prev.uploads,
              [nextFile.id]: {
                fileId: nextFile.id,
                uploadedBytes: 0,
                totalBytes: nextFile.size,
                progress: 0,
                speedBps: 0,
                remainingBytes: nextFile.size,
              },
            },
          }));

          // Inspect true byte size first so >1.76 GiB files stream in chunks without duplicating 8+ GB on disk
          let uploadLocalPath = nextFile.localPath;
          let uploadSize = nextFile.size;
          let isStagedTemp = !!nextFile.stagedTemp;
          if (Platform.OS === 'android') {
            const info = await nativeFiles.getFileInfo(uploadLocalPath).catch(() => null);
            if (info?.size && info.size > 0) {
              uploadSize = info.size;
              set((prev) => ({
                files: prev.files.map((f) => (f.id === nextFile.id ? { ...f, size: uploadSize } : f)),
                uploads: {
                  ...prev.uploads,
                  [nextFile.id]: { ...(prev.uploads[nextFile.id] ?? { fileId: nextFile.id, uploadedBytes: 0, totalBytes: uploadSize, progress: 0, speedBps: 0, remainingBytes: uploadSize }), totalBytes: uploadSize, remainingBytes: uploadSize },
                },
              }));
            }
          }

          if (Platform.OS === 'android' && uploadSize > CHUNK_THRESHOLD_BYTES) {
            const totalParts = Math.ceil(uploadSize / CHUNK_THRESHOLD_BYTES);
            const folderPath = folderPathFor(get().folders, nextFile.folderId);
            const uploadedChunks: CloudFileChunk[] = [];
            speedTrackers.set(nextFile.id, { lastBytes: 0, lastAt: Date.now(), emaBps: 0 });

            for (let partIdx = 0; partIdx < totalParts; partIdx += 1) {
              const cur = get().files.find((f) => f.id === nextFile.id);
              if (!cur || cur.uploadStatus === 'paused') break;

              const offset = partIdx * CHUNK_THRESHOLD_BYTES;
              const partLen = Math.min(CHUNK_THRESHOLD_BYTES, uploadSize - offset);
              void nativeFiles.setTransferForeground(
                true,
                'Pattu Cloud Upload',
                `Uploading ${nextFile.name} (Part ${partIdx + 1}/${totalParts})`
              );

              const partStaged = await nativeFiles.stageFileChunk(
                uploadLocalPath,
                offset,
                partLen,
                `${nextFile.name}.part${String(partIdx + 1).padStart(2, '0')}of${String(totalParts).padStart(2, '0')}`
              );

              try {
                const afterStage = get().files.find((f) => f.id === nextFile.id);
                if (!afterStage || afterStage.uploadStatus === 'paused') {
                  await nativeFiles.deleteLocalFile(partStaged.path).catch(() => {});
                  break;
                }

                const caption = encodeMeta('PVLT2:', {
                  v: 2,
                  id: nextFile.id,
                  name: nextFile.name,
                  folderId: nextFile.folderId,
                  folderPath,
                  scope: nextFile.scope,
                  mime: nextFile.mimeType,
                  size: uploadSize,
                  createdAt: nextFile.createdAt,
                  chunkIndex: partIdx,
                  chunkTotal: totalParts,
                  partSize: partStaged.size || partLen,
                });

                set((prev) => ({
                  uploads: {
                    ...prev.uploads,
                    [nextFile.id]: {
                      ...(prev.uploads[nextFile.id] ?? { fileId: nextFile.id, uploadedBytes: offset, totalBytes: uploadSize, progress: offset / uploadSize, speedBps: 0, remainingBytes: uploadSize - offset }),
                      chunkBaseBytes: offset,
                      totalBytes: uploadSize,
                    },
                  },
                }));

                const queued = await telegramStorage.uploadCloudFile(partStaged.path, caption, null, 0, 0);
                tdFileIdForMap = queued.fileId;
                if (queued.fileId) tdFileToUploadFileId.set(queued.fileId, nextFile.id);

                set((prev) => ({
                  uploads: {
                    ...prev.uploads,
                    [nextFile.id]: {
                      ...prev.uploads[nextFile.id],
                      tempMessageId: queued.tempMessageId,
                      tdFileId: queued.fileId,
                    },
                  },
                }));

                const currentFile = get().files.find((f) => f.id === nextFile.id);
                if (!currentFile || currentFile.uploadStatus === 'paused') {
                  await telegramStorage.cancelUpload(queued.tempMessageId).catch(() => {});
                  break;
                }

                const completed = await new Promise<{
                  messageId: string;
                  fileId: number;
                  remoteId: string;
                  uniqueId: string;
                  thumbFileId: number;
                  thumbPath: string;
                  size: number;
                }>((resolve, reject) => {
                  pendingUploadWaiters.set(queued.tempMessageId, { fileId: nextFile.id, resolve, reject });
                });

                if (tdFileIdForMap) {
                  tdFileToUploadFileId.delete(tdFileIdForMap);
                  tdFileIdForMap = undefined;
                }

                uploadedChunks.push({
                  index: partIdx,
                  total: totalParts,
                  size: completed.size || partStaged.size || partLen,
                  telegramMessageId: completed.messageId,
                  telegramFileId: completed.fileId || queued.fileId,
                  telegramRemoteId: completed.remoteId,
                  telegramUniqueId: completed.uniqueId,
                });
              } finally {
                await nativeFiles.deleteLocalFile(partStaged.path).catch(() => {});
              }
            }

            if (uploadedChunks.length === totalParts) {
              set((prev) => {
                const nextUploads = { ...prev.uploads };
                delete nextUploads[nextFile.id];
                return {
                  uploads: nextUploads,
                  files: prev.files.map((f) =>
                    f.id === nextFile.id
                      ? {
                          ...f,
                          uploadStatus: 'backed_up',
                          telegramMessageId: uploadedChunks[0].telegramMessageId,
                          telegramFileId: uploadedChunks[0].telegramFileId,
                          telegramRemoteId: uploadedChunks[0].telegramRemoteId,
                          telegramUniqueId: uploadedChunks[0].telegramUniqueId,
                          size: uploadSize,
                          chunks: uploadedChunks,
                          stagedTemp: false,
                          error: undefined,
                        }
                      : f
                  ),
                };
              });
              speedTrackers.delete(nextFile.id);
              lastUploadUiAt.delete(nextFile.id);
              scheduleSave(get);
            }
            continue;
          }

          if (Platform.OS === 'android' && uploadLocalPath.startsWith('content://')) {
            const staged = await nativeFiles.stageContentUri(uploadLocalPath, nextFile.name);
            uploadLocalPath = staged.path;
            uploadSize = staged.size || uploadSize;
            isStagedTemp = staged.path.includes('upload-staging');
            set((prev) => ({
              files: prev.files.map((f) =>
                f.id === nextFile.id ? { ...f, localPath: uploadLocalPath, size: uploadSize, stagedTemp: isStagedTemp } : f
              ),
              uploads: {
                ...prev.uploads,
                [nextFile.id]: {
                  ...(prev.uploads[nextFile.id] ?? {
                    fileId: nextFile.id,
                    uploadedBytes: 0,
                    totalBytes: uploadSize,
                    progress: 0,
                    speedBps: 0,
                    remainingBytes: uploadSize,
                  }),
                  totalBytes: uploadSize,
                  remainingBytes: uploadSize,
                },
              },
            }));
          }

          // Re-check if user paused/cancelled during staging
          const afterStage = get().files.find((f) => f.id === nextFile.id);
          if (!afterStage || afterStage.uploadStatus === 'paused') {
            if (isStagedTemp) nativeFiles.deleteLocalFile(uploadLocalPath).catch(() => {});
            continue;
          }

          // Ensure thumbnail is ready if image/video
          let thumbPath = afterStage.localThumbPath ?? null;
          let thumbW = 0;
          let thumbH = 0;
          if (!thumbPath && (nextFile.mimeType.startsWith('image/') || nextFile.mimeType.startsWith('video/'))) {
            const generated = await nativeFiles.generateThumbnail(uploadLocalPath, nextFile.mimeType).catch(() => null);
            if (generated) {
              thumbPath = generated.path;
              thumbW = generated.width;
              thumbH = generated.height;
              set((prev) => ({
                files: prev.files.map((f) => (f.id === nextFile.id ? { ...f, localThumbPath: generated.path } : f)),
              }));
            }
          }

          const folderPath = folderPathFor(get().folders, nextFile.folderId);
          const caption = encodeMeta('PVLT2:', {
            v: 2,
            id: nextFile.id,
            name: nextFile.name,
            folderId: nextFile.folderId,
            folderPath,
            scope: nextFile.scope,
            mime: nextFile.mimeType,
            size: uploadSize,
            createdAt: nextFile.createdAt,
          });

          speedTrackers.set(nextFile.id, { lastBytes: 0, lastAt: Date.now(), emaBps: 0 });

          const queued = await telegramStorage.uploadCloudFile(uploadLocalPath, caption, thumbPath, thumbW, thumbH);
          tdFileIdForMap = queued.fileId;
          if (queued.fileId) tdFileToUploadFileId.set(queued.fileId, nextFile.id);

          set((prev) => ({
            uploads: {
              ...prev.uploads,
              [nextFile.id]: {
                ...(prev.uploads[nextFile.id] ?? {
                  fileId: nextFile.id,
                  uploadedBytes: 0,
                  totalBytes: uploadSize,
                  progress: 0,
                  speedBps: 0,
                  remainingBytes: uploadSize,
                }),
                tempMessageId: queued.tempMessageId,
                tdFileId: queued.fileId,
              },
            },
          }));

          // If user paused/cancelled while sendMessage was queueing
          const currentFile = get().files.find((f) => f.id === nextFile.id);
          if (!currentFile || currentFile.uploadStatus === 'paused') {
            await telegramStorage.cancelUpload(queued.tempMessageId).catch(() => {});
            continue;
          }

          const completed = await new Promise<{
            messageId: string;
            fileId: number;
            remoteId: string;
            uniqueId: string;
            thumbFileId: number;
            thumbPath: string;
            size: number;
          }>((resolve, reject) => {
            pendingUploadWaiters.set(queued.tempMessageId, { fileId: nextFile.id, resolve, reject });
          });

          // Mark Backed up only after Telegram confirms updateMessageSendSucceeded
          const stagedTempPath = isStagedTemp ? uploadLocalPath : undefined;
          set((prev) => {
            const nextUploads = { ...prev.uploads };
            delete nextUploads[nextFile.id];
            return {
              uploads: nextUploads,
              files: prev.files.map((f) =>
                f.id === nextFile.id
                  ? {
                      ...f,
                      uploadStatus: 'backed_up',
                      telegramMessageId: completed.messageId,
                      telegramFileId: completed.fileId || queued.fileId,
                      telegramRemoteId: completed.remoteId || f.telegramRemoteId,
                      telegramUniqueId: completed.uniqueId || f.telegramUniqueId,
                      thumbFileId: completed.thumbFileId || queued.thumbFileId,
                      localThumbPath: completed.thumbPath || f.localThumbPath,
                      size: completed.size || f.size,
                      localPath: f.stagedTemp ? undefined : f.localPath,
                      stagedTemp: false,
                      error: undefined,
                    }
                  : f
              ),
            };
          });
          if (tdFileIdForMap) tdFileToUploadFileId.delete(tdFileIdForMap);
          speedTrackers.delete(nextFile.id);
          lastUploadUiAt.delete(nextFile.id);
          scheduleSave(get);

          // Remove temporary upload-staging copy only if no other queue item references it
          if (stagedTempPath && !get().files.some((f) => f.id !== nextFile.id && f.localPath === stagedTempPath)) {
            nativeFiles.deleteLocalFile(stagedTempPath).catch(() => {});
          }
        } catch (err) {
          if (tdFileIdForMap) tdFileToUploadFileId.delete(tdFileIdForMap);
          const current = get().files.find((f) => f.id === nextFile.id);
          if (current && current.uploadStatus !== 'paused') {
            const msg = err instanceof Error ? err.message : 'Upload failed.';
            set((prev) => {
              const nextUploads = { ...prev.uploads };
              delete nextUploads[nextFile.id];
              return {
                uploads: nextUploads,
                files: prev.files.map((f) =>
                  f.id === nextFile.id ? { ...f, uploadStatus: 'failed', error: msg } : f
                ),
              };
            });
            speedTrackers.delete(nextFile.id);
            lastUploadUiAt.delete(nextFile.id);
            scheduleSave(get);
          }
        }
      }
      // Update cloud index snapshot cleanly after batch
      await get().publishIndexSnapshot().catch(() => {});
    } finally {
      pumpActive = false;
      set({ queueRunning: false });
      void nativeFiles.setTransferForeground(false);
    }
  }

  function queueExternalItems(
    items: { id: string; uri: string; name: string; mimeType: string; size: number; createdAt?: number }[],
    targetFolderId: string | null = null
  ): { added: number; skipped: number } {
    if (!items.length) return { added: 0, skipped: 0 };
    const existing = get().files;
    const existingMediaIds = new Set(existing.map((f) => f.sourceMediaId).filter(Boolean) as string[]);
    const existingNameSize = new Set(existing.map((f) => `${f.name.toLowerCase()}|${f.size || 0}`));

    const nowTs = Date.now();
    const fresh: CloudFile[] = [];
    let skipped = 0;

    items.forEach((item, i) => {
      const key = `${(item.name || '').toLowerCase()}|${item.size || 0}`;
      if (existingMediaIds.has(item.id) || (item.size > 0 && existingNameSize.has(key))) {
        skipped += 1;
        return;
      }
      existingMediaIds.add(item.id);
      existingNameSize.add(key);
      const mimeType = item.mimeType || 'application/octet-stream';
      fresh.push({
        id: uid(),
        folderId: targetFolderId,
        scope: scopeForMime(mimeType),
        name: item.name,
        mimeType,
        size: item.size || 0,
        createdAt: item.createdAt || nowTs - i,
        uploadStatus: 'pending',
        localPath: item.uri,
        sourceMediaId: item.id,
        stagedTemp: false,
      });
    });

    if (fresh.length > 0) {
      set((prev) => ({ files: [...fresh, ...prev.files] }));
      scheduleSave(get);
      scheduleLocalThumbnails(fresh.map((f) => f.id));
      triggerAutoUpload(300);
    }
    return { added: fresh.length, skipped };
  }

  return {
    hydrated: false,
    syncing: false,
    queueRunning: false,
    channelInfo: null,
    folders: [],
    files: [],
    deletedFileIds: [],
    deletedMessageIds: [],
    deletedFolderIds: [],
    pendingCloudDeletes: [],
    uploads: {},
    downloads: {},

    async hydrate() {
      attachNativeListeners();
      if (get().hydrated) return;
      try {
        const raw = await AsyncStorage.getItem(CLOUD_DB_KEY);
        let folders: CloudFolder[] = [];
        let files: CloudFile[] = [];
        let indexMessageId: string | undefined;
        let deletedFileIds: string[] = [];
        let deletedMessageIds: string[] = [];
        let deletedFolderIds: string[] = [];
        let pendingCloudDeletes: string[] = [];

        if (raw) {
          const parsed = JSON.parse(raw) as Partial<PersistedDb>;
          folders = Array.isArray(parsed.folders) ? parsed.folders : [];
          files = Array.isArray(parsed.files) ? parsed.files : [];
          indexMessageId = parsed.indexMessageId;
          deletedFileIds = Array.isArray(parsed.deletedFileIds) ? parsed.deletedFileIds : [];
          deletedMessageIds = Array.isArray(parsed.deletedMessageIds) ? parsed.deletedMessageIds : [];
          deletedFolderIds = Array.isArray(parsed.deletedFolderIds) ? parsed.deletedFolderIds : [];
          pendingCloudDeletes = Array.isArray(parsed.pendingCloudDeletes) ? parsed.pendingCloudDeletes : [];
        } else {
          // One-time migration from legacy local-only storage index if present
          const legacyRaw = await AsyncStorage.getItem(LEGACY_STORAGE_KEY);
          if (legacyRaw) {
            const legacy = JSON.parse(legacyRaw) as Array<{
              id: string;
              name: string;
              kind: 'folder' | 'file';
              category: 'gallery' | 'videos' | 'music' | 'files';
              mimeType: string;
              size: number;
              parentId: string | null;
              createdAt: number;
              uri?: string;
              favorite?: boolean;
            }>;
            if (Array.isArray(legacy)) {
              for (const item of legacy) {
                const scope: StorageScope =
                  item.category === 'gallery' || item.category === 'videos' ? 'photos' : 'files';
                if (item.kind === 'folder') {
                  folders.push({
                    id: item.id,
                    name: item.name,
                    parentId: item.parentId,
                    scope,
                    createdAt: item.createdAt,
                    favorite: item.favorite,
                  });
                } else {
                  files.push({
                    id: item.id,
                    folderId: item.parentId,
                    scope,
                    name: item.name,
                    mimeType: item.mimeType || 'application/octet-stream',
                    size: item.size || 0,
                    createdAt: item.createdAt,
                    uploadStatus: 'pending',
                    localPath: item.uri,
                    localThumbPath: item.mimeType?.startsWith('image/') ? item.uri : undefined,
                  });
                }
              }
            }
          }
        }

        // Recovery after app restart / Android kill: reset any interrupted 'uploading' items to 'pending'
        const recoveredFiles = files.map((f) =>
          f.uploadStatus === 'uploading'
            ? { ...f, uploadStatus: f.telegramMessageId ? ('backed_up' as const) : ('pending' as const) }
            : f
        );

        set({
          hydrated: true,
          folders,
          files: recoveredFiles,
          indexMessageId,
          deletedFileIds,
          deletedMessageIds,
          deletedFolderIds,
          pendingCloudDeletes,
        });
        await saveImmediate(get);

        if (Platform.OS === 'android') {
          await get().refreshChannelInfo().catch(() => null);
          void flushPendingCloudDeletes();
          triggerAutoUpload(800);
        }
      } catch {
        set({ hydrated: true });
      }
    },

    async refreshChannelInfo() {
      if (Platform.OS !== 'android') return null;
      try {
        const status = await telegramStorage.getStatus();
        if (!status.authorized) {
          set({ channelInfo: null });
          return null;
        }
        const info = await telegramStorage.getStorageChannelInfo();
        set({ channelInfo: info });
        return info;
      } catch {
        return null;
      }
    },

    async ensureChannel() {
      const status = await telegramStorage.getStatus();
      if (!status.nativeLibraryReady || !status.authorized) {
        throw new Error('Connect and verify your Telegram account first.');
      }
      const info = await telegramStorage.ensureStorageChannel('PattuVault Storage');
      set({ channelInfo: info });
      return info;
    },

    async publishIndexSnapshot() {
      if (Platform.OS !== 'android') return;
      const status = await telegramStorage.getStatus();
      if (!status.authorized) return;
      await get().ensureChannel();
      const s = get();
      const payload = {
        v: 1,
        updatedAt: Date.now(),
        folders: s.folders,
        deletedFileIds: s.deletedFileIds.slice(-1500),
        deletedMessageIds: s.deletedMessageIds.slice(-1500),
        deletedFolderIds: s.deletedFolderIds.slice(-500),
        mappings: s.files
          .filter((f) => f.uploadStatus === 'backed_up' && f.telegramMessageId)
          .map((f) => ({
            id: f.id,
            m: f.telegramMessageId,
            fid: f.folderId,
            sc: f.scope,
            n: f.name,
          })),
      };
      const text = encodeMeta('PVLT_INDEX_V1:', payload);
      const oldId = s.indexMessageId;
      const res = await telegramStorage.sendTextMessage(text);
      set({ indexMessageId: res.messageId });
      await saveImmediate(get);
      if (oldId && oldId !== res.messageId) {
        telegramStorage.deleteMessage(oldId).catch(() => {});
      }
    },

    async syncFromChannel() {
      set({ syncing: true });
      try {
        await get().ensureChannel();
        await flushPendingCloudDeletes();

        const allMessages = [];
        const seenIds = new Set<string>();
        let fromId = '0';
        for (let page = 0; page < 50; page += 1) {
          const res = await telegramStorage.listChannelMessages(fromId, 100);
          if (!res.messages.length) break;
          let addedAny = false;
          for (const m of res.messages) {
            if (!seenIds.has(m.messageId)) {
              seenIds.add(m.messageId);
              allMessages.push(m);
              addedAny = true;
            }
          }
          if (!addedAny || res.nextFromMessageId === '0' || res.nextFromMessageId === fromId) break;
          fromId = res.nextFromMessageId;
        }

        const deletedFileSet = new Set(get().deletedFileIds);
        const deletedMsgSet = new Set(get().deletedMessageIds);
        const deletedFolderSet = new Set(get().deletedFolderIds);

        let currentFolders = [...get().folders];
        let currentFiles = [...get().files];
        let added = 0;
        let updated = 0;
        let latestIndexId: string | undefined = get().indexMessageId;

        // 1. Apply latest PVLT_INDEX_V1 snapshot (including cloud delete tombstones)
        for (const msg of allMessages) {
          if (deletedMsgSet.has(msg.messageId)) continue;
          const idx = decodeMeta<{
            v: number;
            folders?: CloudFolder[];
            deletedFileIds?: string[];
            deletedMessageIds?: string[];
            deletedFolderIds?: string[];
            mappings?: { id: string; m: string; fid: string | null; sc: StorageScope; n: string }[];
          }>(msg.caption, 'PVLT_INDEX_V1:');
          if (idx) {
            latestIndexId = msg.messageId;
            if (Array.isArray(idx.deletedFileIds)) idx.deletedFileIds.forEach((id) => deletedFileSet.add(id));
            if (Array.isArray(idx.deletedMessageIds)) idx.deletedMessageIds.forEach((id) => deletedMsgSet.add(id));
            if (Array.isArray(idx.deletedFolderIds)) idx.deletedFolderIds.forEach((id) => deletedFolderSet.add(id));
            if (Array.isArray(idx.folders)) {
              const existingIds = new Set(currentFolders.map((f) => f.id));
              for (const f of idx.folders) {
                if (!deletedFolderSet.has(f.id) && !existingIds.has(f.id)) {
                  currentFolders.push(f);
                  existingIds.add(f.id);
                }
              }
            }
            break;
          }
        }
        currentFolders = currentFolders.filter((f) => !deletedFolderSet.has(f.id));
        const staleCloudMsgsToDelete: string[] = [];

        // Helper to ensure folder path exists if index wasn't present
        const ensurePathFolders = (pathStr: string, scope: StorageScope): string | null => {
          const parts = pathStr.split('/').map((x) => x.trim()).filter(Boolean);
          let parentId: string | null = null;
          for (const part of parts) {
            const existing = currentFolders.find(
              (f) => f.parentId === parentId && f.scope === scope && f.name === part
            );
            if (existing) {
              parentId = existing.id;
            } else {
              const created: CloudFolder = {
                id: uid(),
                name: part,
                parentId,
                scope,
                createdAt: Date.now(),
              };
              currentFolders.push(created);
              parentId = created.id;
            }
          }
          return parentId;
        };

        // 2. Reconcile cloud messages, deleting & skipping any tombstoned items
        for (const msg of allMessages) {
          if (msg.caption.startsWith('PVLT_INDEX_V1:') || msg.caption.startsWith('PVLT_APP_BACKUP_V1:')) continue;
          const v2 = decodeMeta<{
            v: number;
            id: string;
            name: string;
            folderId: string | null;
            folderPath?: string;
            scope?: StorageScope;
            mime?: string;
            size?: number;
            createdAt?: number;
            chunkIndex?: number;
            chunkTotal?: number;
            partSize?: number;
          }>(msg.caption, 'PVLT2:');
          const v1 = !v2 ? decodeMeta<{ name: string; path: string; kind: string }>(msg.caption, 'PVLT1:') : null;

          if (deletedMsgSet.has(msg.messageId) || (v2?.id && deletedFileSet.has(v2.id)) || deletedFileSet.has(`tg-${msg.messageId}`)) {
            staleCloudMsgsToDelete.push(msg.messageId);
            continue;
          }
          if (v2?.folderId && deletedFolderSet.has(v2.folderId)) {
            staleCloudMsgsToDelete.push(msg.messageId);
            continue;
          }

          if (v1?.kind === 'folder') {
            ensurePathFolders([v1.path, v1.name].filter(Boolean).join('/'), 'files');
            continue;
          }

          if (!msg.fileId && !msg.remoteId) continue;

          const name = v2?.name || v1?.name || msg.fileName || `Telegram_${msg.messageId}`;
          const mimeType = v2?.mime || msg.mimeType || 'application/octet-stream';
          const scope: StorageScope = v2?.scope || scopeForMime(mimeType);
          let folderId: string | null = v2?.folderId ?? null;
          if (folderId && !currentFolders.some((f) => f.id === folderId)) {
            folderId = v2?.folderPath ? ensurePathFolders(v2.folderPath, scope) : null;
          } else if (!folderId && v1?.path) {
            folderId = ensurePathFolders(v1.path, scope);
          }

          const existingIdx = currentFiles.findIndex(
            (f) => f.telegramMessageId === msg.messageId || (v2?.id && f.id === v2.id)
          );
          const isChunked = typeof v2?.chunkTotal === 'number' && v2.chunkTotal > 1 && typeof v2.chunkIndex === 'number';
          const chunkRec: CloudFileChunk | null = isChunked
            ? {
                index: v2!.chunkIndex!,
                total: v2!.chunkTotal!,
                size: v2?.partSize || msg.size || 0,
                telegramMessageId: msg.messageId,
                telegramFileId: msg.fileId,
                telegramRemoteId: msg.remoteId,
                telegramUniqueId: msg.uniqueId,
              }
            : null;

          if (existingIdx >= 0) {
            const cur = currentFiles[existingIdx];
            const mergedChunks = chunkRec
              ? [
                  ...(cur.chunks ?? []).filter((c) => c.index !== chunkRec.index),
                  chunkRec,
                ].sort((a, b) => a.index - b.index)
              : cur.chunks;
            currentFiles[existingIdx] = {
              ...cur,
              telegramMessageId: !chunkRec || chunkRec.index === 0 ? msg.messageId : cur.telegramMessageId || msg.messageId,
              telegramFileId: !chunkRec || chunkRec.index === 0 ? (msg.fileId || cur.telegramFileId) : cur.telegramFileId,
              telegramRemoteId: !chunkRec || chunkRec.index === 0 ? (msg.remoteId || cur.telegramRemoteId) : cur.telegramRemoteId,
              telegramUniqueId: !chunkRec || chunkRec.index === 0 ? (msg.uniqueId || cur.telegramUniqueId) : cur.telegramUniqueId,
              thumbFileId: msg.thumbFileId || cur.thumbFileId,
              localThumbPath: msg.thumbLocalPath || cur.localThumbPath,
              localPath: !chunkRec && msg.isDownloadingCompleted && msg.localPath ? msg.localPath : cur.localPath,
              chunks: mergedChunks,
              uploadStatus: 'backed_up',
            };
            updated += 1;
          } else {
            currentFiles.push({
              id: v2?.id || `tg-${msg.messageId}`,
              telegramMessageId: msg.messageId,
              telegramFileId: msg.fileId,
              telegramRemoteId: msg.remoteId,
              telegramUniqueId: msg.uniqueId,
              thumbFileId: msg.thumbFileId || undefined,
              folderId,
              scope,
              name,
              mimeType,
              size: v2?.size || msg.size || 0,
              createdAt: v2?.createdAt || (msg.date ? msg.date * 1000 : Date.now()),
              uploadStatus: 'backed_up',
              chunks: chunkRec ? [chunkRec] : undefined,
              localPath: !chunkRec && msg.isDownloadingCompleted && msg.localPath ? msg.localPath : undefined,
              localThumbPath: msg.thumbLocalPath || undefined,
            });
            added += 1;
          }
        }

        if (staleCloudMsgsToDelete.length > 0) {
          staleCloudMsgsToDelete.forEach((id) => deletedMsgSet.add(id));
          await telegramStorage.deleteMessages(staleCloudMsgsToDelete).catch(() => {});
        }

        set({
          folders: currentFolders,
          files: currentFiles,
          indexMessageId: latestIndexId,
          deletedFileIds: Array.from(deletedFileSet).slice(-1500),
          deletedMessageIds: Array.from(deletedMsgSet).slice(-1500),
          deletedFolderIds: Array.from(deletedFolderSet).slice(-500),
        });
        await saveImmediate(get);
        return { added, updated };
      } finally {
        set({ syncing: false });
      }
    },

    createFolder(name, parentId, scope) {
      const folder: CloudFolder = {
        id: uid(),
        name: name.trim(),
        parentId,
        scope,
        createdAt: Date.now(),
      };
      set((prev) => ({ folders: [...prev.folders, folder] }));
      scheduleSave(get);
      get().publishIndexSnapshot().catch(() => {});
      return folder;
    },

    renameFolder(folderId, newName) {
      const clean = newName.trim();
      if (!clean) return;
      set((prev) => ({
        folders: prev.folders.map((f) => (f.id === folderId ? { ...f, name: clean } : f)),
      }));
      scheduleSave(get);
      get().publishIndexSnapshot().catch(() => {});
    },

    moveFolder(folderId, newParentId) {
      if (folderId === newParentId) return;
      // Prevent moving a folder into its own descendant
      const byId = new Map(get().folders.map((f) => [f.id, f]));
      let cur = newParentId;
      while (cur) {
        if (cur === folderId) return;
        cur = byId.get(cur)?.parentId ?? null;
      }
      set((prev) => ({
        folders: prev.folders.map((f) => (f.id === folderId ? { ...f, parentId: newParentId } : f)),
      }));
      scheduleSave(get);
      get().publishIndexSnapshot().catch(() => {});
    },

    toggleFolderFavorite(folderId) {
      set((prev) => ({
        folders: prev.folders.map((f) => (f.id === folderId ? { ...f, favorite: !f.favorite } : f)),
      }));
      scheduleSave(get);
    },

    async deleteFolder(folderId, deleteCloudOriginals) {
      const folders = get().folders;
      const folderIds = new Set<string>([folderId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const f of folders) {
          if (f.parentId && folderIds.has(f.parentId) && !folderIds.has(f.id)) {
            folderIds.add(f.id);
            changed = true;
          }
        }
      }
      const victimFiles = get().files.filter((f) => f.folderId && folderIds.has(f.folderId));
      await get().deleteFiles(victimFiles.map((f) => f.id), deleteCloudOriginals);
      set((prev) => ({
        folders: prev.folders.filter((f) => !folderIds.has(f.id)),
        deletedFolderIds: Array.from(new Set([...prev.deletedFolderIds, ...folderIds])).slice(-500),
      }));
      await saveImmediate(get);
      await get().publishIndexSnapshot().catch(() => {});
    },

    async addPickedFiles(targetFolderId, scope, pickerType = '*/*') {
      const result = await DocumentPicker.getDocumentAsync({
        multiple: true,
        copyToCacheDirectory: false,
        type: pickerType,
      });
      if (result.canceled || !result.assets.length) return 0;

      const nowTs = Date.now();
      const added: CloudFile[] = result.assets.map((asset, i) => {
        const mimeType = inferPickedMime(asset.name, asset.mimeType);
        const resolvedScope = scope ?? scopeForMime(mimeType);
        return {
          id: uid(),
          folderId: targetFolderId,
          scope: resolvedScope,
          name: asset.name || 'file',
          mimeType,
          size: asset.size || 0,
          createdAt: nowTs - i,
          uploadStatus: 'pending',
          localPath: asset.uri,
          stagedTemp: false,
        };
      });

      set((prev) => ({ files: [...added, ...prev.files] }));
      scheduleSave(get);
      scheduleLocalThumbnails(added.map((f) => f.id));
      triggerAutoUpload(350);
      return added.length;
    },

    async addPickedFolder(targetParentId, scope) {
      const picked = await nativeFiles.pickDirectoryTree();
      if (!picked.length) return 0;

      const folderMap = new Map<string, string>();
      const newFolders: CloudFolder[] = [];
      const existingFolders = [...get().folders];

      const ensureDir = (relDir: string): string | null => {
        const parts = relDir.split('/').map((x) => x.trim()).filter(Boolean);
        let parentId = targetParentId;
        let acc = '';
        for (const part of parts) {
          acc = acc ? `${acc}/${part}` : part;
          const mapped = folderMap.get(acc);
          if (mapped) {
            parentId = mapped;
            continue;
          }
          const existing = existingFolders.find(
            (f) => f.parentId === parentId && f.scope === scope && f.name === part
          );
          if (existing) {
            folderMap.set(acc, existing.id);
            parentId = existing.id;
          } else {
            const created: CloudFolder = {
              id: uid(),
              name: part,
              parentId,
              scope,
              createdAt: Date.now(),
            };
            newFolders.push(created);
            existingFolders.push(created);
            folderMap.set(acc, created.id);
            parentId = created.id;
          }
        }
        return parentId;
      };

      const nowTs = Date.now();
      const newFiles: CloudFile[] = picked.map((item, i) => {
        const mimeType = item.mimeType || 'application/octet-stream';
        return {
          id: uid(),
          folderId: ensureDir(item.relativeDir),
          scope: scopeForMime(mimeType),
          name: item.name,
          mimeType,
          size: item.size || 0,
          createdAt: nowTs - i,
          uploadStatus: 'pending',
          localPath: item.uri,
          stagedTemp: false,
        };
      });

      set((prev) => ({
        folders: [...prev.folders, ...newFolders],
        files: [...newFiles, ...prev.files],
      }));
      scheduleSave(get);
      scheduleLocalThumbnails(newFiles.map((f) => f.id));
      triggerAutoUpload(350);
      return newFiles.length;
    },

    addPhoneMediaToQueue(items, targetFolderId = null) {
      return queueExternalItems(
        items.map((item) => ({
          id: item.id,
          uri: item.uri,
          name: item.name || `media_${item.id}`,
          mimeType: item.mimeType || (item.durationMs > 0 ? 'video/mp4' : 'image/jpeg'),
          size: item.size || 0,
          createdAt: item.dateAdded,
        })),
        targetFolderId
      );
    },

    addDeviceDocumentsToQueue(items, targetFolderId = null) {
      return queueExternalItems(
        items.map((item) => ({
          id: item.id,
          uri: item.uri,
          name: item.name || `doc_${item.id}`,
          mimeType: item.mimeType || 'application/octet-stream',
          size: item.size || 0,
          createdAt: item.dateModified,
        })),
        targetFolderId
      );
    },

    async startBackup() {
      await get().ensureChannel();
      await pumpQueue();
    },

    async pauseUpload(fileId) {
      const rt = get().uploads[fileId];
      if (rt?.tempMessageId) {
        pendingUploadWaiters.delete(rt.tempMessageId);
        await telegramStorage.cancelUpload(rt.tempMessageId).catch(() => {});
      }
      speedTrackers.delete(fileId);
      set((prev) => {
        const nextUploads = { ...prev.uploads };
        delete nextUploads[fileId];
        return {
          uploads: nextUploads,
          files: prev.files.map((f) =>
            f.id === fileId && f.uploadStatus !== 'backed_up' ? { ...f, uploadStatus: 'paused' } : f
          ),
        };
      });
      scheduleSave(get);
    },

    resumeUpload(fileId) {
      set((prev) => ({
        files: prev.files.map((f) =>
          f.id === fileId && (f.uploadStatus === 'paused' || f.uploadStatus === 'failed')
            ? { ...f, uploadStatus: 'pending', error: undefined }
            : f
        ),
      }));
      scheduleSave(get);
      void pumpQueue();
    },

    async cancelUpload(fileId) {
      const target = get().files.find((f) => f.id === fileId);
      const rt = get().uploads[fileId];
      if (rt?.tempMessageId) {
        pendingUploadWaiters.delete(rt.tempMessageId);
        await telegramStorage.cancelUpload(rt.tempMessageId).catch(() => {});
      }
      speedTrackers.delete(fileId);
      if (target?.stagedTemp && target.localPath) {
        nativeFiles.deleteLocalFile(target.localPath).catch(() => {});
      }
      set((prev) => {
        const nextUploads = { ...prev.uploads };
        delete nextUploads[fileId];
        return {
          uploads: nextUploads,
          files: prev.files.filter((f) => !(f.id === fileId && f.uploadStatus !== 'backed_up')),
        };
      });
      await saveImmediate(get);
    },

    retryUpload(fileId) {
      get().resumeUpload(fileId);
    },

    async pauseAllUploads() {
      const active = Object.values(get().uploads);
      for (const rt of active) {
        if (rt.tempMessageId) {
          pendingUploadWaiters.delete(rt.tempMessageId);
          await telegramStorage.cancelUpload(rt.tempMessageId).catch(() => {});
        }
        speedTrackers.delete(rt.fileId);
      }
      set((prev) => ({
        uploads: {},
        files: prev.files.map((f) =>
          f.uploadStatus === 'pending' || f.uploadStatus === 'uploading'
            ? { ...f, uploadStatus: 'paused' }
            : f
        ),
      }));
      await saveImmediate(get);
    },

    resumeAllUploads() {
      set((prev) => ({
        files: prev.files.map((f) =>
          f.uploadStatus === 'paused' ? { ...f, uploadStatus: 'pending', error: undefined } : f
        ),
      }));
      scheduleSave(get);
      void pumpQueue();
    },

    async cancelAllUploads() {
      const active = Object.values(get().uploads);
      for (const rt of active) {
        if (rt.tempMessageId) {
          pendingUploadWaiters.delete(rt.tempMessageId);
          await telegramStorage.cancelUpload(rt.tempMessageId).catch(() => {});
        }
        speedTrackers.delete(rt.fileId);
      }
      const victims = get().files.filter((f) => f.uploadStatus !== 'backed_up');
      for (const f of victims) {
        if (f.stagedTemp && f.localPath && !get().files.some((other) => other.uploadStatus === 'backed_up' && other.localPath === f.localPath)) {
          nativeFiles.deleteLocalFile(f.localPath).catch(() => {});
        }
      }
      set((prev) => ({
        uploads: {},
        files: prev.files.filter((f) => f.uploadStatus === 'backed_up'),
      }));
      await saveImmediate(get);
    },

    retryFailedUploads() {
      set((prev) => ({
        files: prev.files.map((f) =>
          f.uploadStatus === 'failed' ? { ...f, uploadStatus: 'pending', error: undefined } : f
        ),
      }));
      scheduleSave(get);
      void pumpQueue();
    },

    async renameFile(fileId, newName) {
      const clean = newName.trim();
      if (!clean) return;
      const target = get().files.find((f) => f.id === fileId);
      if (!target) return;

      if (target.telegramMessageId && target.uploadStatus === 'backed_up') {
        const folderPath = folderPathFor(get().folders, target.folderId);
        const caption = encodeMeta('PVLT2:', {
          v: 2,
          id: target.id,
          name: clean,
          folderId: target.folderId,
          folderPath,
          scope: target.scope,
          mime: target.mimeType,
          size: target.size,
          createdAt: target.createdAt,
        });
        await telegramStorage.updateMessageCaption(target.telegramMessageId, caption).catch(() => {});
      }

      set((prev) => ({
        files: prev.files.map((f) => (f.id === fileId ? { ...f, name: clean } : f)),
      }));
      await saveImmediate(get);
      get().publishIndexSnapshot().catch(() => {});
    },

    async moveFile(fileId, newFolderId) {
      const target = get().files.find((f) => f.id === fileId);
      if (!target) return;

      if (target.telegramMessageId && target.uploadStatus === 'backed_up') {
        const folderPath = folderPathFor(get().folders, newFolderId);
        const caption = encodeMeta('PVLT2:', {
          v: 2,
          id: target.id,
          name: target.name,
          folderId: newFolderId,
          folderPath,
          scope: target.scope,
          mime: target.mimeType,
          size: target.size,
          createdAt: target.createdAt,
        });
        await telegramStorage.updateMessageCaption(target.telegramMessageId, caption).catch(() => {});
      }

      set((prev) => ({
        files: prev.files.map((f) => (f.id === fileId ? { ...f, folderId: newFolderId } : f)),
      }));
      await saveImmediate(get);
      get().publishIndexSnapshot().catch(() => {});
    },

    async copyFiles(fileIds, targetFolderId) {
      const idSet = new Set(fileIds);
      const sources = get().files.filter((f) => idSet.has(f.id));
      if (!sources.length) return 0;

      const copies: CloudFile[] = sources.map((src) => ({
        ...src,
        id: uid(),
        folderId: targetFolderId,
        createdAt: Date.now(),
        // Keep cloud file references for backed-up copies without sharing message deletion ownership
        telegramMessageId: undefined,
        uploadStatus: src.uploadStatus === 'uploading' ? 'pending' : src.uploadStatus,
        error: undefined,
      }));

      set((prev) => ({ files: [...copies, ...prev.files] }));
      await saveImmediate(get);
      get().publishIndexSnapshot().catch(() => {});
      return copies.length;
    },

    async queueFilesForBackup(fileIds) {
      const idSet = new Set(fileIds);
      let queued = 0;
      set((prev) => ({
        files: prev.files.map((f) => {
          if (!idSet.has(f.id) || f.uploadStatus === 'backed_up') return f;
          queued += 1;
          return f.uploadStatus === 'uploading' ? f : { ...f, uploadStatus: 'pending', error: undefined };
        }),
      }));
      if (queued > 0) {
        await saveImmediate(get);
        void get().startBackup().catch(() => {});
      }
      return queued;
    },

    async deleteFiles(fileIds, deleteCloudOriginals) {
      const setIds = new Set(fileIds);
      const targets = get().files.filter((f) => setIds.has(f.id));
      const newDeletedFileIds = new Set(get().deletedFileIds);
      const newDeletedMsgIds = new Set(get().deletedMessageIds);
      const cloudMsgIdsToDelete = new Set<string>(deleteCloudOriginals ? get().pendingCloudDeletes : []);
      const deletedUniqueIds = new Set<string>();

      for (const f of targets) {
        newDeletedFileIds.add(f.id);
        if (f.telegramMessageId) {
          newDeletedMsgIds.add(f.telegramMessageId);
          if (deleteCloudOriginals) cloudMsgIdsToDelete.add(f.telegramMessageId);
        }
        f.chunks?.forEach((c) => {
          if (c.telegramMessageId) {
            newDeletedMsgIds.add(c.telegramMessageId);
            if (deleteCloudOriginals) cloudMsgIdsToDelete.add(c.telegramMessageId);
          }
        });
        if (f.telegramUniqueId) deletedUniqueIds.add(f.telegramUniqueId);
        const rt = get().uploads[f.id];
        if (rt?.tempMessageId) {
          pendingUploadWaiters.delete(rt.tempMessageId);
          await telegramStorage.cancelUpload(rt.tempMessageId).catch(() => {});
        }
        if (f.stagedTemp && f.localPath && !get().files.some((other) => !setIds.has(other.id) && other.localPath === f.localPath)) {
          nativeFiles.deleteLocalFile(f.localPath).catch(() => {});
        }
      }

      // Remove locally immediately & persist tombstones so Retrieve can never restore deleted files
      set((prev) => ({
        files: prev.files.filter((f) => !setIds.has(f.id)),
        deletedFileIds: Array.from(newDeletedFileIds).slice(-1500),
        deletedMessageIds: Array.from(newDeletedMsgIds).slice(-1500),
        pendingCloudDeletes: Array.from(cloudMsgIdsToDelete),
      }));
      await saveImmediate(get);

      if (deleteCloudOriginals && Platform.OS === 'android') {
        try {
          const status = await telegramStorage.getStatus();
          if (status.authorized && status.nativeLibraryReady) {
            await get().ensureChannel();
            // Also find any duplicate or older copies in Telegram channel matching deleted file IDs / unique IDs
            if (targets.some((t) => t.uploadStatus === 'backed_up' || t.telegramMessageId || t.telegramUniqueId)) {
              try {
                let fromId = '0';
                const seenScan = new Set<string>();
                for (let page = 0; page < 20; page += 1) {
                  const res = await telegramStorage.listChannelMessages(fromId, 100);
                  if (!res.messages.length) break;
                  let addedAny = false;
                  for (const m of res.messages) {
                    if (seenScan.has(m.messageId)) continue;
                    seenScan.add(m.messageId);
                    addedAny = true;
                    const v2 = decodeMeta<{ id?: string }>(m.caption, 'PVLT2:');
                    if (
                      newDeletedMsgIds.has(m.messageId) ||
                      (v2?.id && setIds.has(v2.id)) ||
                      (m.uniqueId && deletedUniqueIds.has(m.uniqueId))
                    ) {
                      cloudMsgIdsToDelete.add(m.messageId);
                      newDeletedMsgIds.add(m.messageId);
                    }
                  }
                  if (!addedAny || res.nextFromMessageId === '0' || res.nextFromMessageId === fromId) break;
                  fromId = res.nextFromMessageId;
                }
              } catch { /* proceed with direct message IDs already collected */ }
            }

            const idsToRevoke = Array.from(cloudMsgIdsToDelete);
            if (idsToRevoke.length > 0) {
              await telegramStorage.deleteMessages(idsToRevoke);
            }
            set((prev) => ({
              deletedMessageIds: Array.from(newDeletedMsgIds).slice(-1500),
              pendingCloudDeletes: prev.pendingCloudDeletes.filter((id) => !cloudMsgIdsToDelete.has(id)),
            }));
            await saveImmediate(get);
            await get().publishIndexSnapshot().catch(() => {});
          }
        } catch {
          // Leave pendingCloudDeletes intact so flushPendingCloudDeletes retries when online
        }
      }
    },

    async downloadFile(fileId) {
      const file = get().files.find((f) => f.id === fileId);
      if (!file) return null;

      if (file.localPath) {
        if (file.localPath.startsWith('content://')) return file.localPath;
        try {
          const info = await FileSystem.getInfoAsync(file.localPath.startsWith('file://') ? file.localPath : `file://${file.localPath}`);
          if (info.exists) return file.localPath;
        } catch { /* fall through to cloud download */ }
      }

      if (Platform.OS !== 'android') {
        throw new Error('Telegram downloads require the Android TDLib runtime.');
      }

      if (file.chunks && file.chunks.length > 1) {
        const sortedChunks = [...file.chunks].sort((a, b) => a.index - b.index);
        const partPaths: string[] = [];
        let downloadedAccum = 0;

        set((prev) => ({
          downloads: {
            ...prev.downloads,
            [fileId]: {
              fileId,
              status: 'downloading',
              downloadedBytes: 0,
              totalBytes: file.size,
              progress: 0,
            },
          },
        }));

        try {
          for (const chunk of sortedChunks) {
            let chunkTdId = chunk.telegramFileId;
            if (!chunkTdId && chunk.telegramRemoteId) {
              const resolved = await telegramStorage.getRemoteFile(chunk.telegramRemoteId);
              chunkTdId = resolved.fileId;
            }
            if (!chunkTdId) throw new Error(`Missing Telegram file reference for part ${chunk.index + 1}.`);
            tdFileToDownloadFileId.set(chunkTdId, fileId);
            const initial = await telegramStorage.downloadFile(chunkTdId);
            const partPath =
              initial.isDownloadingCompleted && initial.localPath
                ? initial.localPath
                : await new Promise<string>((resolve, reject) => {
                    pendingDownloadWaiters.set(chunkTdId!, { resolve, reject });
                  });
            tdFileToDownloadFileId.delete(chunkTdId);
            partPaths.push(partPath);
            downloadedAccum += chunk.size || 0;
            set((prev) => ({
              downloads: {
                ...prev.downloads,
                [fileId]: {
                  fileId,
                  tdFileId: chunkTdId,
                  status: 'downloading',
                  downloadedBytes: Math.min(file.size, downloadedAccum),
                  totalBytes: file.size,
                  progress: file.size > 0 ? Math.min(0.98, downloadedAccum / file.size) : 0.5,
                },
              },
            }));
          }

          const merged = await nativeFiles.mergeFileChunks(partPaths, file.name);
          set((prev) => ({
            downloads: {
              ...prev.downloads,
              [fileId]: {
                fileId,
                status: 'completed',
                downloadedBytes: merged.size || file.size,
                totalBytes: merged.size || file.size,
                progress: 1,
                localPath: merged.path,
              },
            },
            files: prev.files.map((f) => (f.id === fileId ? { ...f, localPath: merged.path } : f)),
          }));
          scheduleSave(get);
          return merged.path;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Download failed.';
          set((prev) => ({
            downloads: {
              ...prev.downloads,
              [fileId]: {
                ...(prev.downloads[fileId] ?? { fileId, downloadedBytes: 0, totalBytes: file.size, progress: 0 }),
                status: 'failed',
                error: msg,
              },
            },
          }));
          throw err;
        }
      }

      let tdFileId = file.telegramFileId;
      if (!tdFileId && file.telegramRemoteId) {
        const resolved = await telegramStorage.getRemoteFile(file.telegramRemoteId);
        tdFileId = resolved.fileId;
      }
      if (!tdFileId) {
        throw new Error('This file is not backed up to Telegram yet.');
      }

      if (tdFileId) tdFileToDownloadFileId.set(tdFileId, fileId);
      set((prev) => ({
        downloads: {
          ...prev.downloads,
          [fileId]: {
            fileId,
            tdFileId,
            status: 'downloading',
            downloadedBytes: 0,
            totalBytes: file.size,
            progress: 0,
          },
        },
        files: prev.files.map((f) => (f.id === fileId ? { ...f, telegramFileId: tdFileId } : f)),
      }));

      try {
        const initial = await telegramStorage.downloadFile(tdFileId);
        if (initial.isDownloadingCompleted && initial.localPath) {
          set((prev) => ({
            downloads: {
              ...prev.downloads,
              [fileId]: {
                fileId,
                tdFileId,
                status: 'completed',
                downloadedBytes: file.size,
                totalBytes: file.size,
                progress: 1,
                localPath: initial.localPath,
              },
            },
            files: prev.files.map((f) => (f.id === fileId ? { ...f, localPath: initial.localPath } : f)),
          }));
          scheduleSave(get);
          return initial.localPath;
        }

        const localPath = await new Promise<string>((resolve, reject) => {
          pendingDownloadWaiters.set(tdFileId!, { resolve, reject });
        });
        return localPath;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Download failed.';
        set((prev) => ({
          downloads: {
            ...prev.downloads,
            [fileId]: {
              ...(prev.downloads[fileId] ?? { fileId, downloadedBytes: 0, totalBytes: file.size, progress: 0 }),
              status: 'failed',
              error: msg,
            },
          },
        }));
        throw err;
      }
    },

    async pauseDownload(fileId) {
      const dl = get().downloads[fileId];
      if (!dl?.tdFileId) return;
      pendingDownloadWaiters.delete(dl.tdFileId);
      tdFileToDownloadFileId.delete(dl.tdFileId);
      await telegramStorage.pauseDownload(dl.tdFileId).catch(() => {});
      set((prev) => ({
        downloads: {
          ...prev.downloads,
          [fileId]: { ...dl, status: 'paused' },
        },
      }));
    },

    async retryDownload(fileId) {
      return get().downloadFile(fileId);
    },

    async downloadFolderAsZip(folderId, folderName) {
      const folders = get().folders;
      const byId = new Map(folders.map((f) => [f.id, f]));
      const scopeIds = new Set<string>([folderId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const f of folders) {
          if (f.parentId && scopeIds.has(f.parentId) && !scopeIds.has(f.id)) {
            scopeIds.add(f.id);
            changed = true;
          }
        }
      }

      const targets = get().files.filter((f) => f.folderId && scopeIds.has(f.folderId));
      if (!targets.length) throw new Error('This folder has no files to ZIP yet.');

      const relPathFromRoot = (fid: string | null): string => {
        const parts: string[] = [];
        let cur = fid;
        while (cur && cur !== folderId) {
          const f = byId.get(cur);
          if (!f) break;
          parts.unshift(f.name);
          cur = f.parentId;
        }
        return parts.join('/');
      };

      const zipEntries: { path: string; archivePath: string }[] = [];
      for (const file of targets) {
        const local = await get().downloadFile(file.id);
        if (local) {
          const sub = relPathFromRoot(file.folderId);
          zipEntries.push({
            path: local,
            archivePath: sub ? `${sub}/${file.name}` : file.name,
          });
        }
      }
      if (!zipEntries.length) throw new Error('No downloadable files found in this folder.');

      const zip = await nativeFiles.createZipArchive(zipEntries, folderName || 'PattuVault');
      const uri = zip.path.startsWith('file://') ? zip.path : `file://${zip.path}`;
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'application/zip', dialogTitle: `${folderName}.zip` });
      }
      return zip.path;
    },

    async ensureThumbnail(fileId) {
      const file = get().files.find((f) => f.id === fileId);
      if (!file || file.localThumbPath || !file.thumbFileId || Platform.OS !== 'android') return;
      if (inFlightThumbIds.has(fileId)) return;
      inFlightThumbIds.add(fileId);
      thumbQueue.push(fileId);

      const pumpThumbs = async () => {
        while (activeThumbWorkers < 3 && thumbQueue.length > 0) {
          const nextId = thumbQueue.shift()!;
          activeThumbWorkers += 1;
          try {
            const target = get().files.find((f) => f.id === nextId);
            if (target && !target.localThumbPath && target.thumbFileId) {
              const res = await telegramStorage.downloadFile(target.thumbFileId);
              if (res.isDownloadingCompleted && res.localPath) {
                pendingThumbPaths.set(nextId, res.localPath);
                if (!thumbFlushTimer) {
                  thumbFlushTimer = setTimeout(() => {
                    thumbFlushTimer = null;
                    if (!pendingThumbPaths.size) return;
                    const updates = new Map(pendingThumbPaths);
                    pendingThumbPaths.clear();
                    set((prev) => ({
                      files: prev.files.map((f) => {
                        const p = updates.get(f.id);
                        return p && !f.localThumbPath ? { ...f, localThumbPath: p } : f;
                      }),
                    }));
                    scheduleSave(get);
                  }, 120);
                }
              }
            }
          } catch {
            inFlightThumbIds.delete(nextId);
          } finally {
            activeThumbWorkers -= 1;
          }
        }
      };

      void pumpThumbs();
    },

    clearLocalThumbPaths() {
      set((prev) => ({
        files: prev.files.map((f) => ({
          ...f,
          localThumbPath: undefined,
          localPath: f.uploadStatus === 'backed_up' ? undefined : f.localPath,
        })),
        downloads: {},
      }));
      scheduleSave(get);
    },

    async restoreFolders(incoming) {
      if (!incoming.length) return;
      const existing = get().folders;
      const seen = new Set(existing.map((f) => f.id));
      const merged = [...existing];
      for (const f of incoming) {
        if (!seen.has(f.id)) {
          merged.push(f);
          seen.add(f.id);
        }
      }
      set({ folders: merged });
      await saveImmediate(get);
    },

    async resetAll() {
      await get().pauseAllUploads().catch(() => {});
      await AsyncStorage.multiRemove([CLOUD_DB_KEY, LEGACY_STORAGE_KEY]).catch(() => {});
      set({
        channelInfo: null,
        indexMessageId: undefined,
        folders: [],
        files: [],
        deletedFileIds: [],
        deletedMessageIds: [],
        deletedFolderIds: [],
        pendingCloudDeletes: [],
        uploads: {},
        downloads: {},
      });
    },
  };
});
