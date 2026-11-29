import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import React, { useMemo, useRef, useState } from 'react';
import { Alert, Linking, Pressable, View } from 'react-native';
import { generatePassword, passwordStrength } from '../lib/crypto';
import { parseCsv } from '../lib/format';
import { withoutLock } from '../services/security';
import { flushNow, useApp } from '../state/store';
import { useUI } from '../state/ui';
import { accents, colors } from '../theme';
import { VaultCategory, VaultEntry } from '../types';
import { Page } from '../ui/Chrome';
import { useReauth } from '../ui/Reauth';
import { Sheet } from '../ui/Sheet';
import { Bar, Button, Card, Chips, EmptyState, Field, IconBadge, Row, T } from '../ui/kit';

const A = accents.vault;
const CATS: { key: VaultCategory; label: string }[] = [{ key: 'social', label: 'Social' }, { key: 'banking', label: 'Banking' }, { key: 'work', label: 'Work' }, { key: 'shopping', label: 'Shopping' }, { key: 'other', label: 'Other' }];
const PALETTE = ['#F43F75', '#6D5EF6', '#0A84FF', '#12B76A', '#FF8A00', '#00B8D9'];
const hue = (s: string) => PALETTE[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];
const STRENGTH = [colors.danger, '#FF8A00', '#F5B700', '#12B76A', '#0A9D5B'];

function copy(text: string, label: string, toast: (m: string) => void) {
  Clipboard.setStringAsync(text).then(() => {
    toast(`${label} copied. Clears in 30s.`);
    setTimeout(async () => { try { if ((await Clipboard.getStringAsync()) === text) await Clipboard.setStringAsync(''); } catch { /* ignore */ } }, 30_000);
  });
}

