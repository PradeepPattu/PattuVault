import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { newKeyB64, openWithKey, sealWithKey, uid } from '../lib/crypto';
import { nextOccurrence } from '../lib/format';
import { cancelNotification, rescheduleAll, scheduleTask } from '../services/notifications';
import { KEYS, secure } from '../services/secure';
import { telegramStorage } from '../services/telegram';
import { syncHomeWidgets } from '../services/widgetBridge';
import { BackupData, MoneyEntry, MoneyPayment, Profile, Settings, Task, VaultEntry } from '../types';
import { useCloudStorage } from './cloudStorage';

const PLAIN_KEY = 'pv.data.v1';
const VAULT_KEY = 'pv.vault.v1';
const now = () => new Date().toISOString();

export const defaultSettings: Settings = {
  biometric: false,
  lockTimeoutSec: 0,
  blockScreenshots: true,
  autoBackup: true,
  aiProvider: 'gemini',
  aiModels: { gemini: 'gemini-2.5-flash', openai: 'gpt-4.1-mini', anthropic: 'claude-sonnet-4-5-20250929' },
  aiShareContext: true,
};

export type Phase = 'boot' | 'onboarding' | 'locked' | 'ready';

export type TaskInput = Pick<Task, 'title' | 'category' | 'dueAt' | 'recurrence'> & Partial<Pick<Task, 'note' | 'phone' | 'contactName' | 'alarm'>>;
export type MoneyInput = Pick<MoneyEntry, 'person' | 'kind' | 'amount' | 'date'> & Partial<Pick<MoneyEntry, 'dueDate' | 'note'>>;
export type VaultInput = Pick<VaultEntry, 'title' | 'username' | 'password' | 'category'> & Partial<Pick<VaultEntry, 'url' | 'notes' | 'favorite'>>;

interface AppState {
  phase: Phase;
  profile: Profile | null;
  tasks: Task[];
  money: MoneyEntry[];
  vault: VaultEntry[];
  settings: Settings;
  revision: number;

  init: () => Promise<void>;
  completeOnboarding: (profile: Profile, settings: Partial<Settings>) => Promise<void>;
  lock: () => void;
  unlock: () => void;
  wipeAll: () => Promise<void>;

  addTask: (i: TaskInput) => Promise<Task>;
  updateTask: (id: string, i: TaskInput) => Promise<void>;
  toggleTask: (id: string) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;

  addMoney: (i: MoneyInput) => MoneyEntry;
  updateMoney: (id: string, i: MoneyInput) => void;
  deleteMoney: (id: string) => void;
  addPayment: (id: string, p: Omit<MoneyPayment, 'id'>) => void;
  removePayment: (id: string, paymentId: string) => void;

  addVault: (i: VaultInput) => void;
  updateVault: (id: string, i: Partial<VaultInput>) => void;
  deleteVault: (id: string) => void;
  importVault: (items: VaultInput[]) => number;

  setProfileName: (name: string) => void;
  setProfilePicture: (picture?: string) => void;
  setSettings: (s: Partial<Settings>) => void;
  setLastBackup: (at: string, label: string) => void;

  snapshot: () => BackupData;
  applyBackup: (d: BackupData) => Promise<void>;
}

