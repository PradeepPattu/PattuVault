import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dateStr } from '../lib/format';
import {
  DeviceDocFolder,
  DeviceDocItem,
  nativeFiles,
} from '../services/nativeFiles';
import { CloudFile, CloudFolder, formatBytes, useCloudStorage } from '../state/cloudStorage';
import { useUI } from '../state/ui';
import { accents, colors, withAlpha } from '../theme';
import { Button, Card, Field, T } from '../ui/kit';
import { Sheet } from '../ui/Sheet';

type UnifiedDoc = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  uri: string;
  dateModified: number;
  source: 'saf' | 'mediastore' | 'cloud';
  cloudFile?: CloudFile;
};

type SafTrailStep = { treeUri: string; docId: string; name: string };
type SortMode = 'date' | 'name' | 'size' | 'type';
type FilterMode = 'all' | 'archives' | 'docs' | 'apk' | 'backed_up' | 'device';

const SORT_OPTIONS: { key: SortMode; label: string }[] = [
  { key: 'date', label: 'Newest' },
  { key: 'name', label: 'Name' },
  { key: 'size', label: 'Size' },
  { key: 'type', label: 'Type' },
];

const FILTER_OPTIONS: { key: FilterMode; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'archives', label: 'ZIP & Archives' },
  { key: 'docs', label: 'Docs & PDF' },
  { key: 'apk', label: 'APK' },
  { key: 'backed_up', label: 'Backed Up' },
  { key: 'device', label: 'On Device' },
];

const docIconFor = (mime: string, name: string): { icon: keyof typeof Ionicons.glyphMap; color: string; tag: string } => {
  const m = (mime || '').toLowerCase();
  const n = (name || '').toLowerCase();
  if (m.includes('pdf') || n.endsWith('.pdf')) return { icon: 'document-text', color: '#DC2626', tag: 'PDF' };
  if (m.includes('sheet') || m.includes('excel') || n.endsWith('.xlsx') || n.endsWith('.xls') || n.endsWith('.csv')) {
    return { icon: 'grid', color: '#059669', tag: 'Sheet' };
  }
  if (m.includes('word') || n.endsWith('.doc') || n.endsWith('.docx') || n.endsWith('.rtf')) {
    return { icon: 'document', color: '#2-563EB', tag: 'Doc' };
  }
  if (m.includes('presentation') || m.includes('powerpoint') || n.endsWith('.ppt') || n.endsWith('.pptx')) {
    return { icon: 'easel', color: '#D97706', tag: 'Slides' };
  }
  if (
    m.includes('zip') ||
    m.includes('rar') ||
    m.includes('7z') ||
    m.includes('tar') ||
    m.includes('gzip') ||
    m.includes('compressed') ||
    /\.(zip|rar|7z|tar|gz|tgz|bz2|xz)$/.test(n)
  ) {
    return { icon: 'archive', color: '#7C3AED', tag: 'Archive' };
  }
  if (m.includes('android.package-archive') || n.endsWith('.apk')) {
    return { icon: 'cube', color: '#059669', tag: 'APK' };
  }
  return { icon: 'document-attach', color: accents.storage, tag: 'File' };
};

