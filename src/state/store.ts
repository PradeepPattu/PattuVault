import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { newKeyB64, openWithKey, sealWithKey, uid } from '../lib/crypto';
import { nextOccurrence } from '../lib/format';
import { cancelNotification, rescheduleAll, scheduleTask } from '../services/notifications';
import { disconnectAccount } from '../services/google';
import { KEYS, secure } from '../services/secure';
import { BackupData, DriveAccount, MoneyEntry, MoneyPayment, Profile, Settings, Task, VaultEntry } from '../types';

const PLAIN_KEY = 'pv.data.v1';
const VAULT_KEY = 'pv.vault.v1';
const now = () => new Date().toISOString();

export const defaultSettings: Settings = {
  biometric: false,
  lockTimeoutSec: 0,
  blockScreenshots: true,
  autoBackup: true,
  aiProvider: 'gemini',
  aiModels: { gemini: 'gemini-2.5-flash', openai: 'gpt-4.1-mini', anthropic: 'claude-sonnet-5-5' },
  aiShareContext: true,
};

export type Phase = 'boot' | 'onboarding' | 'locked' | 'ready';

export type TaskInput = Pick<Task, 'title' | 'category' | 'dueAt' | 'recurrence'> & Partial<Pick<Task, 'note' | 'phone' | 'contactName'>>;
export type MoneyInput = Pick<MoneyEntry, 'person' | 'kind' | 'amount' | 'date'> & Partial<Pick<MoneyEntry, 'dueDate' | 'note'>>;
export type VaultInput = Pick<VaultEntry, 'title' | 'username' | 'password' | 'category'> & Partial<Pick<VaultEntry, 'url' | 'notes' | 'favorite'>>;

interface AppState {
  phase: Phase;
  profile: Profile | null;
  tasks: Task[];
  money: MoneyEntry[];
  vault: VaultEntry[];
  accounts: DriveAccount[];
  settings: Settings;
  revision: number; // bumps on every user-data change (drives auto-backup)

  init: () => Promise<void>;
  completeOnboarding: (profile: Profile, accounts: DriveAccount[], settings: Partial<Settings>) => Promise<void>;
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

  upsertAccount: (a: DriveAccount) => void;
  removeAccount: (id: string) => Promise<void>;
  markReauth: (id: string, v: boolean) => void;
  setProfileName: (name: string) => void;
  setSettings: (s: Partial<Settings>) => void;
  setLastBackup: (at: string, email: string) => void;

  snapshot: () => BackupData;
  applyBackup: (d: BackupData) => Promise<void>;
}

