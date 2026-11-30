import { Ionicons } from '@expo/vector-icons';
import * as Contacts from 'expo-contacts';
import { LinearGradient } from 'expo-linear-gradient';
import * as Notifications from 'expo-notifications';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, AppState, KeyboardAvoidingView, Linking, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackupKey } from '../lib/crypto';
import { bytes, dateStr } from '../lib/format';
import { performBackup } from '../services/autobackup';
import {
  findLatestTelegramBackup,
  restoreFromTelegram,
  storeBackupKey,
  TelegramBackupInfo,
} from '../services/backup';
import {
  AppPermissionsSnapshot,
  grantContactsPermission,
  grantExactAlarmPermission,
  grantMicrophonePermission,
  grantNotificationsPermission,
  grantPhotosPermission,
  grantVideosPermission,
  inspectAppPermissions,
  PermissionEntry,
} from '../services/permissions';
import { biometricAvailable, biometricPrompt, NEW_PIN_LENGTH, savePin } from '../services/security';
import { telegramStorage, TelegramAccount, TelegramAuthStatus } from '../services/telegram';
import { useCloudStorage } from '../state/cloudStorage';
import { useApp } from '../state/store';
import { useUI } from '../state/ui';
import { ACCENT, colors, withAlpha } from '../theme';
import { BackupData } from '../types';
import { PinPad } from '../ui/Chrome';
import { Button, Card, Chips, Field, IconBadge, T } from '../ui/kit';
import { Logo } from '../ui/Logo';

type Step =
  | 'welcome'
  | 'telegram-api'
  | 'telegram-phone'
  | 'telegram-code'
  | 'telegram-password'
  | 'telegram-account'
  | 'restore'
  | 'name'
  | 'pin'
  | 'confirm'
  | 'bio'
  | 'permissions';

const ORDER: Step[] = [
  'welcome',
  'telegram-api',
  'telegram-phone',
  'telegram-code',
  'telegram-password',
  'telegram-account',
  'restore',
  'name',
  'pin',
  'confirm',
  'bio',
  'permissions',
];

function StepView({ children, k }: { children: React.ReactNode; k: string }) {
  const p = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    p.setValue(0);
    Animated.spring(p, { toValue: 1, useNativeDriver: true, damping: 18, stiffness: 160 }).start();
  }, [k, p]);
  return (
    <Animated.View style={{ flex: 1, opacity: p, transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [26, 0] }) }] }}>
      {children}
    </Animated.View>
  );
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

