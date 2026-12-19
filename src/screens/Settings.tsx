import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as Contacts from 'expo-contacts';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Notifications from 'expo-notifications';
import React, { useEffect, useState } from 'react';
import { Alert, AppState, Linking, Platform, Pressable, Switch, View } from 'react-native';
import { dateStr, bytes, timeStr } from '../lib/format';
import { PROVIDERS, askLaddu } from '../services/ai';
import { performBackup, performCommonBackup, retrieveAllFromTelegram } from '../services/autobackup';
import { clearBackupKey, exportBackupFile, findLatestTelegramBackup, getStoredBackupKey, importBackupFile, restoreFromTelegram, storeBackupKey, TelegramBackupInfo } from '../services/backup';
import { BackupKey, makeBackupKey } from '../lib/crypto';
import { CacheInfo, nativeFiles } from '../services/nativeFiles';
import {
  AppPermissionsSnapshot,
  grantContactsPermission,
  grantExactAlarmPermission,
  grantMediaPermission,
  grantMicrophonePermission,
  grantNotificationsPermission,
  inspectAppPermissions,
} from '../services/permissions';
import { KEYS, secure } from '../services/secure';
import { biometricAvailable, biometricPrompt, NEW_PIN_LENGTH, PinLength, pinLength, savePin, verifyPin } from '../services/security';
import { telegramStorage, TelegramAccount, TelegramAuthStatus } from '../services/telegram';
import {
  canRequestPackageInstalls,
  checkForUpdates,
  downloadAndInstallApk,
  getInstalledVersion,
  retryLaunchApkInstaller,
  UpdateCheck,
} from '../services/updates';
import { formatBytes, useCloudStorage } from '../state/cloudStorage';
import { useApp } from '../state/store';
import { useUI } from '../state/ui';
import { ACCENT, accents, colors, withAlpha } from '../theme';
import { BackupData, AiProvider } from '../types';
import { Overlay, PinPad } from '../ui/Chrome';
import { Sheet } from '../ui/Sheet';
import { Avatar, Bar, Button, Card, Chips, Field, Row, SectionTitle, T } from '../ui/kit';