export function Vault() {
  const { vault, importVault } = useApp();
  const toast = useUI((s) => s.showToast);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<'all' | 'fav' | VaultCategory>('all');
  const [editing, setEditing] = useState<VaultEntry | 'new' | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [ask, reauthNode] = useReauth();
  const [refreshing, setRefreshing] = useState(false);

  async function onRefresh() {
    setRefreshing(true);
    try {
      await flushNow().catch(() => {});
      toast('Vault refreshed.', 'ok');
    } finally {
      setRefreshing(false);
    }
  }

  const list = useMemo(() => vault.filter((v) => (cat === 'all' || (cat === 'fav' ? v.favorite : v.category === cat)) &&
    (!q.trim() || `${v.title} ${v.username} ${v.url ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title)), [vault, q, cat]);
  const detail = vault.find((v) => v.id === detailId) ?? null;

  async function importCsv() {
    const r = await withoutLock(() => DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, type: ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'text/plain'] }));
    if (r.canceled) return;
    try {
      const rows = parseCsv(await FileSystem.readAsStringAsync(r.assets[0].uri));
      const head = rows[0]?.map((h) => h.trim().toLowerCase()) ?? [];
      const col = (...n: string[]) => head.findIndex((h) => n.includes(h));
      const iName = col('name', 'title'), iUrl = col('url', 'origin', 'website'), iUser = col('username', 'login', 'email'), iPass = col('password'), iNote = col('note', 'notes');
      if (iPass < 0 || iUser < 0) return toast('This does not look like a Google/Chrome passwords CSV.', 'error');
      const items = rows.slice(1).filter((x) => x[iPass]).map((x) => ({
        title: (x[iName] || x[iUrl] || 'Imported').slice(0, 120), username: x[iUser] ?? '', password: x[iPass], url: x[iUrl] || undefined, notes: iNote >= 0 ? x[iNote] || undefined : undefined, category: 'other' as VaultCategory,
      }));
      Alert.alert(`Import ${items.length} passwords?`, 'Duplicates are skipped.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Import', onPress: () => {
        const n = importVault(items);
        FileSystem.deleteAsync(r.assets[0].uri, { idempotent: true }).catch(() => {});
        Alert.alert('Imported', `${n} passwords added.\n\nIMPORTANT: the CSV you exported holds your passwords in plain text. Delete it from your Downloads folder and trash now.`);
      } }]);
    } catch { toast('Could not read that file.', 'error'); }
  }

  return (
    <Page title="Vault" subtitle={`${vault.length} saved ${vault.length === 1 ? 'login' : 'logins'} · encrypted on this phone`} accent={A} onRefresh={() => void onRefresh()} refreshing={refreshing}>
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
        <View style={{ flex: 1.4 }}><Button title="Add login" icon="add" accent={A} onPress={() => setEditing('new')} /></View>
        <View style={{ flex: 1 }}><Button title="Import" icon="download-outline" variant="soft" accent={A} onPress={importCsv} /></View>
      </View>
      {vault.length > 0 && (
        <View style={{ marginTop: 18, gap: 12 }}>
          <Field value={q} onChangeText={setQ} placeholder="Search logins" accent={A} autoCapitalize="none" style={{ marginBottom: 0 }} right={<Ionicons name="search" size={20} color={colors.muted} />} />
          <Chips accent={A} value={cat} onChange={setCat} options={[{ key: 'all', label: 'All' }, { key: 'fav', label: 'Favorites', icon: 'star' }, ...CATS]} />
        </View>
      )}
      <View style={{ marginTop: 20 }}>
        {list.length === 0 ? (
          <Card><EmptyState icon="key-outline" accent={A} title={vault.length ? 'No matches' : 'Your vault is empty'} text={vault.length ? 'Try another search or category.' : 'Save logins here, or import them from Google Password Manager (Chrome → Passwords → Export CSV).'} action={vault.length ? undefined : { label: 'Add first login', onPress: () => setEditing('new') }} /></Card>
        ) : (
          <Card pad={6}>
            {list.map((v, i) => (
              <Pressable key={v.id} onPress={() => setDetailId(v.id)} android_ripple={{ color: colors.fill }} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 12, borderBottomWidth: i === list.length - 1 ? 0 : 0.6, borderColor: colors.line }}>
                <View style={{ width: 46, height: 46, borderRadius: 16, backgroundColor: hue(v.title), alignItems: 'center', justifyContent: 'center' }}><T v="h2" c="#fff">{v.title.trim()[0]?.toUpperCase() ?? '?'}</T></View>
                <View style={{ flex: 1 }}><T v="h3" numberOfLines={1}>{v.title}</T><T v="small" numberOfLines={1}>{v.username || 'No username'}</T></View>
                {v.favorite ? <Ionicons name="star" size={16} color="#F5B700" /> : null}
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            ))}
          </Card>
        )}
      </View>
      <VaultSheet entry={editing} onClose={() => setEditing(null)} />
      <Sheet visible={!!detail} onClose={() => setDetailId(null)} title={detail?.title}>
        {detail && <Detail v={detail} ask={ask} onEdit={() => { setEditing(detail); setDetailId(null); }} onClose={() => setDetailId(null)} />}
      </Sheet>
      {reauthNode}
    </Page>
  );
}

function Detail({ v, ask, onEdit, onClose }: { v: VaultEntry; ask: () => Promise<boolean>; onEdit: () => void; onClose: () => void }) {
  const { updateVault, deleteVault } = useApp();
  const toast = useUI((s) => s.showToast);
  const [shown, setShown] = useState(false);
  const st = passwordStrength(v.password);
  return (
    <View>
      {v.url ? <Row icon="globe-outline" color={A} title={v.url} sub="Open website" onPress={() => Linking.openURL(/^https?:/.test(v.url!) ? v.url! : `https://${v.url}`).catch(() => toast('Could not open link.', 'error'))} /> : null}
      <Row icon="person-outline" color={A} title={v.username || '—'} sub="Username" right={<Pressable hitSlop={10} onPress={() => copy(v.username, 'Username', toast)}><Ionicons name="copy-outline" size={20} color={A} /></Pressable>} />
      <Row icon="lock-closed-outline" color={A} title={shown ? v.password : '••••••••••••'} sub={`Password · ${st.label}`}
        right={<View style={{ flexDirection: 'row', gap: 18 }}>
          <Pressable hitSlop={10} onPress={async () => { if (shown) setShown(false); else if (await ask()) setShown(true); }}><Ionicons name={shown ? 'eye-off-outline' : 'eye-outline'} size={21} color={A} /></Pressable>
          <Pressable hitSlop={10} onPress={async () => { if (await ask()) copy(v.password, 'Password', toast); }}><Ionicons name="copy-outline" size={20} color={A} /></Pressable>
        </View>} />
      {v.notes ? <Row icon="document-text-outline" color={A} title={v.notes} sub="Notes" /> : null}
      <View style={{ gap: 10, marginTop: 16 }}>
        <Button title={v.favorite ? 'Remove from favorites' : 'Add to favorites'} icon={v.favorite ? 'star' : 'star-outline'} variant="soft" accent={A} onPress={() => updateVault(v.id, { favorite: !v.favorite })} />
        <Button title="Edit" icon="create-outline" variant="soft" accent={A} onPress={async () => { if (await ask()) onEdit(); }} />
        <Button title="Delete" icon="trash-outline" variant="danger" onPress={() => Alert.alert('Delete login?', `Remove ${v.title} from your vault? This cannot be undone.`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { if (await ask()) { deleteVault(v.id); onClose(); } } }])} />
      </View>
    </View>
  );
}

