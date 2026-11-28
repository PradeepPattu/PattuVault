import * as SecureStore from 'expo-secure-store';

export const secure = {
  get: (k: string) => SecureStore.getItemAsync(k),
  set: (k: string, v: string) => SecureStore.setItemAsync(k, v),
  del: (k: string) => SecureStore.deleteItemAsync(k),
};

export const KEYS = {
  pin: 'pv.pin',
  lock: 'pv.lockout',
  vaultKey: 'pv.vaultkey',
  backupPass: 'pv.backuppass', // legacy, only deleted
  backupKey: 'pv.backupkey',
  ai: (p: string) => `pv.ai.${p}`,
  refresh: (accountId: string) => `pv.rt.${accountId}`,
googleAccount: (accountId: string) => `pv.google.account.${accountId}`,
};