const Toggle = ({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) => <Switch value={value} onValueChange={onChange} trackColor={{ true: ACCENT, false: 'rgba(15,23,42,0.15)' }} thumbColor="#fff" />;

// ================= Profile =================
export function Profile({ onClose }: { onClose: () => void }) {
  const { profile, settings, setProfileName, setProfilePicture, wipeAll } = useApp();
  const { files, channelInfo, clearLocalThumbPaths } = useCloudStorage();
  const { push, clearOverlays, showToast, setTab, setStorageQueueOpen } = useUI();
  const [editName, setEditName] = useState(false);
  const [name, setName] = useState(profile?.name ?? '');
  const [updateState, setUpdateState] = useState<UpdateCheck | { kind: 'checking' } | { kind: 'failed'; message: string } | null>(null);
  const [dlProgress, setDlProgress] = useState<number | null>(null);
  const [dlStatus, setDlStatus] = useState<string | null>(null);
  const [downloadedApk, setDownloadedApk] = useState<string | null>(null);
  const [waitingInstallPerm, setWaitingInstallPerm] = useState(false);
  const [installedVersion, setInstalledVersion] = useState(Constants.expoConfig?.version ?? '0.0.0');
  const [cacheSheet, setCacheSheet] = useState(false);
  const [cacheInfo, setCacheInfo] = useState<CacheInfo | null>(null);
  const [permSheet, setPermSheet] = useState(false);
  const [perms, setPerms] = useState<AppPermissionsSnapshot>({
    media: { state: 'denied', granted: false, canAskAgain: true },
    notifications: { state: 'denied', granted: false, canAskAgain: true },
    contacts: { state: 'denied', granted: false, canAskAgain: true },
    exactAlarms: { state: Platform.OS !== 'android' ? 'granted' : 'denied', granted: Platform.OS !== 'android', canAskAgain: true },
    microphone: { state: 'denied', granted: false, canAskAgain: true },
  });

  const lastBackup = settings.lastBackupAt ? `${dateStr(settings.lastBackupAt)}, ${timeStr(new Date(settings.lastBackupAt))}` : 'Never backed up';
  const isDownloading = dlProgress !== null && dlProgress < 1;
  const queueCount = files.filter((f) => f.uploadStatus !== 'backed_up').length;

  useEffect(() => {
    void getInstalledVersion(Constants.expoConfig?.version ?? '0.0.0').then(setInstalledVersion).catch(() => {});
  }, []);

  async function refreshCache() {
    if (Platform.OS !== 'android') return;
    try { setCacheInfo(await nativeFiles.getCacheInfo()); } catch { /* ignore */ }
  }

  async function refreshPerms() {
    try {
      setPerms(await inspectAppPermissions());
    } catch { /* ignore */ }
  }

  function applyInstallerStatus(status: 'installer_launched' | 'permission_required') {
    if (status === 'permission_required') {
      setWaitingInstallPerm(true);
      setDlStatus('Allow "Install unknown apps" in Android settings — installation will resume when you return.');
    } else {
      setWaitingInstallPerm(false);
      setDlStatus('Android package installer opened. Tap Install/Update to finish.');
    }
  }

  async function launchInstaller(apkPath: string) {
    try {
      applyInstallerStatus(await retryLaunchApkInstaller(apkPath));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not open Android package installer.';
      setWaitingInstallPerm(false);
      setDlStatus(message);
      showToast(message, 'error');
    }
  }

  useEffect(() => {
    if (!waitingInstallPerm || !downloadedApk || Platform.OS !== 'android') return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void (async () => {
        try {
          if (await canRequestPackageInstalls()) {
            setWaitingInstallPerm(false);
            await launchInstaller(downloadedApk);
          }
        } catch { /* ignore */ }
      })();
    });
    return () => sub.remove();
  }, [waitingInstallPerm, downloadedApk]);

  async function startApkDownload(apkUrl: string) {
    setDlProgress(0);
    setDlStatus('Downloading & validating APK…');
    setWaitingInstallPerm(false);
    try {
      const res = await downloadAndInstallApk(apkUrl, (p) => setDlProgress(p.progress));
      setDownloadedApk(res.apkPath);
      setDlProgress(1);
      applyInstallerStatus(res.status);
    } catch (error) {
      setDlProgress(null);
      setWaitingInstallPerm(false);
      setDlStatus(error instanceof Error ? error.message : 'APK download failed.');
      showToast(error instanceof Error ? error.message : 'APK download failed.', 'error');
    }
  }

  async function checkUpdates() {
    if (updateState?.kind === 'checking' || isDownloading) return;
    setUpdateState({ kind: 'checking' });
    setDlProgress(null);
    setDlStatus(null);
    setDownloadedApk(null);
    setWaitingInstallPerm(false);
    try {
      const currentVersion = await getInstalledVersion(installedVersion);
      setInstalledVersion(currentVersion);
      const result = await checkForUpdates(currentVersion);
      setUpdateState(result);
      if (result.kind === 'available' && Platform.OS === 'android') {
        await startApkDownload(result.apkUrl);
      }
    } catch (error) {
      setUpdateState({ kind: 'failed', message: error instanceof Error ? error.message : 'Could not check for updates.' });
    }
  }

  async function openUpdateRelease(url: string) {
    try { await Linking.openURL(url); }
    catch { showToast('Could not open the GitHub release page.', 'error'); }
  }

  async function pickProfilePhoto() {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ['image/*'], copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.length) return;
      const asset = res.assets[0];
      const extMatch = /\.([a-zA-Z0-9]+)$/.exec(asset.name || asset.uri || '');
      const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
      const dir = FileSystem.documentDirectory;
      let destUri = asset.uri;
      if (dir) {
        destUri = `${dir}profile-avatar-${Date.now()}.${ext}`;
        await FileSystem.copyAsync({ from: asset.uri, to: destUri });
        if (profile?.picture && profile.picture.startsWith(dir) && profile.picture !== destUri) {
          await FileSystem.deleteAsync(profile.picture, { idempotent: true }).catch(() => {});
        }
      }
      setProfilePicture(destUri);
      showToast('Profile photo updated.', 'ok');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not update profile photo.', 'error');
    }
  }

  return (
    <Overlay title="Profile" onClose={onClose}>
      <View style={{ alignItems: 'center', marginVertical: 10 }}>
        <Pressable onPress={() => void pickProfilePhoto()} accessibilityLabel="Change profile photo">
          <View>
            <Avatar name={profile?.name ?? '?'} uri={profile?.picture} size={96} />
            <View
              style={{
                position: 'absolute',
                right: 0,
                bottom: 0,
                width: 30,
                height: 30,
                borderRadius: 15,
                backgroundColor: ACCENT,
                borderWidth: 2,
                borderColor: '#FFFFFF',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="camera" size={15} color="#FFFFFF" />
            </View>
          </View>
        </Pressable>
        <T v="title" style={{ marginTop: 14, fontSize: 24 }}>{profile?.name}</T>
        <T v="small">{profile?.email}</T>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Button title="Change photo" variant="soft" small icon="image-outline" onPress={() => void pickProfilePhoto()} />
          <Button title="Edit name" variant="soft" small icon="create-outline" onPress={() => { setName(profile?.name ?? ''); setEditName(true); }} />
          {profile?.picture ? (
            <Button
              title="Remove"
              variant="ghost"
              small
              icon="trash-outline"
              onPress={() => {
                setProfilePicture(undefined);
                showToast('Profile photo removed.', 'info');
              }}
            />
          ) : null}
        </View>
      </View>
      <Card pad={14} r={20} style={{ marginTop: 16 }}>
        <T v="h3">Telegram account</T>
        <T v="small" style={{ marginTop: 4 }}>{profile?.telegramPhone || profile?.email || 'Connected'}</T>
        {profile?.telegramUsername ? <T v="small" style={{ marginTop: 2 }}>@{profile.telegramUsername}</T> : null}
      </Card>
      <SectionTitle>Telegram Cloud & Storage</SectionTitle>
      <Card pad={8}>
        <Row icon="paper-plane" color="#168ACD" title="Telegram connection & channel" sub={channelInfo?.ready ? `${channelInfo.title} · Connected` : 'Configure API, test connection & channel'} onPress={() => push('telegram')} />
        <Row icon="cloud-upload-outline" color={accents.tasks} title="Upload queue management" sub={queueCount ? `${queueCount} item(s) in queue` : 'Queue is empty'} onPress={() => { clearOverlays(); setStorageQueueOpen(true); setTab('storage'); }} />
        <Row icon="trash-bin-outline" color={accents.vault} title="Cache management" sub="Clear local thumbnails & downloaded cache" onPress={() => { void refreshCache(); setCacheSheet(true); }} last />
      </Card>
      <SectionTitle>Data & security</SectionTitle>
      <Card pad={8}>
        <Row icon="cloud-upload-outline" color={accents.storage} title="Backup & restore" sub={lastBackup} onPress={() => push('backup')} />
        <Row icon="shield-checkmark-outline" color={accents.money} title="Security" sub="PIN, biometrics, auto-lock" onPress={() => push('security')} />
        <Row icon="key-outline" color={accents.tasks} title="Permission management" sub="Notifications, contacts, exact reminders" onPress={() => { void refreshPerms(); setPermSheet(true); }} />
        <Row icon="sparkles-outline" color={ACCENT} title="Laddu AI" sub={`${PROVIDERS.find((p) => p.id === settings.aiProvider)?.name} · API key`} onPress={() => push('ai')} last />
      </Card>
      <SectionTitle>App updates</SectionTitle>
      <Card pad={14} r={20}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <Ionicons name="cloud-download-outline" size={22} color={ACCENT} />
          <View style={{ flex: 1 }}>
            <T v="h3">PattuVault · v{installedVersion}</T>
            <T v="small">
              {!updateState ? 'Check GitHub Releases (PradeepPattu/PattuVault).' :
                updateState.kind === 'checking' ? 'Checking for a newer release…' :
                updateState.kind === 'unconfigured' ? 'Update source not configured.' :
                updateState.kind === 'current' ? `Up to date · latest release ${updateState.latestVersion}` :
                updateState.kind === 'available' ? `Release ${updateState.latestVersion} is available.` :
                updateState.message}
            </T>
          </View>
        </View>
        <Button
          title={isDownloading ? 'Downloading update…' : 'Check for updates'}
          icon="refresh"
          variant="soft"
          loading={updateState?.kind === 'checking' || isDownloading}
          disabled={updateState?.kind === 'checking' || isDownloading}
          onPress={checkUpdates}
        />
        {dlProgress !== null && (
          <View style={{ marginTop: 12 }}>
            <Bar value={dlProgress} color={ACCENT} height={7} />
            <T v="cap" style={{ marginTop: 5 }}>{Math.round(dlProgress * 100)}% · {dlStatus}</T>
          </View>
        )}
        {dlProgress === null && dlStatus ? <T v="small" c={colors.danger} style={{ marginTop: 8 }}>{dlStatus}</T> : null}
        {updateState?.kind === 'available' && (
          <View style={{ marginTop: 10, gap: 8 }}>
            {Platform.OS === 'android' && (
              downloadedApk ? (
                <Button title="Install APK" icon="download" onPress={() => void launchInstaller(downloadedApk)} />
              ) : !isDownloading ? (
                <Button title="Retry Download & Install" icon="cloud-download" onPress={() => void startApkDownload(updateState.apkUrl)} />
              ) : null
            )}
            <Button title="Open GitHub release" icon="open-outline" variant="soft" small onPress={() => openUpdateRelease(updateState.releaseUrl)} />
            <T v="cap" style={{ marginTop: 4, lineHeight: 17 }}>APK packages are validated before launching Android’s system installer for your explicit confirmation.</T>
          </View>
        )}
      </Card>
      <View style={{ marginTop: 26 }}>
        <Button title="Sign out & erase this phone" icon="log-out-outline" variant="danger" onPress={() => Alert.alert('Erase all data on this phone?', 'Reminders, money records, passwords and your Telegram session are removed from this device. Your Telegram channel files and Drive backup stay safe in the cloud.\n\nIf you have no backup, local records are lost forever.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Erase', style: 'destructive', onPress: async () => { clearOverlays(); await wipeAll(); } }])} />
      </View>
      <Sheet visible={editName} onClose={() => setEditName(false)} title="Edit name" footer={<Button title="Save" onPress={() => { if (name.trim().length < 2) return showToast('Name is too short.', 'error'); setProfileName(name.trim()); setEditName(false); }} />}>
        <Field label="Name" value={name} onChangeText={setName} autoCapitalize="words" />
      </Sheet>
      <Sheet visible={cacheSheet} onClose={() => setCacheSheet(false)} title="Cache management">
        <T v="small" style={{ marginBottom: 14, lineHeight: 19 }}>Clearing local cache frees phone storage without deleting any files stored in your Telegram PattuVault Storage channel.</T>
        <Card pad={14} r={20} style={{ marginBottom: 14 }}>
          <Row icon="images-outline" color="#6D5EF6" title="Thumbnails cache" right={<T v="h3">{formatBytes(cacheInfo?.thumbsBytes ?? 0)}</T>} />
          <Row icon="archive-outline" color="#0A84FF" title="ZIP exports & updates" right={<T v="h3">{formatBytes((cacheInfo?.exportsBytes ?? 0) + (cacheInfo?.updatesBytes ?? 0))}</T>} />
          <Row icon="cloud-download-outline" color="#12B76A" title="Downloaded cloud cache" right={<T v="h3">{formatBytes(cacheInfo?.downloadsBytes ?? 0)}</T>} last />
        </Card>
        <View style={{ gap: 10 }}>
          <Button
            title="Clear thumbnails & exports"
            variant="soft"
            onPress={async () => {
              await nativeFiles.clearCache(false);
              clearLocalThumbPaths();
              await refreshCache();
              showToast('Thumbnail and export cache cleared.', 'ok');
            }}
          />
          <Button
            title="Clear all local cache (keep Telegram cloud)"
            variant="danger"
            onPress={async () => {
              await nativeFiles.clearCache(true);
              clearLocalThumbPaths();
              await refreshCache();
              showToast('Local cache cleared. Cloud files remain untouched.', 'ok');
            }}
          />
        </View>
      </Sheet>
      <Sheet visible={permSheet} onClose={() => setPermSheet(false)} title="Permissions">
        <Card pad={8} style={{ marginBottom: 14 }}>
          {[
            { icon: 'images-outline' as const, color: accents.storage, title: 'Photos & Videos', entry: perms.media, onGrant: async () => { await grantMediaPermission(); await refreshPerms(); } },
            { icon: 'notifications-outline' as const, color: accents.tasks, title: 'Notifications', entry: perms.notifications, onGrant: async () => { await grantNotificationsPermission(); await refreshPerms(); } },
            { icon: 'people-outline' as const, color: accents.money, title: 'Contacts', entry: perms.contacts, onGrant: async () => { await grantContactsPermission(); await refreshPerms(); } },
            { icon: 'alarm-outline' as const, color: '#FF6B35', title: 'Exact reminders', entry: perms.exactAlarms, onGrant: async () => { await grantExactAlarmPermission(); await refreshPerms(); } },
            { icon: 'mic-outline' as const, color: ACCENT, title: 'Microphone (Laddu AI)', entry: perms.microphone, onGrant: async () => { await grantMicrophonePermission(); await refreshPerms(); } },
          ].map((item, idx, arr) => {
            const label =
              item.entry.state === 'granted' ? 'Granted' :
              item.entry.state === 'partial' ? 'Partially granted' :
              item.entry.state === 'permanently_denied' ? 'Blocked in settings' : 'Not granted';
            return (
              <Row
                key={item.title}
                icon={item.icon}
                color={item.color}
                title={item.title}
                sub={label}
                last={idx === arr.length - 1}
                right={
                  item.entry.state === 'granted' ? (
                    <Ionicons name="checkmark-circle" size={20} color={colors.success} />
                  ) : (
                    <Button
                      title={item.entry.state === 'partial' ? 'Select more' : item.entry.canAskAgain ? 'Allow' : 'Settings'}
                      small
                      variant="soft"
                      onPress={() => void (item.entry.canAskAgain ? item.onGrant() : Linking.openSettings())}
                    />
                  )
                }
              />
            );
          })}
        </Card>
        <Button title="Open Android app settings" icon="settings-outline" variant="soft" onPress={() => void Linking.openSettings()} />
      </Sheet>
    </Overlay>
  );
}