function VaultSheet({ entry, onClose }: { entry: VaultEntry | 'new' | null; onClose: () => void }) {
  const { addVault, updateVault } = useApp();
  const toast = useUI((s) => s.showToast);
  const e = entry && entry !== 'new' ? entry : null;
  const [title, setTitle] = useState(''); const [url, setUrl] = useState(''); const [user, setUser] = useState('');
  const [pw, setPw] = useState(''); const [notes, setNotes] = useState(''); const [cat, setCat] = useState<VaultCategory>('other');
  const [len, setLen] = useState(18);
  const last = useRef('');
  const key = entry === null ? 'x' : e ? e.id : 'new';
  if (entry !== null && last.current !== key) {
    last.current = key;
    setTitle(e?.title ?? ''); setUrl(e?.url ?? ''); setUser(e?.username ?? ''); setPw(e?.password ?? ''); setNotes(e?.notes ?? ''); setCat(e?.category ?? 'other');
  }
  if (entry === null && last.current !== 'x') last.current = 'x';
  const st = passwordStrength(pw);
  function save() {
    if (!title.trim()) return toast('Enter a name for this login.', 'error');
    if (!pw) return toast('Enter a password.', 'error');
    const d = { title: title.trim(), url: url.trim() || undefined, username: user.trim(), password: pw, notes: notes.trim() || undefined, category: cat };
    if (e) updateVault(e.id, d); else addVault(d);
    onClose();
  }
  return (
    <Sheet visible={entry !== null} onClose={onClose} title={e ? 'Edit login' : 'New login'} footer={<Button title="Save securely" icon="lock-closed" accent={A} onPress={save} />}>
      <Field label="Site or app" value={title} onChangeText={setTitle} placeholder="Google, Netflix, SBI…" accent={A} autoCapitalize="words" />
      <Field label="Website (optional)" value={url} onChangeText={setUrl} placeholder="accounts.google.com" accent={A} autoCapitalize="none" keyboardType="url" />
      <Field label="Username or email" value={user} onChangeText={setUser} placeholder="you@gmail.com" accent={A} autoCapitalize="none" keyboardType="email-address" />
      <Field label="Password" value={pw} onChangeText={setPw} secure accent={A} autoCapitalize="none" placeholder="Password" />
      {pw ? <View style={{ marginTop: -6, marginBottom: 14 }}><Bar value={(st.score + 1) / 5} color={STRENGTH[st.score]} height={6} /><T v="small" c={STRENGTH[st.score]} style={{ marginTop: 5, fontWeight: '700', fontSize: 12.5 }}>{st.label}</T></View> : null}
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 18, alignItems: 'center' }}>
        <View style={{ flex: 1 }}><Button title="Generate strong password" icon="sparkles" variant="soft" accent={A} small onPress={() => setPw(generatePassword({ length: len, upper: true, digits: true, symbols: true }))} /></View>
        <Chips accent={A} value={String(len) as any} onChange={(k: string) => setLen(Number(k))} options={[{ key: '14', label: '14' }, { key: '18', label: '18' }, { key: '24', label: '24' }]} />
      </View>
      <T v="cap" style={{ marginBottom: 8, marginLeft: 4 }}>CATEGORY</T>
      <View style={{ marginBottom: 16 }}><Chips accent={A} value={cat} onChange={setCat} options={CATS} /></View>
      <Field label="Notes" value={notes} onChangeText={setNotes} placeholder="Optional" multiline accent={A} />
    </Sheet>
  );
}
