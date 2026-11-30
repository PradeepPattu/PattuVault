import * as Notifications from 'expo-notifications';
import * as ScreenCapture from 'expo-screen-capture';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, AppState, BackHandler, PanResponder, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Home } from './src/screens/Home';
import { Laddu } from './src/screens/Laddu';
import { Lock } from './src/screens/Lock';
import { Money } from './src/screens/Money';
import { Onboarding } from './src/screens/Onboarding';
import { AiScreen, BackupScreen, Profile, SecurityScreen, TelegramScreen } from './src/screens/Settings';
import { Storage } from './src/screens/Storage';
import { Tasks } from './src/screens/Tasks';
import { Vault } from './src/screens/Vault';
import { useAutoBackup } from './src/services/autobackup';
import { PROVIDERS } from './src/services/ai';
import { nativeFiles } from './src/services/nativeFiles';
import { KEYS, secure } from './src/services/secure';
import { isLockSuspended } from './src/services/security';
import { telegramStorage } from './src/services/telegram';
import { syncHomeWidgets } from './src/services/widgetBridge';
import { useCloudStorage } from './src/state/cloudStorage';
import { flushNow, useApp } from './src/state/store';
import { OverlayKey, useUI } from './src/state/ui';
import { TabKey, accents, colors } from './src/theme';
import { Drawer, DrawerItem } from './src/ui/Chrome';
import { BusyOverlay, Toasts } from './src/ui/kit';
import { SplashAnimation } from './src/ui/Logo';
import { NavBar } from './src/ui/NavBar';

const SCREENS: Record<TabKey, React.ComponentType> = { storage: Storage, money: Money, home: Home, tasks: Tasks, vault: Vault };
const TAB_ORDER: TabKey[] = ['storage', 'money', 'home', 'tasks', 'vault'];

let nativeSyncBusy = false;
async function syncNativeBridgeAndDrainActions() {
  if (nativeSyncBusy) return;
  nativeSyncBusy = true;
  try {
    const s = useApp.getState();
    if (!s.profile) return;
    try {
      const provider = s.settings.aiProvider;
      const apiKey = await secure.get(KEYS.ai(provider));
      if (apiKey) {
        const pInfo = PROVIDERS.find((x) => x.id === provider);
        nativeFiles.syncLadduConfig({
          provider,
          model: s.settings.aiModels[provider] || pInfo?.defaultModel || 'gemini-2.5-flash',
          apiKey,
          userName: s.profile.name || 'User',
          shareContext: s.settings.aiShareContext,
        });
      }
    } catch { /* ignore native AI config sync errors */ }

    if (s.phase !== 'ready') return;
    try {
      const raw = await nativeFiles.drainPendingNativeActions();
      const list = JSON.parse(raw || '[]');
      if (Array.isArray(list) && list.length > 0) {
        for (const a of list) {
          if (!a || typeof a !== 'object') continue;
          if (a.type === 'add_task' && a.title) {
            if (a.id) await nativeFiles.cancelTaskAlarm(String(a.id)).catch(() => {});
            await useApp.getState().addTask({
              title: String(a.title),
              category: 'general',
              dueAt: String(a.dueAt || new Date(Date.now() + 3600000).toISOString()),
              alarm: !!a.alarm,
              recurrence: 'none',
              contactName: a.contactName ? String(a.contactName) : undefined,
            });
          } else if (a.type === 'add_money' && a.person && Number(a.amount) > 0) {
            useApp.getState().addMoney({
              person: String(a.person),
              kind: a.kind === 'borrowed' ? 'borrowed' : 'lent',
              amount: Number(a.amount),
              date: new Date().toISOString(),
              dueDate: a.dueDate ? String(a.dueDate) : undefined,
              note: 'Added via Laddu Voice widget',
            });
          }
        }
        const cur = useApp.getState();
        syncHomeWidgets(cur.tasks, cur.money, cur.phase === 'locked', useCloudStorage.getState().files);
      }
    } catch { /* ignore pending native action drain errors */ }
  } finally {
    nativeSyncBusy = false;
  }
}

