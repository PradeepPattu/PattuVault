import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState } from 'react';
import * as Contacts from 'expo-contacts';
import * as Notifications from 'expo-notifications';
import { Animated, AppState, KeyboardAvoidingView, Linking, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { bytes, dateStr } from '../lib/format';
import { BackupInfo, findBackups, restoreFromDrive, storeBackupKey } from '../services/backup';
import { BackupKey } from '../lib/crypto';
import { GoogleIdentity, googleConfigured, signInWithGoogle } from '../services/google';
import { setupNotifications } from '../services/notifications';
import { biometricAvailable, biometricPrompt, NEW_PIN_LENGTH, savePin } from '../services/security';
import { telegramStorage, TelegramAccount, TelegramAuthStatus } from '../services/telegram';
import { useApp } from '../state/store';
import { useUI } from '../state/ui';
import { ACCENT, colors, withAlpha } from '../theme';
import { BackupData } from '../types';
import { PinPad } from '../ui/Chrome';
import { Button, Card, Chips, Field, IconBadge, T } from '../ui/kit';
import { Logo } from '../ui/Logo';

type Step = 'welcome' | 'telegram-api' | 'telegram-phone' | 'telegram-code' | 'telegram-password' | 'telegram-account' | 'restore' | 'name' | 'pin' | 'confirm' | 'bio' | 'permissions';
const ORDER: Step[] = ['welcome', 'telegram-api', 'telegram-phone', 'telegram-code', 'telegram-password', 'telegram-account', 'restore', 'name', 'pin', 'confirm', 'bio', 'permissions'];
type Permission = { granted: boolean; canAskAgain: boolean };
type Permissions = { notifications: Permission; contacts: Permission; exactAlarms: Permission };

function StepView({ children, k }: { children: React.ReactNode; k: string }) {
  const p = useRef(new Animated.Value(0)).current;
  useEffect(() => { p.setValue(0); Animated.spring(p, { toValue: 1, useNativeDriver: true, damping: 18, stiffness: 160 }).start(); }, [k, p]);
  return <Animated.View style={{ flex: 1, opacity: p, transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [26, 0] }) }] }}>{children}</Animated.View>;
}

function StatusMessage({ success, text }: { success: boolean; text: string }) {
  const color = success ? colors.success : colors.danger;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
      <Ionicons name={success ? 'checkmark-circle' : 'close-circle'} size={18} color={color} />
      <T v="small" c={color} style={{ flex: 1, lineHeight: 18 }}>{text}</T>
    </View>
  );
}

