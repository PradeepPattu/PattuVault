import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { bytes, dateStr } from '../lib/format';
import { BackupInfo, findBackups, restoreFromDrive, storeBackupKey } from '../services/backup';
import { BackupKey } from '../lib/crypto';
import { GoogleIdentity, googleConfigured, signInWithGoogle } from '../services/google';
import { setupNotifications } from '../services/notifications';
import { biometricAvailable, biometricPrompt, savePin } from '../services/security';
import { useApp } from '../state/store';
import { useUI } from '../state/ui';
import { ACCENT, colors, withAlpha } from '../theme';
import { BackupData } from '../types';
import { PinPad } from '../ui/Chrome';
import { Button, Card, Field, IconBadge, T } from '../ui/kit';
import { Logo } from '../ui/Logo';

type Step = 'welcome' | 'restore' | 'name' | 'pin' | 'confirm' | 'bio';
const ORDER: Step[] = ['welcome', 'restore', 'name', 'pin', 'confirm', 'bio'];

function StepView({ children, k }: { children: React.ReactNode; k: string }) {
  const p = useRef(new Animated.Value(0)).current;
  useEffect(() => { p.setValue(0); Animated.spring(p, { toValue: 1, useNativeDriver: true, damping: 18, stiffness: 160 }).start(); }, [k, p]);
  return <Animated.View style={{ flex: 1, opacity: p, transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [26, 0] }) }] }}>{children}</Animated.View>;
}

