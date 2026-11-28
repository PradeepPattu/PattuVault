import * as Notifications from 'expo-notifications';
import * as ScreenCapture from 'expo-screen-capture';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, PanResponder, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Home } from './src/screens/Home';
import { Laddu } from './src/screens/Laddu';
import { Lock } from './src/screens/Lock';
import { Money } from './src/screens/Money';
import { Onboarding } from './src/screens/Onboarding';
import { AccountsScreen, AiScreen, BackupScreen, Profile, SecurityScreen } from './src/screens/Settings';
import { Storage } from './src/screens/Storage';
import { Tasks } from './src/screens/Tasks';
import { Vault } from './src/screens/Vault';
import { useAutoBackup } from './src/services/autobackup';
import { isLockSuspended } from './src/services/security';
import { flushNow, useApp } from './src/state/store';
import { OverlayKey, useUI } from './src/state/ui';
import { TabKey, accents, colors } from './src/theme';
import { Drawer, DrawerItem } from './src/ui/Chrome';
import { BusyOverlay, Toasts } from './src/ui/kit';
import { Logo } from './src/ui/Logo';
import { NavBar } from './src/ui/NavBar';

const SCREENS: Record<TabKey, React.ComponentType> = { storage: Storage, money: Money, home: Home, tasks: Tasks, vault: Vault };

function Shell() {
  const { tab, setTab, drawer, setDrawer, stack, push, pop, clearOverlays } = useUI();
  const lock = useApp((s) => s.lock);
  const locked = useApp((s) => s.phase === 'locked');
  const swipeState = useRef({ tab, drawer, hasOverlay: stack.length > 0, locked });
  swipeState.current = { tab, drawer, hasOverlay: stack.length > 0, locked };
  const sectionSwipe = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) => {
      const state = swipeState.current;
      return !state.locked && !state.drawer && !state.hasOverlay &&
        ['home', 'storage', 'money'].includes(state.tab) &&
        gesture.numberActiveTouches === 1 &&
        Math.abs(gesture.dx) >= 90 &&
        Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.6;
    },
    onPanResponderRelease: (_event, gesture) => {
      const state = swipeState.current;
      if (state.locked || state.drawer || state.hasOverlay) return;
      if (gesture.numberActiveTouches !== 1 || Math.abs(gesture.dx) < 105 || Math.abs(gesture.dx) <= Math.abs(gesture.dy) * 1.6) return;
      const sections: TabKey[] = ['home', 'storage', 'money'];
      const current = sections.indexOf(swipeState.current.tab as TabKey);
      const next = current + (gesture.dx < 0 ? 1 : -1);
      if (current >= 0 && next >= 0 && next < sections.length) setTab(sections[next]);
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
    accounts: <AccountsScreen onClose={pop} />, security: <SecurityScreen onClose={pop} />, ai: <AiScreen onClose={pop} />,
  };

  return (
    <View style={{ flex: 1 }} importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'} {...sectionSwipe.panHandlers}>
      {(Object.keys(SCREENS) as TabKey[]).map((k) => {
        const S = SCREENS[k];
        return tab === k ? <View key={k} style={{ flex: 1 }}><S /></View> : null;
      })}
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
  useAutoBackup();

  useEffect(() => { useApp.getState().init(); }, []);

  useEffect(() => {
    if (hasProfile && blockShots) ScreenCapture.preventScreenCaptureAsync().catch(() => {});
    else ScreenCapture.allowScreenCaptureAsync().catch(() => {});
  }, [hasProfile, blockShots]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      const s = useApp.getState();
      if (st === 'background') {
        leftAt.current = Date.now();
        flushNow().catch(() => {});
        if (s.phase === 'ready' && !isLockSuspended() && timeout === 0) { useUI.getState().clearOverlays(); s.lock(); }
      } else if (st === 'active' && s.phase === 'ready' && !isLockSuspended() && timeout > 0 && leftAt.current && Date.now() - leftAt.current >= timeout * 1000) {
        useUI.getState().clearOverlays(); s.lock();
      }
    });
    return () => sub.remove();
  }, [timeout]);

  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <StatusBar style="dark" backgroundColor="transparent" translucent />
        {phase === 'boot' && <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Logo size={88} /></View>}
        {phase === 'onboarding' && <Onboarding />}
        {(phase === 'ready' || phase === 'locked') && <Shell />}
        {phase === 'locked' && <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 200 }}><Lock /></View>}
        <Toasts />
        <BusyOverlay />
      </View>
    </SafeAreaProvider>
  );
}