function PermissionCard({ title, description, permission, busy, onRequest, onSettings }: {
  title: string;
  description: string;
  permission: Permission;
  busy: boolean;
  onRequest: () => void;
  onSettings: () => void;
}) {
  return (
    <Card pad={13} r={18} style={{ marginBottom: 9 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <T v="h3" style={{ flex: 1 }}>{title}</T>
        <T v="cap" c={permission.granted ? colors.success : colors.muted}>{permission.granted ? 'Granted' : 'Not granted'}</T>
      </View>
      <T v="cap" style={{ marginTop: 4, marginBottom: 10, lineHeight: 17 }}>{description}</T>
      {!permission.granted && (
        <Button
          title={permission.canAskAgain ? 'Allow' : 'Open settings'}
          variant="soft"
          small
          loading={busy}
          onPress={permission.canAskAgain ? onRequest : onSettings}
        />
      )}
    </Card>
  );
}

export function Onboarding() {
  const insets = useSafeAreaInsets();
  const { completeOnboarding, applyBackup, setLastBackup } = useApp();
  const toast = useUI((s) => s.showToast);

  const [step, setStep] = useState<Step>('welcome');
  const [busy, setBusy] = useState(false);
  const [identity, setIdentity] = useState<GoogleIdentity | null>(null);
  const [authProvider, setAuthProvider] = useState<'google' | 'telegram' | null>(null);
  const [telegramApiId, setTelegramApiId] = useState('');
  const [telegramApiHash, setTelegramApiHash] = useState('');
  const [telegramPhone, setTelegramPhone] = useState('');
  const [telegramCode, setTelegramCode] = useState('');
  const [telegramPassword, setTelegramPassword] = useState('');
  const [telegramStatus, setTelegramStatus] = useState<TelegramAuthStatus | null>(null);
  const [telegramAccount, setTelegramAccount] = useState<TelegramAccount | null>(null);
  const [telegramTested, setTelegramTested] = useState(false);
  const [telegramFailed, setTelegramFailed] = useState(false);
  const [found, setFound] = useState<BackupInfo | null>(null);
  const [phrase, setPhrase] = useState('');
  const [restored, setRestored] = useState<{ data: BackupData; info: BackupInfo; bk: BackupKey } | null>(null);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [selectedPinLength, setSelectedPinLength] = useState<4 | 6>(NEW_PIN_LENGTH);
  const [shake, setShake] = useState(0);
  const [bioOk, setBioOk] = useState(false);
  const [enableBio, setEnableBio] = useState(false);
  const [permissionBusy, setPermissionBusy] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<Permissions>({
    notifications: { granted: false, canAskAgain: true },
    contacts: { granted: false, canAskAgain: true },
    exactAlarms: { granted: Platform.OS !== 'android', canAskAgain: true },
  });

  useEffect(() => { biometricAvailable().then(setBioOk); }, []);
  useEffect(() => { if (step === 'pin' && pin.length === selectedPinLength) setTimeout(() => setStep('confirm'), 180); }, [pin, selectedPinLength, step]);
  useEffect(() => {
    if (step !== 'confirm' || pin2.length !== selectedPinLength) return;
    if (pin2 === pin) setTimeout(() => setStep(bioOk ? 'bio' : 'permissions'), 180);
    else { setShake((s) => s + 1); toast("PINs didn't match. Start again.", 'error'); setTimeout(() => { setPin(''); setPin2(''); setStep('pin'); }, 450); }
  }, [pin2, selectedPinLength]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (step !== 'permissions') return;
    void refreshPermissions();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') void refreshPermissions(); });
    return () => sub.remove();
  }, [step]);

  async function google() {
    setBusy(true);
    try {
      const id = await signInWithGoogle();
      if (!id) return;
      setAuthProvider('google');
      setIdentity(id);
      setName(id.name ?? '');
      const backups = await findBackups([{ id: id.id, email: id.email, name: id.name, picture: id.picture, primary: true }]);
      if (backups.length) { setFound(backups[0]); setStep('restore'); } else setStep('name');
    } catch (e: any) { toast(e.message || 'Google sign-in failed.', 'error'); }
    finally { setBusy(false); }
  }

  async function beginTelegram() {
    setBusy(true);
    try {
      const status = await telegramStorage.getStatus();
      setTelegramStatus(status);
      if (!status.nativeLibraryReady) {
        setTelegramFailed(true);
        toast('Telegram sign-in is unavailable because the official TDLib Android runtime is not installed in this build. You can continue with Google.', 'error');
        return;
      }
      setAuthProvider('telegram');
      setStep('telegram-api');
    } catch {
      setTelegramFailed(true);
      toast('Telegram sign-in is unavailable in this build. Continue with Google or install the official TDLib Android runtime.', 'error');
    } finally { setBusy(false); }
  }

  function useGoogleInstead() {
    setTelegramApiHash('');
    setTelegramCode('');
    setTelegramPassword('');
    setTelegramAccount(null);
    setAuthProvider(null);
    setStep('welcome');
  }

  function choosePinLength(value: string) {
    const length = value === '6' ? 6 : 4;
    if (length === selectedPinLength) return;
    setSelectedPinLength(length);
    setPin('');
    setPin2('');
    setStep('pin');
  }

  async function configureTelegram() {
    const id = Number(telegramApiId.trim());
    if (!Number.isInteger(id) || id <= 0) return toast('Enter a positive numeric Telegram API ID.', 'error');
    if (!/^[\da-f]{32}$/i.test(telegramApiHash.trim())) return toast('The Telegram API hash must contain 32 hexadecimal characters.', 'error');
    setBusy(true);
    setTelegramTested(false);
    setTelegramFailed(false);
    try {
      await telegramStorage.configure(id, telegramApiHash.trim());
      const status = await waitForTelegramState(['waitPhoneNumber']);
      setTelegramStatus(status);
      if (!status.nativeLibraryReady) throw new Error('The official Telegram TDLib Android runtime is unavailable.');
      if (status.state !== 'waitPhoneNumber') throw new Error(`Telegram setup did not reach phone verification. Current state: ${status.state}.`);
      setTelegramApiHash('');
      setStep('telegram-phone');
    } catch (error) {
      setTelegramFailed(true);
      setTelegramTested(true);
      toast(error instanceof Error ? error.message : 'Telegram setup failed. Check the credentials and try again.', 'error');
    } finally { setBusy(false); }
  }

  async function sendTelegramPhone() {
    const phone = telegramPhone.trim();
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) return toast('Enter the phone number in international format, including + and country code.', 'error');
    setBusy(true);
    try {
      await telegramStorage.submitPhone(phone);
      setTelegramPhone(phone);
      const status = await waitForTelegramState(['waitCode', 'waitPassword', 'ready']);
      setTelegramStatus(status);
      if (status.state === 'waitCode') setStep('telegram-code');
      else if (status.state === 'waitPassword') setStep('telegram-password');
      else if (status.authorized) await completeTelegramLogin(phone);
      else throw new Error(`Telegram has not requested a verification code yet (state: ${status.state}). Please try again.`);
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not start Telegram verification.', 'error'); }
    finally { setBusy(false); }
  }

  async function verifyTelegramCode() {
    if (!telegramCode.trim()) return toast('Enter the verification code sent by Telegram.', 'error');
    setBusy(true);
    try {
      await telegramStorage.submitCode(telegramCode.trim());
      setTelegramCode('');
      const status = await waitForTelegramState(['waitPassword', 'ready']);
      setTelegramStatus(status);
      if (status.state === 'waitPassword') setStep('telegram-password');
      else if (status.authorized) await completeTelegramLogin(telegramPhone);
      else throw new Error('Telegram has not confirmed that code. Check it and try again.');
    } catch (error) { toast(error instanceof Error ? error.message : 'Telegram verification failed.', 'error'); }
    finally { setBusy(false); }
  }

  async function verifyTelegramPassword() {
    if (!telegramPassword) return toast('Enter your Telegram two-step verification password.', 'error');
    setBusy(true);
    try {
      await telegramStorage.submitPassword(telegramPassword);
      setTelegramPassword('');
      const status = await waitForTelegramState(['ready']);
      setTelegramStatus(status);
      if (!status.authorized) throw new Error('Telegram has not confirmed the account password.');
      await completeTelegramLogin(telegramPhone);
    } catch (error) { toast(error instanceof Error ? error.message : 'Telegram password verification failed.', 'error'); }
    finally { setBusy(false); }
  }

  async function waitForTelegramState(states: string[]) {
    let status = await telegramStorage.getStatus();
    for (let attempt = 0; attempt < 60 && !states.includes(status.state); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      status = await telegramStorage.getStatus();
    }
    return status;
  }

  async function completeTelegramLogin(phone: string) {
    const status = await telegramStorage.getStatus();
    setTelegramStatus(status);
    if (!status.authorized) throw new Error('Telegram has not confirmed the account yet.');
    setTelegramAccount(await telegramStorage.getAccountInfo());
    setTelegramPhone(phone);
    setTelegramTested(false);
    setTelegramFailed(false);
    setStep('telegram-account');
  }

  async function testTelegramConnection() {
    setBusy(true);
    setTelegramTested(false);
    setTelegramFailed(false);
    try {
      const status = await telegramStorage.getStatus();
      if (!status.nativeLibraryReady || !status.authorized) throw new Error('Telegram is not connected. Complete Telegram verification first.');
      const account = await telegramStorage.getAccountInfo();
      setTelegramStatus(status);
      setTelegramAccount(account);
      setTelegramTested(true);
      toast('Telegram connection verified.');
    } catch (error) {
      setTelegramTested(true);
      setTelegramFailed(true);
      toast(error instanceof Error ? error.message : 'Telegram connection test failed.', 'error');
    } finally { setBusy(false); }
  }

  async function refreshPermissions() {
    try {
      const [notifications, contacts] = await Promise.all([
        Notifications.getPermissionsAsync(),
        Contacts.getPermissionsAsync(),
      ]);
      const exactAlarms = Platform.OS === 'android'
        ? await telegramStorage.checkExactAlarmPermission().then((granted) => ({ granted, canAskAgain: true }))
        : { granted: true, canAskAgain: true };
      setPermissions({
        notifications: { granted: notifications.granted, canAskAgain: notifications.canAskAgain },
        contacts: { granted: contacts.granted, canAskAgain: contacts.canAskAgain },
        exactAlarms,
      });
    } catch {
      toast('Could not read one or more permission states. Android has not confirmed them.', 'error');
    }
  }

  async function requestNotificationPermission() {
    setPermissionBusy('notifications');
    try { await setupNotifications(); await refreshPermissions(); }
    catch { toast('Could not request notification permission.', 'error'); }
    finally { setPermissionBusy(null); }
  }

  async function requestContactsPermission() {
    setPermissionBusy('contacts');
    try { await Contacts.requestPermissionsAsync(); await refreshPermissions(); }
    catch { toast('Could not request Contacts permission.', 'error'); }
    finally { setPermissionBusy(null); }
  }

  async function requestExactAlarmPermission() {
    setPermissionBusy('exactAlarms');
    try {
      await telegramStorage.openExactAlarmSettings();
      await refreshPermissions();
    } catch { toast('Could not open Android exact-alarm settings.', 'error'); }
    finally { setPermissionBusy(null); }
  }

  async function openPermissionSettings() {
    try { await Linking.openSettings(); }
    catch { toast('Could not open Android app settings.', 'error'); }
  }

  async function finishOnboarding() {
    if (!authProvider || (authProvider === 'google' && !identity)) return;
    setBusy(true);
    try {
      await savePin(pin);
      if (authProvider === 'google' && identity) {
        await completeOnboarding(
          { name: name.trim(), email: identity.email, picture: identity.picture, googleSub: identity.id, authProvider: 'google' },
          [{ id: identity.id, email: identity.email, name: identity.name, picture: identity.picture, primary: true }],
          { biometric: enableBio },
        );
      } else {
        await completeOnboarding(
          {
            name: name.trim(),
            email: 'Telegram account',
            authProvider: 'telegram',
            telegramPhone: telegramAccount?.phoneNumber || telegramPhone,
            telegramUsername: telegramAccount?.username,
          },
          [],
          { biometric: enableBio },
        );
      }
      if (restored) {
        await storeBackupKey(restored.bk);
        await applyBackup(restored.data);
        setLastBackup(restored.info.file.modifiedTime, restored.info.account.email);
      }
      useUI.getState().setTab('home');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not finish setup.', 'error');
    } finally { setBusy(false); }
  }

  async function enableBiometrics() {
    setBusy(true);
    try {
      if (!(await biometricPrompt('Confirm to enable biometric unlock'))) {
        toast('Biometric setup was not confirmed. You can continue without it.', 'info');
        return;
      }
      setEnableBio(true);
      setStep('permissions');
    } finally { setBusy(false); }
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
              <View style={{ gap: 10 }}>
                <Button title="Continue with Telegram" icon="paper-plane" onPress={beginTelegram} loading={busy} accent="#168ACD" />
                <Button title="Continue with Google" icon="logo-google" onPress={google} loading={busy} />
                {telegramFailed && <T v="small" c={colors.danger} style={{ textAlign: 'center', lineHeight: 18 }}>Telegram sign-in needs the official TDLib Android runtime, which is not included in this build. No sign-in was simulated.</T>}
                {!googleConfigured() && <T v="small" c={colors.danger} style={{ textAlign: 'center', marginTop: 12 }}>Google client ID missing. Follow docs/SETUP.md.</T>}
                <T v="small" style={{ textAlign: 'center', marginTop: 14, fontSize: 12, lineHeight: 17 }}>Google Drive access is used to show your files and to store your encrypted backup. We have no server and no one else can read your data.</T>
              </View>
            </View>
          )}

          {step === 'telegram-api' && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="key" color="#168ACD" size={62} />
              <T v="title" style={{ marginTop: 18 }}>Telegram API credentials</T>
              <T v="small" style={{ marginTop: 8, marginBottom: 22, fontSize: 14.5, lineHeight: 20 }}>
                Telegram’s official MTProto flow needs your API ID and hash before it can request a phone verification code. Values are passed directly to the Android TDLib bridge and encrypted there.
              </T>
              <Field label="API ID" value={telegramApiId} onChangeText={setTelegramApiId} keyboardType="number-pad" placeholder="Telegram API ID" autoCapitalize="none" />
              <Field label="API hash" value={telegramApiHash} onChangeText={setTelegramApiHash} secure placeholder="32-character API hash" autoCapitalize="none" />
              {telegramTested && <StatusMessage success={!telegramFailed} text={telegramFailed ? 'Setup failed. Check the API ID/hash and TDLib availability.' : 'Credentials accepted by TDLib. This is not a confirmed account connection yet.'} />}
              <Button title="Continue to phone verification" icon="arrow-forward" onPress={configureTelegram} loading={busy} disabled={!telegramApiId || !telegramApiHash} accent="#168ACD" />
              <View style={{ marginTop: 10 }}><Button title="Back to sign-in options" variant="ghost" onPress={useGoogleInstead} /></View>
            </View>
          )}

          {step === 'telegram-phone' && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="call" color="#168ACD" size={62} />
              <T v="title" style={{ marginTop: 18 }}>Your Telegram phone</T>
              <T v="small" style={{ marginTop: 8, marginBottom: 22, fontSize: 14.5, lineHeight: 20 }}>Enter the number attached to your Telegram account, including country code. Telegram chooses the verification route for this account.</T>
              <Field label="Phone number" value={telegramPhone} onChangeText={setTelegramPhone} keyboardType="phone-pad" placeholder="+12345678900" autoCapitalize="none" />
              <Button title="Request verification" icon="paper-plane" onPress={sendTelegramPhone} loading={busy} disabled={!telegramPhone.trim()} accent="#168ACD" />
              <View style={{ marginTop: 10, gap: 8 }}>
                <Button title="Back" variant="ghost" onPress={() => setStep('telegram-api')} disabled={busy} />
                <Button title="Use Google instead" variant="ghost" onPress={useGoogleInstead} disabled={busy} />
              </View>
            </View>
          )}

          {step === 'telegram-code' && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="chatbubble-ellipses" color="#168ACD" size={62} />
              <T v="title" style={{ marginTop: 18 }}>Verify your Telegram account</T>
              <T v="small" style={{ marginTop: 8, marginBottom: 22, fontSize: 14.5, lineHeight: 20 }}>
                {telegramStatus?.codeType === 'authenticationCodeTypeSms' ? 'Telegram sent an SMS verification code.' : 'Check the Telegram app on a device where you are already signed in. Telegram may offer another method when permitted.'}
              </T>
              <Field label="Verification code" value={telegramCode} onChangeText={setTelegramCode} keyboardType="number-pad" placeholder="Code from Telegram" autoCapitalize="none" />
              <Button title="Verify code" icon="checkmark" onPress={verifyTelegramCode} loading={busy} disabled={!telegramCode.trim()} accent="#168ACD" />
              {telegramStatus?.nextCodeType === 'authenticationCodeTypeSms' && (
                <View style={{ marginTop: 10 }}><Button title="Request SMS code" icon="chatbox-ellipses" variant="soft" accent="#168ACD" loading={busy} onPress={async () => {
                  setBusy(true);
                  try { await telegramStorage.resendCode(); setTelegramStatus(await waitForTelegramState(['waitCode'])); toast('Telegram was asked to send the permitted SMS code.'); }
                  catch (error) { toast(error instanceof Error ? error.message : 'Telegram could not send an SMS code.', 'error'); }
                  finally { setBusy(false); }
                }} /></View>
              )}
              <View style={{ marginTop: 8 }}><Button title="Use Google instead" variant="ghost" onPress={useGoogleInstead} disabled={busy} /></View>
              <T v="cap" style={{ marginTop: 14, lineHeight: 17 }}>SMS is shown only when Telegram reports it as an available next method. Telegram app verification may be required instead.</T>
            </View>
          )}

          {step === 'telegram-password' && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="lock-closed" color="#168ACD" size={62} />
              <T v="title" style={{ marginTop: 18 }}>Telegram two-step password</T>
              <T v="small" style={{ marginTop: 8, marginBottom: 22, fontSize: 14.5, lineHeight: 20 }}>Your Telegram account has two-step verification enabled. This is separate from the four-digit PattuVault app PIN.</T>
              <Field label="Telegram password" value={telegramPassword} onChangeText={setTelegramPassword} secure autoCapitalize="none" />
              <Button title="Verify Telegram password" onPress={verifyTelegramPassword} loading={busy} disabled={!telegramPassword} accent="#168ACD" />
              <View style={{ marginTop: 8 }}><Button title="Use Google instead" variant="ghost" onPress={useGoogleInstead} disabled={busy} /></View>
            </View>
          )}

          {step === 'telegram-account' && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="person-circle" color="#168ACD" size={62} />
              <T v="title" style={{ marginTop: 18 }}>Telegram account</T>
              <Card pad={16} r={22} style={{ marginTop: 20 }}>
                <T v="h2">{[telegramAccount?.firstName, telegramAccount?.lastName].filter(Boolean).join(' ') || 'Telegram user'}</T>
                <T v="small" style={{ marginTop: 5 }}>{telegramAccount?.phoneNumber || telegramPhone}</T>
                {telegramAccount?.username ? <T v="small" style={{ marginTop: 3 }}>@{telegramAccount.username}</T> : null}
                <View style={{ marginTop: 12 }}><StatusMessage success={telegramTested && !telegramFailed} text={telegramFailed ? 'Connection test failed. Check your connection and try again.' : telegramTested ? 'Telegram connection verified.' : 'Run a live TDLib account check before continuing.'} /></View>
              </Card>
              <View style={{ gap: 10, marginTop: 18 }}>
                <Button title="Test Telegram connection" icon="sync" onPress={testTelegramConnection} loading={busy} accent="#168ACD" />
                <Button title="Continue" icon="arrow-forward" onPress={() => { setName([telegramAccount?.firstName, telegramAccount?.lastName].filter(Boolean).join(' ')); setStep('name'); }} disabled={!telegramTested || telegramFailed} />
                <Button title="Use Google instead" variant="ghost" onPress={useGoogleInstead} disabled={busy} />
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
                <T v="small" style={{ marginTop: 8, textAlign: 'center', fontSize: 14.5 }}>{step === 'pin' ? `This ${selectedPinLength}-digit app PIN is separate from your Telegram password.` : 'Enter the same PIN again.'}</T>
                <View style={{ marginTop: 16 }}>
                  <Chips value={String(selectedPinLength)} onChange={choosePinLength} options={[{ key: '4', label: '4 digits' }, { key: '6', label: '6 digits' }]} />
                </View>
              </View>
              <PinPad value={step === 'pin' ? pin : pin2} onChange={step === 'pin' ? setPin : setPin2} length={selectedPinLength} shake={shake} />
            </View>
          )}

          {step === 'bio' && (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 }}>
              <IconBadge icon="finger-print" color={ACCENT} size={88} />
              <T v="title" style={{ marginTop: 14 }}>Unlock with biometrics</T>
              <T v="small" style={{ textAlign: 'center', maxWidth: 300, lineHeight: 20, fontSize: 14.5 }}>Use your fingerprint or face to open PattuVault faster. Your PIN always works as a backup.</T>
              <View style={{ alignSelf: 'stretch', marginTop: 30, gap: 10 }}>
                <Button title="Enable biometric unlock" icon="finger-print" onPress={enableBiometrics} loading={busy} />
                <Button title="Not now" variant="ghost" onPress={() => { setEnableBio(false); setStep('permissions'); }} disabled={busy} />
              </View>
            </View>
          )}

          {step === 'permissions' && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="shield-checkmark" color={ACCENT} size={62} />
              <T v="title" style={{ marginTop: 18 }}>App permissions</T>
              <T v="small" style={{ marginTop: 8, marginBottom: 18, fontSize: 14.5, lineHeight: 20 }}>Grant only what you want to use. You can continue without any optional permission.</T>
              <PermissionCard title="Notifications" description="Show reminders you create in PattuVault." permission={permissions.notifications} busy={permissionBusy === 'notifications'} onRequest={requestNotificationPermission} onSettings={openPermissionSettings} />
              <PermissionCard title="Contacts" description="Let you pick a contact when adding a reminder or money entry. Contacts stay on this device." permission={permissions.contacts} busy={permissionBusy === 'contacts'} onRequest={requestContactsPermission} onSettings={openPermissionSettings} />
              {Platform.OS === 'android' && <PermissionCard title="Exact reminders" description="Allow Android to deliver scheduled reminders at their set time. You can still use the app if this stays off." permission={permissions.exactAlarms} busy={permissionBusy === 'exactAlarms'} onRequest={requestExactAlarmPermission} onSettings={requestExactAlarmPermission} />}
              <Card pad={13} r={18} style={{ marginTop: 8, marginBottom: 18 }}>
                <T v="cap" style={{ lineHeight: 18 }}>Photos and documents are accessed only through Android’s system file picker when you choose a file. No broad media permission is needed. Fingerprint is optional and handled separately above.</T>
              </Card>
              <Button title="Finish setup" icon="checkmark" onPress={finishOnboarding} loading={busy} />
              <View style={{ marginTop: 8 }}><Button title="Skip permissions and finish" variant="ghost" onPress={finishOnboarding} disabled={busy} /></View>
            </View>
          )}
        </StepView>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