export const useApp = create<AppState>((set, get) => {
  const bump = (p: Partial<AppState>) => set({ ...p, revision: get().revision + 1 } as Partial<AppState>);

  return {
    phase: 'boot', profile: null, tasks: [], money: [], vault: [], accounts: [], settings: defaultSettings, revision: 0,

    async init() {
      try {
        const raw = await AsyncStorage.getItem(PLAIN_KEY);
        const plain = raw ? JSON.parse(raw) : null;
        let vault: VaultEntry[] = [];
        const blob = await AsyncStorage.getItem(VAULT_KEY);
        const key = await secure.get(KEYS.vaultKey);
        if (blob && key) {
          try { vault = openWithKey<VaultEntry[]>(blob, key); }
          catch { await AsyncStorage.setItem(VAULT_KEY + '.unreadable', blob); } // never destroy data we cannot read
        }
        if (plain?.profile && (await secure.get(KEYS.pin))) {
          set({
            profile: plain.profile, tasks: plain.tasks ?? [], money: plain.money ?? [], accounts: plain.accounts ?? [],
            settings: { ...defaultSettings, ...plain.settings, aiModels: { ...defaultSettings.aiModels, ...plain.settings?.aiModels } },
            vault, phase: 'locked',
          });
          // Rebuild alarms so reminders survive reboots, restores and OS cleanups.
          rescheduleAll(get().tasks).then((ids) => set({ tasks: get().tasks.map((t) => ({ ...t, notifId: ids[t.id] })) })).catch(() => {});
        } else set({ phase: 'onboarding' });
      } catch { set({ phase: 'onboarding' }); }
      startPersistence();
    },

    async completeOnboarding(profile, accounts, settings) {
      if (!(await secure.get(KEYS.vaultKey))) await secure.set(KEYS.vaultKey, newKeyB64());
      set({ profile, accounts, settings: { ...get().settings, ...settings }, phase: 'ready' });
      set({ revision: get().revision + 1 });
    },
    lock: () => { if (get().phase === 'ready') set({ phase: 'locked' }); },
    unlock: () => set({ phase: 'ready' }),

    async wipeAll() {
      for (const a of get().accounts) await disconnectAccount(a.id).catch(() => {});
      await rescheduleAll([]);
      await Promise.all([secure.del(KEYS.pin), secure.del(KEYS.lock), secure.del(KEYS.vaultKey), secure.del(KEYS.backupPass), secure.del(KEYS.backupKey),
        ...['gemini', 'openai', 'anthropic'].map((p) => secure.del(KEYS.ai(p)))]);
      await AsyncStorage.multiRemove([PLAIN_KEY, VAULT_KEY, 'pv.laddu.chat']);
      set({ profile: null, tasks: [], money: [], vault: [], accounts: [], settings: defaultSettings, phase: 'onboarding', revision: 0 });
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
      await cancelNotification(old.notifId);
      const t: Task = { ...old, ...i, updatedAt: now() };
      t.notifId = await scheduleTask(t);
      bump({ tasks: get().tasks.map((x) => (x.id === id ? t : x)) });
    },
    async toggleTask(id) {
      const old = get().tasks.find((t) => t.id === id);
      if (!old) return;
      await cancelNotification(old.notifId);
      let t: Task;
      if (!old.done && old.recurrence !== 'none') t = { ...old, dueAt: nextOccurrence(old.dueAt, old.recurrence), updatedAt: now() };
      else t = { ...old, done: !old.done, doneAt: !old.done ? now() : undefined, updatedAt: now() };
      t.notifId = await scheduleTask(t);
      bump({ tasks: get().tasks.map((x) => (x.id === id ? t : x)) });
    },
    async deleteTask(id) {
      const old = get().tasks.find((t) => t.id === id);
      await cancelNotification(old?.notifId);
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

    upsertAccount(a) {
      const list = get().accounts;
      const exists = list.some((x) => x.id === a.id);
      const next = exists ? list.map((x) => (x.id === a.id ? { ...x, ...a, primary: x.primary, needsReauth: false } : x)) : [...list, { ...a, primary: list.length === 0 }];
      set({ accounts: next });
    },
    async removeAccount(id) {
      await disconnectAccount(id);
      const rest = get().accounts.filter((a) => a.id !== id);
      if (rest.length && !rest.some((a) => a.primary)) rest[0] = { ...rest[0], primary: true };
      set({ accounts: rest });
    },
    markReauth: (id, v) => set({ accounts: get().accounts.map((a) => (a.id === id ? { ...a, needsReauth: v } : a)) }),
    setProfileName(name) { const p = get().profile; if (p) bump({ profile: { ...p, name } }); },
    setSettings: (s) => set({ settings: { ...get().settings, ...s } }),
    setLastBackup: (at, email) => set({ settings: { ...get().settings, lastBackupAt: at, lastBackupEmail: email } }),

    snapshot: () => ({ format: 'PATTUVAULT_BACKUP', version: 2, createdAt: now(), profileName: get().profile?.name ?? '', tasks: get().tasks, money: get().money, vault: get().vault }),
    async applyBackup(d) {
      const tasks = d.tasks.map((t) => ({ ...t, notifId: undefined }));
      set({ tasks, money: d.money, vault: d.vault, revision: get().revision + 1 });
      if (d.profileName && get().profile) set({ profile: { ...get().profile!, name: d.profileName } });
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
    await AsyncStorage.setItem(PLAIN_KEY, JSON.stringify({ profile: s.profile, tasks: s.tasks, money: s.money, accounts: s.accounts, settings: s.settings }));
    if (s.vault !== lastVault) {
      const key = await secure.get(KEYS.vaultKey);
      if (key) { await AsyncStorage.setItem(VAULT_KEY, sealWithKey(s.vault, key)); lastVault = s.vault; }
    }
  };
  useApp.subscribe(() => { if (timer) clearTimeout(timer); timer = setTimeout(() => { flush().catch(() => {}); }, 250); });
  // Flush immediately when the app is backgrounded (wired in App.tsx via flushNow).
  (globalThis as any).__pvFlush = flush;
}
export const flushNow = async () => { await (globalThis as any).__pvFlush?.(); };