function Shell() {
  const { tab, setTab, drawer, setDrawer, stack, push, pop, clearOverlays } = useUI();
  const lock = useApp((s) => s.lock);
  const locked = useApp((s) => s.phase === 'locked');
  const filesCount = useCloudStorage((s) => s.files.length);
  const backedUpCount = useCloudStorage((s) => s.files.filter((f) => f.uploadStatus === 'backed_up').length);
  const usedBytes = useCloudStorage((s) => s.files.reduce((sum, f) => sum + Math.max(0, f.size || 0), 0));
  const { width } = useWindowDimensions();
  const prevTabRef = useRef<TabKey>(tab);
  const slideX = useRef(new Animated.Value(0)).current;
  const swipeState = useRef({ tab, drawer, hasOverlay: stack.length > 0, locked });
  swipeState.current = { tab, drawer, hasOverlay: stack.length > 0, locked };

  useEffect(() => {
    const prevIdx = TAB_ORDER.indexOf(prevTabRef.current);
    const nextIdx = TAB_ORDER.indexOf(tab);
    if (prevIdx !== nextIdx && prevIdx >= 0 && nextIdx >= 0) {
      const dir = nextIdx > prevIdx ? 1 : -1;
      slideX.setValue(dir * Math.min(80, width * 0.18));
      Animated.spring(slideX, {
        toValue: 0,
        useNativeDriver: true,
        damping: 22,
        stiffness: 240,
        mass: 0.8,
      }).start();
    }
    prevTabRef.current = tab;
  }, [tab, width, slideX]);

  const sectionSwipe = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: (event, gesture) => {
      const state = swipeState.current;
      // Storage owns its own horizontal sub-tab & long-slide-to-Money pager
      if (state.tab === 'storage') return false;
      if (state.locked || state.drawer || state.hasOverlay) return false;
      const touches = event.nativeEvent.touches?.length ?? 1;
      return touches <= 1 &&
        Math.abs(gesture.dx) >= 14 &&
        Math.abs(gesture.dx) > Math.abs(gesture.dy) * 0.95;
    },
    onMoveShouldSetPanResponder: (event, gesture) => {
      const state = swipeState.current;
      if (state.tab === 'storage' || state.locked || state.drawer || state.hasOverlay) return false;
      const touches = event.nativeEvent.touches?.length ?? 1;
      return touches <= 1 &&
        Math.abs(gesture.dx) >= 14 &&
        Math.abs(gesture.dx) > Math.abs(gesture.dy) * 0.95;
    },
    onPanResponderMove: (_event, gesture) => {
      const state = swipeState.current;
      if (state.locked || state.drawer || state.hasOverlay || state.tab === 'storage') return;
      const cur = TAB_ORDER.indexOf(state.tab);
      const atLeftEdge = cur <= 0 && gesture.dx > 0;
      const atRightEdge = cur >= TAB_ORDER.length - 1 && gesture.dx < 0;
      const damped = gesture.dx * (atLeftEdge || atRightEdge ? 0.18 : 0.55);
      slideX.setValue(Math.max(-160, Math.min(160, damped)));
    },
    onPanResponderRelease: (_event, gesture) => {
      const state = swipeState.current;
      if (state.locked || state.drawer || state.hasOverlay || state.tab === 'storage') {
        Animated.spring(slideX, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 240 }).start();
        return;
      }
      const triggered = Math.abs(gesture.dx) >= 42 || Math.abs(gesture.vx) >= 0.35;
      if (triggered && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 0.85) {
        const current = TAB_ORDER.indexOf(state.tab);
        const next = current + (gesture.dx < 0 ? 1 : -1);
        if (current >= 0 && next >= 0 && next < TAB_ORDER.length) {
          setTab(TAB_ORDER[next]);
          return;
        }
      }
      Animated.spring(slideX, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 240 }).start();
    },
    onPanResponderTerminate: () => {
      Animated.spring(slideX, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 240 }).start();
    },
  })).current;

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (drawer) { setDrawer(false); return true; }
      if (stack.length) { pop(); return true; }
      if (tab !== 'home') { setTab('home'); return true; }
      return false;
    });
    return () => sub.remove();
  }, [drawer, stack.length, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const s = useApp.getState();
    if (s.profile) syncHomeWidgets(s.tasks, s.money, s.phase === 'locked', useCloudStorage.getState().files);
  }, [filesCount, backedUpCount, usedBytes]);

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(() => { clearOverlays(); setTab('tasks'); });
    return () => sub.remove();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const items: DrawerItem[] = [
    { icon: 'home', label: 'Dashboard', color: accents.home, onPress: () => { setTab('home'); setDrawer(false); } },
    { icon: 'folder-open', label: 'File Manager', color: accents.storage, onPress: () => { setTab('storage'); setDrawer(false); } },
    { icon: 'wallet', label: 'Money', color: accents.money, onPress: () => { setTab('money'); setDrawer(false); } },
    { icon: 'notifications', label: 'Reminders', color: accents.tasks, onPress: () => { setTab('tasks'); setDrawer(false); } },
    { icon: 'key', label: 'Password vault', color: accents.vault, onPress: () => { setTab('vault'); setDrawer(false); } },
    { icon: 'sparkles', label: 'Laddu AI', color: accents.home, onPress: () => push('laddu') },
    { icon: 'paper-plane', label: 'Telegram Cloud', color: accents.storage, onPress: () => push('telegram') },
    { icon: 'cloud-upload', label: 'Backup & restore', color: accents.storage, onPress: () => push('backup') },
    { icon: 'shield-checkmark', label: 'Security', color: accents.money, onPress: () => push('security') },
    // Add more menu entries here.
  ];
  const footer: DrawerItem[] = [
    { icon: 'person-circle', label: 'Profile', color: accents.home, onPress: () => push('profile') },
    { icon: 'lock-closed', label: 'Lock now', color: colors.ink2, onPress: () => { setDrawer(false); lock(); } },
  ];

  const OVERLAYS: Record<OverlayKey, React.ReactNode> = {
    profile: <Profile onClose={pop} />, laddu: <Laddu onClose={pop} />, backup: <BackupScreen onClose={pop} />,
    security: <SecurityScreen onClose={pop} />, ai: <AiScreen onClose={pop} />,
    telegram: <TelegramScreen onClose={pop} />,
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'} {...sectionSwipe.panHandlers}>
        <Animated.View style={{ flex: 1, transform: [{ translateX: slideX }] }}>
          {(Object.keys(SCREENS) as TabKey[]).map((k) => {
            const S = SCREENS[k];
            return tab === k ? <View key={k} style={{ flex: 1 }}><S /></View> : null;
          })}
        </Animated.View>
      </View>
      <NavBar active={tab} onChange={setTab} />
      {stack.map((k) => <React.Fragment key={k}>{OVERLAYS[k]}</React.Fragment>)}
      <Drawer items={items} footerItems={footer} open={drawer} onClose={() => setDrawer(false)} />
    </View>
  );
}