function PermissionCard({
  title,
  description,
  permission,
  busy,
  onRequest,
  onSettings,
}: {
  title: string;
  description: string;
  permission: PermissionEntry;
  busy: boolean;
  onRequest: () => void;
  onSettings: () => void;
}) {
  const statusLabel =
    permission.state === 'granted'
      ? 'Granted'
      : permission.state === 'partial'
        ? 'Partially granted'
        : permission.state === 'permanently_denied'
          ? 'Permanently denied'
          : 'Not granted';
  const statusColor =
    permission.state === 'granted'
      ? colors.success
      : permission.state === 'partial'
        ? colors.warn
        : permission.state === 'permanently_denied'
          ? colors.danger
          : colors.muted;
  return (
    <Card pad={13} r={18} style={{ marginBottom: 9 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <T v="h3" style={{ flex: 1 }}>{title}</T>
        <T v="cap" c={statusColor}>{statusLabel}</T>
      </View>
      <T v="cap" style={{ marginTop: 4, marginBottom: permission.state === 'granted' ? 2 : 10, lineHeight: 17 }}>{description}</T>
      {permission.state !== 'granted' && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button
              title={
                permission.state === 'partial'
                  ? 'Select more / Allow all'
                  : permission.canAskAgain
                    ? 'Allow'
                    : 'Open settings'
              }
              variant="soft"
              small
              loading={busy}
              onPress={permission.canAskAgain ? onRequest : onSettings}
            />
          </View>
          {permission.state === 'partial' && (
            <Button title="Settings" variant="ghost" small onPress={onSettings} />
          )}
        </View>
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
  const [telegramApiId, setTelegramApiId] = useState('');
  const [telegramApiHash, setTelegramApiHash] = useState('');
  const [telegramPhone, setTelegramPhone] = useState('');
  const [telegramCode, setTelegramCode] = useState('');
  const [telegramPassword, setTelegramPassword] = useState('');
  const [telegramStatus, setTelegramStatus] = useState<TelegramAuthStatus | null>(null);
  const [telegramAccount, setTelegramAccount] = useState<TelegramAccount | null>(null);
  const [telegramTested, setTelegramTested] = useState(false);
  const [telegramFailed, setTelegramFailed] = useState(false);
  const [cloudFileCount, setCloudFileCount] = useState(0);
  const [cloudTotalBytes, setCloudTotalBytes] = useState(0);
  const [found, setFound] = useState<TelegramBackupInfo | null>(null);
  const [phrase, setPhrase] = useState('');
  const [restored, setRestored] = useState<{ data: BackupData; info: TelegramBackupInfo; bk: BackupKey | null } | null>(null);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [selectedPinLength, setSelectedPinLength] = useState<4 | 6>(NEW_PIN_LENGTH);
  const [shake, setShake] = useState(0);
  const [bioOk, setBioOk] = useState(false);
  const [enableBio, setEnableBio] = useState(false);
  const [permissionBusy, setPermissionBusy] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<AppPermissionsSnapshot>({
    photos: { state: 'denied', granted: false, canAskAgain: true },
    videos: { state: 'denied', granted: false, canAskAgain: true },
    notifications: { state: 'denied', granted: false, canAskAgain: true },
    contacts: { state: 'denied', granted: false, canAskAgain: true },
    exactAlarms: { state: Platform.OS !== 'android' ? 'granted' : 'denied', granted: Platform.OS !== 'android', canAskAgain: true },
    microphone: { state: 'denied', granted: false, canAskAgain: true },
  });

  useEffect(() => { biometricAvailable().then(setBioOk); }, []);
  useEffect(() => { if (step === 'pin' && pin.length === selectedPinLength) setTimeout(() => setStep('confirm'), 180); }, [pin, selectedPinLength, step]);
  useEffect(() => {
    if (step !== 'confirm' || pin2.length !== selectedPinLength) return;
    if (pin2 === pin) setTimeout(() => setStep(bioOk ? 'bio' : 'permissions'), 180);
    else {
      setShake((s) => s + 1);
      toast("PINs didn't match. Start again.", 'error');
      setTimeout(() => { setPin(''); setPin2(''); setStep('pin'); }, 450);
    }
  }, [pin2, selectedPinLength]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (step !== 'permissions') return;
    void refreshPermissions();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') void refreshPermissions(); });
    return () => sub.remove();
  }, [step]);

  async function beginTelegram() {
    setBusy(true);
    try {
      const status = await telegramStorage.getStatus();
      setTelegramStatus(status);
      if (!status.nativeLibraryReady) {
        setTelegramFailed(true);
        toast('Telegram sign-in is unavailable because the official TDLib Android runtime is not installed in this build.', 'error');
        return;
      }
      if (status.authorized || status.state === 'ready') {
        await completeTelegramLogin(telegramPhone);
      } else if (status.state === 'waitCode') {
        setStep('telegram-code');
      } else if (status.state === 'waitPassword') {
        setStep('telegram-password');
      } else if (status.state === 'waitPhoneNumber') {
        setStep('telegram-phone');
      } else {
        setStep('telegram-api');
      }
    } catch {
      setTelegramFailed(true);
      toast('Telegram sign-in is unavailable in this build.', 'error');
    } finally { setBusy(false); }
  }

  function resetToWelcome() {
    setTelegramApiHash('');
    setTelegramCode('');
    setTelegramPassword('');
    setTelegramAccount(null);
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
      const status = await waitForTelegramState(['waitPhoneNumber', 'ready']);
      setTelegramStatus(status);
      if (!status.nativeLibraryReady) throw new Error('The official Telegram TDLib Android runtime is unavailable.');
      setTelegramApiHash('');
      if (status.authorized) {
        await completeTelegramLogin(telegramPhone);
      } else if (status.state === 'waitPhoneNumber') {
        setStep('telegram-phone');
      } else {
        throw new Error(`Telegram setup did not reach phone verification. Current state: ${status.state}.`);
      }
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

  async function syncAndCheckRecovery(account: TelegramAccount) {
    await useCloudStorage.getState().ensureChannel();
    const syncRes = await useCloudStorage.getState().syncFromChannel();
    const syncedFiles = useCloudStorage.getState().files;
    setCloudFileCount(syncedFiles.length || syncRes.added);
    setCloudTotalBytes(syncedFiles.reduce((sum, f) => sum + Math.max(0, f.size || 0), 0));

    const backup = await findLatestTelegramBackup().catch(() => null);
    setFound(backup);
    if (backup && backup.mode === 'auto') {
      try {
        const res = await restoreFromTelegram(backup, { telegramUserId: account.userId || account.phoneNumber });
        setRestored({ data: res.data, info: backup, bk: res.bk });
        if (res.data.profileName) setName(res.data.profileName);
      } catch {
        // Leave found backup available for manual retry if needed
      }
    }
  }

  async function completeTelegramLogin(phone: string) {
    const status = await telegramStorage.getStatus();
    setTelegramStatus(status);
    if (!status.authorized) throw new Error('Telegram has not confirmed the account yet.');
    const account = await telegramStorage.getAccountInfo();
    setTelegramAccount(account);
    setTelegramPhone(account.phoneNumber || phone);
    setName([account.firstName, account.lastName].filter(Boolean).join(' '));
    setTelegramTested(false);
    setTelegramFailed(false);
    setStep('telegram-account');
    try {
      await syncAndCheckRecovery(account);
      setTelegramStatus(await telegramStorage.getStatus());
      setTelegramTested(true);
    } catch {
      setTelegramTested(false);
    }
  }

  async function testTelegramConnection() {
    setBusy(true);
    setTelegramTested(false);
    setTelegramFailed(false);
    try {
      const status = await telegramStorage.getStatus();
      if (!status.nativeLibraryReady || !status.authorized) throw new Error('Telegram is not connected. Complete Telegram verification first.');
      const account = await telegramStorage.getAccountInfo();
      await syncAndCheckRecovery(account);
      setTelegramStatus(await telegramStorage.getStatus());
      setTelegramAccount(account);
      setTelegramTested(true);
      toast('Telegram connection & PattuVault Storage verified.');
    } catch (error) {
      setTelegramTested(true);
      setTelegramFailed(true);
      toast(error instanceof Error ? error.message : 'Telegram connection test failed.', 'error');
    } finally { setBusy(false); }
  }

  function continueAfterTelegramVerified() {
    if (found && !restored) {
      setStep('restore');
      return;
    }
    if (!name.trim()) {
      setName([telegramAccount?.firstName, telegramAccount?.lastName].filter(Boolean).join(' '));
    }
    setStep(restored ? 'pin' : 'name');
  }

  async function refreshPermissions() {
    try {
      setPermissions(await inspectAppPermissions());
    } catch {
      toast('Could not read one or more permission states. Android has not confirmed them.', 'error');
    }
  }

  async function requestPhotosPermission() {
    setPermissionBusy('photos');
    try { await grantPhotosPermission(); await refreshPermissions(); }
    catch { toast('Could not request Photos permission.', 'error'); }
    finally { setPermissionBusy(null); }
  }

  async function requestVideosPermission() {
    setPermissionBusy('videos');
    try { await grantVideosPermission(); await refreshPermissions(); }
    catch { toast('Could not request Videos permission.', 'error'); }
    finally { setPermissionBusy(null); }
  }

  async function requestNotificationPermission() {
    setPermissionBusy('notifications');
    try { await grantNotificationsPermission(); await refreshPermissions(); }
    catch { toast('Could not request notification permission.', 'error'); }
    finally { setPermissionBusy(null); }
  }

  async function requestContactsPermission() {
    setPermissionBusy('contacts');
    try { await grantContactsPermission(); await refreshPermissions(); }
    catch { toast('Could not request Contacts permission.', 'error'); }
    finally { setPermissionBusy(null); }
  }

  async function requestMicrophonePerm() {
    setPermissionBusy('microphone');
    try { await grantMicrophonePermission(); await refreshPermissions(); }
    catch { toast('Could not request Microphone permission.', 'error'); }
    finally { setPermissionBusy(null); }
  }

  async function requestExactAlarmPermission() {
    setPermissionBusy('exactAlarms');
    try {
      await grantExactAlarmPermission();
      await refreshPermissions();
    } catch { toast('Could not open Android exact-alarm settings.', 'error'); }
    finally { setPermissionBusy(null); }
  }

  async function openPermissionSettings() {
    try { await Linking.openSettings(); }
    catch { toast('Could not open Android app settings.', 'error'); }
  }

  async function finishOnboarding() {
    setBusy(true);
    try {
      await savePin(pin);
      await useCloudStorage.getState().ensureChannel().catch(() => {});
      await completeOnboarding(
        {
          name: name.trim() || [telegramAccount?.firstName, telegramAccount?.lastName].filter(Boolean).join(' ') || 'User',
          email: telegramAccount?.phoneNumber || telegramPhone || 'Telegram account',
          authProvider: 'telegram',
          telegramUserId: telegramAccount?.userId,
          telegramPhone: telegramAccount?.phoneNumber || telegramPhone,
          telegramUsername: telegramAccount?.username,
        },
        { biometric: enableBio },
      );

      if (restored) {
        if (restored.bk) await storeBackupKey(restored.bk);
        await applyBackup(restored.data);
        setLastBackup(restored.info.createdAt, restored.info.mode === 'passphrase' ? 'Telegram (Password protected)' : 'Telegram (Auto-sync)');
      } else {
        void performBackup().catch(() => {});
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
      const res = await useUI.getState().withBusy('Decrypting your Telegram backup… a few seconds', () =>
        restoreFromTelegram(found, { passphrase: phrase, telegramUserId: telegramAccount?.userId })
      );
      setRestored({ data: res.data, info: found, bk: res.bk });
      if (res.data.profileName) setName(res.data.profileName);
      toast(`Restored ${res.data.vault.length} passwords, ${res.data.money.length} money entries, ${res.data.tasks.length} reminders.`);
      setStep('pin');
    } catch (e: any) {
      setShake((s) => s + 1);
      toast(e.message, 'error');
    } finally { setBusy(false); }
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
                <Logo size={116} />
                <T v="hero" style={{ marginTop: 26, fontSize: 38 }}>PattuVault</T>
                <T v="body" c={colors.ink2} style={{ textAlign: 'center', marginTop: 10, lineHeight: 23, maxWidth: 310 }}>
                  Your private Telegram cloud for files, passwords, money records & reminders.
                </T>
              </View>
              <View style={{ gap: 12, marginVertical: 30 }}>
                {[
                  ['paper-plane', 'Private PattuVault Storage on Telegram', '#168ACD'],
                  ['key', 'Passwords, money & reminders auto-backed up', '#F43F75'],
                  ['sparkles', 'Laddu AI helps you plan your day', ACCENT],
                ].map(([icon, text, c]) => (
                  <Card key={text} pad={14} r={22}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                      <IconBadge icon={icon as any} color={c as string} size={42} />
                      <T v="h3" style={{ flex: 1 }}>{text}</T>
                    </View>
                  </Card>
                ))}
              </View>
              <View style={{ gap: 10 }}>
                <Button title="Continue with Telegram" icon="paper-plane" onPress={beginTelegram} loading={busy} accent="#168ACD" />
                {telegramFailed && (
                  <T v="small" c={colors.danger} style={{ textAlign: 'center', lineHeight: 18 }}>
                    Telegram sign-in needs the official TDLib Android runtime in this build.
                  </T>
                )}
                <T v="small" style={{ textAlign: 'center', marginTop: 14, fontSize: 12, lineHeight: 17 }}>
                  Everything stays inside your private Telegram channel and encrypted local storage. Zero third-party servers.
                </T>
              </View>
            </View>
          )}

          {step === 'telegram-api' && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="key" color="#168ACD" size={62} />
              <T v="title" style={{ marginTop: 18 }}>Telegram API credentials</T>
              <T v="small" style={{ marginTop: 8, marginBottom: 22, fontSize: 14.5, lineHeight: 20 }}>
                Telegram’s official MTProto flow needs your API ID and hash before requesting phone verification. Credentials are encrypted in Android Keystore.
              </T>
              <Field label="API ID" value={telegramApiId} onChangeText={setTelegramApiId} keyboardType="number-pad" placeholder="Telegram API ID" autoCapitalize="none" />
              <Field label="API hash" value={telegramApiHash} onChangeText={setTelegramApiHash} secure placeholder="32-character API hash" autoCapitalize="none" />
              {telegramTested && <StatusMessage success={!telegramFailed} text={telegramFailed ? 'Setup failed. Check the API ID/hash and TDLib availability.' : 'Credentials accepted by TDLib.'} />}
              <Button title="Continue to phone verification" icon="arrow-forward" onPress={configureTelegram} loading={busy} disabled={!telegramApiId || !telegramApiHash} accent="#168ACD" />
              <View style={{ marginTop: 10 }}><Button title="Back" variant="ghost" onPress={resetToWelcome} /></View>
            </View>
          )}

          {step === 'telegram-phone' && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="call" color="#168ACD" size={62} />
              <T v="title" style={{ marginTop: 18 }}>Your Telegram phone</T>
              <T v="small" style={{ marginTop: 8, marginBottom: 22, fontSize: 14.5, lineHeight: 20 }}>
                Enter the phone number attached to your Telegram account, including + and country code.
              </T>
              <Field label="Phone number" value={telegramPhone} onChangeText={setTelegramPhone} keyboardType="phone-pad" placeholder="+919876543210" autoCapitalize="none" />
              <Button title="Request verification" icon="paper-plane" onPress={sendTelegramPhone} loading={busy} disabled={!telegramPhone.trim()} accent="#168ACD" />
              <View style={{ marginTop: 10 }}><Button title="Back" variant="ghost" onPress={() => setStep('telegram-api')} disabled={busy} /></View>
            </View>
          )}

          {step === 'telegram-code' && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="chatbubble-ellipses" color="#168ACD" size={62} />
              <T v="title" style={{ marginTop: 18 }}>Verify your Telegram account</T>
              <T v="small" style={{ marginTop: 8, marginBottom: 22, fontSize: 14.5, lineHeight: 20 }}>
                {telegramStatus?.codeType === 'authenticationCodeTypeSms'
                  ? 'Telegram sent an SMS verification code.'
                  : 'Check the Telegram app on a device where you are already signed in.'}
              </T>
              <Field label="Verification code" value={telegramCode} onChangeText={setTelegramCode} keyboardType="number-pad" placeholder="Code from Telegram" autoCapitalize="none" />
              <Button title="Verify code" icon="checkmark" onPress={verifyTelegramCode} loading={busy} disabled={!telegramCode.trim()} accent="#168ACD" />
              {telegramStatus?.nextCodeType === 'authenticationCodeTypeSms' && (
                <View style={{ marginTop: 10 }}>
                  <Button
                    title="Request SMS code"
                    icon="chatbox-ellipses"
                    variant="soft"
                    accent="#168ACD"
                    loading={busy}
                    onPress={async () => {
                      setBusy(true);
                      try {
                        await telegramStorage.resendCode();
                        setTelegramStatus(await waitForTelegramState(['waitCode']));
                        toast('Telegram was asked to send the permitted SMS code.');
                      } catch (error) {
                        toast(error instanceof Error ? error.message : 'Telegram could not send an SMS code.', 'error');
                      } finally { setBusy(false); }
                    }}
                  />
                </View>
              )}
              <View style={{ marginTop: 8 }}><Button title="Start over" variant="ghost" onPress={resetToWelcome} disabled={busy} /></View>
            </View>
          )}

          {step === 'telegram-password' && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="lock-closed" color="#168ACD" size={62} />
              <T v="title" style={{ marginTop: 18 }}>Telegram two-step password</T>
              <T v="small" style={{ marginTop: 8, marginBottom: 22, fontSize: 14.5, lineHeight: 20 }}>
                Your Telegram account has two-step verification enabled. This is separate from the four-digit PattuVault app PIN.
              </T>
              <Field label="Telegram password" value={telegramPassword} onChangeText={setTelegramPassword} secure autoCapitalize="none" />
              <Button title="Verify Telegram password" onPress={verifyTelegramPassword} loading={busy} disabled={!telegramPassword} accent="#168ACD" />
              <View style={{ marginTop: 8 }}><Button title="Start over" variant="ghost" onPress={resetToWelcome} disabled={busy} /></View>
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
                <View style={{ marginTop: 12 }}>
                  <StatusMessage
                    success={telegramTested && !telegramFailed}
                    text={
                      telegramFailed
                        ? 'Connection test failed. Check your connection and try again.'
                        : telegramTested
                          ? restored
                            ? `Verified! Retrieved ${cloudFileCount} cloud files (${bytes(cloudTotalBytes)}), ${restored.data.vault.length} passwords, ${restored.data.money.length} money entries & ${restored.data.tasks.length} reminders.`
                            : `Verified! PattuVault Storage connected (${cloudFileCount} cloud files · ${bytes(cloudTotalBytes)} retrieved).`
                          : 'Tap Retrieve & Test Connection to sync your uploaded Telegram files and encrypted data.'
                    }
                  />
                </View>
              </Card>
              <View style={{ gap: 10, marginTop: 18 }}>
                <Button title="Retrieve Files & Test Connection" icon="cloud-download-outline" onPress={testTelegramConnection} loading={busy} accent="#168ACD" />
                <Button title="Continue" icon="arrow-forward" onPress={continueAfterTelegramVerified} disabled={!telegramTested || telegramFailed} />
              </View>
            </View>
          )}

          {step === 'restore' && found && (
            <View style={{ flex: 1 }}>
              <IconBadge icon="cloud-download" color="#0A84FF" size={64} />
              <T v="title" style={{ marginTop: 18 }}>Encrypted backup found</T>
              <T v="small" style={{ marginTop: 8, lineHeight: 20, fontSize: 14.5 }}>
                We found a password-protected backup in your PattuVault Storage channel, saved on {dateStr(found.createdAt)} ({bytes(found.size)}). Enter your backup password to restore passwords, money records & reminders.
              </T>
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
                <T v="small" style={{ marginTop: 8, textAlign: 'center', fontSize: 14.5 }}>
                  {step === 'pin' ? `This ${selectedPinLength}-digit app PIN is separate from your Telegram password.` : 'Enter the same PIN again.'}
                </T>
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
              <T v="small" style={{ textAlign: 'center', maxWidth: 300, lineHeight: 20, fontSize: 14.5 }}>
                Use your fingerprint or face to open PattuVault faster. Your PIN always works as a backup.
              </T>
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
              <T v="small" style={{ marginTop: 8, marginBottom: 18, fontSize: 14.5, lineHeight: 20 }}>
                Grant each permission individually as needed. Nothing is uploaded automatically — you choose what enters PattuVault.
              </T>
              <PermissionCard
                title="Photos"
                description="View phone photos inside Storage (Phone Photos) so you can select specific pictures to back up. Supports Android partial access."
                permission={permissions.photos}
                busy={permissionBusy === 'photos'}
                onRequest={requestPhotosPermission}
                onSettings={openPermissionSettings}
              />
              <PermissionCard
                title="Videos"
                description="View phone videos inside Storage (Phone Videos) so you can select specific videos to back up. Supports Android partial access."
                permission={permissions.videos}
                busy={permissionBusy === 'videos'}
                onRequest={requestVideosPermission}
                onSettings={openPermissionSettings}
              />
              <PermissionCard title="Notifications" description="Show reminders and real alarms you create in PattuVault." permission={permissions.notifications} busy={permissionBusy === 'notifications'} onRequest={requestNotificationPermission} onSettings={openPermissionSettings} />
              <PermissionCard title="Contacts" description="Let you pick a contact when adding a reminder or money entry. Contacts stay on this device." permission={permissions.contacts} busy={permissionBusy === 'contacts'} onRequest={requestContactsPermission} onSettings={openPermissionSettings} />
              {Platform.OS === 'android' && (
                <PermissionCard title="Exact reminders" description="Allow Android to deliver scheduled reminders and alarms at their exact time." permission={permissions.exactAlarms} busy={permissionBusy === 'exactAlarms'} onRequest={requestExactAlarmPermission} onSettings={requestExactAlarmPermission} />
              )}
              <PermissionCard title="Microphone (Laddu AI)" description="Optional voice input for Tamil and English Laddu AI commands when you tap the mic." permission={permissions.microphone} busy={permissionBusy === 'microphone'} onRequest={requestMicrophonePerm} onSettings={openPermissionSettings} />
              <Button title="Finish setup" icon="checkmark" onPress={finishOnboarding} loading={busy} />
              <View style={{ marginTop: 8 }}><Button title="Skip / Grant later and finish" variant="ghost" onPress={finishOnboarding} disabled={busy} /></View>
            </View>
          )}
        </StepView>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
