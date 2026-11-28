import { create } from 'zustand';
import { DriveAccount } from '../types';
import { DriveItem, Quota, getQuota, recentFiles } from '../services/drive';
import { ReauthError } from '../services/google';
import { useApp } from './store';

interface DriveState {
  quotas: Record<string, Quota | 'error'>;
  recent: DriveItem[];
  syncStatus: Record<string, DriveSyncStatus>;
  loading: boolean;
  refresh: (accounts?: DriveAccount[]) => Promise<void>;
}

export interface DriveSyncStatus {
  lastSyncedAt?: string;
  error?: string;
}

let refreshGeneration = 0;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown Google Drive error.';
}

export const useDrive = create<DriveState>((set) => ({
  quotas: {}, recent: [], syncStatus: {}, loading: false,
  async refresh(accounts = useApp.getState().accounts) {
    const generation = ++refreshGeneration;
    set({ loading: true });
    const quotas: Record<string, Quota | 'error'> = {};
    const results = await Promise.all(accounts.map(async (a) => {
      const [quotaResult, recentResult] = await Promise.allSettled([getQuota(a), recentFiles(a, 5)]);
      const errors: string[] = [];
      if (quotaResult.status === 'fulfilled') quotas[a.id] = quotaResult.value;
      else {
        quotas[a.id] = 'error';
        errors.push(`Storage info: ${errorMessage(quotaResult.reason)}`);
      }
      if (recentResult.status === 'rejected') errors.push(`Recent files: ${errorMessage(recentResult.reason)}`);
      const needsReauth = [quotaResult, recentResult].some((result) =>
        result.status === 'rejected' && result.reason instanceof ReauthError,
      );
      if (needsReauth) useApp.getState().markReauth(a.id, true);
      else if (quotaResult.status === 'fulfilled' || recentResult.status === 'fulfilled') useApp.getState().markReauth(a.id, false);
      return {
        accountId: a.id,
        recent: recentResult.status === 'fulfilled' ? recentResult.value : [],
        status: {
          ...(quotaResult.status === 'fulfilled' || recentResult.status === 'fulfilled'
            ? { lastSyncedAt: new Date().toISOString() }
            : useDrive.getState().syncStatus[a.id]?.lastSyncedAt
              ? { lastSyncedAt: useDrive.getState().syncStatus[a.id].lastSyncedAt }
              : {}),
          ...(errors.length ? { error: errors.join(' · ') } : {}),
        },
      };
    }));
    if (generation !== refreshGeneration) return;
    const recent = results.flatMap((result) => result.recent);
    const syncStatus = Object.fromEntries(results.map((result) => [result.accountId, result.status]));
    recent.sort((x, y) => (y.modifiedTime ?? '').localeCompare(x.modifiedTime ?? ''));
    set({ quotas, recent: recent.slice(0, 6), syncStatus, loading: false });
  },
}));