export default function App() {
  const phase = useApp((s) => s.phase);
  const hasProfile = useApp((s) => !!s.profile);
  const blockShots = useApp((s) => s.settings.blockScreenshots);
  const timeout = useApp((s) => s.settings.lockTimeoutSec);
  const leftAt = useRef(0);
  const [splashDone, setSplashDone] = useState(false);
  useAutoBackup();

  useEffect(() => {
    useApp.getState().init();
    const timer = setTimeout(() => setSplashDone(true), 3000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (hasProfile && blockShots) ScreenCapture.preventScreenCaptureAsync().catch(() => {});
    else ScreenCapture.allowScreenCaptureAsync().catch(() => {});
  }, [hasProfile, blockShots]);

  useEffect(() => {
    if (phase === 'ready') {
      void syncNativeBridgeAndDrainActions();
    }
  }, [phase]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      const s = useApp.getState();
      if (st === 'background') {
        leftAt.current = Date.now();
        if (s.phase === 'ready' && !isLockSuspended() && timeout === 0) {
          useUI.getState().clearOverlays();
          s.lock();
        } else if (s.profile) {
          syncHomeWidgets(s.tasks, s.money, s.phase === 'locked', useCloudStorage.getState().files);
        }
        telegramStorage.setOnline(false).catch(() => {});
        flushNow().catch(() => {});
      } else if (st === 'active') {
        telegramStorage.setOnline(true).catch(() => {});
        if (s.phase === 'ready' && !isLockSuspended() && timeout > 0 && leftAt.current && Date.now() - leftAt.current >= timeout * 1000) {
          useUI.getState().clearOverlays();
          s.lock();
        } else {
          void syncNativeBridgeAndDrainActions();
          if (s.profile) {
            syncHomeWidgets(s.tasks, s.money, s.phase === 'locked', useCloudStorage.getState().files);
          }
        }
      }
    });
    return () => sub.remove();
  }, [timeout]);

  const showSplash = phase === 'boot' || !splashDone;

  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: showSplash ? '#06081C' : colors.bg }}>
        <StatusBar style={showSplash ? 'light' : 'dark'} backgroundColor="transparent" translucent />
        {showSplash ? (
          <SplashAnimation />
        ) : (
          <>
            {phase === 'onboarding' && <Onboarding />}
            {(phase === 'ready' || phase === 'locked') && <Shell />}
            {phase === 'locked' && <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 200 }}><Lock /></View>}
          </>
        )}
        <Toasts />
        <BusyOverlay />
      </View>
    </SafeAreaProvider>
  );
}
