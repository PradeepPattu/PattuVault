import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { fromB64, toB64, utf8Decode, utf8Encode } from '../lib/bytes';
import { BackupKey, makeBackupKey, openWithPassphrase, sealWithBackupKey } from '../lib/crypto';
import { BackupData } from '../types';
import { KEYS, secure } from './secure';
import { withoutLock } from './security';
import { telegramStorage } from './telegram';

export const BACKUP_NAME = 'pattuvault-appdata.pvbk';
const BACKUP_CAPTION_PREFIX = 'PVLT_APP_BACKUP_V1:';

export interface TelegramBackupInfo {
  messageId: string;
  fileId: number;
  remoteId: string;
  mode: 'auto' | 'passphrase';
  createdAt: string;
  size: number;
}

export async function getStoredBackupKey(): Promise<BackupKey | null> {
  try {
    const r = await secure.get(KEYS.backupKey);
    return r ? (JSON.parse(r) as BackupKey) : null;
  } catch {
    return null;
  }
}

export const storeBackupKey = (bk: BackupKey) => secure.set(KEYS.backupKey, JSON.stringify(bk));
export const clearBackupKey = () => secure.del(KEYS.backupKey);

export function telegramAutoPassphrase(telegramUserId: string): string {
  return `pv-tg-auto:${telegramUserId.trim()}:pattuvault-v1`;
}

export function validate(d: BackupData): BackupData {
  if (d?.format !== 'PATTUVAULT_BACKUP' || (d.version !== 2 && d.version !== 3)) {
    throw new Error('Backup format is not recognised.');
  }
  return {
    ...d,
    tasks: Array.isArray(d.tasks) ? d.tasks : [],
    money: Array.isArray(d.money) ? d.money : [],
    vault: Array.isArray(d.vault) ? d.vault : [],
    folders: Array.isArray(d.folders) ? d.folders : [],
  };
}

function encodeBackupCaption(mode: 'auto' | 'passphrase', createdAt: string): string {
  return `${BACKUP_CAPTION_PREFIX}${toB64(utf8Encode(JSON.stringify({ v: 1, mode, createdAt })))}`;
}

function decodeBackupCaption(caption: string): { mode: 'auto' | 'passphrase'; createdAt?: string } | null {
  if (!caption.startsWith(BACKUP_CAPTION_PREFIX)) return null;
  try {
    return JSON.parse(utf8Decode(fromB64(caption.slice(BACKUP_CAPTION_PREFIX.length))));
  } catch {
    return null;
  }
}