// ================= Backup & restore =================
export function BackupScreen({ onClose }: { onClose: () => void }) {
  const { profile, settings, setSettings, applyBackup, snapshot, setLastBackup } = useApp();
  const { syncFromChannel } = useCloudStorage();
  const toast = useUI((s) => s.showToast);
  const [hasPass, setHasPass] = useState(false);
  const [passSheet, setPassSheet] = useState(false);
  const [p1, setP1] = useState(''); const [p2, setP2] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [found, setFound] = useState<TelegramBackupInfo | null>(null);
  const [pick, setPick] = useState<TelegramBackupInfo | 'file' | null>(null);
  const [phrase, setPhrase] = useState('');

  const { withBusy } = useUI();
  useEffect(() => { getStoredBackupKey().then((v) => setHasPass(!!v)); }, []);

  async function savePass() {
    if (p1.length < 10) return toast('Use at least 10 characters.', 'error');
    if (p1 !== p2) return toast('Passwords do not match.', 'error');
    try {
      const bk = await withBusy('Securing your backup password… a few seconds', () => makeBackupKey(p1));
      await storeBackupKey(bk); setHasPass(true); setPassSheet(false); setP1(''); setP2('');
      toast('Backup password saved. Running cloud backup…');
      void performBackup().catch(() => {});
    } catch (e: any) { toast(e.message || 'Could not save the password.', 'error'); }
  }

  async function useAutoMode() {
    await clearBackupKey();
    setHasPass(false);
    toast('Switched to automatic Telegram recovery.');
    void performBackup().catch(() => {});
  }

  async function backup() {
    setBusy('backup');
    try {
      const r = await performBackup();
      toast(`All passwords, money, reminders & folders backed up (${r.label}).`);
    } catch (e: any) { toast(e.message, 'error'); }
    finally { setBusy(null); }
  }

  async function scan() {
    setBusy('scan');
    try {
      await syncFromChannel().catch(() => {});
      const f = await findLatestTelegramBackup();
      setFound(f);
      if (!f) toast('No app-data backup found in PattuVault Storage yet.', 'info');
    } catch (e: any) {
      toast(e.message || 'Could not check Telegram backup.', 'error');
    } finally { setBusy(null); }
  }

  async function apply(data: BackupData, bk: BackupKey | null, info?: TelegramBackupInfo) {
    Alert.alert(
      'Replace data on this phone?',
      `Restoring replaces your current reminders, money records and passwords with the backup (${data.tasks.length} reminders, ${data.money.length} money entries, ${data.vault.length} passwords, saved ${dateStr(data.createdAt)}).`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          style: 'destructive',
          onPress: async () => {
            if (bk) { await storeBackupKey(bk); setHasPass(true); }
            await applyBackup(data);
            if (info) setLastBackup(info.createdAt, info.mode === 'passphrase' ? 'Telegram (Password protected)' : 'Telegram (Auto-sync)');
            setPick(null); setPhrase('');
            toast('Restore complete.');
          },
        },
      ]
    );
  }

  async function restoreTelegramBackup(info: TelegramBackupInfo) {
    if (info.mode === 'passphrase') {
      setPhrase('');
      setPick(info);
      return;
    }
    setBusy('restore');
    try {
      const r = await withBusy('Restoring from PattuVault Storage…', () =>
        restoreFromTelegram(info, { telegramUserId: profile?.telegramUserId })
      );
      await apply(r.data, r.bk, info);
    } catch (e: any) {
      toast(e.message || 'Could not restore Telegram backup.', 'error');
    } finally { setBusy(null); }
  }

  async function doRestoreWithPassword() {
    if (!pick || !phrase) return;
    setBusy('restore');
    try {
      const r = await withBusy('Decrypting your backup… a few seconds', () =>
        pick === 'file'
          ? importBackupFile(phrase)
          : restoreFromTelegram(pick, { passphrase: phrase, telegramUserId: profile?.telegramUserId })
      );
      if (r) await apply(r.data, r.bk, pick === 'file' ? undefined : pick);
    } catch (e: any) { toast(e.message, 'error'); }
    finally { setBusy(null); }
  }

  return (
    <Overlay title="Backup & restore" onClose={onClose}>
      <Card tint={accents.storage}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Ionicons name={settings.lastBackupAt ? 'checkmark-circle' : 'alert-circle'} size={30} color={settings.lastBackupAt ? colors.success : colors.warn} />
          <View style={{ flex: 1 }}>
            <T v="h2">{settings.lastBackupAt ? 'Backed up to Telegram' : 'Not backed up yet'}</T>
            <T v="small">{settings.lastBackupAt ? `${dateStr(settings.lastBackupAt)}, ${timeStr(new Date(settings.lastBackupAt))} · ${settings.lastBackupEmail || 'Telegram'}` : 'Back up passwords, money, reminders & folders to Telegram.'}</T>
          </View>
        </View>
        <T v="small" style={{ marginTop: 12, lineHeight: 19 }}>
          All passwords, money details, reminders, folders and settings are encrypted and stored inside your private PattuVault Storage channel on Telegram. Reconnecting Telegram after reinstalling automatically retrieves your files and app data.
        </T>
        <View style={{ gap: 10, marginTop: 16 }}>
          <Button title="Back up to Telegram now" icon="cloud-upload" accent={accents.storage} onPress={backup} loading={busy === 'backup'} />
        </View>
      </Card>

      <SectionTitle>Settings</SectionTitle>
      <Card pad={8}>
        <Row icon="sync" color={accents.storage} title="Automatic Telegram backup" sub="Backs up after changes and when leaving the app" right={<Toggle value={settings.autoBackup} onChange={(v) => setSettings({ autoBackup: v })} />} />
        <Row
          icon="lock-closed-outline"
          color={accents.storage}
          title="Backup encryption"
          sub={hasPass ? 'Custom password required on restore' : 'Automatic Telegram recovery (restores on login)'}
          onPress={() => {
            if (hasPass) {
              Alert.alert('Backup encryption', 'Choose encryption mode:', [
                { text: 'Change password', onPress: () => setPassSheet(true) },
                { text: 'Use auto-recovery on Telegram login', onPress: () => void useAutoMode() },
                { text: 'Cancel', style: 'cancel' },
              ]);
            } else {
              setPassSheet(true);
            }
          }}
          last
        />
      </Card>

      <SectionTitle>Restore</SectionTitle>
      <Card pad={8}>
        <Row icon="paper-plane" color={accents.money} title="Check Telegram backup" sub="Scan PattuVault Storage for latest backup & files" onPress={scan} />
        {found && (
          <Row
            icon="document-lock-outline"
            color={accents.storage}
            title={`Telegram backup (${found.mode === 'passphrase' ? 'Password protected' : 'Auto-sync'})`}
            sub={`${dateStr(found.createdAt)} · ${bytes(found.size)}`}
            onPress={() => void restoreTelegramBackup(found)}
          />
        )}
        <Row icon="folder-open-outline" color={accents.money} title="Restore from a .pvbk file" sub="Choose an exported backup file" onPress={() => { setPhrase(''); setPick('file'); }} last />
      </Card>

      <SectionTitle>Offline copy</SectionTitle>
      <Card pad={8}>
        <Row
          icon="share-outline"
          color={ACCENT}
          title="Export encrypted file"
          sub="Save a .pvbk copy anywhere you like"
          last
          onPress={async () => {
            const bk = await getStoredBackupKey();
            if (!bk) return setPassSheet(true);
            try { await exportBackupFile(snapshot(), bk); } catch (e: any) { toast(e.message, 'error'); }
          }}
        />
      </Card>

      <Sheet visible={passSheet} onClose={() => setPassSheet(false)} title="Custom backup password" footer={<Button title="Save password" onPress={savePass} />}>
        <T v="small" style={{ marginBottom: 16, lineHeight: 19 }}>Optional extra password required to decrypt your Telegram backup after reinstalling. Leave unset for automatic recovery on Telegram login.</T>
        <Field label="Password (10+ characters)" value={p1} onChangeText={setP1} secure autoCapitalize="none" />
        <Field label="Repeat password" value={p2} onChangeText={setP2} secure autoCapitalize="none" />
      </Sheet>
      <Sheet visible={!!pick} onClose={() => setPick(null)} title="Enter backup password" footer={<Button title="Restore" icon="refresh" loading={busy === 'restore'} disabled={!phrase} onPress={doRestoreWithPassword} />}>
        <Field label="Backup password" value={phrase} onChangeText={setPhrase} secure autoCapitalize="none" placeholder="The password you set when backing up" />
      </Sheet>
    </Overlay>
  );
}

