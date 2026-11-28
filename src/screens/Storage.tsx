import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { VideoView, useVideoPlayer } from 'expo-video';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, Image, Modal, Pressable, TextInput, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { accents, colors, shadow } from '../theme';
import { Page } from '../ui/Chrome';
import { Button, Card, Field, IconButton, Ring, T } from '../ui/kit';

const A = accents.storage;
const STORAGE_KEY = 'pattuvault.unified-storage.v2';
const LOCAL_DIR = `${FileSystem.documentDirectory ?? ''}pattuvault-storage/`;
type Category = 'all' | 'gallery' | 'videos' | 'files' | 'music';
type FileCategory = Exclude<Category, 'all'>;
type Entry = { id: string; name: string; kind: 'folder' | 'file'; category: FileCategory; mimeType: string; size: number; parentId: string | null; createdAt: number; uri?: string };
const CATEGORIES: { key: FileCategory; title: string; subtitle: string; icon: keyof typeof Ionicons.glyphMap; tint: string }[] = [
  { key: 'gallery', title: 'Photos', subtitle: 'Photos & images', icon: 'images-outline', tint: '#16A36A' },
  { key: 'videos', title: 'Videos', subtitle: 'Movies & clips', icon: 'videocam-outline', tint: '#E45B78' },
  { key: 'files', title: 'Files', subtitle: 'PDF, docs & more', icon: 'document-text-outline', tint: '#477CE5' },
  { key: 'music', title: 'Music', subtitle: 'Audio & songs', icon: 'musical-notes-outline', tint: '#A06AE8' },
];
const formatSize = (n: number) => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const dateLabel = (timestamp: number) => {
  const date = new Date(timestamp);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return 'Today';
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
};
const categoryFor = (mime: string): FileCategory => mime.startsWith('image/') ? 'gallery' : mime.startsWith('video/') ? 'videos' : mime.startsWith('audio/') ? 'music' : 'files';
const safeName = (name: string) => name.replace(/[^\w.\- ]/g, '_').slice(0, 100) || 'file';

