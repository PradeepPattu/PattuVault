import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { VideoView, useVideoPlayer } from 'expo-video';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  BackHandler,
  FlatList,
  Image,
  LayoutAnimation,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  MediaPermissionState,
  nativeFiles,
  PhoneBucket,
  PhoneMediaItem,
} from '../services/nativeFiles';
import { CloudFile, formatBytes, useCloudStorage } from '../state/cloudStorage';
import { useUI } from '../state/ui';
import { accents, colors, withAlpha } from '../theme';
import { Bar, Button, Card, IconButton, T } from '../ui/kit';
import { Sheet } from '../ui/Sheet';

const PAGE_SIZE = 60;
const GRID_STOPS = [2, 3, 4, 5] as const;
const thumbCache = new Map<string, string>();
const thumbWaiters = new Map<string, Promise<string | null>>();

function loadThumbQueued(item: PhoneMediaItem, kind: 'photo' | 'video'): Promise<string | null> {
  const cacheKey = `${kind}:${item.id}`;
  const cached = thumbCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);
  const existing = thumbWaiters.get(cacheKey);
  if (existing) return existing;

  const p = nativeFiles
    .getPhoneThumbnail(item.id, kind, item.uri)
    .then((path) => {
      if (path) thumbCache.set(cacheKey, path);
      return path;
    })
    .catch(() => null)
    .finally(() => {
      thumbWaiters.delete(cacheKey);
    });
  thumbWaiters.set(cacheKey, p);
  return p;
}

