import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import React, { useEffect, useState } from 'react';
import { Alert, Linking, Switch, View } from 'react-native';
import { dateStr, bytes, timeStr } from '../lib/format';
import { PROVIDERS, askLaddu } from '../services/ai';
import { performBackup } from '../services/autobackup';
import { BackupInfo, exportBackupFile, findBackups, getStoredBackupKey, importBackupFile, restoreFromDrive, storeBackupKey } from '../services/backup';
import { BackupKey, makeBackupKey } from '../lib/crypto';
import { signInWithGoogle } from '../services/google';
import { KEYS, secure } from '../services/secure';
import { biometricAvailable, biometricPrompt, NEW_PIN_LENGTH, PinLength, pinLength, savePin, verifyPin } from '../services/security';
import { checkForUpdates, UpdateCheck } from '../services/updates';
import { useDrive } from '../state/drive';
import { useApp } from '../state/store';
import { useUI } from '../state/ui';
import { ACCENT, accents, colors } from '../theme';
import { BackupData, AiProvider } from '../types';
import { Overlay, PinPad } from '../ui/Chrome';
import { Sheet } from '../ui/Sheet';
import { Avatar, Button, Card, Chips, Field, Row, SectionTitle, T } from '../ui/kit';
import { accountColor } from './Storage';

const Toggle = ({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) => <Switch value={value} onValueChange={onChange} trackColor={{ true: ACCENT, false: 'rgba(15,23,42,0.15)' }} thumbColor="#fff" />;

// ================= Profile =================
export function Profile({ onClose }: { onClose: () => void }) {
  const { profile, accounts, settings, setProfileName, wipeAll } = useApp();
  const { push, clearOverlays, showToast } = useUI();
  const [editName, setEditName] = useState(false);
  const [name, setName] = useState(profile?.name ?? '');
  const [updateState, setUpdateState] = useState<UpdateCheck | { kind: 'checking' } | { kind: 'failed'; message: string } | null>(null);
  const lastBackup = settings.lastBackupAt ? `${dateStr(settings.lastBackupAt)}, ${timeStr(new Date(settings.lastBackupAt))}` : 'Never backed up';
  const installedVersion = Constants.expoConfig?.version ?? '0.0.0';
  async function checkUpdates() {
    setUpdateState({ kind: 'checking' });
    try { setUpdateState(await checkForUpdates(installedVersion)); }
    catch (error) { setUpdateState({ kind: 'failed', message: error instanceof Error ? error.message : 'Could not check for updates.' }); }
  }
  async function openUpdateRelease(url: string) {
    try { await Linking.openURL(url); }
    catch { showToast('Could not open the GitHub release page.', 'error'); }
  }
  return (
    <Overlay title="Profile" onClose={onClose}>
      <View style={{ alignItems: 'center', marginVertical: 10 }}>
        <Avatar name={profile?.name ?? '?'} uri={profile?.picture} size={92} />
        <T v="title" style={{ marginTop: 14, fontSize: 24 }}>{profile?.name}</T>
        <T v="small">{profile?.email}</T>
        <View style={{ marginTop: 12 }}><Button title="Edit name" variant="soft" small icon="create-outline" onPress={() => { setName(profile?.name ?? ''); setEditName(true); }} /></View>
      </View>
      {profile?.authProvider === 'telegram' && (
        <Card pad={14} r={20} style={{ marginTop: 16 }}>
          <T v="h3">Telegram account</T>
          {profile.telegramPhone ? <T v="small" style={{ marginTop: 4 }}>{profile.telegramPhone}</T> : null}
          {profile.telegramUsername ? <T v="small" style={{ marginTop: 2 }}>@{profile.telegramUsername}</T> : null}
        </Card>
      )}
      <SectionTitle>{profile?.authProvider === 'telegram' ? 'Google Drive accounts' : 'Google account'}</SectionTitle>
      <Card pad={8}>
        {profile?.googleSub ? <Row icon="logo-google" color="#0A84FF" title={profile.email} sub="Signed-in Google identity" /> : null}
        <Row icon="albums-outline" color="#0A84FF" title={accounts.length ? 'Connected Drive accounts' : 'Connect a Google Drive account'} sub={`${accounts.length} connected`} onPress={() => push('accounts')} last />
      </Card>
      <SectionTitle>Data & security</SectionTitle>
      <Card pad={8}>
        <Row icon="cloud-upload-outline" color={accents.storage} title="Backup & restore" sub={lastBackup} onPress={() => push('backup')} />
        <Row icon="shield-checkmark-outline" color={accents.money} title="Security" sub="PIN, biometrics, auto-lock" onPress={() => push('security')} />
        <Row icon="sparkles-outline" color={ACCENT} title="Laddu AI" sub={`${PROVIDERS.find((p) => p.id === settings.aiProvider)?.name} · API key`} onPress={() => push('ai')} last />
      </Card>
      <SectionTitle>App updates</SectionTitle>
      <Card pad={14} r={20}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <Ionicons name="cloud-download-outline" size={22} color={ACCENT} />
          <View style={{ flex: 1 }}>
            <T v="h3">PattuVault · v{installedVersion}</T>
            <T v="small">
              {!updateState ? 'Check the configured GitHub release source.' :
                updateState.kind === 'checking' ? 'Checking for a newer release…' :
                updateState.kind === 'unconfigured' ? 'Update source not configured.' :
                updateState.kind === 'current' ? `Up to date · latest release ${updateState.latestVersion}` :
                updateState.kind === 'available' ? `Release ${updateState.latestVersion} is available.` :
                updateState.message}
            </T>
          </View>
        </View>
        <Button title="Check for updates" icon="refresh" variant="soft" loading={updateState?.kind === 'checking'} onPress={checkUpdates} />
        {updateState?.kind === 'available' && (
          <View style={{ marginTop: 9 }}>
            <Button title="Open GitHub release" icon="open-outline" onPress={() => openUpdateRelease(updateState.releaseUrl)} />
            <T v="cap" style={{ marginTop: 7, lineHeight: 17 }}>Android requires you to download and approve installation. PattuVault does not install updates silently.</T>
          </View>
        )}
        {updateState?.kind === 'unconfigured' && (
          <T v="cap" style={{ marginTop: 7, lineHeight: 17 }}>Set the GitHub owner and repository in src/services/updates.ts before release checks can run.</T>
        )}
      </Card>
      <View style={{ marginTop: 26 }}>
        <Button title="Sign out & erase this phone" icon="log-out-outline" variant="danger" onPress={() => Alert.alert('Erase all data on this phone?', 'Reminders, money records and passwords are removed from this device and Google access is revoked. Your Drive backup stays safe, so you can restore after signing in again.\n\nIf you have no backup, this data is lost forever.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Erase', style: 'destructive', onPress: async () => { clearOverlays(); await wipeAll(); } }])} />
      </View>
      <Sheet visible={editName} onClose={() => setEditName(false)} title="Edit name" footer={<Button title="Save" onPress={() => { if (name.trim().length < 2) return showToast('Name is too short.', 'error'); setProfileName(name.trim()); setEditName(false); }} />}>
        <Field label="Name" value={name} onChangeText={setName} autoCapitalize="words" />
      </Sheet>
    </Overlay>
  );
}