async function listBackupMessages() {
  await telegramStorage.ensureStorageChannel('PattuVault Storage');
  const found: TelegramBackupInfo[] = [];
  const seen = new Set<string>();
  let fromId = '0';
  for (let page = 0; page < 25; page += 1) {
    const res = await telegramStorage.listChannelMessages(fromId, 100);
    if (!res.messages.length) break;
    let added = false;
    for (const msg of res.messages) {
      if (seen.has(msg.messageId)) continue;
      seen.add(msg.messageId);
      added = true;
      const meta = decodeBackupCaption(msg.caption);
      if (meta && (msg.fileId || msg.remoteId)) {
        found.push({
          messageId: msg.messageId,
          fileId: msg.fileId,
          remoteId: msg.remoteId,
          mode: meta.mode === 'passphrase' ? 'passphrase' : 'auto',
          createdAt: meta.createdAt || (msg.date ? new Date(msg.date * 1000).toISOString() : new Date().toISOString()),
          size: msg.size || 0,
        });
      }
    }
    if (!added || res.nextFromMessageId === '0' || res.nextFromMessageId === fromId) break;
    fromId = res.nextFromMessageId;
  }
  return found.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Encrypts all app data (vault, money, tasks, folders, settings) and uploads to PattuVault Storage on Telegram. */
export async function backupToTelegram(
  data: BackupData,
  opts?: { customBk?: BackupKey | null; telegramUserId?: string }
): Promise<{ at: string; mode: 'auto' | 'passphrase'; messageId: string }> {
  if (Platform.OS !== 'android') {
    throw new Error('Telegram cloud backup requires the Android TDLib runtime.');
  }
  const status = await telegramStorage.getStatus();
  if (!status.authorized) throw new Error('Connect Telegram first.');

  await telegramStorage.ensureStorageChannel('PattuVault Storage');

  let bk = opts?.customBk ?? (await getStoredBackupKey());
  let mode: 'auto' | 'passphrase' = bk ? 'passphrase' : 'auto';
  if (!bk) {
    let uidStr = opts?.telegramUserId;
    if (!uidStr) {
      const me = await telegramStorage.getAccountInfo();
      uidStr = me.userId || me.phoneNumber;
    }
    if (!uidStr) throw new Error('Could not identify Telegram account for automatic backup.');
    bk = await makeBackupKey(telegramAutoPassphrase(uidStr));
    mode = 'auto';
  }

  const envelope = sealWithBackupKey(data, bk);
  const tempPath = `${FileSystem.cacheDirectory}${BACKUP_NAME}`;
  await FileSystem.writeAsStringAsync(tempPath, envelope);
  const cleanLocalPath = tempPath.replace(/^file:\/\//, '');

  const existingBackups = await listBackupMessages().catch(() => []);
  const caption = encodeBackupCaption(mode, data.createdAt);

  try {
    const queued = await telegramStorage.uploadCloudFile(cleanLocalPath, caption, null, 0, 0);
    const completedMessageId = await new Promise<string>((resolve, reject) => {
      const s1 = telegramStorage.onSendSucceeded((ev) => {
        if (ev.oldMessageId !== queued.tempMessageId) return;
        s1.remove();
        s2.remove();
        resolve(ev.messageId);
      });
      const s2 = telegramStorage.onSendFailed((ev) => {
        if (ev.oldMessageId !== queued.tempMessageId) return;
        s1.remove();
        s2.remove();
        reject(new Error(ev.errorMessage || 'Telegram backup upload failed.'));
      });
    });

    // Clean up older backup snapshots so channel stays tidy
    for (const old of existingBackups) {
      if (old.messageId !== completedMessageId) {
        telegramStorage.deleteMessage(old.messageId).catch(() => {});
      }
    }
    return { at: data.createdAt, mode, messageId: completedMessageId };
  } finally {
    FileSystem.deleteAsync(tempPath, { idempotent: true }).catch(() => {});
  }
}

export async function findLatestTelegramBackup(): Promise<TelegramBackupInfo | null> {
  if (Platform.OS !== 'android') return null;
  const list = await listBackupMessages();
  return list[0] ?? null;
}

export async function restoreFromTelegram(
  info: TelegramBackupInfo,
  opts?: { passphrase?: string; telegramUserId?: string }
): Promise<{ data: BackupData; bk: BackupKey | null }> {
  let tdFileId = info.fileId;
  if (!tdFileId && info.remoteId) {
    const resolved = await telegramStorage.getRemoteFile(info.remoteId);
    tdFileId = resolved.fileId;
  }
  if (!tdFileId) throw new Error('Telegram backup file reference is unavailable.');

  const initial = await telegramStorage.downloadFile(tdFileId);
  let localPath = initial.isDownloadingCompleted && initial.localPath ? initial.localPath : '';
  if (!localPath) {
    localPath = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        sub.remove();
        reject(new Error('Timed out downloading Telegram backup.'));
      }, 60_000);
      const sub = telegramStorage.onFileUpdate((ev) => {
        if (ev.fileId !== tdFileId) return;
        if (ev.isDownloadingCompleted && ev.localPath) {
          clearTimeout(timer);
          sub.remove();
          resolve(ev.localPath);
        }
      });
    });
  }

  const envelope = await FileSystem.readAsStringAsync(localPath.startsWith('file://') ? localPath : `file://${localPath}`);
  let secret = opts?.passphrase;
  if (info.mode === 'auto') {
    let uidStr = opts?.telegramUserId;
    if (!uidStr) {
      const me = await telegramStorage.getAccountInfo();
      uidStr = me.userId || me.phoneNumber;
    }
    if (!uidStr) throw new Error('Telegram account ID is unavailable to decrypt automatic backup.');
    secret = telegramAutoPassphrase(uidStr);
  }
  if (!secret) throw new Error('Enter your backup password to decrypt.');

  const res = await openWithPassphrase<BackupData>(envelope, secret);
  return { data: validate(res.data), bk: info.mode === 'passphrase' ? res.bk : null };
}

export async function exportBackupFile(data: BackupData, bk: BackupKey) {
  const path = `${FileSystem.cacheDirectory}PattuVault-${new Date().toISOString().slice(0, 10)}.pvbk`;
  await FileSystem.writeAsStringAsync(path, sealWithBackupKey(data, bk));
  await withoutLock(() => Sharing.shareAsync(path, { dialogTitle: 'Save encrypted PattuVault backup', mimeType: 'application/octet-stream' }));
}

export async function importBackupFile(passphrase: string): Promise<{ data: BackupData; bk: BackupKey } | null> {
  const r = await withoutLock(() => DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, type: '*/*' }));
  if (r.canceled) return null;
  const res = await openWithPassphrase<BackupData>(await FileSystem.readAsStringAsync(r.assets[0].uri), passphrase);
  return { data: validate(res.data), bk: res.bk };
}