const formatDuration = (ms: number): string => {
  if (!ms || ms <= 0) return '0:00';
  const totalSec = Math.round(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
};

const toUri = (p: string) => (p.startsWith('file://') || p.startsWith('content://') ? p : `file://${p}`);

type UnifiedMediaItem = PhoneMediaItem & {
  cloudFile?: CloudFile;
  cloudOnly?: boolean;
};

const MediaGridTile = memo(function MediaGridTile({
  item,
  kind,
  size,
  selectMode,
  selected,
  backedUp,
  uploadStatus,
  onPress,
  onLongPress,
  onToggleCheck,
}: {
  item: UnifiedMediaItem;
  kind: 'photo' | 'video';
  size: number;
  selectMode: boolean;
  selected: boolean;
  backedUp: boolean;
  uploadStatus?: CloudFile['uploadStatus'];
  onPress: (item: UnifiedMediaItem) => void;
  onLongPress: (item: UnifiedMediaItem) => void;
  onToggleCheck: (item: UnifiedMediaItem) => void;
}) {
  const [thumb, setThumb] = useState<string | null>(() => {
    if (item.cloudOnly) return item.cloudFile?.localThumbPath || item.cloudFile?.localPath || null;
    return thumbCache.get(`${kind}:${item.id}`) ?? null;
  });
  const [fallbackFailed, setFallbackFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFallbackFailed(false);
    if (item.cloudOnly) {
      const candidate = item.cloudFile?.localThumbPath || item.cloudFile?.localPath || null;
      setThumb(candidate);
      return;
    }
    const cached = thumbCache.get(`${kind}:${item.id}`) ?? null;
    if (cached) {
      setThumb(cached);
      return;
    }
    setThumb(null);
    void loadThumbQueued(item, kind).then((path) => {
      if (alive && path) setThumb(path);
    });
    return () => {
      alive = false;
    };
  }, [item, kind]);

  // For photos, fall back cleanly to the content:// URI if native thumbnail returns null
  const displayUri = thumb ? toUri(thumb) : kind === 'photo' && !fallbackFailed && item.uri ? item.uri : null;

  return (
    <Pressable
      onPress={() => onPress(item)}
      onLongPress={() => onLongPress(item)}
      delayLongPress={250}
      style={{
        width: size,
        height: size,
        backgroundColor: '#EEF1F6',
        padding: selected ? 4 : 0,
      }}
    >
      <View
        style={{
          flex: 1,
          borderRadius: selected ? 10 : 0,
          overflow: 'hidden',
          borderWidth: selected ? 2.5 : 0,
          borderColor: '#3B4FF5',
        }}
      >
        {displayUri ? (
          <Image
            source={{ uri: displayUri }}
            resizeMode="cover"
            style={{ width: '100%', height: '100%' }}
            onError={() => {
              if (!thumb) setFallbackFailed(true);
            }}
          />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EAEFF8' }}>
            <Ionicons name={kind === 'video' ? 'videocam' : 'image'} size={24} color={accents.storage} />
          </View>
        )}

        {selected && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(59,79,245,0.18)' }]} />}

        {kind === 'video' ? (
          <View style={{ position: 'absolute', bottom: 4, left: 4, right: 4, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: 'rgba(15,18,28,0.72)', paddingHorizontal: 5, paddingVertical: 2, borderRadius: 6 }}>
              <Ionicons name="play" size={9} color="#fff" />
              <T style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>
                {item.durationMs > 0 ? formatDuration(item.durationMs) : 'VIDEO'}
              </T>
            </View>
            {item.size > 0 && size >= 92 && (
              <View style={{ backgroundColor: 'rgba(15,18,28,0.68)', paddingHorizontal: 5, paddingVertical: 2, borderRadius: 6 }}>
                <T style={{ color: '#fff', fontSize: 9.5, fontWeight: '700' }}>{formatBytes(item.size)}</T>
              </View>
            )}
          </View>
        ) : null}

        {backedUp ? (
          <View style={{ position: 'absolute', top: 5, right: 5, backgroundColor: 'rgba(18,183,106,0.92)', borderRadius: 9, paddingHorizontal: 5, paddingVertical: 1.5, flexDirection: 'row', alignItems: 'center', gap: 2 }}>
            <Ionicons name="cloud-done" size={10} color="#fff" />
          </View>
        ) : uploadStatus === 'uploading' || uploadStatus === 'pending' ? (
          <View style={{ position: 'absolute', top: 5, right: 5, backgroundColor: 'rgba(255,138,0,0.92)', borderRadius: 9, paddingHorizontal: 5, paddingVertical: 1.5 }}>
            <Ionicons name="cloud-upload" size={10} color="#fff" />
          </View>
        ) : uploadStatus === 'failed' ? (
          <View style={{ position: 'absolute', top: 5, right: 5, backgroundColor: colors.danger, borderRadius: 9, paddingHorizontal: 5, paddingVertical: 1.5 }}>
            <Ionicons name="alert-circle" size={10} color="#fff" />
          </View>
        ) : null}

        {(selectMode || selected) && (
          <Pressable
            onPress={() => onToggleCheck(item)}
            hitSlop={10}
            style={{
              position: 'absolute',
              top: 5,
              left: 5,
              width: 22,
              height: 22,
              borderRadius: 11,
              backgroundColor: selected ? '#3B4FF5' : 'rgba(15,23,42,0.45)',
              borderWidth: 1.6,
              borderColor: '#FFFFFF',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {selected ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
          </Pressable>
        )}
      </View>
    </Pressable>
  );
});

function PhoneVideoPlayer({ uri, active }: { uri: string; active: boolean }) {
  const player = useVideoPlayer(toUri(uri), (instance) => {
    instance.loop = false;
    if (active) instance.play();
  });
  useEffect(() => {
    try {
      if (active) player.play();
      else player.pause();
    } catch { /* player might already be released */ }
  }, [active, player]);
  return <VideoView style={{ width: '100%', flex: 1 }} player={player} contentFit="contain" nativeControls allowsFullscreen />;
}

export function PhoneMediaBrowser({
  kind,
  searchQuery = '',
  onGoToQueue,
}: {
  kind: 'photo' | 'video';
  searchQuery?: string;
  onGoToQueue: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const showToast = useUI((s) => s.showToast);

  const cloudFiles = useCloudStorage((s) => s.files);
  const downloads = useCloudStorage((s) => s.downloads);
  const addPhoneMediaToQueue = useCloudStorage((s) => s.addPhoneMediaToQueue);
  const addPickedFiles = useCloudStorage((s) => s.addPickedFiles);
  const downloadFile = useCloudStorage((s) => s.downloadFile);
  const deleteFiles = useCloudStorage((s) => s.deleteFiles);

  const [permState, setPermState] = useState<MediaPermissionState>('denied');
  const [canAskAgain, setCanAskAgain] = useState(true);
  const [hasAccessibleItems, setHasAccessibleItems] = useState(true);
  const [permDiagnostic, setPermDiagnostic] = useState<string>('');
  const [permChecked, setPermChecked] = useState(false);

  const [buckets, setBuckets] = useState<PhoneBucket[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<string | null>(null);
  const [items, setItems] = useState<PhoneMediaItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [gridCols, setGridCols] = useState<number>(3);
  const [isPinching, setIsPinching] = useState(false);
  const pinchScale = useRef(new Animated.Value(1)).current;
  const pinchStartDist = useRef<number | null>(null);
  const pinchStartIdx = useRef<number>(1);
  const lastColAt = useRef(0);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedMap, setSelectedMap] = useState<Record<string, UnifiedMediaItem>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [hudVisible, setHudVisible] = useState(true);
  const previewListRef = useRef<FlatList<UnifiedMediaItem>>(null);

  const mountedRef = useRef(true);
  const tokenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      tokenRef.current += 1;
    };
  }, []);

  const cloudByMediaId = useMemo(() => {
    const idMap = new Map<string, CloudFile>();
    const nameSizeMap = new Map<string, CloudFile>();
    for (const f of cloudFiles) {
      if (kind === 'video' ? !f.mimeType.startsWith('video/') : !f.mimeType.startsWith('image/')) continue;
      if (f.sourceMediaId) idMap.set(f.sourceMediaId, f);
      if (f.size > 0) nameSizeMap.set(`${f.name.toLowerCase()}|${f.size}`, f);
    }
    return { idMap, nameSizeMap };
  }, [cloudFiles, kind]);

  const matchCloudFile = useCallback(
    (item: PhoneMediaItem): CloudFile | undefined =>
      cloudByMediaId.idMap.get(item.id) ??
      (item.size > 0 ? cloudByMediaId.nameSizeMap.get(`${(item.name || '').toLowerCase()}|${item.size}`) : undefined),
    [cloudByMediaId]
  );

  // Merge cloud-only items (already backed up or retrieved on a new device) cleanly into the same category
  const displayItems = useMemo<UnifiedMediaItem[]>(() => {
    const deviceMapped: UnifiedMediaItem[] = items.map((it) => ({
      ...it,
      cloudFile: matchCloudFile(it),
    }));

    const seenCloudIds = new Set(deviceMapped.map((d) => d.cloudFile?.id).filter(Boolean) as string[]);
    const cloudOnlyItems: UnifiedMediaItem[] = selectedBucket === null
      ? cloudFiles
          .filter((f) => {
            if (kind === 'video' ? !f.mimeType.startsWith('video/') : !f.mimeType.startsWith('image/')) return false;
            return !seenCloudIds.has(f.id);
          })
          .map((f) => ({
            id: `cloud_${f.id}`,
            uri: f.localPath || f.localThumbPath || '',
            name: f.name,
            mimeType: f.mimeType,
            size: f.size,
            dateAdded: f.createdAt,
            durationMs: 0,
            bucketId: 'cloud_vault',
            bucketName: 'Synced Cloud',
            cloudFile: f,
            cloudOnly: true,
          }))
      : [];

    const combined = [...deviceMapped, ...cloudOnlyItems];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return combined;
    return combined.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        (it.bucketName || '').toLowerCase().includes(q)
    );
  }, [items, matchCloudFile, selectedBucket, cloudFiles, kind, searchQuery]);

  const loadInitial = useCallback(
    async (bucketId: string | null) => {
      if (Platform.OS !== 'android') {
        setPermChecked(true);
        return;
      }
      const myToken = ++tokenRef.current;
      setLoading(true);
      setLoadError(null);
      try {
        const perm = await nativeFiles.getMediaPermissionStatus();
        if (!mountedRef.current || tokenRef.current !== myToken) return;
        const st = kind === 'video' ? perm.videos : perm.photos;
        const canAsk = kind === 'video' ? perm.videosCanAskAgain : perm.photosCanAskAgain;
        const granted = kind === 'video' ? perm.videosGranted : perm.photosGranted;
        const hasRows = kind === 'video' ? (perm.videosHasItems ?? true) : (perm.photosHasItems ?? true);

        setPermState(st);
        setCanAskAgain(canAsk);
        setHasAccessibleItems(hasRows);
        setPermDiagnostic(perm.diagnostic || '');
        setPermChecked(true);

        if (!granted) {
          setItems([]);
          setBuckets([]);
          setHasMore(false);
          setTotalCount(0);
          return;
        }

        const [bRes, page] = await Promise.all([
          nativeFiles.queryPhoneBuckets(kind).catch(() => []),
          nativeFiles.queryPhoneMedia(kind, bucketId, 0, PAGE_SIZE),
        ]);
        if (!mountedRef.current || tokenRef.current !== myToken) return;
        setBuckets(bRes);
        setItems(page.items);
        setHasMore(page.hasMore);
        setTotalCount(page.totalCount);
        setHasAccessibleItems(page.items.length > 0 || page.totalCount > 0 || hasRows);
      } catch (e) {
        if (mountedRef.current && tokenRef.current === myToken) {
          const msg = e instanceof Error ? e.message : 'Android MediaStore query failed.';
          setLoadError(msg);
          setItems([]);
        }
      } finally {
        if (mountedRef.current && tokenRef.current === myToken) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [kind]
  );

  useEffect(() => {
    setSelectedBucket(null);
    setSelectedMap({});
    setSelectMode(false);
    setPreviewId(null);
    void loadInitial(null);
  }, [kind, loadInitial]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void loadInitial(selectedBucket);
    });
    return () => sub.remove();
  }, [loadInitial, selectedBucket]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (previewId) {
        setPreviewId(null);
        return true;
      }
      if (selectMode) {
        setSelectMode(false);
        setSelectedMap({});
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [previewId, selectMode]);

  async function loadMore() {
    if (loading || loadingMore || !hasMore) return;
    const myToken = tokenRef.current;
    setLoadingMore(true);
    try {
      const page = await nativeFiles.queryPhoneMedia(kind, selectedBucket, items.length, PAGE_SIZE);
      if (!mountedRef.current || tokenRef.current !== myToken) return;
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const extra = page.items.filter((x) => !seen.has(x.id));
        return [...prev, ...extra];
      });
      setHasMore(page.hasMore);
      setTotalCount(page.totalCount);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not load next page.', 'error');
    } finally {
      if (mountedRef.current && tokenRef.current === myToken) setLoadingMore(false);
    }
  }

  async function handleGrantMedia() {
    try {
      const startedAt = Date.now();
      const res = await nativeFiles.requestMediaPermission('both');
      const elapsed = Date.now() - startedAt;
      await loadInitial(selectedBucket);
      const hasPhotosAccess = res.photos === 'granted' || (res.photosHasItems ?? false);
      const hasVideosAccess = res.videos === 'granted' || (res.videosHasItems ?? false);
      const targetOk = kind === 'video' ? hasVideosAccess : hasPhotosAccess;
      if (!targetOk && elapsed < 400) {
        Alert.alert(
          'Refresh Photos & Videos Permission',
          'Android kept Photos blocked while Videos is allowed, so it skipped the prompt.\n\nTo fix it in Android Settings:\n1. Tap Open Settings\n2. Open Permissions → Photos and videos\n3. Tap "Don\'t allow", then tap "Always allow all"\n4. Return to PattuVault',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: () => void Linking.openSettings() },
          ]
        );
      }
    } catch {
      showToast('Could not open Photos & Videos permission dialog.', 'error');
    }
  }

  const toggleItem = useCallback((item: UnifiedMediaItem) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[item.id]) delete next[item.id];
      else next[item.id] = item;
      const count = Object.keys(next).length;
      if (count === 0) setSelectMode(false);
      else setSelectMode(true);
      return next;
    });
  }, []);

  const handleTilePress = useCallback(
    (item: UnifiedMediaItem) => {
      if (selectMode) {
        toggleItem(item);
        return;
      }
      setHudVisible(true);
      setPreviewId(item.id);
    },
    [selectMode, toggleItem]
  );

  const handleTileLongPress = useCallback(
    (item: UnifiedMediaItem) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      toggleItem(item);
    },
    [toggleItem]
  );

  const selectedItems = useMemo(() => Object.values(selectedMap), [selectedMap]);
  const selectedDeviceItems = useMemo(
    () => selectedItems.filter((it) => !it.cloudOnly),
    [selectedItems]
  );
  const selectedTotalBytes = useMemo(
    () => selectedItems.reduce((sum, x) => sum + Math.max(0, x.size || 0), 0),
    [selectedItems]
  );

  const uploadPreviewCounts = useMemo(() => {
    let newCount = 0;
    let alreadyCount = 0;
    for (const it of selectedDeviceItems) {
      if (it.cloudFile?.uploadStatus === 'backed_up') alreadyCount += 1;
      else newCount += 1;
    }
    return { newCount, alreadyCount };
  }, [selectedDeviceItems]);

  function selectAllVisible() {
    if (!displayItems.length) return;
    const next: Record<string, UnifiedMediaItem> = { ...selectedMap };
    for (const it of displayItems) next[it.id] = it;
    setSelectedMap(next);
    setSelectMode(true);
  }

  function deselectAll() {
    setSelectedMap({});
    setSelectMode(false);
  }

  function confirmQueueSelected() {
    const queueCandidates = selectedDeviceItems.filter((it) => !it.cloudFile || it.cloudFile.uploadStatus !== 'backed_up');
    const res = addPhoneMediaToQueue(queueCandidates, null);
    setConfirmOpen(false);
    deselectAll();
    if (res.added > 0) {
      showToast(
        res.skipped > 0
          ? `Added ${res.added} item(s) to Upload Queue (${res.skipped} duplicate skipped).`
          : `Added ${res.added} ${kind === 'video' ? 'video' : 'photo'}(s) to Upload Queue.`,
        'ok'
      );
      onGoToQueue();
    } else {
      showToast('Selected items are already in PattuVault.', 'info');
    }
  }

  // Smooth pinch-in / pinch-out grid zoom
  const touchDist = (e: GestureResponderEvent) => {
    const t = e.nativeEvent.touches;
    if (t.length < 2) return null;
    const dx = t[0].pageX - t[1].pageX;
    const dy = t[0].pageY - t[1].pageY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const onGridTouchStart = (e: GestureResponderEvent) => {
    if (e.nativeEvent.touches.length >= 2) {
      const d = touchDist(e);
      if (d !== null) {
        pinchStartDist.current = d;
        pinchStartIdx.current = Math.max(0, GRID_STOPS.indexOf(gridCols as (typeof GRID_STOPS)[number]));
        setIsPinching(true);
      }
    }
  };

  const onGridTouchMove = (e: GestureResponderEvent) => {
    if (e.nativeEvent.touches.length < 2) return;
    if (!isPinching) setIsPinching(true);
    const d = touchDist(e);
    if (d === null || pinchStartDist.current === null) return;
    const ratio = d / Math.max(10, pinchStartDist.current);
    pinchScale.setValue(Math.max(0.88, Math.min(1.12, 1 + (ratio - 1) * 0.35)));
    const delta = Math.round(-Math.log2(ratio) * 2.0);
    const nextIdx = Math.max(0, Math.min(GRID_STOPS.length - 1, pinchStartIdx.current + delta));
    const nextCol = GRID_STOPS[nextIdx];
    const now = Date.now();
    if (nextCol !== gridCols && now - lastColAt.current > 140) {
      lastColAt.current = now;
      LayoutAnimation.configureNext({ duration: 190, update: { type: LayoutAnimation.Types.easeInEaseOut } });
      setGridCols(nextCol);
      Haptics.selectionAsync().catch(() => {});
    }
  };

  const onGridTouchEnd = (e: GestureResponderEvent) => {
    if (e.nativeEvent.touches.length < 2 && isPinching) {
      pinchStartDist.current = null;
      setIsPinching(false);
      Animated.spring(pinchScale, { toValue: 1, useNativeDriver: true, damping: 16, stiffness: 220 }).start();
    }
  };

  // Preview actions
  const previewIndex = previewId ? displayItems.findIndex((x) => x.id === previewId) : -1;
  const previewItem = previewIndex >= 0 ? displayItems[previewIndex] : null;

  useEffect(() => {
    if (!previewItem?.cloudFile) return;
    const cf = previewItem.cloudFile;
    if (!cf.localPath && cf.uploadStatus === 'backed_up' && !downloads[cf.id]) {
      void downloadFile(cf.id).catch(() => {});
    }
  }, [previewItem?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function shareMediaItem(item: UnifiedMediaItem) {
    try {
      let local = item.cloudFile?.localPath || (item.cloudOnly ? null : item.uri);
      if (!local && item.cloudFile) {
        local = await downloadFile(item.cloudFile.id);
      }
      if (!local) return showToast('Download this item first to share.', 'error');
      let sharePath = local;
      if (Platform.OS === 'android' && sharePath.startsWith('content://')) {
        const staged = await nativeFiles.stageContentUri(sharePath, item.name);
        sharePath = staged.path;
      }
      await nativeFiles.shareMultipleFiles([{ path: sharePath, mimeType: item.mimeType }], item.name);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not share item.', 'error');
    }
  }

  async function setAsWallpaper(item: UnifiedMediaItem) {
    try {
      let local = item.cloudFile?.localPath || item.uri;
      if (!local && item.cloudFile) local = await downloadFile(item.cloudFile.id) ?? '';
      if (!local) return showToast('Image is unavailable locally.', 'error');
      let filePath = local;
      if (Platform.OS === 'android' && filePath.startsWith('content://')) {
        const staged = await nativeFiles.stageContentUri(filePath, item.name);
        filePath = staged.path;
      }
      Alert.alert('Set as wallpaper', 'Apply this photo to:', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Home screen', onPress: () => void nativeFiles.setWallpaper(filePath, 'home').then(() => showToast('Wallpaper updated.', 'ok')).catch((e) => showToast(e.message, 'error')) },
        { text: 'Lock screen', onPress: () => void nativeFiles.setWallpaper(filePath, 'lock').then(() => showToast('Wallpaper updated.', 'ok')).catch((e) => showToast(e.message, 'error')) },
        { text: 'Both', onPress: () => void nativeFiles.setWallpaper(filePath, 'both').then(() => showToast('Wallpaper updated.', 'ok')).catch((e) => showToast(e.message, 'error')) },
      ]);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not set wallpaper.', 'error');
    }
  }

  function confirmDeleteCloudItem(cf: CloudFile) {
    Alert.alert(
      `Remove "${cf.name}" from PattuVault?`,
      cf.telegramMessageId
        ? 'Deletes this backed-up message from Telegram storage. Your original device photo/video stays untouched.'
        : 'Removes this queued entry from PattuVault. Your device copy stays untouched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setPreviewId(null);
            await deleteFiles([cf.id], true);
            showToast('Removed from PattuVault.', 'ok');
          },
        },
      ]
    );
  }

  const gap = 2;
  const tileSize = Math.floor((windowWidth - gap * (gridCols - 1)) / gridCols);
  const mediaLabel = kind === 'video' ? 'Videos' : 'Photos';
  const uploadCtaTitle =
    kind === 'video'
      ? `Upload Selected Videos (${selectedItems.length})`
      : `Upload Selected Photos (${selectedItems.length})`;

  // 1. Permission Denied / Permanently Denied (when user has no access yet and no cloud items)
  if (permChecked && permState !== 'granted' && permState !== 'partial' && displayItems.length === 0) {
    return (
      <ScrollView
        overScrollMode="always"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void loadInitial(selectedBucket); }} tintColor={accents.storage} />}
        contentContainerStyle={{ flexGrow: 1, padding: 18, justifyContent: 'center', paddingBottom: insets.bottom + 120 }}
      >
        <Card pad={22} r={24}>
          <View style={{ alignItems: 'center', gap: 10 }}>
            <Ionicons name={kind === 'video' ? 'videocam-off-outline' : 'images-outline'} size={44} color={accents.storage} />
            <T v="h2" style={{ textAlign: 'center' }}>Photos & Videos Permission Needed</T>
            <T v="small" style={{ textAlign: 'center', lineHeight: 20 }}>
              {permState === 'permanently_denied'
                ? 'Android blocked Photos and videos permission. Open App Settings to allow access.'
                : 'Allow Photos & Videos access so PattuVault can display your device photos and videos directly here. Nothing is uploaded until you choose it.'}
            </T>
            <View style={{ alignSelf: 'stretch', gap: 8, marginTop: 8 }}>
              <Button
                title={canAskAgain ? 'Allow Photos & Videos' : 'Open Android Settings'}
                icon="shield-checkmark-outline"
                onPress={() => void (canAskAgain ? handleGrantMedia() : Linking.openSettings())}
              />
              <Button
                title="Open App Settings"
                icon="settings-outline"
                variant="soft"
                onPress={() => void Linking.openSettings()}
              />
              <Button
                title={`Pick ${mediaLabel}`}
                icon="add-circle-outline"
                variant="ghost"
                onPress={() => void handlePickManualMedia()}
              />
            </View>
            {permDiagnostic ? (
              <T v="cap" c={colors.muted} style={{ textAlign: 'center', marginTop: 4 }}>{permDiagnostic}</T>
            ) : null}
          </View>
        </Card>
      </ScrollView>
    );
  }

  async function handlePickManualMedia() {
    try {
      const count = await addPickedFiles(null, 'photos', kind === 'video' ? 'video/*' : 'image/*');
      if (count > 0) {
        showToast(`Added ${count} ${kind === 'video' ? 'video' : 'photo'}(s) to Upload Queue.`, 'ok');
        onGoToQueue();
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : `Could not pick ${kind === 'video' ? 'video' : 'photo'}.`, 'error');
    }
  }

  // 2. Real MediaStore Error State (never hide errors behind empty text)
  if (loadError && items.length === 0 && !loading) {
    return (
      <ScrollView
        overScrollMode="always"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void loadInitial(selectedBucket); }} tintColor={accents.storage} />}
        contentContainerStyle={{ flexGrow: 1, padding: 18, justifyContent: 'center', paddingBottom: insets.bottom + 120 }}
      >
        <Card pad={22} r={24} tint={colors.danger}>
          <View style={{ alignItems: 'center', gap: 10 }}>
            <Ionicons name="alert-circle-outline" size={44} color={colors.danger} />
            <T v="h2" style={{ textAlign: 'center' }}>Could Not Load {mediaLabel}</T>
            <T v="small" c={colors.ink2} style={{ textAlign: 'center', lineHeight: 19 }}>{loadError}</T>
            <View style={{ alignSelf: 'stretch', gap: 8, marginTop: 8 }}>
              <Button title="Retry" icon="refresh" accent={colors.danger} onPress={() => void loadInitial(selectedBucket)} />
              <Button title="Check Permissions" variant="soft" onPress={() => void handleGrantMedia()} />
            </View>
          </View>
        </Card>
      </ScrollView>
    );
  }

  // 3. Partial access active with 0 selected photos/videos: show recovery UI instead of misleading "No photos found"
  if (permChecked && permState === 'partial' && items.length === 0 && displayItems.length === 0 && !loading) {
    return (
      <ScrollView
        overScrollMode="always"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void loadInitial(selectedBucket); }} tintColor={accents.storage} />}
        contentContainerStyle={{ flexGrow: 1, padding: 18, justifyContent: 'center', paddingBottom: insets.bottom + 120 }}
      >
        <Card pad={22} r={24}>
          <View style={{ alignItems: 'center', gap: 10 }}>
            <Ionicons name="shield-half-outline" size={44} color={colors.warn} />
            <T v="h2" style={{ textAlign: 'center' }}>Limited Photos & Videos Access</T>
            <T v="small" style={{ textAlign: 'center', lineHeight: 20 }}>
              Android is currently allowing only partial access (0 {mediaLabel.toLowerCase()} visible). Tap below to grant full Photos & Videos access:
            </T>
            <View style={{ alignSelf: 'stretch', backgroundColor: colors.fill, borderRadius: 14, padding: 12, gap: 4 }}>
              <T v="cap" c={colors.ink2}>1. Tap Allow Photos & Videos and choose Always allow all</T>
              <T v="cap" c={colors.ink2}>2. If Settings already shows "Always allow all", switch to "Don't allow" then back to "Always allow all"</T>
              <T v="cap" c={colors.ink2}>3. Return to PattuVault — your library loads automatically</T>
            </View>
            <View style={{ alignSelf: 'stretch', gap: 8, marginTop: 6 }}>
              <Button
                title="Allow Photos & Videos"
                icon="shield-checkmark-outline"
                accent="#3B4FF5"
                onPress={() => void handleGrantMedia()}
              />
              <Button
                title="Open App Settings"
                icon="settings-outline"
                variant="soft"
                onPress={() => {
                  showToast('Set Photos and videos permission to "Always allow all"', 'info');
                  void Linking.openSettings();
                }}
              />
              <Button
                title={`Pick ${mediaLabel}`}
                icon="add-circle-outline"
                variant="ghost"
                onPress={() => void handlePickManualMedia()}
              />
            </View>
            {permDiagnostic ? (
              <T v="cap" c={colors.muted} style={{ textAlign: 'center', marginTop: 4 }}>{permDiagnostic}</T>
            ) : null}
          </View>
        </Card>
      </ScrollView>
    );
  }

  return (
    <View
      style={{ flex: 1 }}
      onTouchStart={onGridTouchStart}
      onTouchMove={onGridTouchMove}
      onTouchEnd={onGridTouchEnd}
      onTouchCancel={onGridTouchEnd}
    >
      {/* Permission warning banner when partial access is active or permission denied while showing cloud items */}
      {(permState === 'partial' || (permChecked && permState !== 'granted')) && (
        <View
          style={{
            marginHorizontal: 14,
            marginBottom: 8,
            borderRadius: 16,
            paddingHorizontal: 12,
            paddingVertical: 9,
            backgroundColor: withAlpha(colors.warn, 0.14),
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Ionicons name="shield-half-outline" size={18} color={colors.warn} />
          <T v="cap" c={colors.ink} style={{ flex: 1 }}>
            {permState === 'partial'
              ? hasAccessibleItems
                ? 'Partial Photos & Videos access active · showing selected items'
                : 'Limited Photos & Videos access (0 items selected)'
              : 'Photos & Videos permission needed to show device media'}
          </T>
          <Button
            title="Allow"
            small
            variant="soft"
            accent={colors.warn}
            onPress={() => void handleGrantMedia()}
          />
          {permState === 'partial' && (
            <Button
              title="Settings"
              small
              variant="ghost"
              accent={colors.warn}
              onPress={() => void Linking.openSettings()}
            />
          )}
        </View>
      )}

      {/* Selection bar + Album filter chips inside the category */}
      <View style={{ paddingHorizontal: 14, paddingBottom: 8, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <T v="cap" c={colors.muted} style={{ flex: 1 }} numberOfLines={1}>
            {selectedItems.length > 0
              ? `${selectedItems.length} selected · ${formatBytes(selectedTotalBytes)}`
              : `${totalCount || displayItems.length} ${mediaLabel.toLowerCase()} · Tap to preview, hold to select`}
          </T>
          <Button
            title={selectedItems.length === displayItems.length && displayItems.length > 0 ? 'Deselect All' : 'Select All'}
            small
            variant="soft"
            accent={accents.storage}
            onPress={() => {
              if (selectedItems.length === displayItems.length && displayItems.length > 0) deselectAll();
              else selectAllVisible();
            }}
            disabled={!displayItems.length}
          />
          {selectedItems.length > 0 && (
            <Button title="Clear" small variant="ghost" onPress={deselectAll} />
          )}
        </View>

        {buckets.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
            <Pressable
              onPress={() => { setSelectedBucket(null); void loadInitial(null); }}
              style={{
                paddingHorizontal: 12,
                height: 30,
                borderRadius: 15,
                justifyContent: 'center',
                backgroundColor: selectedBucket === null ? colors.ink : colors.fill,
              }}
            >
              <T v="cap" c={selectedBucket === null ? '#fff' : colors.ink2}>All ({totalCount || displayItems.length})</T>
            </Pressable>
            {buckets.map((b) => {
              const on = selectedBucket === b.id;
              return (
                <Pressable
                  key={b.id}
                  onPress={() => { setSelectedBucket(b.id); void loadInitial(b.id); }}
                  style={{
                    paddingHorizontal: 12,
                    height: 30,
                    borderRadius: 15,
                    justifyContent: 'center',
                    backgroundColor: on ? accents.storage : colors.fill,
                  }}
                >
                  <T v="cap" c={on ? '#fff' : colors.ink2}>{b.name} ({b.count})</T>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </View>

      {loading && items.length === 0 ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size="large" color={accents.storage} />
          <T v="small" style={{ marginTop: 10 }}>Loading {mediaLabel.toLowerCase()}…</T>
        </View>
      ) : (
        <Animated.View style={{ flex: 1, transform: [{ scale: pinchScale }] }}>
          <FlatList
            key={`media-grid-${kind}-${gridCols}`}
            data={displayItems}
            keyExtractor={(it) => it.id}
            numColumns={gridCols}
            scrollEnabled={!isPinching}
            overScrollMode="always"
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => { setRefreshing(true); void loadInitial(selectedBucket); }}
                tintColor={accents.storage}
              />
            }
            removeClippedSubviews
            initialNumToRender={18}
            maxToRenderPerBatch={12}
            windowSize={5}
            onEndReached={() => void loadMore()}
            onEndReachedThreshold={0.45}
            columnWrapperStyle={{ gap, marginBottom: gap }}
            contentContainerStyle={{
              flexGrow: 1,
              paddingBottom: insets.bottom + (selectedItems.length > 0 ? 168 : 115),
            }}
            ListFooterComponent={
              loadingMore ? (
                <View style={{ padding: 16, alignItems: 'center' }}>
                  <ActivityIndicator color={accents.storage} />
                </View>
              ) : null
            }
            ListEmptyComponent={
              <View style={{ padding: 28, alignItems: 'center', marginTop: 28 }}>
                <Ionicons name={kind === 'video' ? 'videocam-outline' : 'images-outline'} size={44} color={colors.muted} />
                <T v="h3" style={{ marginTop: 12 }}>No {mediaLabel.toLowerCase()} found</T>
                <T v="small" style={{ textAlign: 'center', marginTop: 4, lineHeight: 19 }}>
                  {permState === 'partial'
                    ? `Only selected items are accessible under Android's partial permission. Tap "Select more" above to pick ${mediaLabel.toLowerCase()}.`
                    : `No accessible ${mediaLabel.toLowerCase()} in this folder.`}
                </T>
                {permState === 'partial' ? (
                  <View style={{ marginTop: 14, flexDirection: 'row', gap: 8 }}>
                    <Button title="Allow Photos & Videos" small onPress={() => void handleGrantMedia()} />
                    <Button title="Settings" small variant="soft" onPress={() => void Linking.openSettings()} />
                  </View>
                ) : (
                  <View style={{ marginTop: 14, gap: 8, alignItems: 'center' }}>
                    <Button title={`Pick ${mediaLabel}`} small variant="soft" onPress={() => void handlePickManualMedia()} />
                  </View>
                )}
                {permDiagnostic ? (
                  <T v="cap" c={colors.muted} style={{ textAlign: 'center', marginTop: 10 }}>{permDiagnostic}</T>
                ) : null}
              </View>
            }
            renderItem={({ item }) => (
              <MediaGridTile
                item={item}
                kind={kind}
                size={tileSize}
                selectMode={selectMode}
                selected={!!selectedMap[item.id]}
                backedUp={item.cloudFile?.uploadStatus === 'backed_up'}
                uploadStatus={item.cloudFile?.uploadStatus}
                onPress={handleTilePress}
                onLongPress={handleTileLongPress}
                onToggleCheck={toggleItem}
              />
            )}
          />
        </Animated.View>
      )}

      {selectedItems.length > 0 && (
        <View
          style={{
            position: 'absolute',
            left: 14,
            right: 14,
            bottom: Math.max(insets.bottom, 10) + 84,
            zIndex: 42,
            elevation: 18,
            flexDirection: 'row',
            gap: 8,
          }}
        >
          <View style={{ flex: 1 }}>
            <Button
              title={uploadCtaTitle}
              icon="cloud-upload"
              accent="#3B4FF5"
              onPress={() => setConfirmOpen(true)}
            />
          </View>
        </View>
      )}

      {/* Upload confirmation sheet */}
      <Sheet visible={confirmOpen} onClose={() => setConfirmOpen(false)} title={`Upload Selected ${mediaLabel}`}>
        <T v="small" style={{ lineHeight: 19, marginBottom: 12 }}>
          Selected {selectedItems.length} {kind === 'video' ? 'video' : 'photo'}(s) totaling {formatBytes(selectedTotalBytes)}. Original phone files are always preserved.
        </T>
        <Card pad={12} r={18} style={{ marginBottom: 12 }}>
          <T v="h3">{uploadPreviewCounts.newCount} new item(s) will enter Upload Queue</T>
          {uploadPreviewCounts.alreadyCount > 0 ? (
            <T v="small" c={colors.warn} style={{ marginTop: 4 }}>
              {uploadPreviewCounts.alreadyCount} item(s) already backed up will be skipped safely.
            </T>
          ) : null}
          <View style={{ marginTop: 8, gap: 4 }}>
            {selectedItems.slice(0, 4).map((it) => (
              <T key={it.id} v="cap" c={colors.ink2} numberOfLines={1}>
                • {it.name} ({formatBytes(it.size)})
              </T>
            ))}
            {selectedItems.length > 4 ? (
              <T v="cap" c={colors.muted}>+{selectedItems.length - 4} more item(s)</T>
            ) : null}
          </View>
        </Card>
        <View style={{ gap: 8 }}>
          <Button
            title={kind === 'video' ? 'Upload Selected Videos' : 'Upload Selected Photos'}
            icon="cloud-upload-outline"
            accent="#3B4FF5"
            disabled={uploadPreviewCounts.newCount === 0}
            onPress={confirmQueueSelected}
          />
          <Button title="Cancel" variant="ghost" onPress={() => setConfirmOpen(false)} />
        </View>
      </Sheet>

      {/* Full-screen horizontal swipeable preview */}
      <Modal visible={!!previewItem} transparent animationType="fade" onRequestClose={() => setPreviewId(null)}>
        <View style={{ flex: 1, backgroundColor: '#05070B' }}>
          <FlatList
            ref={previewListRef}
            data={displayItems}
            keyExtractor={(item) => item.id}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={previewIndex >= 0 ? previewIndex : 0}
            windowSize={3}
            getItemLayout={(_, index) => ({ length: windowWidth, offset: windowWidth * index, index })}
            onScrollToIndexFailed={() => {}}
            onMomentumScrollEnd={(e) => {
              const idx = Math.round(e.nativeEvent.contentOffset.x / Math.max(1, windowWidth));
              const next = displayItems[idx];
              if (next && next.id !== previewId) setPreviewId(next.id);
            }}
            renderItem={({ item }) => {
              const mediaUri = item.cloudFile?.localPath || item.uri;
              const dl = item.cloudFile ? downloads[item.cloudFile.id] : undefined;
              return (
                <Pressable
                  onPress={() => setHudVisible((v) => !v)}
                  style={{ width: windowWidth, height: windowHeight, alignItems: 'center', justifyContent: 'center' }}
                >
                  {mediaUri ? (
                    kind === 'video' ? (
                      <PhoneVideoPlayer key={item.id} uri={mediaUri} active={item.id === previewId} />
                    ) : (
                      <Image source={{ uri: toUri(mediaUri) }} resizeMode="contain" style={{ width: '100%', height: '100%' }} />
                    )
                  ) : dl?.status === 'downloading' ? (
                    <View style={{ alignItems: 'center', gap: 12, width: '74%' }}>
                      <ActivityIndicator size="large" color="#fff" />
                      <T v="small" c="#fff">Downloading from Telegram… {Math.round(dl.progress * 100)}%</T>
                      <Bar value={dl.progress} color={accents.storage} height={6} />
                    </View>
                  ) : item.cloudFile ? (
                    <View style={{ alignItems: 'center', gap: 12 }}>
                      <Ionicons name={kind === 'video' ? 'videocam-outline' : 'image-outline'} size={44} color="#8E99A8" />
                      <T v="small" c="#fff">Stored in Telegram cloud</T>
                      <Button title="Download now" small onPress={() => void downloadFile(item.cloudFile!.id)} />
                    </View>
                  ) : null}
                </Pressable>
              );
            }}
          />

          {hudVisible && previewItem && (
            <>
              <View
                pointerEvents="box-none"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  paddingTop: insets.top + 10,
                  paddingHorizontal: 14,
                  paddingBottom: 14,
                  backgroundColor: 'rgba(5,7,11,0.58)',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <IconButton icon="chevron-back" color="#fff" glass={false} onPress={() => setPreviewId(null)} />
                <View style={{ flex: 1 }}>
                  <T v="h3" c="#fff" numberOfLines={1}>{previewItem.name}</T>
                  <T v="cap" c="#CBD5E1">
                    {previewItem.bucketName} · {formatBytes(previewItem.size)}
                  </T>
                </View>
                <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.14)' }}>
                  <T v="cap" c="#fff">{previewIndex + 1} / {displayItems.length}</T>
                </View>
              </View>

              <View
                pointerEvents="box-none"
                style={{
                  position: 'absolute',
                  left: 12,
                  right: 12,
                  bottom: insets.bottom + 14,
                  borderRadius: 24,
                  backgroundColor: 'rgba(18,22,32,0.86)',
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.14)',
                  paddingVertical: 10,
                  paddingHorizontal: 8,
                }}
              >
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, justifyContent: 'space-around', alignItems: 'center', gap: 6 }}>
                  <Pressable onPress={() => toggleItem(previewItem)} style={{ alignItems: 'center', paddingHorizontal: 10 }}>
                    <Ionicons name={selectedMap[previewItem.id] ? 'checkmark-circle' : 'checkmark-circle-outline'} size={22} color={selectedMap[previewItem.id] ? '#818CF8' : '#fff'} />
                    <T v="cap" c="#fff" style={{ marginTop: 3, fontSize: 10 }}>
                      {selectedMap[previewItem.id] ? 'Selected' : 'Select'}
                    </T>
                  </Pressable>

                  {!previewItem.cloudOnly && (!previewItem.cloudFile || previewItem.cloudFile.uploadStatus !== 'backed_up') && (
                    <Pressable
                      onPress={() => {
                        const res = addPhoneMediaToQueue([previewItem], null);
                        if (res.added > 0) {
                          showToast('Added to Upload Queue.', 'ok');
                          setPreviewId(null);
                          onGoToQueue();
                        }
                      }}
                      style={{ alignItems: 'center', paddingHorizontal: 10 }}
                    >
                      <Ionicons name="cloud-upload-outline" size={22} color="#fff" />
                      <T v="cap" c="#fff" style={{ marginTop: 3, fontSize: 10 }}>Back up</T>
                    </Pressable>
                  )}

                  <Pressable onPress={() => void shareMediaItem(previewItem)} style={{ alignItems: 'center', paddingHorizontal: 10 }}>
                    <Ionicons name="share-outline" size={22} color="#fff" />
                    <T v="cap" c="#fff" style={{ marginTop: 3, fontSize: 10 }}>Share</T>
                  </Pressable>

                  {kind === 'photo' && Platform.OS === 'android' && (
                    <Pressable onPress={() => void setAsWallpaper(previewItem)} style={{ alignItems: 'center', paddingHorizontal: 10 }}>
                      <Ionicons name="phone-portrait-outline" size={22} color="#fff" />
                      <T v="cap" c="#fff" style={{ marginTop: 3, fontSize: 10 }}>Wallpaper</T>
                    </Pressable>
                  )}

                  {previewItem.cloudFile && (
                    <Pressable onPress={() => confirmDeleteCloudItem(previewItem.cloudFile!)} style={{ alignItems: 'center', paddingHorizontal: 10 }}>
                      <Ionicons name="trash-outline" size={22} color="#FF6B6B" />
                      <T v="cap" c="#FF6B6B" style={{ marginTop: 3, fontSize: 10 }}>Remove</T>
                    </Pressable>
                  )}
                </ScrollView>
              </View>
            </>
          )}
        </View>
      </Modal>
    </View>
  );
}