const StorageRow = memo(function StorageRow({ item, last, onOpen, onActions }: { item: Entry; last: boolean; onOpen: (item: Entry) => void; onActions: (item: Entry) => void }) {
  const icon = item.kind === 'folder' ? 'folder' : item.category === 'gallery' ? 'image-outline' : item.category === 'videos' ? 'videocam-outline' : item.category === 'music' ? 'musical-notes-outline' : 'document-text-outline';
  const imageFile = item.kind === 'file' && item.category === 'gallery' && item.mimeType.startsWith('image/') && !!item.uri;
  return <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 9, paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.line }}>
    <Pressable onPress={() => onOpen(item)} onLongPress={() => onActions(item)} delayLongPress={450} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 11 }}>
      <View style={{ width: 54, height: 54, borderRadius: 13, backgroundColor: item.kind === 'folder' ? '#EAF1FF' : '#F1F0FA', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
        {imageFile ? <Image source={{ uri: item.uri }} resizeMode="cover" style={{ width: '100%', height: '100%' }} /> : <Ionicons name={icon} size={23} color={item.kind === 'folder' ? '#477CE5' : A} />}
        {item.category === 'videos' && item.kind === 'file' ? <View style={{ position: 'absolute', width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(0,0,0,0.56)', alignItems: 'center', justifyContent: 'center' }}><Ionicons name="play" size={14} color="#fff" /></View> : null}
      </View>
      <View style={{ flex: 1 }}><T v="h3" numberOfLines={1}>{item.name}</T><T v="cap">{item.kind === 'folder' ? 'Folder' : `${formatSize(item.size)} · ${item.category}`}</T></View>
    </Pressable>
  </View>;
});

const StorageTile = memo(function StorageTile({ item, width, onOpen, onActions }: { item: Entry; width: number; onOpen: (item: Entry) => void; onActions: (item: Entry) => void }) {
  const image = item.kind === 'file' && item.category === 'gallery' && !!item.uri && item.mimeType.startsWith('image/');
  const glyph = item.kind === 'folder' ? 'folder' : item.category === 'videos' ? 'videocam' : item.category === 'music' ? 'musical-notes' : item.category === 'gallery' ? 'image' : 'document-text';
  return <View style={{ width, marginBottom: 10, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: '#fff', overflow: 'hidden' }}>
    <Pressable onPress={() => onOpen(item)} onLongPress={() => onActions(item)} delayLongPress={450} style={{ alignItems: 'center' }}>
      {image ? <Image source={{ uri: item.uri }} resizeMode="cover" style={{ width: '100%', aspectRatio: 1, backgroundColor: '#F4F5F8' }} /> : <View style={{ width: '100%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: item.kind === 'folder' ? '#EEF3FF' : '#F5F4FA' }}><Ionicons name={glyph as keyof typeof Ionicons.glyphMap} size={28} color={item.kind === 'folder' ? '#477CE5' : A} /></View>}
      <View style={{ width: '100%', paddingHorizontal: 6, paddingVertical: 7 }}><T v="cap" numberOfLines={1}>{item.name}</T><T v="cap" c={colors.muted}>{item.kind === 'folder' ? 'Folder' : formatSize(item.size)}</T></View>
    </Pressable>
  </View>;
});

function VideoPreview({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (instance) => { instance.play(); });
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const sub = player.addListener('statusChange', (event) => setFailed(event.status === 'error'));
    return () => sub.remove();
  }, [player]);
  return failed
    ? <T v="body" c="#fff" style={{ textAlign: 'center' }}>This video could not be played on this device.</T>
    : <VideoView style={{ width: '100%', flex: 1 }} player={player} contentFit="contain" nativeControls allowsFullscreen />;
}

export function Storage() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [category, setCategory] = useState<Category>('all');
  const [folderPath, setFolderPath] = useState<{ id: string; name: string }[]>([]);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'folder' | 'file'>('all');
  const [sort, setSort] = useState<'name' | 'newest' | 'size'>('name');
  const [modal, setModal] = useState<{ mode: 'create' | 'rename'; id?: string } | null>(null);
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<Entry | null>(null);
  const [galleryMode, setGalleryMode] = useState<'photos' | 'albums'>('photos');
  const [limit, setLimit] = useState(50);
  const [gridColumns, setGridColumns] = useState(5);
  const [gridWidth, setGridWidth] = useState(0);
  const pinchDistance = useRef<number | null>(null);
  const { width: windowWidth } = useWindowDimensions();
  const distanceBetweenTouches = (event: GestureResponderEvent) => {
    const touches = event.nativeEvent.touches;
    if (touches.length < 2) return null;
    const dx = touches[0].pageX - touches[1].pageX;
    const dy = touches[0].pageY - touches[1].pageY;
    return Math.sqrt(dx * dx + dy * dy);
  };
  const handleGridTouchStart = (event: GestureResponderEvent) => {
    pinchDistance.current = distanceBetweenTouches(event);
  };
  const handleGridTouchMove = (event: GestureResponderEvent) => {
    const distance = distanceBetweenTouches(event);
    if (distance === null) { pinchDistance.current = null; return; }
    if (pinchDistance.current === null) { pinchDistance.current = distance; return; }
    const delta = distance - pinchDistance.current;
    if (Math.abs(delta) < 36) return;
    setGridColumns(current => Math.max(1, Math.min(10, current + (delta < 0 ? 1 : -1))));
    pinchDistance.current = distance;
  };
  const handleGridTouchEnd = () => { pinchDistance.current = null; };
  const currentFolder = folderPath[folderPath.length - 1]?.id ?? null;

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (preview) { setPreview(null); return true; }
      if (folderPath.length) { setFolderPath((old) => old.slice(0, -1)); return true; }
      return false;
    });
    return () => sub.remove();
  }, [folderPath.length, preview]);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(STORAGE_KEY).then(raw => {
      if (!active || !raw) return;
      try { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) setEntries(parsed); } catch { /* ignore corrupt local index */ }
    }).catch(() => {}).finally(() => { if (active) setHydrated(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim().toLowerCase()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!hydrated) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(entries)).catch(() => Alert.alert('Storage index', 'Could not save the local file index.'));
  }, [entries, hydrated]);

  useEffect(() => { setLimit(50); }, [category, currentFolder, debouncedQuery, typeFilter, sort]);

  const counts = useMemo(() => ({
    gallery: entries.filter(e => e.kind === 'file' && e.category === 'gallery').length,
    videos: entries.filter(e => e.kind === 'file' && e.category === 'videos').length,
    files: entries.filter(e => e.kind === 'file' && e.category === 'files').length,
    music: entries.filter(e => e.kind === 'file' && e.category === 'music').length,
  }), [entries]);

  const visible = useMemo(() => {
    const list = entries.filter(e =>
      e.parentId === currentFolder &&
      (category === 'all' || e.category === category) &&
      (category !== 'gallery' || galleryMode !== 'albums' || e.kind === 'folder') &&
      (typeFilter === 'all' || e.kind === typeFilter) &&
      (!debouncedQuery || e.name.toLowerCase().includes(debouncedQuery)));
    list.sort((a, b) => sort === 'newest' ? b.createdAt - a.createdAt : sort === 'size' ? b.size - a.size : Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    return list;
  }, [entries, currentFolder, category, galleryMode, debouncedQuery, typeFilter, sort]);

  const photoGroups = useMemo(() => {
    if (category !== 'gallery' || galleryMode !== 'photos') return [];
    const photos = visible.slice(0, limit).filter((entry) => entry.kind === 'file');
    const groups = new Map<string, { label: string; entries: Entry[] }>();
    for (const photo of photos) {
      const label = dateLabel(photo.createdAt);
      const group = groups.get(label);
      if (group) group.entries.push(photo);
      else groups.set(label, { label, entries: [photo] });
    }
    return [...groups.values()].sort((a, b) => b.entries[0].createdAt - a.entries[0].createdAt);
  }, [category, galleryMode, visible, limit]);

  const createOrRename = useCallback(() => {
    const clean = name.trim();
    if (!clean) return;
    if (modal?.mode === 'create') {
      setEntries(old => [...old, { id: `${Date.now()}-${Math.random()}`, name: clean, kind: 'folder', category: category === 'all' ? 'files' : category, mimeType: 'inode/directory', size: 0, parentId: currentFolder, createdAt: Date.now() }]);
    } else if (modal?.id) setEntries(old => old.map(e => e.id === modal.id ? { ...e, name: clean } : e));
    setModal(null); setName('');
  }, [name, modal, currentFolder]);

  async function persistPickedFile(asset: DocumentPicker.DocumentPickerAsset, id: string): Promise<string> {
    if (!FileSystem.documentDirectory) return asset.uri;
    try {
      await FileSystem.makeDirectoryAsync(LOCAL_DIR, { intermediates: true });
      const destination = `${LOCAL_DIR}${id.replace(/[^a-zA-Z0-9_-]/g, '_')}-${safeName(asset.name)}`;
      await FileSystem.copyAsync({ from: asset.uri, to: destination });
      return destination;
    } catch { return asset.uri; }
  }

  async function pickFiles() {
    try {
      const pickerType = category === 'gallery' ? 'image/*' : category === 'videos' ? 'video/*' : category === 'music' ? 'audio/*' : category === 'files' ? ['application/*', 'text/*'] : '*/*';
      const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true, type: pickerType });
      if (result.canceled) return;
      const added: Entry[] = await Promise.all(result.assets.map(async f => {
        const id = `${Date.now()}-${Math.random()}-${f.name}`;
        const mimeType = f.mimeType || 'application/octet-stream';
        return { id, name: f.name, kind: 'file' as const, category: categoryFor(mimeType), mimeType, size: f.size || 0, parentId: currentFolder, createdAt: Date.now(), uri: await persistPickedFile(f, id) };
      }));
      const scoped = category === 'all' ? added : added.filter((file) => file.category === category);
      if (scoped.length) setEntries(old => [...old, ...scoped]);
      if (scoped.length !== added.length) Alert.alert('Some files were skipped', 'Only files matching the selected section were added.');
      else if (scoped.length) Alert.alert('Added to this device', `${scoped.length} file(s) copied into PattuVault local storage.`);
    } catch (error) { Alert.alert('File selection failed', error instanceof Error ? error.message : 'Please try again.'); }
  }

  const mediaEntries = useMemo(() => visible.filter((entry) =>
    entry.kind === 'file' && (entry.category === 'gallery' || entry.category === 'videos') && !!entry.uri), [visible]);
  const openItem = useCallback(async (item: Entry) => {
    if (item.kind === 'folder') { setFolderPath(old => [...old, { id: item.id, name: item.name }]); setQuery(''); return; }
    if (!item.uri) { Alert.alert(item.name, 'The local file is unavailable. Select it again to import it.'); return; }
    if (item.category === 'gallery' || item.category === 'videos') { setPreview(item); return; }
    try {
      const available = await Sharing.isAvailableAsync();
      if (available) await Sharing.shareAsync(item.uri, { mimeType: item.mimeType, dialogTitle: `Open ${item.name}` });
      else Alert.alert(item.name, `${item.mimeType}\n${formatSize(item.size)}\nNo compatible file viewer is available on this device.`);
    } catch (error) { Alert.alert('Cannot open file', error instanceof Error ? error.message : 'No compatible viewer found.'); }
  }, []);

  const deleteEntry = useCallback((item: Entry) => {
    Alert.alert('Delete item?', `Delete "${item.name}" from this device?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => {
        const ids = new Set<string>([item.id]);
        let changed = true;
        while (changed) { changed = false; entries.forEach(e => { if (e.parentId && ids.has(e.parentId) && !ids.has(e.id)) { ids.add(e.id); changed = true; } }); }
        const removed = entries.filter(e => ids.has(e.id));
        removed.forEach(e => { if (e.uri?.startsWith(LOCAL_DIR)) FileSystem.deleteAsync(e.uri, { idempotent: true }).catch(() => {}); });
        setEntries(old => old.filter(e => !ids.has(e.id)));
        if (ids.has(currentFolder ?? '')) setFolderPath([]);
      } },
    ]);
  }, [entries, currentFolder]);

  const itemActions = useCallback((item: Entry) => Alert.alert(item.name, 'Choose an action', [
    { text: 'Open', onPress: () => { void openItem(item); } },
    { text: 'Rename', onPress: () => { setName(item.name); setModal({ mode: 'rename', id: item.id }); } },
    { text: 'Delete', style: 'destructive', onPress: () => deleteEntry(item) },
    { text: 'Cancel', style: 'cancel' },
  ]), [openItem, deleteEntry]);
  const previewIndex = preview ? mediaEntries.findIndex((entry) => entry.id === preview.id) : -1;
  const showPreviewAt = (index: number) => {
    if (index >= 0 && index < mediaEntries.length) setPreview(mediaEntries[index]);
  };
  const tileWidth = (gridWidth || (windowWidth - 40 - 14)) / gridColumns;
  const gridItems = (items: Entry[]) => items.map((item) => (
    <StorageTile key={item.id} item={item} width={tileWidth} onOpen={openItem} onActions={itemActions} />
  ));

  return (
    <Page title="My storage" subtitle="Your photos and files, organized in folders" accent={A}>
      <Card pad={14} r={22} style={{ marginTop: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 46, height: 46, borderRadius: 15, backgroundColor: '#E9F1FF', alignItems: 'center', justifyContent: 'center' }}><Ionicons name="cloud-outline" size={25} color={A} /></View>
          <View style={{ flex: 1 }}><T v="h3">Private storage</T><T v="small">Files you choose are kept on this device</T></View>
          <View style={{ backgroundColor: '#EAF8F0', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 10 }}><T v="cap" c={colors.success}>LOCAL</T></View>
        </View>
      </Card>

      <View style={{ marginTop: 20, flexDirection: 'row', flexWrap: 'wrap', gap: 11 }}>
        {CATEGORIES.map(c => {
          const active = category === c.key;
          return <Pressable key={c.key} onPress={() => { setCategory(active ? 'all' : c.key); setFolderPath([]); setGalleryMode('photos'); setQuery(''); }} style={{ width: '48%', flexGrow: 1, minWidth: '45%' }}>
            <View style={[{ minHeight: 118, borderRadius: 22, padding: 15, backgroundColor: '#fff', borderWidth: 1.5, borderColor: active ? c.tint : colors.line }, shadow(0.06, 14, 5)]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <View style={{ width: 43, height: 43, borderRadius: 14, backgroundColor: `${c.tint}18`, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={c.icon} size={23} color={c.tint} /></View>
                <T v="h2" c={colors.ink}>{counts[c.key]}</T>
              </View>
              <T v="h3" style={{ marginTop: 12 }}>{c.title}</T><T v="cap" style={{ marginTop: 2 }}>{c.subtitle}</T>
            </View>
          </Pressable>;
        })}
      </View>

      {category === 'gallery' && <View style={{ flexDirection: 'row', alignSelf: 'flex-start', marginTop: 14, padding: 4, borderRadius: 18, backgroundColor: '#EEF0F5' }}>
        {(['photos', 'albums'] as const).map((mode) => (
          <Pressable key={mode} onPress={() => setGalleryMode(mode)} style={{ paddingHorizontal: 16, paddingVertical: 8, borderRadius: 15, backgroundColor: galleryMode === mode ? '#fff' : 'transparent' }}>
            <T v="cap" c={galleryMode === mode ? A : colors.ink2}>{mode === 'photos' ? 'Photos' : 'Albums'}</T>
          </Pressable>
        ))}
      </View>}

      <View style={{ marginTop: 22, marginBottom: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View><T v="h2">{category === 'all' ? 'My files' : category === 'gallery' && galleryMode === 'albums' ? 'Albums' : CATEGORIES.find(c => c.key === category)?.title}</T><T v="small">{folderPath.length ? folderPath.map(p => p.name).join('  /  ') : category === 'gallery' ? (galleryMode === 'albums' ? 'Your photo folders' : 'Folders and photos on this device') : 'All folders and files'}</T></View>
        {folderPath.length > 0 ? <Button title="Back" small variant="soft" accent={A} icon="arrow-up" onPress={() => setFolderPath(old => old.slice(0, -1))} /> : null}
      </View>

      <Field value={query} onChangeText={setQuery} placeholder="Search files and folders" accent={A} style={{ marginBottom: 10 }} autoCapitalize="none" right={<Ionicons name="search-outline" size={19} color={colors.muted} />} />
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
        {(['all', 'folder', 'file'] as const).map(v => <Pressable key={v} onPress={() => setTypeFilter(v)} style={{ paddingHorizontal: 13, paddingVertical: 8, borderRadius: 18, backgroundColor: typeFilter === v ? A : '#EEF0F5' }}><T v="cap" c={typeFilter === v ? '#fff' : colors.ink2}>{v === 'all' ? 'All types' : v === 'folder' ? 'Folders' : 'Files'}</T></Pressable>)}
        <View style={{ flex: 1 }} />
        <Pressable onPress={() => setSort(old => old === 'name' ? 'newest' : old === 'newest' ? 'size' : 'name')} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, borderRadius: 18, backgroundColor: '#EEF0F5' }}><Ionicons name="swap-vertical" size={15} color={colors.ink2} /><T v="cap">{sort === 'name' ? 'Name' : sort === 'newest' ? 'Newest' : 'Size'}</T></Pressable>
      </View>

      <View style={{ flexDirection: 'row', gap: 9, marginBottom: 13 }}>
        <View style={{ flex: 1 }}><Button title="New folder" icon="folder-outline" variant="soft" accent={A} onPress={() => { setName(''); setModal({ mode: 'create' }); }} /></View>
        <View style={{ flex: 1 }}><Button title="Import files" icon="cloud-upload-outline" accent={A} onPress={pickFiles} /></View>
      </View>

      {(category === 'gallery' || category === 'videos' || category === 'all') && <View style={{ marginBottom: 8 }}><T v="cap" c={colors.muted}>Pinch to resize · {gridColumns} columns</T></View>}
      <Card pad={7} r={22}>
        {!hydrated ? <View style={{ padding: 24, alignItems: 'center' }}><T v="small">Loading your local file index…</T></View> : visible.length === 0 ? <View style={{ alignItems: 'center', paddingVertical: 28, paddingHorizontal: 12 }}><Ionicons name="folder-open-outline" size={36} color={colors.muted} /><T v="h3" style={{ marginTop: 10 }}>{category === 'gallery' && galleryMode === 'albums' ? 'No albums yet' : 'Nothing here yet'}</T><T v="small" style={{ textAlign: 'center', marginTop: 4 }}>{category === 'gallery' && galleryMode === 'albums' ? 'Create a folder in Photos to make an album.' : 'Create a folder or import files from your device.'}</T></View> : category === 'gallery' ? (
          <View onLayout={(event) => setGridWidth(event.nativeEvent.layout.width)} onTouchStart={handleGridTouchStart} onTouchMove={handleGridTouchMove} onTouchEnd={handleGridTouchEnd} onTouchCancel={handleGridTouchEnd} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
            {gridItems(visible.slice(0, limit).filter((item) => item.kind === 'folder'))}
            {galleryMode === 'photos' && photoGroups.map((group) => (
              <React.Fragment key={group.label}>
                <View style={{ width: '100%', paddingHorizontal: 4, paddingTop: 8, paddingBottom: 5 }}><T v="h3">{group.label}</T></View>
                {gridItems(group.entries)}
              </React.Fragment>
            ))}
          </View>
        ) : (category === 'videos' || category === 'all') ? <View onLayout={event => setGridWidth(event.nativeEvent.layout.width)} onTouchStart={handleGridTouchStart} onTouchMove={handleGridTouchMove} onTouchEnd={handleGridTouchEnd} onTouchCancel={handleGridTouchEnd} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>{gridItems(visible.slice(0, limit))}</View> : visible.slice(0, limit).map((item, index, arr) => <StorageRow key={item.id} item={item} last={index === arr.length - 1} onOpen={openItem} onActions={itemActions} />)}
        {visible.length > limit ? <View style={{ padding: 10 }}><Button title={`Load more (${visible.length - limit} remaining)`} variant="soft" accent={A} onPress={() => setLimit(v => v + 50)} /></View> : null}
      </Card>
      <View style={{ marginTop: 12, marginBottom: 8 }}><T v="cap" c={colors.muted}>Photos and files remain on this device. Telegram cloud sync is not connected to this local file manager.</T></View>

      <Modal visible={!!modal} transparent animationType="fade" onRequestClose={() => setModal(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,20,35,0.35)', justifyContent: 'center', padding: 22 }}>
          <View style={{ backgroundColor: '#fff', borderRadius: 24, padding: 20 }}>
            <T v="h2">{modal?.mode === 'create' ? 'Create folder' : 'Rename item'}</T>
            <Field label="Name" value={name} onChangeText={setName} placeholder="Enter name" accent={A} autoFocus />
            <View style={{ flexDirection: 'row', gap: 9 }}><View style={{ flex: 1 }}><Button title="Cancel" variant="soft" accent={A} onPress={() => setModal(null)} /></View><View style={{ flex: 1 }}><Button title={modal?.mode === 'create' ? 'Create' : 'Save'} accent={A} disabled={!name.trim()} onPress={createOrRename} /></View></View>
          </View>
        </View>
      </Modal>

      <Modal visible={!!preview} transparent animationType="fade" onRequestClose={() => setPreview(null)}>
        <View style={{ flex: 1, backgroundColor: '#080B12', padding: 16, justifyContent: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 12 }}>
            <View style={{ flex: 1 }}><T v="h3" c="#fff" numberOfLines={1}>{preview?.name ?? 'Preview'}</T><T v="cap" c="#D4D8E2">{preview ? `${formatSize(preview.size)} · ${previewIndex + 1} of ${mediaEntries.length}` : ''}</T></View>
            {preview?.uri ? <IconButton icon="share-outline" color="#fff" onPress={() => { if (preview.uri) void Sharing.shareAsync(preview.uri, { mimeType: preview.mimeType, dialogTitle: `Share ${preview.name}` }); }} /> : null}
            <IconButton icon="close" color="#fff" onPress={() => setPreview(null)} />
          </View>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            {mediaEntries.length > 1 && <IconButton icon="chevron-back" color="#fff" onPress={() => showPreviewAt(previewIndex - 1)} />}
            <View style={{ flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center' }}>
              {preview?.uri && preview.category === 'videos' ? <VideoPreview key={preview.id} uri={preview.uri} /> : preview?.uri ? <Image source={{ uri: preview.uri }} resizeMode="contain" style={{ width: '100%', height: '100%' }} /> : <T v="small" c="#fff">This file is unavailable.</T>}
            </View>
            {mediaEntries.length > 1 && <IconButton icon="chevron-forward" color="#fff" onPress={() => showPreviewAt(previewIndex + 1)} />}
          </View>
        </View>
      </Modal>
    </Page>
  );
}

/** Compatibility exports retained for existing Home and Settings imports. */
export const accountColor = (_accounts: unknown[], id: string): string => {
  const palette = ['#0A84FF', '#6D5EF6', '#12B76A', '#FF8A00', '#F43F75', '#00B8D9'];
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return palette[Math.abs(hash) % palette.length];
};
export function VolumeCard({ onAdd, onManage, compact }: { onAdd?: () => void; onManage?: () => void; compact?: boolean }) {
  const open = onManage ?? onAdd ?? (() => {});
  const [usedBytes, setUsedBytes] = useState(0);
  const [fileCount, setFileCount] = useState(0);
  const capacity = 100 * 1024 * 1024 * 1024;
  useEffect(() => {
    let live = true;
    const refresh = async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        const rows: Entry[] = raw ? JSON.parse(raw) : [];
        if (live && Array.isArray(rows)) {
          const files = rows.filter(row => row.kind === 'file');
          setUsedBytes(files.reduce((sum, file) => sum + Math.max(0, file.size || 0), 0));
          setFileCount(files.length);
        }
      } catch { /* keep the last valid local index summary */ }
    };
    void refresh();
    return () => { live = false; };
  }, []);
  const fraction = Math.min(1, usedBytes / capacity);
  const usedLabel = usedBytes >= 1024 ** 3 ? `${(usedBytes / 1024 ** 3).toFixed(1)} GB` : usedBytes >= 1024 ** 2 ? `${(usedBytes / 1024 ** 2).toFixed(0)} MB` : formatSize(usedBytes);
  return <Card pad={compact ? 13 : 16} r={22} style={{ marginTop: compact ? 0 : 12 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: 1 }}><T v="h3">Storage volume</T><T v="small">Local files · {fileCount} items</T></View>
      <Button title="Open" small variant="soft" accent={A} onPress={open} />
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 16 }}>
      <Ring size={compact ? 112 : 136} stroke={compact ? 11 : 13} segments={[{ value: fraction, color: A }]}>
        <View style={{ alignItems: 'center', justifyContent: 'center' }}>
          <T v="h2" c={A}>{Math.round(fraction * 100)}%</T>
          <T v="cap">used</T>
        </View>
      </Ring>
      <View style={{ flex: 1, gap: 5 }}>
        <T v="h2">{usedLabel}</T>
        <T v="small">of 100 GB reference capacity</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: A }} /><T v="cap">On this device</T></View>
        <T v="cap" c={colors.muted}>Not Telegram cloud usage</T>
      </View>
    </View>
  </Card>;
}