// ================= Backup & restore =================
export function BackupScreen({ onClose }: { onClose: () => void }) {
  const { settings, setSettings, accounts, applyBackup, snapshot, setLastBackup } = useApp();
  const toast = useUI((s) => s.showToast);
  const [hasPass, setHasPass] = useState(false);
  const [passSheet, setPassSheet] = useState(false);
  const [p1, setP1] = useState(''); const [p2, setP2] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [found, setFound] = useState<BackupInfo[] | null>(null);
  const [pick, setPick] = useState<BackupInfo | 'file' | null>(null);
  const [phrase, setPhrase] = useState('');
  const primary = accounts.find((a) => a.primary) ?? accounts[0];

  const { withBusy } = useUI();
  useEffect(() => { getStoredBackupKey().then((v) => setHasPass(!!v)); }, []);

  async function savePass() {
    if (p1.length < 10) return toast('Use at least 10 characters.', 'error');
    if (p1 !== p2) return toast('Passwords do not match.', 'error');
    try {
      const bk = await withBusy('Securing your backup password… a few seconds', () => makeBackupKey(p1));
      await storeBackupKey(bk); setHasPass(true); setPassSheet(false); setP1(''); setP2(''); toast('Backup password saved.');
    } catch (e: any) { toast(e.message || 'Could not save the password.', 'error'); }
  }
  async function backup() {
    setBusy('backup');
    try { const r = await performBackup(); toast(`Backed up to ${r.email}.`); } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(null); }
  }
  async function scan() {
    setBusy('scan');
    try { const f = await findBackups(accounts); setFound(f); if (!f.length) toast('No backup found in your connected accounts.', 'info'); }
    finally { setBusy(null); }
  }
  async function apply(data: BackupData, bk: BackupKey, info?: BackupInfo) {
    Alert.alert('Replace data on this phone?', `Restoring replaces your current reminders, money records and passwords with the backup (${data.tasks.length} reminders, ${data.money.length} money entries, ${data.vault.length} passwords, saved ${dateStr(data.createdAt)}).`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Restore', style: 'destructive', onPress: async () => {
        await storeBackupKey(bk); setHasPass(true);
        await applyBackup(data);
        if (info) setLastBackup(info.file.modifiedTime, info.account.email);
        setPick(null); setPhrase(''); toast('Restore complete.');
      } },
    ]);
  }
  async function doRestore() {
    if (!pick || !phrase) return;
    setBusy('restore');
    try {
      const r = await withBusy('Decrypting your backup… a few seconds', () => (pick === 'file' ? importBackupFile(phrase) : restoreFromDrive(pick, phrase)));
      if (r) await apply(r.data, r.bk, pick === 'file' ? undefined : pick);
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(null); }
  }

  return (
    <Overlay title="Backup & restore" onClose={onClose}>
      <Card tint={accents.storage}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Ionicons name={settings.lastBackupAt ? 'checkmark-circle' : 'alert-circle'} size={30} color={settings.lastBackupAt ? colors.success : colors.warn} />
          <View style={{ flex: 1 }}>
            <T v="h2">{settings.lastBackupAt ? 'Backed up' : 'Not backed up yet'}</T>
            <T v="small">{settings.lastBackupAt ? `${dateStr(settings.lastBackupAt)}, ${timeStr(new Date(settings.lastBackupAt))} · ${settings.lastBackupEmail}` : 'Back up so you can restore after reinstalling.'}</T>
          </View>
        </View>
        <T v="small" style={{ marginTop: 12, lineHeight: 19 }}>Tasks, money records and passwords are encrypted on your phone with your backup password, then stored in a hidden app folder of {primary?.email}. Google and PattuVault cannot read it.</T>
        <View style={{ gap: 10, marginTop: 16 }}>
          {!hasPass ? <Button title="Set backup password" icon="key" accent={accents.storage} onPress={() => setPassSheet(true)} /> : <Button title="Back up now" icon="cloud-upload" accent={accents.storage} onPress={backup} loading={busy === 'backup'} />}
        </View>
      </Card>

      <SectionTitle>Settings</SectionTitle>
      <Card pad={8}>
        <Row icon="sync" color={accents.storage} title="Automatic backup" sub="After changes and when you leave the app" right={<Toggle value={settings.autoBackup} onChange={(v) => setSettings({ autoBackup: v })} />} />
        <Row icon="lock-closed-outline" color={accents.storage} title="Backup password" sub={hasPass ? 'Saved securely on this phone' : 'Not set'} onPress={() => setPassSheet(true)} last />
      </Card>
      <T v="small" c={colors.danger} style={{ marginTop: 10, marginHorizontal: 6, lineHeight: 18, fontSize: 12.5 }}>Write your backup password down somewhere safe. If you forget it, the backup can never be opened.</T>

      <SectionTitle>Restore</SectionTitle>
      <Card pad={8}>
        <Row icon="cloud-download-outline" color={accents.money} title="Restore from Google Drive" sub="Find the latest backup in your accounts" onPress={scan} right={busy === 'scan' ? undefined : undefined} />
        {found?.map((f) => <Row key={f.account.id} icon="document-lock-outline" color={accountColor(accounts, f.account.id)} title={f.account.email} sub={`${dateStr(f.file.modifiedTime)} · ${bytes(f.file.size)}`} onPress={() => { setPhrase(''); setPick(f); }} />)}
        <Row icon="folder-open-outline" color={accents.money} title="Restore from a backup file" sub="Choose a .pvbk file" onPress={() => { setPhrase(''); setPick('file'); }} last />
      </Card>
      <SectionTitle>Offline copy</SectionTitle>
      <Card pad={8}>
        <Row icon="share-outline" color={ACCENT} title="Export encrypted file" sub="Save a copy anywhere you like" last onPress={async () => { const bk = await getStoredBackupKey(); if (!bk) return setPassSheet(true); try { await exportBackupFile(snapshot(), bk); } catch (e: any) { toast(e.message, 'error'); } }} />
      </Card>

      <Sheet visible={passSheet} onClose={() => setPassSheet(false)} title="Backup password" footer={<Button title="Save password" onPress={savePass} />}>
        <T v="small" style={{ marginBottom: 16, lineHeight: 19 }}>Choose a long password you will remember. It is needed to restore on a new phone.</T>
        <Field label="Password (10+ characters)" value={p1} onChangeText={setP1} secure autoCapitalize="none" />
        <Field label="Repeat password" value={p2} onChangeText={setP2} secure autoCapitalize="none" />
      </Sheet>
      <Sheet visible={!!pick} onClose={() => setPick(null)} title="Enter backup password" footer={<Button title="Restore" icon="refresh" loading={busy === 'restore'} disabled={!phrase} onPress={doRestore} />}>
        <Field label="Backup password" value={phrase} onChangeText={setPhrase} secure autoCapitalize="none" placeholder="The password you set when backing up" />
      </Sheet>
    </Overlay>
  );
}