// ================= Security =================
const TIMEOUTS = [{ key: '0', label: 'Instantly' }, { key: '30', label: '30 sec' }, { key: '60', label: '1 min' }, { key: '300', label: '5 min' }];
export function SecurityScreen({ onClose }: { onClose: () => void }) {
  const { settings, setSettings } = useApp();
  const toast = useUI((s) => s.showToast);
  const [pinSheet, setPinSheet] = useState(false);
  const [stage, setStage] = useState<'old' | 'new' | 'confirm'>('old');
  const [storedPinLength, setStoredPinLength] = useState<PinLength>(NEW_PIN_LENGTH);
  const [selectedPinLength, setSelectedPinLength] = useState<PinLength>(NEW_PIN_LENGTH);
  const [pin, setPin] = useState(''); const [first, setFirst] = useState(''); const [shake, setShake] = useState(0);

  async function toggleBio(v: boolean) {
    if (v) {
      if (!(await biometricAvailable())) return toast('Set up a fingerprint or face unlock in your phone settings first.', 'error');
      if (!(await biometricPrompt('Confirm to enable biometric unlock'))) return;
    }
    setSettings({ biometric: v });
  }
  async function onPin(v: string) {
    setPin(v);
    if (v.length !== (stage === 'old' ? storedPinLength : selectedPinLength)) return;
    if (stage === 'old') { const r = await verifyPin(v); if (r.ok) { setPin(''); setStage('new'); } else { setShake((s) => s + 1); setPin(''); toast(r.lockedMs ? 'Too many attempts. Try later.' : 'Wrong PIN.', 'error'); } }
    else if (stage === 'new') { setFirst(v); setPin(''); setStage('confirm'); }
    else if (v === first) { await savePin(v); setStoredPinLength(selectedPinLength); setPinSheet(false); toast('PIN changed.'); }
    else { setShake((s) => s + 1); setPin(''); setStage('new'); toast("PINs didn't match.", 'error'); }
  }
  function choosePinLength(value: string) {
    const length: 4 | 6 = value === '6' ? 6 : 4;
    if (length === selectedPinLength) return;
    setSelectedPinLength(length);
    setPin('');
    setFirst('');
    setStage('new');
  }
  useEffect(() => { pinLength().then(setStoredPinLength).catch(() => setStoredPinLength(NEW_PIN_LENGTH)); }, []);
  return (
    <Overlay title="Security" onClose={onClose}>
      <Card pad={8}>
        <Row icon="keypad-outline" color={accents.money} title="Change PIN" sub={`${storedPinLength}-digit app PIN`} onPress={() => { setStage('old'); setSelectedPinLength(storedPinLength); setPin(''); setPinSheet(true); }} />
        <Row icon="finger-print" color={accents.money} title="Biometric unlock" sub="Fingerprint or face" right={<Toggle value={settings.biometric} onChange={toggleBio} />} />
        <Row icon="eye-off-outline" color={accents.money} title="Block screenshots" sub="Also hides the app in recent apps" right={<Toggle value={settings.blockScreenshots} onChange={(v) => setSettings({ blockScreenshots: v })} />} last />
      </Card>
      <SectionTitle>Auto-lock</SectionTitle>
      <Card><T v="small" style={{ marginBottom: 12 }}>Ask for PIN after leaving the app for:</T><Chips accent={accents.money} value={String(settings.lockTimeoutSec)} onChange={(k) => setSettings({ lockTimeoutSec: Number(k) })} options={TIMEOUTS} /></Card>
      <T v="small" style={{ marginTop: 14, marginHorizontal: 6, lineHeight: 18, fontSize: 12.5 }}>After 5 wrong PIN attempts the app locks for a short time, which grows with every further mistake. Passwords are encrypted with a key held in the phone's secure hardware store.</T>
      <Sheet visible={pinSheet} onClose={() => setPinSheet(false)} title={stage === 'old' ? 'Current PIN' : stage === 'new' ? 'New PIN' : 'Confirm new PIN'}>
        {stage !== 'old' && <View style={{ marginTop: 8, marginBottom: 4 }}><T v="small" style={{ marginBottom: 10 }}>Choose a PIN length</T><Chips value={String(selectedPinLength)} onChange={choosePinLength} options={[{ key: '4', label: '4 digits' }, { key: '6', label: '6 digits' }]} /></View>}
        <View style={{ alignItems: 'center', paddingVertical: 14 }}><PinPad value={pin} onChange={onPin} length={stage === 'old' ? storedPinLength : selectedPinLength} shake={shake} /></View>
      </Sheet>
    </Overlay>
  );
}

