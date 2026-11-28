import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { googleConfigured, signInWithGoogle } from '../services/google';
import { biometricPrompt, lockoutRemainingMs, NEW_PIN_LENGTH, PinLength, pinLength, savePin, verifyPin } from '../services/security';
import { useApp } from '../state/store';
import { useUI } from '../state/ui';
import { ACCENT, colors } from '../theme';
import { PinPad } from '../ui/Chrome';
import { Avatar, Chips, T } from '../ui/kit';

type Mode = 'enter' | 'new' | 'confirm';

export function Lock() {
  const insets = useSafeAreaInsets();
  const { profile, settings, unlock } = useApp();
  const toast = useUI((s) => s.showToast);
  const [mode, setMode] = useState<Mode>('enter');
  const [pin, setPin] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [lockedMs, setLockedMs] = useState(0);
  const [storedPinLength, setStoredPinLength] = useState<PinLength>(NEW_PIN_LENGTH);
  const [selectedPinLength, setSelectedPinLength] = useState<PinLength>(NEW_PIN_LENGTH);
  const tried = useRef(false);
  const processing = useRef(false);

  const bio = useCallback(async () => {
    if (busy || mode !== 'enter') return;
    if (await biometricPrompt('Unlock PattuVault')) unlock();
  }, [busy, mode, unlock]);
  useEffect(() => {
    if (!settings.biometric || tried.current) return;
    tried.current = true;
    const timer = setTimeout(() => { void bio(); }, 350);
    return () => clearTimeout(timer);
  }, [settings.biometric, bio]);
  useEffect(() => { lockoutRemainingMs().then(setLockedMs); }, []);
  useEffect(() => { pinLength().then(setStoredPinLength).catch(() => setStoredPinLength(NEW_PIN_LENGTH)); }, []);
  useEffect(() => {
    if (lockedMs <= 0) return;
    const t = setInterval(() => setLockedMs((m) => Math.max(0, m - 1000)), 1000);
    return () => clearInterval(t);
  }, [lockedMs > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const processPin = useCallback(async (value: string) => {
    const expectedLength = mode === 'enter' ? storedPinLength : selectedPinLength;
    if (value.length !== expectedLength || processing.current || busy) return;
    processing.current = true;
    setBusy(true);
    try {
      if (mode === 'enter') {
        let result: Awaited<ReturnType<typeof verifyPin>>;
        try {
          result = await verifyPin(value);
        } catch {
          toast('Could not check the PIN. Try again.', 'error');
          setPin('');
          return;
        }
        if (result.ok) {
          unlock();
          return;
        }
        setShake((current) => current + 1);
        setPin('');
        if (result.lockedMs) {
          setLockedMs(result.lockedMs);
          toast('Too many attempts. Please wait.', 'error');
        } else {
          toast(`Wrong PIN. ${result.attemptsLeft} tries left before a short lock.`, 'error');
        }
      } else if (mode === 'new') {
        setFirstPin(value);
        setPin('');
        setMode('confirm');
      } else if (value === firstPin) {
        await savePin(value);
        toast('PIN changed.');
        unlock();
      } else {
        setShake((current) => current + 1);
        setPin('');
        setFirstPin('');
        setMode('new');
        toast("PINs didn't match.", 'error');
      }
    } catch {
      toast('Could not save the PIN. Please try again.', 'error');
      setPin('');
    } finally {
      processing.current = false;
      setBusy(false);
    }
  }, [busy, mode, firstPin, selectedPinLength, storedPinLength, toast, unlock]);

  useEffect(() => {
    const expectedLength = mode === 'enter' ? storedPinLength : selectedPinLength;
    if (pin.length === expectedLength && !busy) void processPin(pin);
  }, [pin, busy, mode, selectedPinLength, storedPinLength, processPin]);

  function forgot() {
    if (!profile?.googleSub) {
      Alert.alert(
        'Google recovery is not linked',
        'This profile has no registered Google recovery account. The Telegram account password cannot replace the app PIN. You can change the PIN from Security after unlocking.',
      );
      return;
    }
    Alert.alert('Reset PIN', 'Confirm it is you by signing in with the Google account you registered with. Your data stays safe.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Verify with Google', onPress: async () => {
        if (!googleConfigured()) return toast('Google is not configured.', 'error');
        try {
          const id = await signInWithGoogle();
          if (!id) return;
          if (id.id !== profile?.googleSub) return toast(`Please sign in as ${profile?.email}.`, 'error');
          setPin(''); setSelectedPinLength(storedPinLength); setMode('new');
        } catch (e: any) { toast(e.message, 'error'); }
      } },
    ]);
  }

  const title = mode === 'enter' ? `Welcome back, ${profile?.name.split(' ')[0] ?? ''}` : mode === 'new' ? 'Choose a new PIN' : 'Confirm new PIN';
  const mins = Math.floor(lockedMs / 60000), secs = Math.ceil((lockedMs % 60000) / 1000);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', paddingTop: insets.top + 56, paddingBottom: insets.bottom + 20 }}>
      <Avatar name={profile?.name ?? '?'} uri={profile?.picture} size={72} />
      <T v="title" style={{ marginTop: 18, fontSize: 24 }}>{title}</T>
      <T v="small" c={lockedMs > 0 ? colors.danger : colors.ink2} style={{ marginTop: 6, marginBottom: 38, fontSize: 14.5 }}>
        {lockedMs > 0 ? `Locked. Try again in ${mins ? mins + 'm ' : ''}${secs}s` : mode === 'enter' ? 'Enter your PIN to unlock' : `Enter ${selectedPinLength} digits`}
      </T>
      {mode !== 'enter' && <View style={{ marginBottom: 18 }}><Chips value={String(selectedPinLength)} onChange={(value) => { const length: 4 | 6 = value === '6' ? 6 : 4; setSelectedPinLength(length); setPin(''); setFirstPin(''); setMode('new'); }} options={[{ key: '4', label: '4 digits' }, { key: '6', label: '6 digits' }]} /></View>}
      <PinPad value={pin} onChange={setPin} length={mode === 'enter' ? storedPinLength : selectedPinLength} shake={shake} disabled={busy || lockedMs > 0} onBiometric={mode === 'enter' && settings.biometric ? bio : undefined} accent={ACCENT} />
      {mode === 'enter' && <Pressable onPress={forgot} style={{ marginTop: 'auto', padding: 14 }}><T v="h3" c={ACCENT}>Forgot PIN?</T></Pressable>}
    </View>
  );
}
