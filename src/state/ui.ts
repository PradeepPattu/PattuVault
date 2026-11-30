import { create } from 'zustand';
import { TabKey } from '../theme';

export type OverlayKey = 'profile' | 'laddu' | 'backup' | 'security' | 'ai' | 'telegram';
export type StorageSectionKey = 'photos' | 'videos' | 'documents';
interface Toast { id: number; msg: string; kind: 'ok' | 'error' | 'info' }

interface UI {
  tab: TabKey;
  setTab: (t: TabKey) => void;
  storageSection: StorageSectionKey;
  setStorageSection: (s: StorageSectionKey) => void;
  storageQueueOpen: boolean;
  setStorageQueueOpen: (v: boolean) => void;
  drawer: boolean;
  setDrawer: (v: boolean) => void;
  stack: OverlayKey[];
  push: (o: OverlayKey) => void;
  pop: () => void;
  clearOverlays: () => void;
  ladduPrompt: string | null;
  setLadduPrompt: (p: string | null) => void;
  toast: Toast | null;
  showToast: (msg: string, kind?: Toast['kind']) => void;
  dismissToast: () => void;
  busy: string | null;
  withBusy: <T>(label: string, fn: () => Promise<T>) => Promise<T>;
}

let toastId = 0;
export const useUI = create<UI>((set, get) => ({
  tab: 'home',
  setTab: (tab) => set({ tab }),
  storageSection: 'photos',
  setStorageSection: (storageSection) => set({ storageSection }),
  storageQueueOpen: false,
  setStorageQueueOpen: (storageQueueOpen) => set({ storageQueueOpen }),
  drawer: false,
  setDrawer: (drawer) => set({ drawer }),
  stack: [],
  push: (o) => set({ stack: get().stack.includes(o) ? get().stack : [...get().stack, o], drawer: false }),
  pop: () => set({ stack: get().stack.slice(0, -1) }),
  clearOverlays: () => set({ stack: [], drawer: false }),
  ladduPrompt: null,
  setLadduPrompt: (ladduPrompt) => set({ ladduPrompt }),
  toast: null,
  showToast: (msg, kind = 'ok') => {
    const id = ++toastId;
    set({ toast: { id, msg, kind } });
    setTimeout(() => { if (get().toast?.id === id) set({ toast: null }); }, kind === 'error' ? 5000 : 2800);
  },
  dismissToast: () => set({ toast: null }),
  busy: null,
  withBusy: async (label, fn) => {
    set({ busy: label });
    await new Promise((r) => setTimeout(r, 90)); // let the overlay render before heavy work
    try { return await fn(); } finally { set({ busy: null }); }
  },
}));
