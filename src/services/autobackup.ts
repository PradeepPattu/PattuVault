import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { useCloudStorage } from '../state/cloudStorage';
import { useApp } from '../state/store';
import {
  backupToTelegram,
  findLatestTelegramBackup,
  restoreFromTelegram,
  TelegramBackupInfo,
} from './backup';
import { telegramStorage } from './telegram';

let running = false;

/** Backs up encrypted app data (passwords, money, reminders, folders) to PattuVault Storage on Telegram. */
export async function performBackup(): Promise<{ at: string; label: string; mode: 'auto' | 'passphrase' }> {
  if (running) throw new Error('A backup is already running.');
  if (Platform.OS !== 'android') throw new Error('Telegram backup requires Android.');
  const status = await telegramStorage.getStatus();
  if (!status.authorized) throw new Error('Connect your Telegram account first.');

  const s = useApp.getState();
  running = true;
  try {
    const r = await backupToTelegram(s.snapshot(), { telegramUserId: s.profile?.telegramUserId });
    const label = r.mode === 'passphrase' ? 'Telegram (Password protected)' : 'Telegram (Auto-sync)';
    useApp.getState().setLastBackup(r.at, label);
    return { at: r.at, label, mode: r.mode };
  } finally {
    running = false;
  }
}

/** Common backup: uploads pending Storage files AND backs up all Passwords, Money, Reminders & Folders to Telegram. */
export async function performCommonBackup(): Promise<{
  filesCount: number;
  vaultCount: number;
  moneyCount: number;
  tasksCount: number;
  at: string;
}> {
  const cloud = useCloudStorage.getState();
  await cloud.ensureChannel();
  if (cloud.files.some((f) => f.uploadStatus === 'pending' || f.uploadStatus === 'paused')) {
    await cloud.startBackup();
  }
  const res = await performBackup();
  const s = useApp.getState();
  return {
    filesCount: useCloudStorage.getState().files.length,
    vaultCount: s.vault.length,
    moneyCount: s.money.length,
    tasksCount: s.tasks.length,
    at: res.at,
  };
}

/** Retrieves all cloud files/folders from PattuVault Storage AND restores encrypted app data backup when auto-sync is used. */
export async function retrieveAllFromTelegram(passphrase?: string): Promise<{
  filesCount: number;
  totalBytes: number;
  vaultCount: number;
  moneyCount: number;
  tasksCount: number;
  restoredAppBackup: boolean;
  needsPassphrase: boolean;
  backupInfo: TelegramBackupInfo | null;
}> {
  const cloud = useCloudStorage.getState();
  await cloud.ensureChannel();
  await cloud.syncFromChannel();

  const syncedFiles = useCloudStorage.getState().files;
  const totalBytes = syncedFiles.reduce((sum, f) => sum + Math.max(0, f.size || 0), 0);

  const backupInfo = await findLatestTelegramBackup().catch(() => null);
  let restoredAppBackup = false;
  let needsPassphrase = false;

  if (backupInfo) {
    if (backupInfo.mode === 'passphrase' && !passphrase) {
      needsPassphrase = true;
    } else {
      const uid = useApp.getState().profile?.telegramUserId;
      const restored = await restoreFromTelegram(backupInfo, { passphrase, telegramUserId: uid });
      await useApp.getState().applyBackup(restored.data);
      useApp.getState().setLastBackup(
        backupInfo.createdAt,
        backupInfo.mode === 'passphrase' ? 'Telegram (Password protected)' : 'Telegram (Auto-sync)'
      );
      restoredAppBackup = true;
    }
  }

  const s = useApp.getState();
  return {
    filesCount: syncedFiles.length,
    totalBytes,
    vaultCount: s.vault.length,
    moneyCount: s.money.length,
    tasksCount: s.tasks.length,
    restoredAppBackup,
    needsPassphrase,
    backupInfo,
  };
}

/** Debounced automatic backup after data changes, plus when the app goes to background. */
export function useAutoBackup() {
  const revision = useApp((s) => s.revision);
  const auto = useApp((s) => s.settings.autoBackup);
  const phase = useApp((s) => s.phase);
  const doneRev = useRef(0);
  const rev = useRef(revision);
  rev.current = revision;

  useEffect(() => {
    if (!auto || phase !== 'ready' || revision === 0 || revision === doneRev.current) return;
    const t = setTimeout(() => {
      const target = rev.current;
      performBackup().then(() => { doneRev.current = target; }).catch(() => {});
    }, 15_000);
    return () => clearTimeout(t);
  }, [revision, auto, phase]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background' && auto && useApp.getState().phase === 'ready' && rev.current !== doneRev.current && rev.current > 0) {
        const target = rev.current;
        performBackup().then(() => { doneRev.current = target; }).catch(() => {});
      }
    });
    return () => sub.remove();
  }, [auto]);
}