export const useApp = create<AppState>((set, get) => {
  const bump = (p: Partial<AppState>) => {
    set({ ...p, revision: get().revision + 1 } as Partial<AppState>);
    const next = get();
    if (next.profile && (p.tasks !== undefined || p.money !== undefined)) {
      syncHomeWidgets(next.tasks, next.money, next.phase === 'locked', useCloudStorage.getState().files);
    }
  };

  return {
    phase: 'boot',
    profile: null,
    tasks: [],
    money: [],
    vault: [],
    settings: defaultSettings,
    revision: 0,

    async init() {
      try {
        const raw = await AsyncStorage.getItem(PLAIN_KEY);
        const plain = raw ? JSON.parse(raw) : null;
        let vault: VaultEntry[] = [];
        const blob = await AsyncStorage.getItem(VAULT_KEY);
        const key = await secure.get(KEYS.vaultKey);
        if (blob && key) {
          try { vault = openWithKey<VaultEntry[]>(blob, key); }
          catch { await AsyncStorage.setItem(VAULT_KEY + '.unreadable', blob); }
        }
        if (plain?.profile && (await secure.get(KEYS.pin))) {
          const loadedTasks = plain.tasks ?? [];
          const loadedMoney = plain.money ?? [];
          set({
            profile: { ...plain.profile, authProvider: 'telegram' },
            tasks: loadedTasks,
            money: loadedMoney,
            settings: { ...defaultSettings, ...plain.settings, aiModels: { ...defaultSettings.aiModels, ...plain.settings?.aiModels } },
            vault,
            phase: 'locked',
          });
          syncHomeWidgets(loadedTasks, loadedMoney, true, useCloudStorage.getState().files);
          setTimeout(() => {
            rescheduleAll(get().tasks).then((ids) => set({ tasks: get().tasks.map((t) => ({ ...t, notifId: ids[t.id] })) })).catch(() => {});
            void useCloudStorage.getState().hydrate();
          }, 150);
        } else {
          setTimeout(() => { void useCloudStorage.getState().hydrate(); }, 100);
          set({ phase: 'onboarding' });
        }
      } catch {
        set({ phase: 'onboarding' });
      }
      startPersistence();
    },

    async completeOnboarding(profile, settings) {
      if (!(await secure.get(KEYS.vaultKey))) await secure.set(KEYS.vaultKey, newKeyB64());
      set({ profile, settings: { ...get().settings, ...settings }, phase: 'ready' });
      set({ revision: get().revision + 1 });
    },

    lock: () => {
      if (get().phase === 'ready') {
        set({ phase: 'locked' });
        const s = get();
        syncHomeWidgets(s.tasks, s.money, true, useCloudStorage.getState().files);
      }
    },
    unlock: () => {
      set({ phase: 'ready' });
      const s = get();
      syncHomeWidgets(s.tasks, s.money, false, useCloudStorage.getState().files);
    },

    async wipeAll() {
      await telegramStorage.logout().catch(() => {});
      await useCloudStorage.getState().resetAll().catch(() => {});
      await rescheduleAll([]);
      await Promise.all([
        secure.del(KEYS.pin),
        secure.del(KEYS.lock),
        secure.del(KEYS.vaultKey),
        secure.del(KEYS.backupPass),
        secure.del(KEYS.backupKey),
        ...['gemini', 'openai', 'anthropic'].map((p) => secure.del(KEYS.ai(p))),
      ]);
      await AsyncStorage.multiRemove([PLAIN_KEY, VAULT_KEY, 'pv.laddu.chat', 'pv.laddu.chat.v2']);
      set({ profile: null, tasks: [], money: [], vault: [], settings: defaultSettings, phase: 'onboarding', revision: 0 });
    },

    async addTask(i) {
      const t: Task = { id: uid(), ...i, done: false, createdAt: now(), updatedAt: now() };
      t.notifId = await scheduleTask(t);
      bump({ tasks: [...get().tasks, t] });
      return t;
    },
    async updateTask(id, i) {
      const old = get().tasks.find((t) => t.id === id);
      if (!old) return;
      await cancelNotification(old.notifId, id);
      const t: Task = { ...old, ...i, updatedAt: now() };
      t.notifId = await scheduleTask(t);
      bump({ tasks: get().tasks.map((x) => (x.id === id ? t : x)) });
    },
    async toggleTask(id) {
      const old = get().tasks.find((t) => t.id === id);
      if (!old) return;
      await cancelNotification(old.notifId, id);
      let t: Task;
      if (!old.done && old.recurrence !== 'none') t = { ...old, dueAt: nextOccurrence(old.dueAt, old.recurrence), updatedAt: now() };
      else t = { ...old, done: !old.done, doneAt: !old.done ? now() : undefined, updatedAt: now() };
      t.notifId = await scheduleTask(t);
      bump({ tasks: get().tasks.map((x) => (x.id === id ? t : x)) });
    },
    async deleteTask(id) {
      const old = get().tasks.find((t) => t.id === id);
      await cancelNotification(old?.notifId, id);
      bump({ tasks: get().tasks.filter((t) => t.id !== id) });
    },

    addMoney(i) {
      const m: MoneyEntry = { id: uid(), ...i, payments: [], createdAt: now(), updatedAt: now() };
      bump({ money: [m, ...get().money] });
      return m;
    },
    updateMoney: (id, i) => bump({ money: get().money.map((m) => (m.id === id ? { ...m, ...i, updatedAt: now() } : m)) }),
    deleteMoney: (id) => bump({ money: get().money.filter((m) => m.id !== id) }),
    addPayment: (id, p) => bump({ money: get().money.map((m) => (m.id === id ? { ...m, payments: [...m.payments, { id: uid(), ...p }], updatedAt: now() } : m)) }),
    removePayment: (id, pid) => bump({ money: get().money.map((m) => (m.id === id ? { ...m, payments: m.payments.filter((p) => p.id !== pid), updatedAt: now() } : m)) }),

    addVault: (i) => bump({ vault: [{ id: uid(), favorite: false, ...i, createdAt: now(), updatedAt: now() }, ...get().vault] }),
    updateVault: (id, i) => bump({ vault: get().vault.map((v) => (v.id === id ? { ...v, ...i, updatedAt: now() } : v)) }),
    deleteVault: (id) => bump({ vault: get().vault.filter((v) => v.id !== id) }),
    importVault(items) {
      const have = new Set(get().vault.map((v) => `${v.title}|${v.username}|${v.password}`.toLowerCase()));
      const fresh = items.filter((i) => !have.has(`${i.title}|${i.username}|${i.password}`.toLowerCase()));
      bump({ vault: [...fresh.map((i) => ({ id: uid(), favorite: false, ...i, createdAt: now(), updatedAt: now() }) as VaultEntry), ...get().vault] });
      return fresh.length;
    },

    setProfileName(name) { const p = get().profile; if (p) bump({ profile: { ...p, name } }); },
    setProfilePicture(picture) { const p = get().profile; if (p) bump({ profile: { ...p, picture } }); },
    setSettings: (s) => bump({ settings: { ...get().settings, ...s } }),
    setLastBackup: (at, label) => set({ settings: { ...get().settings, lastBackupAt: at, lastBackupEmail: label } }),

    snapshot: () => ({
      format: 'PATTUVAULT_BACKUP',
      version: 3,
      createdAt: now(),
      profileName: get().profile?.name ?? '',
      tasks: get().tasks,
      money: get().money,
      vault: get().vault,
      folders: useCloudStorage.getState().folders.map((f) => ({
        id: f.id,
        name: f.name,
        parentId: f.parentId,
        scope: f.scope,
        createdAt: f.createdAt,
        favorite: f.favorite,
      })),
      settings: {
        aiProvider: get().settings.aiProvider,
        aiModels: get().settings.aiModels,
        aiShareContext: get().settings.aiShareContext,
        lockTimeoutSec: get().settings.lockTimeoutSec,
        blockScreenshots: get().settings.blockScreenshots,
        autoBackup: get().settings.autoBackup,
      },
    }),

    async applyBackup(d) {
      const tasks = d.tasks.map((t) => ({ ...t, notifId: undefined }));
      set({ tasks, money: d.money, vault: d.vault, revision: get().revision + 1 });
      if (d.profileName && get().profile) {
        set({ profile: { ...get().profile!, name: d.profileName } });
      }
      if (d.settings) {
        set({
          settings: {
            ...get().settings,
            ...d.settings,
            aiModels: { ...get().settings.aiModels, ...d.settings.aiModels },
          },
        });
      }
      if (Array.isArray(d.folders) && d.folders.length) {
        await useCloudStorage.getState().restoreFolders(d.folders);
      }
      const ids = await rescheduleAll(tasks);
      set({ tasks: get().tasks.map((t) => ({ ...t, notifId: ids[t.id] })) });
    },
  };
});

// ---- persistence: debounced, vault encrypted with the device data key ----
let started = false;
function startPersistence() {
  if (started) return;
  started = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastVault: VaultEntry[] | null = null;
  const flush = async () => {
    const s = useApp.getState();
    if (s.phase === 'boot' || s.phase === 'onboarding' || !s.profile) return;
    await AsyncStorage.setItem(PLAIN_KEY, JSON.stringify({ profile: s.profile, tasks: s.tasks, money: s.money, settings: s.settings }));
    syncHomeWidgets(s.tasks, s.money, s.phase === 'locked', useCloudStorage.getState().files);
    if (s.vault !== lastVault) {
      const key = await secure.get(KEYS.vaultKey);
      if (key) { await AsyncStorage.setItem(VAULT_KEY, sealWithKey(s.vault, key)); lastVault = s.vault; }
    }
  };
  useApp.subscribe(() => { if (timer) clearTimeout(timer); timer = setTimeout(() => { flush().catch(() => {}); }, 250); });
  (globalThis as any).__pvFlush = flush;
}
export const flushNow = async () => { await (globalThis as any).__pvFlush?.(); };
