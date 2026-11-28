import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import { utf8Encode } from '../lib/bytes';
import { BackupKey, openWithPassphrase, sealWithBackupKey } from '../lib/crypto';
import { BackupData, DriveAccount } from '../types';
import { AppDataFile, appDataList, appDataRead, appDataWrite } from './drive';
import { KEYS, secure } from './secure';
import { withoutLock } from './security';

export const BACKUP_NAME = 'pattuvault-backup.pvbk';
export interface BackupInfo { account: DriveAccount; file: AppDataFile }

export async function getStoredBackupKey(): Promise<BackupKey | null> {
  try { const r = await secure.get(KEYS.backupKey); return r ? (JSON.parse(r) as BackupKey) : null; } catch { return null; }
}
export const storeBackupKey = (bk: BackupKey) => secure.set(KEYS.backupKey, JSON.stringify(bk));

/** Encrypts with the stored key and uploads to the hidden app folder of one account, then verifies the size. */
export async function backupToDrive(account: DriveAccount, data: BackupData, bk: BackupKey) {
  const envelope = sealWithBackupKey(data, bk);
  const existing = (await appDataList(account.id)).find((f) => f.name === BACKUP_NAME);
  const saved = await appDataWrite(account.id, BACKUP_NAME, envelope, existing?.id);
  const expected = utf8Encode(envelope).length;
  if (saved.size && saved.size !== expected) throw new Error('Backup verification failed. Please try again.');
  return { at: saved.modifiedTime, bytes: expected };
}

export async function findBackups(accounts: DriveAccount[]): Promise<BackupInfo[]> {
  const found: BackupInfo[] = [];
  await Promise.all(accounts.map(async (account) => {
    try {
      const f = (await appDataList(account.id)).find((x) => x.name === BACKUP_NAME);
      if (f) found.push({ account, file: f });
    } catch { /* account unreachable; skip */ }
  }));
  return found.sort((a, b) => b.file.modifiedTime.localeCompare(a.file.modifiedTime));
}

export function validate(d: BackupData): BackupData {
  if (d?.format !== 'PATTUVAULT_BACKUP' || d.version !== 2) throw new Error('Backup format is not recognised.');
  return { ...d, tasks: d.tasks ?? [], money: d.money ?? [], vault: d.vault ?? [] };
}

export async function restoreFromDrive(info: BackupInfo, passphrase: string): Promise<{ data: BackupData; bk: BackupKey }> {
  const r = await openWithPassphrase<BackupData>(await appDataRead(info.account.id, info.file.id), passphrase);
  return { data: validate(r.data), bk: r.bk };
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