// ================= Google accounts =================
export function AccountsScreen({ onClose }: { onClose: () => void }) {
  const { accounts, upsertAccount, removeAccount } = useApp();
  const { quotas, refresh } = useDrive();
  const toast = useUI((s) => s.showToast);
  async function add() {
    try {
      const id = await signInWithGoogle();
      if (!id) return;
      const existed = useApp.getState().accounts.some((a) => a.id === id.id);
      upsertAccount({ id: id.id, email: id.email, name: id.name, picture: id.picture, primary: false });
      toast(existed ? `${id.email} is already connected. In Google's picker choose "Use another account".` : `${id.email} connected.`, existed ? 'info' : 'ok'); refresh(useApp.getState().accounts);
    } catch (e: any) { toast(e.message, 'error'); }
  }
  return (
    <Overlay title="Google accounts" onClose={onClose}>
      <T v="small" style={{ marginBottom: 16, lineHeight: 19 }}>Every connected Drive is combined into one storage. The account you signed in with is Primary and is used first; when it is full, new uploads go to the next account.</T>
      <View style={{ gap: 12 }}>
        {accounts.map((a) => {
          const q = quotas[a.id];
          return (
            <Card key={a.id} pad={16} r={24}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Avatar name={a.name ?? a.email} uri={a.picture} size={46} accent={accountColor(accounts, a.id)} />
                <View style={{ flex: 1 }}>
                  <T v="h3" numberOfLines={1}>{a.email}</T>
                  <T v="small" c={a.needsReauth ? colors.danger : colors.ink2}>{a.needsReauth ? 'Needs reconnect' : q && q !== 'error' ? `${bytes(q.usage)}${q.limit ? ' of ' + bytes(q.limit) : ''} used` : a.primary ? 'Primary' : 'Connected'}</T>
                </View>
                {a.primary ? <View style={{ paddingHorizontal: 10, height: 26, borderRadius: 13, backgroundColor: 'rgba(109,94,246,0.12)', justifyContent: 'center' }}><T v="small" c={ACCENT} style={{ fontWeight: '700', fontSize: 11.5 }}>PRIMARY</T></View> : (
                  <Button title="Remove" variant="danger" small onPress={() => Alert.alert('Remove account?', `${a.email} will no longer appear in your storage. Its files stay in Google Drive.`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => removeAccount(a.id) }])} />
                )}
              </View>
            </Card>
          );
        })}
      </View>
      <View style={{ marginTop: 20 }}><Button title="Add Google account" icon="add-circle-outline" accent={accents.storage} onPress={add} /></View>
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

  async function saveKey() {
    const k = key.trim();
    if (k.length < 20) return toast('That key looks too short.', 'error');
    await secure.set(KEYS.ai(p.id), k); setSaved({ ...saved, [p.id]: true }); setKey(''); toast(`${p.name} key saved.`);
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
      <Chips accent={ACCENT} value={settings.aiProvider} onChange={(k: AiProvider) => { setSettings({ aiProvider: k }); setKey(''); }} options={PROVIDERS.map((x) => ({ key: x.id, label: saved[x.id] ? `${x.name} ✓` : x.name }))} />
      <Card style={{ marginTop: 18 }}>
        <T v="h2">{p.name} API key</T>
        <T v="small" style={{ marginTop: 4, marginBottom: 14 }}>{saved[p.id] ? 'A key is saved on this phone. Paste a new one to replace it.' : `Get a key at ${p.keyUrl}`}</T>
        <Field value={key} onChangeText={setKey} placeholder={p.keyHint} secure autoCapitalize="none" />
        <Field label="Model" value={settings.aiModels[p.id]} onChangeText={(v) => setSettings({ aiModels: { ...settings.aiModels, [p.id]: v.trim() } })} autoCapitalize="none" />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Button title="Save key" onPress={saveKey} disabled={!key} small /></View>
          <View style={{ flex: 1 }}><Button title="Test" variant="soft" onPress={test} loading={testing} small /></View>
        </View>
      </Card>
      <Card pad={8} style={{ marginTop: 14 }}>
        <Row icon="bar-chart-outline" color={ACCENT} title="Share reminders & money summary" sub="Lets Laddu answer about your day and dues. Passwords and files are never shared." right={<Toggle value={settings.aiShareContext} onChange={(v) => setSettings({ aiShareContext: v })} />} last />
      </Card>
      <T v="small" style={{ marginTop: 14, marginHorizontal: 6, lineHeight: 18, fontSize: 12.5 }}>Your key is stored in the phone's secure store and sent only to {p.name}. Because the key lives on this device, keep this app for personal use only.</T>
    </Overlay>
  );
}