export function Onboarding() {
  const insets = useSafeAreaInsets();
  const { completeOnboarding, applyBackup, setLastBackup } = useApp();
  const toast = useUI((s) => s.showToast);

  const [step, setStep] = useState<Step>('welcome');
  const [busy, setBusy] = useState(false);
  const [identity, setIdentity] = useState<GoogleIdentity | null>(null);
  const [found, setFound] = useState<BackupInfo | null>(null);
  const [phrase, setPhrase] = useState('');
  const [restored, setRestored] = useState<{ data: BackupData; info: BackupInfo; bk: BackupKey } | null>(null);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [shake, setShake] = useState(0);
  const [bioOk, setBioOk] = useState(false);

  useEffect(() => { biometricAvailable().then(setBioOk); }, []);
  useEffect(() => { if (step === 'pin' && pin.length === 6) setTimeout(() => setStep('confirm'), 180); }, [pin, step]);
  useEffect(() => {
    if (step !== 'confirm' || pin2.length !== 6) return;
    if (pin2 === pin) setTimeout(() => (bioOk ? setStep('bio') : finish(false)), 180);
    else { setShake((s) => s + 1); toast("PINs didn't match. Start again.", 'error'); setTimeout(() => { setPin(''); setPin2(''); setStep('pin'); }, 450); }
  }, [pin2]); // eslint-disable-line react-hooks/exhaustive-deps

  async function google() {
    setBusy(true);
    try {
      const id = await signInWithGoogle();
      if (!id) return;
      setIdentity(id);
      setName(id.name ?? '');
      const backups = await findBackups([{ id: id.id, email: id.email, name: id.name, picture: id.picture, primary: true }]);
      if (backups.length) { setFound(backups[0]); setStep('restore'); } else setStep('name');
    } catch (e: any) { toast(e.message || 'Google sign-in failed.', 'error'); }
    finally { setBusy(false); }
  }

  async function doRestore() {
    if (!found || phrase.length < 1) return;
    setBusy(true);
    try {
      const { data, bk } = await useUI.getState().withBusy('Decrypting your backup… this takes a few seconds', () => restoreFromDrive(found, phrase));
      setRestored({ data, info: found, bk });
      if (data.profileName) setName(data.profileName);
      toast(`Restored ${data.tasks.length} reminders, ${data.money.length} money entries, ${data.vault.length} passwords.`);
      setStep('name');
    } catch (e: any) { setShake((s) => s + 1); toast(e.message, 'error'); }
    finally { setBusy(false); }
  }

  async function finish(biometric: boolean) {
    if (!identity) return;
    setBusy(true);
    try {
      if (biometric && !(await biometricPrompt('Confirm to enable biometric unlock'))) { toast('Biometric not confirmed.', 'error'); setBusy(false); return; }
      await savePin(pin);
      await completeOnboarding({ name: name.trim(), email: identity.email, picture: identity.picture, googleSub: identity.id },
        [{ id: identity.id, email: identity.email, name: identity.name, picture: identity.picture, primary: true }], { biometric });
      if (restored) {
        await storeBackupKey(restored.bk);
        await applyBackup(restored.data);
        setLastBackup(restored.info.file.modifiedTime, restored.info.account.email);
      }
      setupNotifications().catch(() => false); // permission prompt must not block the first screen
    } catch (e: any) { toast(e.message || 'Could not finish setup.', 'error'); setBusy(false); }
  }

  const idx = ORDER.indexOf(step);
  const Header = (
    <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center', paddingTop: insets.top + 18 }}>
      {ORDER.map((s, i) => <View key={s} style={{ width: i === idx ? 26 : 7, height: 7, borderRadius: 4, backgroundColor: i <= idx ? ACCENT : 'rgba(15,23,42,0.12)' }} />)}
    </View>
  );

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.bg }}>
      <LinearGradient colors={[withAlpha(ACCENT, 0.1), 'rgba(255,255,255,0)']} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 340 }} />
      {step !== 'welcome' && Header}
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 24, paddingTop: step === 'welcome' ? insets.top + 40 : 28, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <StepView k={step}>
          {step === 'welcome' && (
            <View style={{ flex: 1, justifyContent: 'space-between' }}>
              <View style={{ alignItems: 'center', marginTop: 24 }}>
                <Logo size={96} />
                <T v="hero" style={{ marginTop: 26, fontSize: 38 }}>PattuVault</T>
                <T v="body" c={colors.ink2} style={{ textAlign: 'center', marginTop: 10, lineHeight: 23, maxWidth: 310 }}>Your files, money, reminders and passwords. Private, in one place.</T>
              </View>
              <View style={{ gap: 12, marginVertical: 30 }}>
                {[['cloud', 'All your Google Drives as one storage', '#0A84FF'], ['key', 'Passwords encrypted on this phone', '#F43F75'], ['sparkles', 'Laddu AI helps you plan your day', ACCENT]].map(([icon, text, c]) => (
                  <Card key={text} pad={14} r={22}><View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}><IconBadge icon={icon as any} color={c as string} size={42} /><T v="h3" style={{ flex: 1 }}>{text}</T></View></Card>
                ))}
              </View>
              <View>
                <Button title="Continue with Google" icon="logo-google" onPress={google} loading={busy} />
                {!googleConfigured() && <T v="small" c={colors.danger} style={{ textAlign: 'center', marginTop: 12 }}>Google client ID missing. Follow docs/SETUP.md.</T>}
                <T v="small" style={{ textAlign: 'center', marginTop: 14, fontSize: 12, lineHeight: 17 }}>Google Drive access is used to show your files and to store your encrypted backup. We have no server and no one else can read your data.</T>
              </View>
            </View>
          )}

          {step === 'restore' && found && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="cloud-download" color="#0A84FF" size={64} />
              <T v="title" style={{ marginTop: 18 }}>Backup found</T>
              <T v="small" style={{ marginTop: 8, lineHeight: 20, fontSize: 14.5 }}>We found an encrypted backup in {found.account.email}, saved on {dateStr(found.file.modifiedTime)} ({bytes(found.file.size)}). Restore your reminders, money records and passwords?</T>
              <View style={{ marginTop: 26 }}>
                <Field label="Backup password" value={phrase} onChangeText={setPhrase} secure placeholder="The password you set when backing up" accent="#0A84FF" autoCapitalize="none" />
                <Button title="Restore my data" icon="refresh" accent="#0A84FF" onPress={doRestore} loading={busy} disabled={!phrase} />
                <View style={{ height: 10 }} />
                <Button title="Start fresh instead" variant="ghost" onPress={() => setStep('name')} />
              </View>
            </View>
          )}

          {step === 'name' && (
            <View style={{ flex: 1 }}>
              <T v="title">What should we call you?</T>
              <T v="small" style={{ marginTop: 8, marginBottom: 26, fontSize: 14.5 }}>This name appears on your dashboard.</T>
              <Field label="Your name" value={name} onChangeText={setName} placeholder="Name" autoCapitalize="words" />
              <Button title="Continue" onPress={() => setStep('pin')} disabled={name.trim().length < 2} />
            </View>
          )}

          {(step === 'pin' || step === 'confirm') && (
            <View style={{ flex: 1, alignItems: 'center' }}>
              <View style={{ alignItems: 'center', marginBottom: 34 }}>
                <T v="title">{step === 'pin' ? 'Create your PIN' : 'Confirm your PIN'}</T>
                <T v="small" style={{ marginTop: 8, textAlign: 'center', fontSize: 14.5 }}>{step === 'pin' ? 'This 6-digit PIN opens the app every time.' : 'Enter the same PIN again.'}</T>
              </View>
              <PinPad value={step === 'pin' ? pin : pin2} onChange={step === 'pin' ? setPin : setPin2} shake={shake} />
            </View>
          )}

          {step === 'bio' && (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 }}>
              <IconBadge icon="finger-print" color={ACCENT} size={88} />
              <T v="title" style={{ marginTop: 14 }}>Unlock with biometrics</T>
              <T v="small" style={{ textAlign: 'center', maxWidth: 300, lineHeight: 20, fontSize: 14.5 }}>Use your fingerprint or face to open PattuVault faster. Your PIN always works as a backup.</T>
              <View style={{ alignSelf: 'stretch', marginTop: 30, gap: 10 }}>
                <Button title="Enable biometric unlock" icon="finger-print" onPress={() => finish(true)} loading={busy} />
                <Button title="Not now" variant="ghost" onPress={() => finish(false)} disabled={busy} />
              </View>
            </View>
          )}
        </StepView>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