// ================= Laddu AI settings =================
export function AiScreen({ onClose }: { onClose: () => void }) {
  const { settings, setSettings, profile, tasks, money } = useApp();
  const toast = useUI((s) => s.showToast);
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const [key, setKey] = useState('');
  const [testing, setTesting] = useState(false);
  const p = PROVIDERS.find((x) => x.id === settings.aiProvider)!;

  useEffect(() => { (async () => { const r: Record<string, boolean> = {}; for (const x of PROVIDERS) r[x.id] = !!(await secure.get(KEYS.ai(x.id))); setSaved(r); })(); }, []);

  async function pushLadduConfig(nextKey?: string, nextProvider = settings.aiProvider, nextModels = settings.aiModels, nextShare = settings.aiShareContext) {
    const k = nextKey ?? (await secure.get(KEYS.ai(nextProvider)));
    if (!k) return;
    const prov = PROVIDERS.find((x) => x.id === nextProvider);
    nativeFiles.syncLadduConfig({
      provider: nextProvider,
      model: nextModels[nextProvider] || prov?.defaultModel || 'gemini-2.5-flash',
      apiKey: k,
      userName: profile?.name ?? 'User',
      shareContext: nextShare,
    });
  }

  async function saveKey() {
    const k = key.trim();
    if (k.length < 20) return toast('That key looks too short.', 'error');
    await secure.set(KEYS.ai(p.id), k); setSaved({ ...saved, [p.id]: true }); setKey(''); toast(`${p.name} key saved.`);
    void pushLadduConfig(k, p.id);
  }
  async function test() {
    const k = await secure.get(KEYS.ai(p.id));
    if (!k) return toast('Save a key first.', 'error');
    setTesting(true);
    try { await askLaddu({ provider: p.id, model: settings.aiModels[p.id] || p.defaultModel, apiKey: k, history: [{ role: 'user', text: 'Say hi in one short line.' }], name: profile?.name ?? 'user', tasks: [], money: [], shareContext: false }); toast('Connection works.'); }
    catch (e: any) { toast(e.message, 'error'); } finally { setTesting(false); }
  }
  return (
    <Overlay title="Laddu AI" onClose={onClose}>
      <T v="small" style={{ marginBottom: 12, lineHeight: 19 }}>Choose which AI powers Laddu. You use your own API key, so billing and limits are controlled by your provider account.</T>
      <Chips accent={ACCENT} value={settings.aiProvider} onChange={(k: AiProvider) => { setSettings({ aiProvider: k }); setKey(''); void pushLadduConfig(undefined, k); }} options={PROVIDERS.map((x) => ({ key: x.id, label: saved[x.id] ? `${x.name} ✓` : x.name }))} />
      <Card style={{ marginTop: 18 }}>
        <T v="h2">{p.name} API key</T>
        <T v="small" style={{ marginTop: 4, marginBottom: 14 }}>{saved[p.id] ? 'A key is saved on this phone. Paste a new one to replace it.' : `Get a key at ${p.keyUrl}`}</T>
        <Field value={key} onChangeText={setKey} placeholder={p.keyHint} secure autoCapitalize="none" />
        <Field label="Model" value={settings.aiModels[p.id]} onChangeText={(v) => { const nextModels = { ...settings.aiModels, [p.id]: v.trim() }; setSettings({ aiModels: nextModels }); void pushLadduConfig(undefined, p.id, nextModels); }} autoCapitalize="none" />
        <View style={{ marginBottom: 14 }}>
          <Chips accent={ACCENT} value={settings.aiModels[p.id]} onChange={(m) => { const nextModels = { ...settings.aiModels, [p.id]: m }; setSettings({ aiModels: nextModels }); void pushLadduConfig(undefined, p.id, nextModels); }} options={p.models.map((m) => ({ key: m, label: m }))} />
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Button title="Save key" onPress={saveKey} disabled={!key} small /></View>
          <View style={{ flex: 1 }}><Button title="Test" variant="soft" onPress={test} loading={testing} small /></View>
        </View>
      </Card>
      <Card pad={8} style={{ marginTop: 14 }}>
        <Row icon="bar-chart-outline" color={ACCENT} title="Share reminders & money summary" sub="Lets Laddu answer about your day and dues. Passwords and files are never shared." right={<Toggle value={settings.aiShareContext} onChange={(v) => { setSettings({ aiShareContext: v }); void pushLadduConfig(undefined, settings.aiProvider, settings.aiModels, v); }} />} last />
      </Card>
      <T v="small" style={{ marginTop: 14, marginHorizontal: 6, lineHeight: 18, fontSize: 12.5 }}>Your key is stored in the phone's secure store and sent only to {p.name}. Because the key lives on this device, keep this app for personal use only.</T>
    </Overlay>
  );
}

