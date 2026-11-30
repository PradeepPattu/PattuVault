import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  DeviceDocFolder,
  DeviceDocItem,
  nativeFiles,
} from '../services/nativeFiles';
import { CloudFile, formatBytes, useCloudStorage } from '../state/cloudStorage';
import { useUI } from '../state/ui';
import { accents, colors, withAlpha } from '../theme';
import { Button, Card, T } from '../ui/kit';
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

const docIconFor = (mime: string, name: string): { icon: keyof typeof Ionicons.glyphMap; color: string; tag: string } => {
  const m = (mime || '').toLowerCase();
  const n = (name || '').toLowerCase();
  if (m.includes('pdf') || n.endsWith('.pdf')) return { icon: 'document-text', color: '#DC2626', tag: 'PDF' };
  if (m.includes('sheet') || m.includes('excel') || n.endsWith('.xlsx') || n.endsWith('.xls') || n.endsWith('.csv')) {
    return { icon: 'grid', color: '#059669', tag: 'Sheet' };
  }
  if (m.includes('word') || n.endsWith('.doc') || n.endsWith('.docx') || n.endsWith('.rtf')) {
    return { icon: 'document', color: '#2563EB', tag: 'Doc' };
  }
  if (m.includes('presentation') || m.includes('powerpoint') || n.endsWith('.ppt') || n.endsWith('.pptx')) {
    return { icon: 'easel', color: '#D97706', tag: 'Slides' };
  }
  if (m.includes('zip') || m.includes('rar') || m.includes('7z') || n.endsWith('.zip') || n.endsWith('.rar')) {
    return { icon: 'archive', color: '#7C3AED', tag: 'Archive' };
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
  const showToast = useUI((s) => s.showToast);

  const cloudFiles = useCloudStorage((s) => s.files);
  const addPickedFiles = useCloudStorage((s) => s.addPickedFiles);
  const addDeviceDocumentsToQueue = useCloudStorage((s) => s.addDeviceDocumentsToQueue);
  const downloadFile = useCloudStorage((s) => s.downloadFile);
  const deleteFiles = useCloudStorage((s) => s.deleteFiles);

  const [safTrail, setSafTrail] = useState<SafTrailStep[]>([]);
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

  const tokenRef = useRef(0);
  const currentSaf = safTrail[safTrail.length - 1] ?? null;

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
      return false;
    });
    return () => sub.remove();
  }, [selectMode, safTrail.length]);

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
    const list: UnifiedDoc[] = deviceDocs.map((d) => {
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
    });

    if (safTrail.length === 0) {
      const matchedIds = new Set(list.map((x) => x.cloudFile?.id).filter(Boolean) as string[]);
      for (const f of cloudFiles) {
        if (f.mimeType.startsWith('image/') || f.mimeType.startsWith('video/')) continue;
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
    const filtered = q ? list.filter((d) => d.name.toLowerCase().includes(q)) : list;
    return filtered.sort((a, b) => b.dateModified - a.dateModified);
  }, [deviceDocs, cloudDocByKey, safTrail.length, cloudFiles, searchQuery]);

  async function handleConnectFolder() {
    try {
      await nativeFiles.pickDirectoryTree();
      await loadDocs(safTrail);
      showToast('Folder connected to Documents.', 'ok');
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (!msg.toLowerCase().includes('cancelled')) showToast(msg || 'Could not connect folder.', 'error');
    }
  }

  async function handlePickDocs() {
    try {
      const count = await addPickedFiles(null, 'files', ['application/*', 'text/*']);
      if (count > 0) showToast(`${count} document(s) added to Upload Queue.`, 'ok');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not pick documents.', 'error');
    }
  }

  const toggleItem = useCallback((doc: UnifiedDoc) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[doc.id]) delete next[doc.id];
      else next[doc.id] = doc;
      const len = Object.keys(next).length;
      setSelectMode(len > 0);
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

  const selectedList = useMemo(() => Object.values(selectedMap), [selectedMap]);
  const selectedDeviceDocs = useMemo(() => selectedList.filter((d) => d.source !== 'cloud'), [selectedList]);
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
    const res = addDeviceDocumentsToQueue(queueCandidates, null);
    setConfirmOpen(false);
    deselectAllDocs();
    if (res.added > 0) {
      showToast(
        res.skipped > 0
          ? `Added ${res.added} document(s) (${res.skipped} duplicate skipped).`
          : `Added ${res.added} document(s) to Upload Queue.`,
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
        {/* Action bar inside Documents */}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button title="Connect Folder" icon="folder-open-outline" small variant="soft" accent="#12B76A" onPress={() => void handleConnectFolder()} />
          </View>
          <View style={{ flex: 1 }}>
            <Button title="Pick Documents" icon="document-attach-outline" small variant="soft" accent={accents.storage} onPress={() => void handlePickDocs()} />
          </View>
        </View>

        {/* Selection count + Select All / Deselect All */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <T v="cap" c={colors.muted} style={{ flex: 1 }} numberOfLines={1}>
            {selectedList.length > 0
              ? `${selectedList.length} selected · ${formatBytes(selectedBytes)}`
              : `${unifiedDocs.length} document(s) · Tap to open, hold to select`}
          </T>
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

        {/* Folder breadcrumb bar when inside a connected device folder */}
        {safTrail.length > 0 && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
            <Button
              title="Back"
              icon="chevron-back"
              small
              variant="soft"
              onPress={() => setSafTrail((prev) => prev.slice(0, -1))}
            />
            <T v="small" style={{ flex: 1, fontWeight: '700' }} numberOfLines={1}>
              {safTrail.map((s) => s.name).join(' / ')}
            </T>
          </View>
        )}

        {/* Scoped storage helper note when Android 11+ hides third-party downloads until user grants Downloads/Documents folder */}
        {scopedLimited && !currentSaf && (
          <View style={{ borderRadius: 16, padding: 12, backgroundColor: withAlpha(accents.storage, 0.08), flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name="folder-open-outline" size={20} color={accents.storage} />
            <T v="cap" c={colors.ink2} style={{ flex: 1, lineHeight: 17 }}>
              Android restricts third-party PDFs/Downloads until a folder is connected. Tap &quot;Connect Folder&quot; once to browse your Downloads or Documents directly.
            </T>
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

        {/* Root connected device folders OR subfolders inside current SAF folder */}
        {(!currentSaf && persistedRoots.length > 0) || (currentSaf && subfolders.length > 0) ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {!currentSaf
              ? persistedRoots.map((r) => (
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
                    <Ionicons name="folder" size={18} color="#F59E0B" />
                    <T v="small" style={{ fontWeight: '700' }}>{r.name}</T>
                  </Pressable>
                ))
              : subfolders.map((sf) => (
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
        ) : null}

        {loading && unifiedDocs.length === 0 ? (
          <View style={{ padding: 40, alignItems: 'center' }}>
            <ActivityIndicator size="large" color={accents.storage} />
            <T v="small" style={{ marginTop: 10 }}>Loading documents…</T>
          </View>
        ) : unifiedDocs.length === 0 ? (
          <Card pad={26} r={24}>
            <View style={{ alignItems: 'center', gap: 8 }}>
              <Ionicons name="document-text-outline" size={42} color={colors.muted} />
              <T v="h3">No documents found</T>
              <T v="small" style={{ textAlign: 'center', lineHeight: 19 }}>
                Connect your Downloads or Documents folder, or pick PDF, Word, Excel, or ZIP documents to view and back them up.
              </T>
            </View>
          </Card>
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
                    <T v="cap" c={statusColor} style={{ marginTop: 2 }}>
                      {statusTag} · {formatBytes(doc.size)}
                    </T>
                  </View>

                  <Pressable onPress={() => setActionTarget(doc)} hitSlop={10}>
                    <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
                  </Pressable>
                </Pressable>
              );
            })}
          </Card>
        )}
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
          }}
        >
          <Button
            title={`Upload Selected Documents (${selectedList.length})`}
            icon="cloud-upload"
            accent="#3B4FF5"
            onPress={() => setConfirmOpen(true)}
          />
        </View>
      )}

      <Sheet visible={confirmOpen} onClose={() => setConfirmOpen(false)} title="Upload Selected Documents">
        <T v="small" style={{ lineHeight: 19, marginBottom: 12 }}>
          Selected {selectedList.length} document(s) totaling {formatBytes(selectedBytes)}. Original files on your phone will stay untouched.
        </T>
        <View style={{ gap: 8 }}>
          <Button title="Confirm & Add to Queue" icon="cloud-upload-outline" accent="#3B4FF5" onPress={confirmQueueSelectedDocs} />
          <Button title="Cancel" variant="ghost" onPress={() => setConfirmOpen(false)} />
        </View>
      </Sheet>

      <Sheet visible={!!actionTarget} onClose={() => setActionTarget(null)} title={actionTarget?.name ?? 'Document'}>
        {actionTarget && (
          <View style={{ gap: 8 }}>
            <Button
              title="Open / Preview"
              icon="eye-outline"
              variant="soft"
              accent={accents.storage}
              onPress={() => { const t = actionTarget; setActionTarget(null); void openOrPreviewDoc(t); }}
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
                  const res = addDeviceDocumentsToQueue([{ id: t.id, uri: t.uri, name: t.name, mimeType: t.mimeType, size: t.size, dateModified: t.dateModified, source: t.source === 'saf' ? 'saf' : 'mediastore' }], null);
                  if (res.added > 0) { showToast('Added to Upload Queue.', 'ok'); onGoToQueue(); }
                }}
              />
            )}
            {actionTarget.cloudFile && (
              <Button
                title="Remove from PattuVault"
                icon="trash-outline"
                variant="danger"
                onPress={() => {
                  const cf = actionTarget.cloudFile!;
                  setActionTarget(null);
                  Alert.alert('Remove document?', 'Deletes the backed-up message from Telegram storage.', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Delete', style: 'destructive', onPress: () => void deleteFiles([cf.id], true) },
                  ]);
                }}
              />
            )}
            <Button title="Cancel" variant="ghost" onPress={() => setActionTarget(null)} />
          </View>
        )}
      </Sheet>
    </View>
  );
}