export function DocumentsBrowser({
  searchQuery = '',
  onGoToQueue,
}: {
  searchQuery?: string;
  onGoToQueue: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const showToast = useUI((s) => s.showToast);

  const cloudFiles = useCloudStorage((s) => s.files);
  const cloudFolders = useCloudStorage((s) => s.folders);
  const createFolder = useCloudStorage((s) => s.createFolder);
  const renameFolder = useCloudStorage((s) => s.renameFolder);
  const deleteFolder = useCloudStorage((s) => s.deleteFolder);
  const downloadFolderAsZip = useCloudStorage((s) => s.downloadFolderAsZip);
  const addPickedFiles = useCloudStorage((s) => s.addPickedFiles);
  const addPickedFolder = useCloudStorage((s) => s.addPickedFolder);
  const addDeviceDocumentsToQueue = useCloudStorage((s) => s.addDeviceDocumentsToQueue);
  const downloadFile = useCloudStorage((s) => s.downloadFile);
  const renameFile = useCloudStorage((s) => s.renameFile);
  const moveFile = useCloudStorage((s) => s.moveFile);
  const copyFiles = useCloudStorage((s) => s.copyFiles);
  const deleteFiles = useCloudStorage((s) => s.deleteFiles);

  const [safTrail, setSafTrail] = useState<SafTrailStep[]>([]);
  const [cloudFolderId, setCloudFolderId] = useState<string | null>(null);
  const [persistedRoots, setPersistedRoots] = useState<{ uri: string; name: string }[]>([]);
  const [subfolders, setSubfolders] = useState<DeviceDocFolder[]>([]);
  const [deviceDocs, setDeviceDocs] = useState<DeviceDocItem[]>([]);
  const [scopedLimited, setScopedLimited] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedMap, setSelectedMap] = useState<Record<string, UnifiedDoc>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [actionTarget, setActionTarget] = useState<UnifiedDoc | null>(null);
  const [infoTarget, setInfoTarget] = useState<UnifiedDoc | null>(null);
  const [folderActionTarget, setFolderActionTarget] = useState<CloudFolder | null>(null);
  const [moveCopyTarget, setMoveCopyTarget] = useState<{ mode: 'move' | 'copy'; fileIds: string[] } | null>(null);
  const [nameModal, setNameModal] = useState<{ mode: 'create-folder' | 'rename-folder' | 'rename-file'; targetId?: string } | null>(null);
  const [modalText, setModalText] = useState('');
  const [sortBy, setSortBy] = useState<SortMode>('date');
  const [filterBy, setFilterBy] = useState<FilterMode>('all');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');

  const tokenRef = useRef(0);
  const currentSaf = safTrail[safTrail.length - 1] ?? null;
  const folderById = useMemo(() => new Map(cloudFolders.map((f) => [f.id, f])), [cloudFolders]);

  const cloudTrail = useMemo(() => {
    const chain: CloudFolder[] = [];
    let cur = cloudFolderId;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const f = folderById.get(cur);
      if (!f) break;
      chain.unshift(f);
      cur = f.parentId;
    }
    return chain;
  }, [cloudFolderId, folderById]);

  const visibleCloudFolders = useMemo(() => {
    if (safTrail.length > 0) return [];
    const q = searchQuery.trim().toLowerCase();
    return cloudFolders
      .filter((f) => f.scope === 'files' && (q ? f.name.toLowerCase().includes(q) : f.parentId === cloudFolderId))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [cloudFolders, safTrail.length, cloudFolderId, searchQuery]);

  const loadDocs = useCallback(async (trail: SafTrailStep[]) => {
    if (Platform.OS !== 'android') return;
    const tok = ++tokenRef.current;
    setLoading(true);
    setLoadError(null);
    const active = trail[trail.length - 1] ?? null;
    try {
      const [roots, res] = await Promise.all([
        nativeFiles.getPersistedDocumentFolders().catch(() => []),
        nativeFiles.queryDeviceDocuments(active?.treeUri ?? null, active?.docId ?? null),
      ]);
      if (tokenRef.current !== tok) return;
      setPersistedRoots(roots);
      setSubfolders(res.folders);
      setDeviceDocs(res.items);
      setScopedLimited(res.scopedAccessLimited);
      if (res.warning && res.items.length === 0) {
        setLoadError(res.warning);
      }
    } catch (e) {
      if (tokenRef.current === tok) {
        setLoadError(e instanceof Error ? e.message : 'Could not fetch device documents.');
      }
    } finally {
      if (tokenRef.current === tok) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadDocs(safTrail);
  }, [safTrail, loadDocs]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void loadDocs(safTrail);
    });
    return () => sub.remove();
  }, [loadDocs, safTrail]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selectMode) {
        setSelectMode(false);
        setSelectedMap({});
        return true;
      }
      if (safTrail.length > 0) {
        setSafTrail((prev) => prev.slice(0, -1));
        return true;
      }
      if (cloudFolderId) {
        setCloudFolderId(folderById.get(cloudFolderId)?.parentId ?? null);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [selectMode, safTrail.length, cloudFolderId, folderById]);

  const cloudDocByKey = useMemo(() => {
    const idMap = new Map<string, CloudFile>();
    const nameSizeMap = new Map<string, CloudFile>();
    for (const f of cloudFiles) {
      if (f.mimeType.startsWith('image/') || f.mimeType.startsWith('video/')) continue;
      if (f.sourceMediaId) idMap.set(f.sourceMediaId, f);
      if (f.size > 0) nameSizeMap.set(`${f.name.toLowerCase()}|${f.size}`, f);
    }
    return { idMap, nameSizeMap };
  }, [cloudFiles]);

  const unifiedDocs = useMemo<UnifiedDoc[]>(() => {
    const inCloudSubfolder = safTrail.length === 0 && cloudFolderId !== null;
    const list: UnifiedDoc[] = !inCloudSubfolder
      ? deviceDocs.map((d) => {
          const cf =
            cloudDocByKey.idMap.get(d.id) ??
            (d.size > 0 ? cloudDocByKey.nameSizeMap.get(`${d.name.toLowerCase()}|${d.size}`) : undefined);
          return {
            id: d.id,
            name: d.name,
            mimeType: d.mimeType,
            size: d.size,
            uri: d.uri,
            dateModified: d.dateModified,
            source: d.source,
            cloudFile: cf,
          };
        })
      : [];

    if (safTrail.length === 0) {
      const matchedIds = new Set(list.map((x) => x.cloudFile?.id).filter(Boolean) as string[]);
      for (const f of cloudFiles) {
        if (f.mimeType.startsWith('image/') || f.mimeType.startsWith('video/')) continue;
        if (!searchQuery.trim() && f.folderId !== cloudFolderId) continue;
        if (matchedIds.has(f.id)) continue;
        list.push({
          id: `cloud_${f.id}`,
          name: f.name,
          mimeType: f.mimeType,
          size: f.size,
          uri: f.localPath || '',
          dateModified: f.createdAt,
          source: 'cloud',
          cloudFile: f,
        });
      }
    }

    const q = searchQuery.trim().toLowerCase();
    const filtered = list.filter((d) => {
      if (q && !d.name.toLowerCase().includes(q) && !d.mimeType.toLowerCase().includes(q)) return false;
      const metaTag = docIconFor(d.mimeType, d.name).tag;
      if (filterBy === 'archives') return metaTag === 'Archive';
      if (filterBy === 'docs') return metaTag === 'PDF' || metaTag === 'Doc' || metaTag === 'Sheet' || metaTag === 'Slides';
      if (filterBy === 'apk') return metaTag === 'APK';
      if (filterBy === 'backed_up') return d.cloudFile?.uploadStatus === 'backed_up';
      if (filterBy === 'device') return d.source !== 'cloud';
      return true;
    });
    return filtered.sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'size') return b.size - a.size;
      if (sortBy === 'type') {
        const ta = docIconFor(a.mimeType, a.name).tag;
        const tb = docIconFor(b.mimeType, b.name).tag;
        return ta.localeCompare(tb) || a.name.localeCompare(b.name);
      }
      return b.dateModified - a.dateModified;
    });
  }, [deviceDocs, cloudDocByKey, safTrail.length, cloudFolderId, cloudFiles, searchQuery, filterBy, sortBy]);

  async function handleConnectFolder() {
    try {
      await nativeFiles.pickDirectoryTree();
      await loadDocs(safTrail);
      showToast('Device folder connected to Documents.', 'ok');
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (!msg.toLowerCase().includes('cancelled')) showToast(msg || 'Could not connect folder.', 'error');
    }
  }

  async function handleAddFile() {
    try {
      const count = await addPickedFiles(cloudFolderId, 'files', '*/*');
      if (count > 0) {
        showToast(`${count} file(s) added to Documents & Upload Queue.`, 'ok');
        onGoToQueue();
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not pick file.', 'error');
    }
  }

  async function handleAddFolder() {
    try {
      const count = await addPickedFolder(cloudFolderId, 'files');
      if (count > 0) {
        showToast(`Folder & ${count} file(s) added to Upload Queue.`, 'ok');
        onGoToQueue();
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (!msg.toLowerCase().includes('cancelled')) showToast(msg || 'Could not add folder.', 'error');
    }
  }

  function submitNameModal() {
    const clean = modalText.trim();
    if (!clean || !nameModal) return;
    if (nameModal.mode === 'create-folder') {
      createFolder(clean, cloudFolderId, 'files');
      showToast(`Folder "${clean}" created.`, 'ok');
    } else if (nameModal.mode === 'rename-folder' && nameModal.targetId) {
      renameFolder(nameModal.targetId, clean);
      showToast('Folder renamed.', 'ok');
    } else if (nameModal.mode === 'rename-file' && nameModal.targetId) {
      void renameFile(nameModal.targetId, clean);
      showToast('File renamed.', 'ok');
    }
    setNameModal(null);
    setModalText('');
  }

  const toggleItem = useCallback((doc: UnifiedDoc) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[doc.id]) delete next[doc.id];
      else next[doc.id] = doc;
      setSelectMode(Object.keys(next).length > 0);
      return next;
    });
  }, []);

  async function openOrPreviewDoc(doc: UnifiedDoc) {
    if (selectMode) {
      toggleItem(doc);
      return;
    }
    try {
      let targetUri = doc.cloudFile?.localPath || doc.uri;
      if (!targetUri && doc.cloudFile) {
        showToast(`Downloading ${doc.name}…`, 'info');
        targetUri = (await downloadFile(doc.cloudFile.id)) ?? '';
      }
      if (!targetUri) return showToast('Document file unavailable locally.', 'error');
      await nativeFiles.openDocumentUri(targetUri, doc.mimeType, doc.name);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not open document.', 'error');
    }
  }

  async function shareDocs(docs: UnifiedDoc[]) {
    try {
      const shareItems: { path: string; mimeType: string }[] = [];
      for (const doc of docs) {
        let targetUri = doc.cloudFile?.localPath || (doc.source !== 'cloud' ? doc.uri : '');
        if (!targetUri && doc.cloudFile) {
          showToast(`Downloading ${doc.name}…`, 'info');
          targetUri = (await downloadFile(doc.cloudFile.id)) ?? '';
        }
        if (!targetUri) continue;
        if (Platform.OS === 'android' && targetUri.startsWith('content://')) {
          const staged = await nativeFiles.stageContentUri(targetUri, doc.name);
          targetUri = staged.path;
        }
        shareItems.push({ path: targetUri, mimeType: doc.mimeType || 'application/octet-stream' });
      }
      if (!shareItems.length) {
        showToast('No local files available to share.', 'error');
        return;
      }
      await nativeFiles.shareMultipleFiles(
        shareItems,
        docs.length === 1 ? docs[0].name : `Share ${shareItems.length} files`
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not share file(s).', 'error');
    }
  }

  function cycleSortMode() {
    const idx = SORT_OPTIONS.findIndex((s) => s.key === sortBy);
    setSortBy(SORT_OPTIONS[(idx + 1) % SORT_OPTIONS.length].key);
  }

  const selectedList = useMemo(() => Object.values(selectedMap), [selectedMap]);
  const selectedDeviceDocs = useMemo(() => selectedList.filter((d) => d.source !== 'cloud'), [selectedList]);
  const selectedCloudIds = useMemo(
    () => selectedList.map((d) => d.cloudFile?.id).filter(Boolean) as string[],
    [selectedList]
  );
  const selectedQueueableCount = useMemo(
    () => selectedDeviceDocs.filter((d) => !d.cloudFile || d.cloudFile.uploadStatus !== 'backed_up').length,
    [selectedDeviceDocs]
  );
  const selectedBytes = useMemo(
    () => selectedList.reduce((sum, d) => sum + Math.max(0, d.size || 0), 0),
    [selectedList]
  );

  function selectAllDocs() {
    if (!unifiedDocs.length) return;
    const next: Record<string, UnifiedDoc> = { ...selectedMap };
    for (const d of unifiedDocs) next[d.id] = d;
    setSelectedMap(next);
    setSelectMode(true);
  }

  function deselectAllDocs() {
    setSelectedMap({});
    setSelectMode(false);
  }

  function confirmQueueSelectedDocs() {
    const queueCandidates: DeviceDocItem[] = selectedDeviceDocs
      .filter((d) => !d.cloudFile || d.cloudFile.uploadStatus !== 'backed_up')
      .map((d) => ({
        id: d.id,
        uri: d.uri,
        name: d.name,
        mimeType: d.mimeType,
        size: d.size,
        dateModified: d.dateModified,
        source: d.source === 'saf' ? 'saf' : 'mediastore',
      }));
    const res = addDeviceDocumentsToQueue(queueCandidates, cloudFolderId);
    setConfirmOpen(false);
    deselectAllDocs();
    if (res.added > 0) {
      showToast(
        res.skipped > 0
          ? `Added ${res.added} file(s) (${res.skipped} duplicate skipped).`
          : `Added ${res.added} file(s) to Upload Queue.`,
        'ok'
      );
      onGoToQueue();
    } else {
      showToast('Selected documents are already backed up in PattuVault.', 'info');
    }
  }

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        overScrollMode="always"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); void loadDocs(safTrail); }}
            tintColor={accents.storage}
          />
        }
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: 14,
          paddingTop: 6,
          paddingBottom: insets.bottom + (selectedList.length > 0 ? 170 : 120),
          gap: 10,
        }}
      >
        {/* Unified File & Folder action toolbar */}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button title="Upload Files" icon="document-attach-outline" small variant="soft" accent={accents.storage} onPress={() => void handleAddFile()} />
          </View>
          <View style={{ flex: 1 }}>
            <Button title="Upload Folder" icon="folder-open-outline" small variant="soft" accent="#12B76A" onPress={() => void handleAddFolder()} />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              title="New Folder"
              icon="create-outline"
              small
              variant="soft"
              accent="#6D5EF6"
              onPress={() => { setModalText(''); setNameModal({ mode: 'create-folder' }); }}
            />
          </View>
        </View>

        {/* File Manager filter chips, sort & view mode bar */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingRight: 4 }} style={{ flex: 1 }}>
            {FILTER_OPTIONS.map((opt) => {
              const active = filterBy === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => setFilterBy(opt.key)}
                  style={{
                    height: 30,
                    paddingHorizontal: 11,
                    borderRadius: 15,
                    justifyContent: 'center',
                    backgroundColor: active ? colors.ink : colors.fill,
                  }}
                >
                  <T v="cap" c={active ? '#fff' : colors.ink2}>{opt.label}</T>
                </Pressable>
              );
            })}
          </ScrollView>
          <Pressable
            onPress={cycleSortMode}
            style={{
              height: 30,
              paddingHorizontal: 10,
              borderRadius: 15,
              backgroundColor: withAlpha(accents.storage, 0.12),
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <Ionicons name="swap-vertical" size={13} color={accents.storage} />
            <T v="cap" c={accents.storage}>{SORT_OPTIONS.find((s) => s.key === sortBy)?.label}</T>
          </Pressable>
          <Pressable
            onPress={() => setViewMode((m) => (m === 'list' ? 'grid' : 'list'))}
            style={{
              width: 30,
              height: 30,
              borderRadius: 15,
              backgroundColor: colors.fill,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name={viewMode === 'list' ? 'grid-outline' : 'list-outline'} size={15} color={colors.ink} />
          </Pressable>
        </View>

        {/* Selection summary + Select All / Connect Folder */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <T v="cap" c={colors.muted} style={{ flex: 1 }} numberOfLines={1}>
            {selectedList.length > 0
              ? `${selectedList.length} selected · ${formatBytes(selectedBytes)}`
              : `${unifiedDocs.length} item(s) · ${visibleCloudFolders.length + persistedRoots.length} folder(s)`}
          </T>
          {!currentSaf && !cloudFolderId && (
            <Button title="Connect" icon="link-outline" small variant="ghost" accent={accents.storage} onPress={() => void handleConnectFolder()} />
          )}
          <Button
            title={selectedList.length === unifiedDocs.length && unifiedDocs.length > 0 ? 'Deselect All' : 'Select All'}
            small
            variant="soft"
            accent={accents.storage}
            onPress={() => {
              if (selectedList.length === unifiedDocs.length && unifiedDocs.length > 0) deselectAllDocs();
              else selectAllDocs();
            }}
            disabled={!unifiedDocs.length}
          />
          {selectedList.length > 0 && <Button title="Clear" small variant="ghost" onPress={deselectAllDocs} />}
        </View>

        {/* Tappable File Manager Path Breadcrumbs */}
        {(safTrail.length > 0 || cloudTrail.length > 0) && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ alignItems: 'center', gap: 6, paddingVertical: 2 }}>
            <Pressable
              onPress={() => { setSafTrail([]); setCloudFolderId(null); }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 10,
                height: 28,
                borderRadius: 14,
                backgroundColor: colors.fill,
              }}
            >
              <Ionicons name="home-outline" size={13} color={colors.ink2} />
              <T v="cap" c={colors.ink2}>Root</T>
            </Pressable>
            {safTrail.length > 0
              ? safTrail.map((step, idx) => (
                  <React.Fragment key={`${step.treeUri}-${step.docId}-${idx}`}>
                    <Ionicons name="chevron-forward" size={13} color={colors.muted} />
                    <Pressable
                      onPress={() => setSafTrail((prev) => prev.slice(0, idx + 1))}
                      style={{
                        paddingHorizontal: 10,
                        height: 28,
                        borderRadius: 14,
                        justifyContent: 'center',
                        backgroundColor: idx === safTrail.length - 1 ? withAlpha(accents.storage, 0.14) : colors.fill,
                      }}
                    >
                      <T v="cap" c={idx === safTrail.length - 1 ? accents.storage : colors.ink2}>{step.name}</T>
                    </Pressable>
                  </React.Fragment>
                ))
              : cloudTrail.map((step, idx) => (
                  <React.Fragment key={step.id}>
                    <Ionicons name="chevron-forward" size={13} color={colors.muted} />
                    <Pressable
                      onPress={() => setCloudFolderId(step.id)}
                      style={{
                        paddingHorizontal: 10,
                        height: 28,
                        borderRadius: 14,
                        justifyContent: 'center',
                        backgroundColor: idx === cloudTrail.length - 1 ? withAlpha('#4F46E5', 0.14) : colors.fill,
                      }}
                    >
                      <T v="cap" c={idx === cloudTrail.length - 1 ? '#4F46E5' : colors.ink2}>{step.name}</T>
                    </Pressable>
                  </React.Fragment>
                ))}
          </ScrollView>
        )}

        {/* Scoped storage helper + Connect Folder button */}
        {scopedLimited && !currentSaf && !cloudFolderId && (
          <View style={{ borderRadius: 16, padding: 11, backgroundColor: withAlpha(accents.storage, 0.08), flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name="folder-open-outline" size={20} color={accents.storage} />
            <T v="cap" c={colors.ink2} style={{ flex: 1, lineHeight: 17 }}>
              Connect your phone Downloads or Documents folder once to browse device PDFs & files here directly.
            </T>
            <Button title="Connect" small variant="soft" accent={accents.storage} onPress={() => void handleConnectFolder()} />
          </View>
        )}

        {loadError && (
          <Card pad={14} r={18} tint={colors.danger}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Ionicons name="alert-circle-outline" size={20} color={colors.danger} />
              <T v="small" c={colors.ink2} style={{ flex: 1 }}>{loadError}</T>
              <Button title="Retry" small variant="soft" accent={colors.danger} onPress={() => void loadDocs(safTrail)} />
            </View>
          </Card>
        )}

        {/* Folders row (Virtual PattuVault Folders + Connected Phone SAF Folders) */}
        {(visibleCloudFolders.length > 0 || (!currentSaf && !cloudFolderId && persistedRoots.length > 0) || (currentSaf && subfolders.length > 0)) && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {visibleCloudFolders.map((cf) => (
              <Pressable
                key={cf.id}
                onPress={() => setCloudFolderId(cf.id)}
                onLongPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                  setFolderActionTarget(cf);
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                  borderRadius: 16,
                  backgroundColor: '#EEF2FF',
                  borderWidth: 1,
                  borderColor: '#C7D2FE',
                }}
              >
                <Ionicons name="folder" size={18} color="#4F46E5" />
                <T v="small" style={{ fontWeight: '700' }}>{cf.name}</T>
              </Pressable>
            ))}

            {!currentSaf && !cloudFolderId && persistedRoots.map((r) => (
              <Pressable
                key={r.uri}
                onPress={() => setSafTrail([{ treeUri: r.uri, docId: '', name: r.name }])}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                  borderRadius: 16,
                  backgroundColor: '#F1F4FA',
                  borderWidth: 1,
                  borderColor: colors.line,
                }}
              >
                <Ionicons name="folder-open" size={18} color="#F59E0B" />
                <T v="small" style={{ fontWeight: '700' }}>{r.name}</T>
              </Pressable>
            ))}

            {currentSaf && subfolders.map((sf) => (
              <Pressable
                key={sf.docId}
                onPress={() => setSafTrail((prev) => [...prev, { treeUri: sf.treeUri, docId: sf.docId, name: sf.name }])}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                  borderRadius: 16,
                  backgroundColor: '#F1F4FA',
                  borderWidth: 1,
                  borderColor: colors.line,
                }}
              >
                <Ionicons name="folder" size={18} color="#F59E0B" />
                <T v="small" style={{ fontWeight: '700' }}>{sf.name}</T>
              </Pressable>
            ))}
          </ScrollView>
        )}

        {loading && unifiedDocs.length === 0 ? (
          <View style={{ padding: 40, alignItems: 'center' }}>
            <ActivityIndicator size="large" color={accents.storage} />
            <T v="small" style={{ marginTop: 10 }}>Loading documents…</T>
          </View>
        ) : unifiedDocs.length === 0 && visibleCloudFolders.length === 0 ? (
          <Card pad={26} r={24}>
            <View style={{ alignItems: 'center', gap: 8 }}>
              <Ionicons name="document-text-outline" size={42} color={colors.muted} />
              <T v="h3">No folders or files yet</T>
              <T v="small" style={{ textAlign: 'center', lineHeight: 19 }}>
                Upload files or folders above, or connect a phone folder.
              </T>
              <View style={{ marginTop: 6 }}>
                <Button title="Connect Device Folder" small variant="soft" accent={accents.storage} onPress={() => void handleConnectFolder()} />
              </View>
            </View>
          </Card>
        ) : unifiedDocs.length > 0 ? (
          viewMode === 'grid' ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {unifiedDocs.map((doc) => {
                const meta = docIconFor(doc.mimeType, doc.name);
                const selected = !!selectedMap[doc.id];
                const backedUp = doc.cloudFile?.uploadStatus === 'backed_up';
                const cardW = Math.floor((windowWidth - 38) / 2);
                return (
                  <Pressable
                    key={doc.id}
                    onPress={() => void openOrPreviewDoc(doc)}
                    onLongPress={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                      toggleItem(doc);
                    }}
                    style={{ width: cardW }}
                  >
                    <Card
                      pad={12}
                      r={18}
                      tint={selected ? '#3B4FF5' : undefined}
                      style={selected ? { borderWidth: 1.5, borderColor: '#3B4FF5', borderRadius: 18 } : undefined}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <View
                          style={{
                            width: 40,
                            height: 40,
                            borderRadius: 12,
                            backgroundColor: withAlpha(meta.color, 0.12),
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Ionicons name={meta.icon} size={20} color={meta.color} />
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          {backedUp ? <Ionicons name="cloud-done" size={14} color={colors.success} /> : null}
                          <Pressable onPress={() => setActionTarget(doc)} hitSlop={8}>
                            <Ionicons name="ellipsis-vertical" size={16} color={colors.muted} />
                          </Pressable>
                        </View>
                      </View>
                      <T v="h3" numberOfLines={2} style={{ fontSize: 13.5, marginTop: 10, minHeight: 36 }}>{doc.name}</T>
                      <T v="cap" c={colors.muted} style={{ marginTop: 4 }} numberOfLines={1}>
                        {meta.tag} · {formatBytes(doc.size)}
                      </T>
                    </Card>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Card pad={8} r={22}>
              {unifiedDocs.map((doc, idx) => {
                const meta = docIconFor(doc.mimeType, doc.name);
                const selected = !!selectedMap[doc.id];
                const backedUp = doc.cloudFile?.uploadStatus === 'backed_up';
                const statusTag = backedUp
                  ? 'Backed up'
                  : doc.cloudFile?.uploadStatus === 'uploading'
                    ? 'Uploading'
                    : doc.cloudFile?.uploadStatus === 'failed'
                      ? 'Failed'
                      : meta.tag;
                const statusColor = backedUp ? colors.success : doc.cloudFile?.uploadStatus === 'failed' ? colors.danger : colors.muted;
                return (
                  <Pressable
                    key={doc.id}
                    onPress={() => void openOrPreviewDoc(doc)}
                    onLongPress={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                      toggleItem(doc);
                    }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      paddingVertical: 11,
                      paddingHorizontal: 8,
                      borderRadius: 14,
                      backgroundColor: selected ? withAlpha('#3B4FF5', 0.1) : 'transparent',
                      borderBottomWidth: idx === unifiedDocs.length - 1 ? 0 : 1,
                      borderBottomColor: colors.line,
                    }}
                  >
                    <Pressable
                      onPress={() => toggleItem(doc)}
                      hitSlop={8}
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 12,
                        borderWidth: 1.6,
                        borderColor: selected ? '#3B4FF5' : colors.muted,
                        backgroundColor: selected ? '#3B4FF5' : 'transparent',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {selected ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
                    </Pressable>

                    <View
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 12,
                        backgroundColor: withAlpha(meta.color, 0.12),
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Ionicons name={meta.icon} size={20} color={meta.color} />
                    </View>

                    <View style={{ flex: 1 }}>
                      <T v="h3" numberOfLines={1} style={{ fontSize: 14.5 }}>{doc.name}</T>
                      <T v="cap" c={statusColor} style={{ marginTop: 2 }} numberOfLines={1}>
                        {statusTag} · {formatBytes(doc.size)} · {dateStr(new Date(doc.dateModified))}
                      </T>
                    </View>

                    <Pressable onPress={() => setActionTarget(doc)} hitSlop={10}>
                      <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
                    </Pressable>
                  </Pressable>
                );
              })}
            </Card>
          )
        ) : null}
      </ScrollView>

      {selectedList.length > 0 && (
        <View
          style={{
            position: 'absolute',
            left: 14,
            right: 14,
            bottom: Math.max(insets.bottom, 10) + 84,
            zIndex: 42,
            elevation: 18,
            backgroundColor: '#FFFFFF',
            borderRadius: 20,
            padding: 8,
            borderWidth: 1,
            borderColor: colors.line,
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 6,
          }}
        >
          {selectedQueueableCount > 0 && (
            <Button
              title={`Upload (${selectedQueueableCount})`}
              icon="cloud-upload"
              small
              accent="#3B4FF5"
              onPress={() => setConfirmOpen(true)}
            />
          )}
          <Button
            title="Share"
            icon="share-outline"
            small
            variant="soft"
            accent={accents.storage}
            onPress={() => void shareDocs(selectedList)}
          />
          {selectedCloudIds.length > 0 && (
            <>
              <Button
                title="Move"
                icon="folder-open-outline"
                small
                variant="soft"
                accent="#12B76A"
                onPress={() => setMoveCopyTarget({ mode: 'move', fileIds: selectedCloudIds })}
              />
              <Button
                title="Copy"
                icon="copy-outline"
                small
                variant="soft"
                accent="#0A84FF"
                onPress={() => setMoveCopyTarget({ mode: 'copy', fileIds: selectedCloudIds })}
              />
              <Button
                title="Delete"
                icon="trash-outline"
                small
                variant="danger"
                onPress={() => {
                  Alert.alert(`Remove ${selectedCloudIds.length} file(s)?`, 'Deletes selected backed-up items from PattuVault Storage.', [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Delete',
                      style: 'destructive',
                      onPress: () => {
                        const ids = [...selectedCloudIds];
                        deselectAllDocs();
                        void deleteFiles(ids, true).then(() => showToast('Removed from PattuVault.', 'ok'));
                      },
                    },
                  ]);
                }}
              />
            </>
          )}
        </View>
      )}

      {/* Upload confirm */}
      <Sheet visible={confirmOpen} onClose={() => setConfirmOpen(false)} title="Upload Selected Documents">
        <T v="small" style={{ lineHeight: 19, marginBottom: 12 }}>
          Selected {selectedList.length} document(s) totaling {formatBytes(selectedBytes)}. Original files on your phone stay untouched.
        </T>
        <View style={{ gap: 8 }}>
          <Button title="Confirm & Add to Queue" icon="cloud-upload-outline" accent="#3B4FF5" onPress={confirmQueueSelectedDocs} />
          <Button title="Cancel" variant="ghost" onPress={() => setConfirmOpen(false)} />
        </View>
      </Sheet>

      {/* File actions */}
      <Sheet visible={!!actionTarget} onClose={() => setActionTarget(null)} title={actionTarget?.name ?? 'File'}>
        {actionTarget && (
          <View style={{ gap: 8 }}>
            <Button
              title="Open / Preview"
              icon="eye-outline"
              variant="soft"
              accent={accents.storage}
              onPress={() => { const t = actionTarget; setActionTarget(null); void openOrPreviewDoc(t); }}
            />
            <Button
              title="Share / Export"
              icon="share-outline"
              variant="soft"
              accent="#0A84FF"
              onPress={() => { const t = actionTarget; setActionTarget(null); void shareDocs([t]); }}
            />
            <Button
              title="Properties / Info"
              icon="information-circle-outline"
              variant="soft"
              onPress={() => { const t = actionTarget; setActionTarget(null); setInfoTarget(t); }}
            />
            {actionTarget.source !== 'cloud' && (!actionTarget.cloudFile || actionTarget.cloudFile.uploadStatus !== 'backed_up') && (
              <Button
                title="Upload to Telegram"
                icon="cloud-upload-outline"
                variant="soft"
                accent="#3B4FF5"
                onPress={() => {
                  const t = actionTarget;
                  setActionTarget(null);
                  const res = addDeviceDocumentsToQueue(
                    [{ id: t.id, uri: t.uri, name: t.name, mimeType: t.mimeType, size: t.size, dateModified: t.dateModified, source: t.source === 'saf' ? 'saf' : 'mediastore' }],
                    cloudFolderId
                  );
                  if (res.added > 0) { showToast('Added to Upload Queue.', 'ok'); onGoToQueue(); }
                }}
              />
            )}
            {actionTarget.cloudFile && (
              <>
                <Button
                  title="Move to folder"
                  icon="folder-open-outline"
                  variant="soft"
                  accent="#12B76A"
                  onPress={() => {
                    const cf = actionTarget.cloudFile!;
                    setActionTarget(null);
                    setMoveCopyTarget({ mode: 'move', fileIds: [cf.id] });
                  }}
                />
                <Button
                  title="Copy to folder"
                  icon="copy-outline"
                  variant="soft"
                  accent="#0A84FF"
                  onPress={() => {
                    const cf = actionTarget.cloudFile!;
                    setActionTarget(null);
                    setMoveCopyTarget({ mode: 'copy', fileIds: [cf.id] });
                  }}
                />
                <Button
                  title="Rename"
                  icon="create-outline"
                  variant="soft"
                  onPress={() => {
                    const cf = actionTarget.cloudFile!;
                    setActionTarget(null);
                    setModalText(cf.name);
                    setNameModal({ mode: 'rename-file', targetId: cf.id });
                  }}
                />
                <Button
                  title="Remove from PattuVault"
                  icon="trash-outline"
                  variant="danger"
                  onPress={() => {
                    const cf = actionTarget.cloudFile!;
                    setActionTarget(null);
                    Alert.alert('Remove file?', 'Deletes the backed-up message from Telegram storage.', [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Delete', style: 'destructive', onPress: () => void deleteFiles([cf.id], true) },
                    ]);
                  }}
                />
              </>
            )}
            <Button title="Cancel" variant="ghost" onPress={() => setActionTarget(null)} />
          </View>
        )}
      </Sheet>

      {/* File Properties / Details Sheet */}
      <Sheet visible={!!infoTarget} onClose={() => setInfoTarget(null)} title="File Details">
        {infoTarget && (
          <Card pad={14} r={18} style={{ gap: 8 }}>
            <T v="h3">{infoTarget.name}</T>
            <T v="small">Format: {docIconFor(infoTarget.mimeType, infoTarget.name).tag} ({infoTarget.mimeType})</T>
            <T v="small">Size: {formatBytes(infoTarget.size)} ({infoTarget.size.toLocaleString()} bytes)</T>
            <T v="small">Modified: {dateStr(new Date(infoTarget.dateModified))}</T>
            <T v="small">
              Source: {infoTarget.source === 'cloud' ? 'PattuVault Telegram Cloud' : infoTarget.source === 'saf' ? 'Connected Device Folder' : 'Android Storage'}
            </T>
            <T v="small">
              Status: {infoTarget.cloudFile?.uploadStatus === 'backed_up' ? 'Backed up to Telegram' : infoTarget.cloudFile?.uploadStatus ?? 'Local on device'}
            </T>
          </Card>
        )}
      </Sheet>

      {/* Folder actions */}
      <Sheet visible={!!folderActionTarget} onClose={() => setFolderActionTarget(null)} title={folderActionTarget?.name ?? 'Folder'}>
        {folderActionTarget && (
          <View style={{ gap: 8 }}>
            <Button
              title="Open folder"
              icon="folder-open-outline"
              variant="soft"
              accent={accents.storage}
              onPress={() => {
                const f = folderActionTarget;
                setFolderActionTarget(null);
                setCloudFolderId(f.id);
              }}
            />
            <Button
              title="Download folder as ZIP"
              icon="archive-outline"
              variant="soft"
              accent="#3B4FF5"
              onPress={() => {
                const f = folderActionTarget;
                setFolderActionTarget(null);
                void downloadFolderAsZip(f.id, f.name).then(() => showToast(`${f.name}.zip ready.`, 'ok')).catch((e) => showToast(e.message, 'error'));
              }}
            />
            <Button
              title="Rename folder"
              icon="create-outline"
              variant="soft"
              accent="#12B76A"
              onPress={() => {
                const f = folderActionTarget;
                setFolderActionTarget(null);
                setModalText(f.name);
                setNameModal({ mode: 'rename-folder', targetId: f.id });
              }}
            />
            <Button
              title="Delete folder"
              icon="trash-outline"
              variant="danger"
              onPress={() => {
                const f = folderActionTarget;
                setFolderActionTarget(null);
                Alert.alert(`Delete "${f.name}"?`, 'Removes this folder and backed-up Telegram files inside it.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Delete', style: 'destructive', onPress: () => void deleteFolder(f.id, true) },
                ]);
              }}
            />
            <Button title="Cancel" variant="ghost" onPress={() => setFolderActionTarget(null)} />
          </View>
        )}
      </Sheet>

      {/* Move / Copy Sheet */}
      <Sheet visible={!!moveCopyTarget} onClose={() => setMoveCopyTarget(null)} title={moveCopyTarget?.mode === 'copy' ? 'Copy to folder' : 'Move to folder'}>
        <View style={{ gap: 8 }}>
          <Button
            title="Root folder"
            icon="home-outline"
            variant="soft"
            onPress={async () => {
              if (!moveCopyTarget) return;
              if (moveCopyTarget.mode === 'copy') await copyFiles(moveCopyTarget.fileIds, null);
              else for (const id of moveCopyTarget.fileIds) await moveFile(id, null);
              setMoveCopyTarget(null);
              showToast('Updated.', 'ok');
            }}
          />
          {cloudFolders
            .filter((f) => f.scope === 'files')
            .map((f) => (
              <Button
                key={f.id}
                title={f.name}
                icon="folder-outline"
                variant="soft"
                onPress={async () => {
                  if (!moveCopyTarget) return;
                  if (moveCopyTarget.mode === 'copy') await copyFiles(moveCopyTarget.fileIds, f.id);
                  else for (const id of moveCopyTarget.fileIds) await moveFile(id, f.id);
                  setMoveCopyTarget(null);
                  showToast('Updated.', 'ok');
                }}
              />
            ))}
        </View>
      </Sheet>

      {/* Create / Rename Name Modal */}
      <Modal visible={!!nameModal} transparent animationType="fade" onRequestClose={() => setNameModal(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,20,35,0.35)', justifyContent: 'center', padding: 22 }}>
          <View style={{ backgroundColor: '#fff', borderRadius: 24, padding: 20 }}>
            <T v="h2">
              {nameModal?.mode === 'create-folder' ? 'New folder' : nameModal?.mode === 'rename-folder' ? 'Rename folder' : 'Rename file'}
            </T>
            <Field label="Name" value={modalText} onChangeText={setModalText} placeholder="Enter name" accent="#3B4FF5" autoFocus />
            <View style={{ flexDirection: 'row', gap: 9 }}>
              <View style={{ flex: 1 }}><Button title="Cancel" variant="soft" accent="#3B4FF5" onPress={() => setNameModal(null)} /></View>
              <View style={{ flex: 1 }}><Button title="Save" accent="#3B4FF5" disabled={!modalText.trim()} onPress={submitNameModal} /></View>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