// ================= Telegram Cloud Storage =================
export function TelegramScreen({ onClose }: { onClose: () => void }) {
  const toast = useUI((s) => s.showToast);
  const { channelInfo, ensureChannel, refreshChannelInfo, syncFromChannel, syncing } = useCloudStorage();
  const [status, setStatus] = useState<TelegramAuthStatus | null>(null);
  const [account, setAccount] = useState<TelegramAccount | null>(null);
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function refreshStatus() {
    if (Platform.OS !== 'android') {
      setStatus({ state: 'unsupported', authorized: false, nativeLibraryReady: false, detail: 'Telegram TDLib requires Android.' });
      return;
    }
    try {
      const s = await telegramStorage.getStatus();
      setStatus(s);
      if (s.authorized) {
        setAccount(await telegramStorage.getAccountInfo().catch(() => null));
        await refreshChannelInfo();
      } else {
        setAccount(null);
      }
    } catch {
      setStatus({ state: 'unavailable', authorized: false, nativeLibraryReady: false, detail: 'TDLib runtime unavailable.' });
    }
  }

  useEffect(() => {
    void refreshStatus();
    const sub = telegramStorage.onAuthUpdate(() => { void refreshStatus(); });
    return () => sub.remove();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function waitState(targets: string[]) {
    let s = await telegramStorage.getStatus();
    for (let i = 0; i < 40 && !targets.includes(s.state); i += 1) {
      await new Promise((r) => setTimeout(r, 400));
      s = await telegramStorage.getStatus();
    }
    setStatus(s);
    return s;
  }

  async function saveApiConfig() {
    const id = Number(apiId.trim());
    if (!Number.isInteger(id) || id <= 0) return toast('Enter a valid numeric API ID.', 'error');
    if (!/^[\da-f]{32}$/i.test(apiHash.trim())) return toast('API Hash must be 32 hex characters.', 'error');
    setBusy(true);
    try {
      await telegramStorage.configure(id, apiHash.trim());
      setApiHash('');
      const s = await waitState(['waitPhoneNumber', 'ready']);
      if (s.authorized) setAccount(await telegramStorage.getAccountInfo().catch(() => null));
      toast('Telegram API credentials saved securely.', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not configure TDLib.', 'error');
    } finally { setBusy(false); }
  }

  async function submitPhone() {
    const p = phone.trim();
    if (!/^\+[1-9]\d{6,14}$/.test(p)) return toast('Enter phone number with + and country code.', 'error');
    setBusy(true);
    try {
      await telegramStorage.submitPhone(p);
      await waitState(['waitCode', 'waitPassword', 'ready']);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not send phone number.', 'error');
    } finally { setBusy(false); }
  }

  async function submitCode() {
    if (!code.trim()) return;
    setBusy(true);
    try {
      await telegramStorage.submitCode(code.trim());
      setCode('');
      const s = await waitState(['waitPassword', 'ready']);
      if (s.authorized) await refreshStatus();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Verification code failed.', 'error');
    } finally { setBusy(false); }
  }

  async function submitPassword() {
    if (!password) return;
    setBusy(true);
    try {
      await telegramStorage.submitPassword(password);
      setPassword('');
      const s = await waitState(['ready']);
      if (s.authorized) await refreshStatus();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Two-step password failed.', 'error');
    } finally { setBusy(false); }
  }

  async function runConnectionTest() {
    setBusy(true);
    setTestResult(null);
    try {
      const s = await telegramStorage.getStatus();
      if (!s.nativeLibraryReady) throw new Error('TDLib Android native runtime is missing in this build.');
      if (!s.authorized) throw new Error('Telegram login is not authorized yet.');
      const me = await telegramStorage.getAccountInfo();
      setAccount(me);
      const ch = await ensureChannel();
      setTestResult({
        ok: true,
        text: `Connected as ${[me.firstName, me.lastName].filter(Boolean).join(' ')} · ${ch.title} (${ch.isPrivate !== false ? 'Private' : 'Channel'}) ready.`,
      });
      toast('Telegram connection verified.', 'ok');
    } catch (e) {
      setTestResult({ ok: false, text: e instanceof Error ? e.message : 'Telegram connection failed.' });
      toast(e instanceof Error ? e.message : 'Connection test failed.', 'error');
    } finally { setBusy(false); }
  }

  const state = status?.state ?? 'loading';

  return (
    <Overlay title="Telegram Cloud" onClose={onClose}>
      <Card pad={16} r={22} tint={status?.authorized ? colors.success : '#168ACD'}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 44, height: 44, borderRadius: 15, backgroundColor: withAlpha(status?.authorized ? colors.success : '#168ACD', 0.14), alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="paper-plane" size={22} color={status?.authorized ? colors.success : '#168ACD'} />
          </View>
          <View style={{ flex: 1 }}>
            <T v="h3">{status?.authorized ? 'Telegram Authorized' : 'Telegram Not Connected'}</T>
            <T v="small">{account ? `${[account.firstName, account.lastName].filter(Boolean).join(' ')} (${account.phoneNumber})` : status?.detail || 'Checking TDLib status…'}</T>
          </View>
        </View>
        {testResult && (
          <View style={{ marginTop: 12, borderRadius: 14, padding: 12, backgroundColor: withAlpha(testResult.ok ? colors.success : colors.danger, 0.12), flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name={testResult.ok ? 'checkmark-circle' : 'close-circle'} size={20} color={testResult.ok ? colors.success : colors.danger} />
            <T v="small" c={testResult.ok ? colors.success : colors.danger} style={{ flex: 1, fontWeight: '700' }}>{testResult.text}</T>
          </View>
        )}
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
          <View style={{ flex: 1 }}><Button title="Test Connection" icon="pulse-outline" small loading={busy} onPress={() => void runConnectionTest()} accent="#168ACD" /></View>
          {status?.authorized && (
            <View style={{ flex: 1 }}>
              <Button
                title="Retrieve All"
                icon="cloud-download-outline"
                small
                variant="soft"
                loading={syncing || busy}
                onPress={async () => {
                  setBusy(true);
                  try {
                    const r = await retrieveAllFromTelegram();
                    toast(`Retrieved ${r.filesCount} files (${formatBytes(r.totalBytes)}), ${r.vaultCount} passwords & ${r.moneyCount} money records.`);
                  } catch (e) {
                    toast(e instanceof Error ? e.message : 'Retrieve failed.', 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
                accent="#168ACD"
              />
            </View>
          )}
        </View>
        {status?.authorized && (
          <View style={{ marginTop: 10 }}>
            <Button
              title="Back up All (Files + Passwords + Money)"
              icon="cloud-upload-outline"
              small
              variant="soft"
              loading={busy}
              onPress={async () => {
                setBusy(true);
                try {
                  const r = await performCommonBackup();
                  toast(`Backed up ${r.vaultCount} passwords, ${r.moneyCount} money, ${r.tasksCount} reminders & ${r.filesCount} files.`);
                } catch (e) {
                  toast(e instanceof Error ? e.message : 'Backup failed.', 'error');
                } finally {
                  setBusy(false);
                }
              }}
              accent="#3B4FF5"
            />
          </View>
        )}
      </Card>

      {status?.authorized && (
        <>
          <SectionTitle>Private Storage Channel</SectionTitle>
          <Card pad={16} r={22}>
            <T v="h3">{channelInfo?.title || 'PattuVault Storage'}</T>
            <T v="small" style={{ marginTop: 4 }}>
              {channelInfo?.ready
                ? `Private channel active · ${channelInfo.isPrivate !== false ? 'No public access' : 'Check privacy'} · ${channelInfo.memberCount ?? 1} member`
                : 'Channel not connected yet. Tap below to create or reconnect PattuVault Storage.'}
            </T>
            <View style={{ marginTop: 12 }}>
              <Button title={channelInfo?.ready ? 'Verify PattuVault Storage' : 'Connect PattuVault Storage'} icon="lock-closed-outline" small variant="soft" accent="#168ACD" onPress={() => void ensureChannel().then(() => toast('PattuVault Storage ready.')).catch((e) => toast(e.message, 'error'))} />
            </View>
          </Card>
          <View style={{ marginTop: 20 }}>
            <Button
              title="Disconnect Telegram session"
              variant="danger"
              icon="log-out-outline"
              onPress={() => {
                Alert.alert('Disconnect Telegram?', 'This logs out the local TDLib session on this device. Files already in your PattuVault Storage channel stay safe in Telegram.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Disconnect', style: 'destructive', onPress: async () => { await telegramStorage.logout(); await refreshStatus(); toast('Telegram disconnected.'); } },
                ]);
              }}
            />
          </View>
        </>
      )}

      {!status?.authorized && status?.nativeLibraryReady !== false && (
        <>
          <SectionTitle>Telegram Login & API Config</SectionTitle>
          {(state === 'not_configured' || state === 'waitTdlibParameters' || state === 'loading') && (
            <Card pad={16} r={22}>
              <T v="small" style={{ marginBottom: 12 }}>Telegram requires API ID and API Hash before requesting phone verification. Credentials are encrypted in Android Keystore and never logged.</T>
              <Field label="API ID" value={apiId} onChangeText={setApiId} keyboardType="number-pad" placeholder="Telegram API ID" />
              <Field label="API Hash" value={apiHash} onChangeText={setApiHash} secure placeholder="32-character API hash" autoCapitalize="none" />
              <Button title="Save API & Continue" onPress={() => void saveApiConfig()} loading={busy} disabled={!apiId || !apiHash} accent="#168ACD" />
            </Card>
          )}
          {state === 'waitPhoneNumber' && (
            <Card pad={16} r={22}>
              <Field label="Phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+919876543210" />
              <Button title="Send Verification Code" onPress={() => void submitPhone()} loading={busy} disabled={!phone.trim()} accent="#168ACD" />
            </Card>
          )}
          {state === 'waitCode' && (
            <Card pad={16} r={22}>
              <T v="small" style={{ marginBottom: 10 }}>
                {status?.codeType === 'authenticationCodeTypeSms' ? 'Enter the SMS code sent by Telegram.' : 'Enter the verification code sent to your Telegram app.'}
              </T>
              <Field label="Verification code" value={code} onChangeText={setCode} keyboardType="number-pad" placeholder="Code" />
              <Button title="Verify Code" onPress={() => void submitCode()} loading={busy} disabled={!code.trim()} accent="#168ACD" />
              {status?.nextCodeType === 'authenticationCodeTypeSms' && (
                <View style={{ marginTop: 10 }}>
                  <Button title="Request SMS Code" variant="soft" small onPress={() => void telegramStorage.resendCode().then(() => waitState(['waitCode'])).catch((e) => toast(e.message, 'error'))} accent="#168ACD" />
                </View>
              )}
            </Card>
          )}
          {state === 'waitPassword' && (
            <Card pad={16} r={22}>
              <T v="small" style={{ marginBottom: 10 }}>Enter your Telegram two-step verification password (separate from your PattuVault PIN).</T>
              <Field label="Telegram password" value={password} onChangeText={setPassword} secure autoCapitalize="none" />
              <Button title="Verify Password" onPress={() => void submitPassword()} loading={busy} disabled={!password} accent="#168ACD" />
            </Card>
          )}
        </>
      )}
    </Overlay>
  );
}
