import { Ionicons } from '@expo/vector-icons';
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  FlatList,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { DocumentsBrowser } from '../components/DocumentsBrowser';
import { PhoneMediaBrowser } from '../components/PhoneMediaBrowser';
import { performCommonBackup, retrieveAllFromTelegram } from '../services/autobackup';
import {
  CloudFile,
  DISPLAY_CAPACITY_BYTES,
  classifyMime,
  formatBytes,
  useCloudStorage,
} from '../state/cloudStorage';
import { StorageSectionKey, useUI } from '../state/ui';
import { accents, colors, shadow, withAlpha } from '../theme';
import { Bar, Button, Card, IconButton, Ring, T } from '../ui/kit';

const A = accents.storage;

const SECTIONS: { key: StorageSectionKey; label: string; icon: keyof typeof Ionicons.glyphMap; color: string }[] = [
  { key: 'photos', label: 'Photos', icon: 'images-outline', color: '#1C1C1E' },
  { key: 'videos', label: 'Videos', icon: 'videocam-outline', color: '#0A84FF' },
  { key: 'documents', label: 'Folders / Files', icon: 'folder-open-outline', color: '#3B4FF5' },
];

const fileTypeLabel = (mime: string): string => {
  const m = (mime || '').toLowerCase();
  if (m.startsWith('image/')) return 'Image';
  if (m.startsWith('video/')) return 'Video';
  if (m.startsWith('audio/')) return 'Audio';
  if (m.includes('pdf')) return 'PDF';
  if (m.includes('zip') || m.includes('archive') || m.includes('compressed')) return 'Archive';
  if (m.startsWith('text/') || m.includes('document') || m.includes('word') || m.includes('sheet')) return 'Document';
  return 'File';
};

function GlassPillButton({
  icon,
  badge,
  badgeColor,
  onPress,
  color = colors.ink,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  badge?: number;
  badgeColor?: string;
  onPress: () => void;
  color?: string;
}) {
  return (
    <Pressable onPress={onPress} hitSlop={8}>
      <View
        style={{
          height: 38,
          minWidth: 38,
          paddingHorizontal: 9,
          borderRadius: 19,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 5,
          backgroundColor: 'rgba(255,255,255,0.95)',
          borderWidth: 1,
          borderColor: 'rgba(15,23,42,0.09)',
          ...shadow(0.05, 8, 2),
        }}
      >
        <Ionicons name={icon} size={18} color={color} />
        {badge && badge > 0 ? (
          <View style={{ minWidth: 18, height: 18, borderRadius: 9, backgroundColor: badgeColor || '#3B4FF5', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}>
            <T v="cap" c="#fff" style={{ fontSize: 10, fontWeight: '800' }}>{badge > 99 ? '99+' : badge}</T>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

function SearchPill({
  value,
  onChangeText,
  placeholder = 'Search photos, videos or documents',
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        height: 42,
        borderRadius: 21,
        paddingHorizontal: 14,
        backgroundColor: '#F5F6FA',
        borderWidth: 1,
        borderColor: colors.line,
      }}
    >
      <Ionicons name="search-outline" size={18} color={colors.ink2} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        returnKeyType="search"
        style={{ flex: 1, fontSize: 14, fontWeight: '500', color: colors.ink, paddingVertical: 5 }}
      />
      {value.length > 0 ? (
        <Pressable onPress={() => onChangeText('')} hitSlop={8}>
          <Ionicons name="close-circle" size={18} color={colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

const StatusPill = ({ status }: { status: CloudFile['uploadStatus'] }) => {
  const cfg =
    status === 'backed_up'
      ? { label: 'Backed up', bg: withAlpha(colors.success, 0.14), fg: colors.success }
      : status === 'uploading'
        ? { label: 'Uploading', bg: withAlpha('#3B4FF5', 0.12), fg: '#3B4FF5' }
        : status === 'paused'
          ? { label: 'Paused', bg: withAlpha(colors.warn, 0.16), fg: colors.warn }
          : status === 'failed'
            ? { label: 'Failed', bg: withAlpha(colors.danger, 0.12), fg: colors.danger }
            : { label: 'Pending', bg: colors.fill, fg: colors.ink2 };
  return (
    <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: cfg.bg }}>
      <T v="cap" c={cfg.fg} style={{ fontSize: 10.5 }}>{cfg.label.toUpperCase()}</T>
    </View>
  );
};

const QueueOverallProgress = memo(function QueueOverallProgress({ items }: { items: CloudFile[] }) {
  const uploads = useCloudStorage((s) => s.uploads);
  if (!items.length) return null;
  let totalBytes = 0;
  let doneBytes = 0;
  for (const it of items) {
    const sz = Math.max(0, uploads[it.id]?.totalBytes || it.size || 0);
    totalBytes += sz;
    if (it.uploadStatus === 'backed_up') doneBytes += sz;
    else if (uploads[it.id]) doneBytes += Math.min(sz, uploads[it.id].uploadedBytes || 0);
  }
  const frac = totalBytes > 0 ? Math.min(1, doneBytes / totalBytes) : 0;
  return (
    <View style={{ marginTop: 10 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
        <T v="cap" c={colors.ink2}>OVERALL PROGRESS · {Math.round(frac * 100)}%</T>
        <T v="cap" c={colors.muted}>{formatBytes(doneBytes)} / {formatBytes(totalBytes)}</T>
      </View>
      <Bar value={frac} color="#3B4FF5" height={7} />
    </View>
  );
});

const QueueItemCard = memo(function QueueItemCard({
  item,
  onPause,
  onResume,
  onRetry,
  onCancel,
}: {
  item: CloudFile;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRetry: (id: string) => void;
  onCancel: (id: string) => void;
}) {
  const rt = useCloudStorage((s) => s.uploads[item.id]);
  const pct = item.uploadStatus === 'backed_up' ? 100 : rt ? Math.round(rt.progress * 100) : 0;
  const uploaded = item.uploadStatus === 'backed_up' ? item.size : rt?.uploadedBytes ?? 0;
  const remaining = Math.max(0, (rt?.totalBytes || item.size) - uploaded);
  return (
    <Card pad={14} r={22}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <T v="h3" numberOfLines={1}>{item.name}</T>
          <T v="cap" c={colors.muted}>{fileTypeLabel(item.mimeType)} · {formatBytes(item.size)}</T>
        </View>
        <StatusPill status={item.uploadStatus} />
      </View>
      <View style={{ marginTop: 10 }}>
        <Bar value={pct / 100} color={item.uploadStatus === 'failed' ? colors.danger : item.uploadStatus === 'backed_up' ? colors.success : '#3B4FF5'} height={7} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
          <T v="cap" c={colors.ink2}>{pct}% · {rt?.speedBps ? `${formatBytes(rt.speedBps)}/s` : '0 B/s'}</T>
          <T v="cap" c={colors.muted}>{formatBytes(uploaded)} / {formatBytes(remaining)} left</T>
        </View>
        {item.error ? <T v="small" c={colors.danger} style={{ marginTop: 4 }}>{item.error}</T> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        {(item.uploadStatus === 'uploading' || item.uploadStatus === 'pending') && (
          <Button title="Pause" icon="pause" small variant="soft" accent={colors.warn} onPress={() => onPause(item.id)} />
        )}
        {item.uploadStatus === 'paused' && (
          <Button title="Resume" icon="play" small variant="soft" accent={colors.success} onPress={() => onResume(item.id)} />
        )}
        {item.uploadStatus === 'failed' && (
          <Button title="Retry" icon="refresh" small variant="soft" accent={A} onPress={() => onRetry(item.id)} />
        )}
        {item.uploadStatus !== 'backed_up' && (
          <Button title="Cancel" icon="close" small variant="danger" onPress={() => onCancel(item.id)} />
        )}
      </View>
    </Card>
  );
});

function MemoryGauge({
  parts,
  usedLabel,
  availableLabel,
}: {
  parts: { label: string; color: string; value: number }[];
  usedLabel: string;
  availableLabel: string;
}) {
  const size = 180;
  const stroke = 17;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const active = parts.filter((part) => part.value > 0);
  const total = active.reduce((sum, part) => sum + part.value, 0);
  let offset = 0;

  return (
    <View style={{ alignItems: 'center', paddingTop: 10, paddingBottom: 6 }}>
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke="#EDF1FA" strokeWidth={stroke} fill="none" />
          {active.map((part, i) => {
            const frac = total > 0 ? part.value / total : 0;
            const len = Math.max(4, frac * c - (active.length > 1 ? 6 : 0));
            const el = (
              <Circle
                key={part.label + i}
                cx={size / 2}
                cy={size / 2}
                r={r}
                stroke={part.color}
                strokeWidth={stroke}
                fill="none"
                strokeLinecap="round"
                strokeDasharray={`${len} ${c}`}
                strokeDashoffset={-offset * c}
                rotation={-90}
                origin={`${size / 2}, ${size / 2}`}
              />
            );
            offset += frac;
            return el;
          })}
        </Svg>
        <View style={{ alignItems: 'center', paddingHorizontal: 18 }}>
          <T v="title" style={{ fontSize: 23 }} numberOfLines={1} adjustsFontSizeToFit>{usedLabel}</T>
          <T v="cap" c={colors.muted} style={{ marginTop: 2 }}>USED VOLUME</T>
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 8, marginTop: 14, width: '100%' }}>
        <View style={{ flex: 1, borderRadius: 14, backgroundColor: colors.fill, paddingVertical: 10, paddingHorizontal: 8, alignItems: 'center' }}>
          <T v="h3" c="#3B4FF5" numberOfLines={1} adjustsFontSizeToFit>{usedLabel}</T>
          <T v="cap" style={{ fontSize: 10 }}>USED</T>
        </View>
        <View style={{ flex: 1, borderRadius: 14, backgroundColor: colors.fill, paddingVertical: 10, paddingHorizontal: 8, alignItems: 'center' }}>
          <T v="h3" c={colors.success} numberOfLines={1} adjustsFontSizeToFit>{availableLabel}</T>
          <T v="cap" style={{ fontSize: 10 }}>AVAILABLE</T>
        </View>
        <View style={{ flex: 1, borderRadius: 14, backgroundColor: colors.fill, paddingVertical: 10, paddingHorizontal: 8, alignItems: 'center' }}>
          <T v="h3" numberOfLines={1}>100 TB</T>
          <T v="cap" style={{ fontSize: 10 }}>TOTAL CAP</T>
        </View>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10, width: '100%' }}>
        {parts.map((part) => (
          <View
            key={part.label}
            style={{
              width: '48%',
              flexGrow: 1,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              borderRadius: 12,
              backgroundColor: '#F7F8FC',
              borderWidth: 1,
              borderColor: colors.line,
              paddingHorizontal: 10,
              paddingVertical: 8,
            }}
          >
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: part.color }} />
            <T v="small" style={{ flex: 1, fontWeight: '600' }}>{part.label}</T>
            <T v="cap" c={colors.ink2}>{formatBytes(part.value)}</T>
          </View>
        ))}
      </View>
    </View>
  );
}

export function Storage() {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();

  const storageSection = useUI((s) => s.storageSection);
  const setStorageSection = useUI((s) => s.setStorageSection);
  const storageQueueOpen = useUI((s) => s.storageQueueOpen);
  const setStorageQueueOpen = useUI((s) => s.setStorageQueueOpen);
  const showToast = useUI((s) => s.showToast);
  const push = useUI((s) => s.push);
  const setTab = useUI((s) => s.setTab);

  const hydrated = useCloudStorage((s) => s.hydrated);
  const syncing = useCloudStorage((s) => s.syncing);
  const queueRunning = useCloudStorage((s) => s.queueRunning);
  const channelInfo = useCloudStorage((s) => s.channelInfo);
  const files = useCloudStorage((s) => s.files);

  const hydrate = useCloudStorage((s) => s.hydrate);
  const startBackup = useCloudStorage((s) => s.startBackup);
  const pauseUpload = useCloudStorage((s) => s.pauseUpload);
  const resumeUpload = useCloudStorage((s) => s.resumeUpload);
  const cancelUpload = useCloudStorage((s) => s.cancelUpload);
  const retryUpload = useCloudStorage((s) => s.retryUpload);
  const pauseAllUploads = useCloudStorage((s) => s.pauseAllUploads);
  const resumeAllUploads = useCloudStorage((s) => s.resumeAllUploads);
  const cancelAllUploads = useCloudStorage((s) => s.cancelAllUploads);
  const retryFailedUploads = useCloudStorage((s) => s.retryFailedUploads);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [statusOpen, setStatusOpen] = useState(false);
  const [retrieveBusy, setRetrieveBusy] = useState(false);

  const prevSectionRef = useRef<StorageSectionKey>(storageSection);
  const sectionSlideX = useRef(new Animated.Value(0)).current;
  const swipeContextRef = useRef({ storageSection, searchOpen, windowWidth, hasModal: false });
  swipeContextRef.current = {
    storageSection,
    searchOpen,
    windowWidth,
    hasModal: storageQueueOpen || statusOpen,
  };

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 180);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    const prevIdx = SECTIONS.findIndex((s) => s.key === prevSectionRef.current);
    const nextIdx = SECTIONS.findIndex((s) => s.key === storageSection);
    if (prevIdx !== nextIdx && prevIdx >= 0 && nextIdx >= 0) {
      sectionSlideX.setValue((nextIdx > prevIdx ? 1 : -1) * Math.min(72, windowWidth * 0.16));
      Animated.spring(sectionSlideX, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 240, mass: 0.8 }).start();
    }
    prevSectionRef.current = storageSection;
  }, [storageSection, sectionSlideX, windowWidth]);

  const storageSwipe = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (event, gesture) => {
        const ctx = swipeContextRef.current;
        if (ctx.searchOpen || ctx.hasModal) return false;
        const touches = event.nativeEvent.touches?.length ?? 1;
        return touches <= 1 && Math.abs(gesture.dx) >= 22 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.15;
      },
      onPanResponderMove: (_event, gesture) => {
        const ctx = swipeContextRef.current;
        if (ctx.searchOpen || ctx.hasModal) return;
        const idx = SECTIONS.findIndex((s) => s.key === ctx.storageSection);
        const atFirst = idx <= 0 && gesture.dx > 0;
        const damped = gesture.dx * (atFirst ? 0.15 : 0.48);
        sectionSlideX.setValue(Math.max(-160, Math.min(160, damped)));
      },
      onPanResponderRelease: (_event, gesture) => {
        const ctx = swipeContextRef.current;
        if (ctx.searchOpen || ctx.hasModal) {
          Animated.spring(sectionSlideX, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 240 }).start();
          return;
        }
        const longSlideLeft = gesture.dx <= -Math.max(140, ctx.windowWidth * 0.36);
        if (longSlideLeft && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 0.9) {
          setTab('money');
          return;
        }
        const triggered = (Math.abs(gesture.dx) >= 48 || Math.abs(gesture.vx) >= 0.38) && Math.abs(gesture.dx) > Math.abs(gesture.dy);
        if (triggered) {
          const curIdx = SECTIONS.findIndex((s) => s.key === ctx.storageSection);
          if (gesture.dx < 0) {
            if (curIdx >= SECTIONS.length - 1) {
              setTab('money');
              return;
            }
            if (curIdx >= 0) {
              setStorageSection(SECTIONS[curIdx + 1].key);
              return;
            }
          } else if (curIdx > 0) {
            setStorageSection(SECTIONS[curIdx - 1].key);
            return;
          }
        }
        Animated.spring(sectionSlideX, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 240 }).start();
      },
      onPanResponderTerminate: () => {
        Animated.spring(sectionSlideX, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 240 }).start();
      },
    })
  ).current;

  const stats = useMemo(() => {
    let used = 0;
    let pending = 0;
    let uploading = 0;
    let paused = 0;
    let failed = 0;
    let backedUp = 0;
    const by = { photo: 0, video: 0, doc: 0, other: 0 };
    for (const f of files) {
      const sz = Math.max(0, f.size || 0);
      used += sz;
      const grp = classifyMime(f.mimeType);
      if (grp === 'photo') by.photo += sz;
      else if (grp === 'video') by.video += sz;
      else if (grp === 'document') by.doc += sz;
      else by.other += sz;
      if (f.uploadStatus === 'backed_up') backedUp += 1;
      else if (f.uploadStatus === 'uploading') uploading += 1;
      else if (f.uploadStatus === 'paused') paused += 1;
      else if (f.uploadStatus === 'failed') failed += 1;
      else pending += 1;
    }
    return {
      used,
      available: Math.max(0, DISPLAY_CAPACITY_BYTES - used),
      pending,
      uploading,
      paused,
      failed,
      backedUp,
      queueTotal: pending + uploading + paused + failed,
      parts: [
        { label: 'Photos', color: '#5E72FF', value: by.photo },
        { label: 'Videos', color: '#3D8BFF', value: by.video },
        { label: 'Documents', color: '#12B76A', value: by.doc },
        { label: 'Other', color: '#F5CD47', value: by.other },
      ],
    };
  }, [files]);

  const queueItems = useMemo(
    () =>
      files
        .filter((f) => f.uploadStatus !== 'backed_up')
        .sort((a, b) => {
          const order = { uploading: 0, pending: 1, paused: 2, failed: 3, backed_up: 4 };
          return order[a.uploadStatus] - order[b.uploadStatus] || b.createdAt - a.createdAt;
        }),
    [files]
  );

  async function handleRetrieveAll() {
    setRetrieveBusy(true);
    try {
      const r = await retrieveAllFromTelegram();
      if (r.needsPassphrase) {
        push('backup');
        showToast(`Retrieved ${r.filesCount} cloud files. Enter backup password to restore app data.`, 'info');
      } else {
        showToast(`Synced ${r.filesCount} files (${formatBytes(r.totalBytes)}), ${r.vaultCount} passwords & ${r.moneyCount} money records.`, 'ok');
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not retrieve from Telegram.', 'error');
    } finally {
      setRetrieveBusy(false);
    }
  }

  function openMoreMenu() {
    Alert.alert('Storage Options', undefined, [
      { text: 'Upload Queue', onPress: () => setStorageQueueOpen(true) },
      { text: 'Storage Volume & Cloud Status', onPress: () => setStatusOpen(true) },
      {
        text: 'Back up All to Telegram',
        onPress: () =>
          void performCommonBackup()
            .then((r) => showToast(`Backed up ${r.filesCount} files, ${r.vaultCount} passwords & ${r.moneyCount} money records.`, 'ok'))
            .catch((e) => showToast(e.message, 'error')),
      },
      { text: 'Retrieve from Telegram', onPress: () => void handleRetrieveAll() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  const activeSection: StorageSectionKey =
    storageSection === 'videos' || storageSection === 'documents' ? storageSection : 'photos';

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Clean Storage Header */}
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 14, paddingBottom: 10, backgroundColor: '#FFFFFF', zIndex: 20 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 42 }}>
          <View style={{ flex: 1 }}>
            <T v="title" style={{ fontSize: 27 }}>Storage</T>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <GlassPillButton
              icon="cloud-upload-outline"
              badge={stats.queueTotal}
              badgeColor={stats.failed > 0 ? colors.danger : '#3B4FF5'}
              color={stats.queueTotal > 0 ? '#3B4FF5' : colors.ink}
              onPress={() => setStorageQueueOpen(true)}
            />
            <GlassPillButton icon="pie-chart-outline" color="#12B76A" onPress={() => setStatusOpen(true)} />
            <GlassPillButton icon="sparkles-outline" color="#6D5EF6" onPress={() => push('laddu')} />
            <GlassPillButton
              icon={searchOpen ? 'close' : 'search'}
              onPress={() => { setSearchOpen((v) => !v); if (searchOpen) setQuery(''); }}
            />
            <GlassPillButton icon="ellipsis-vertical" onPress={openMoreMenu} />
          </View>
        </View>

        {searchOpen && (
          <View style={{ marginTop: 8 }}>
            <SearchPill value={query} onChangeText={setQuery} />
          </View>
        )}

        {/* 4 Main Sections: Photos, Videos, Documents, Add File */}
        <View
          style={{
            flexDirection: 'row',
            gap: 4,
            marginTop: 10,
            padding: 4,
            borderRadius: 18,
            backgroundColor: colors.fill,
          }}
        >
          {SECTIONS.map((sec) => {
            const active = activeSection === sec.key;
            return (
              <Pressable
                key={sec.key}
                onPress={() => setStorageSection(sec.key)}
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 4,
                  height: 36,
                  paddingHorizontal: 5,
                  borderRadius: 14,
                  backgroundColor: active ? sec.color : 'transparent',
                }}
              >
                <Ionicons name={sec.icon} size={14} color={active ? '#fff' : colors.ink2} />
                <T
                  v="small"
                  c={active ? '#fff' : colors.ink2}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={{ fontWeight: '700', fontSize: 12 }}
                >
                  {sec.label}
                </T>
              </Pressable>
            );
          })}
        </View>

        {/* Live upload queue progress strip when items are queued or failed */}
        {stats.queueTotal > 0 && (
          <Pressable
            onPress={() => setStorageQueueOpen(true)}
            style={{
              marginTop: 8,
              borderRadius: 14,
              paddingHorizontal: 12,
              paddingVertical: 8,
              backgroundColor: withAlpha(stats.failed > 0 ? colors.danger : '#3B4FF5', 0.1),
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Ionicons
              name={stats.failed > 0 ? 'alert-circle' : 'cloud-upload'}
              size={17}
              color={stats.failed > 0 ? colors.danger : '#3B4FF5'}
            />
            <T v="cap" c={colors.ink} style={{ flex: 1, fontWeight: '700' }}>
              {queueRunning
                ? `Uploading in background · ${stats.pending + stats.uploading} left`
                : stats.failed > 0
                  ? `${stats.failed} upload(s) failed · ${stats.pending} pending`
                  : `${stats.queueTotal} item(s) waiting in Upload Queue`}
            </T>
            <T v="cap" c={stats.failed > 0 ? colors.danger : '#3B4FF5'} style={{ fontWeight: '800' }}>View Queue ›</T>
          </Pressable>
        )}
      </View>

      {/* Main Content Area: Photos | Videos | Documents */}
      <Animated.View style={{ flex: 1, transform: [{ translateX: sectionSlideX }] }} {...storageSwipe.panHandlers}>
        {activeSection === 'photos' && (
          <PhoneMediaBrowser
            kind="photo"
            searchQuery={debouncedQuery}
            onGoToQueue={() => setStorageQueueOpen(true)}
          />
        )}
        {activeSection === 'videos' && (
          <PhoneMediaBrowser
            kind="video"
            searchQuery={debouncedQuery}
            onGoToQueue={() => setStorageQueueOpen(true)}
          />
        )}
        {activeSection === 'documents' && (
          <DocumentsBrowser
            searchQuery={debouncedQuery}
            onGoToQueue={() => setStorageQueueOpen(true)}
          />
        )}
      </Animated.View>

      {/* Upload Queue Modal */}
      <Modal visible={storageQueueOpen} animationType="slide" onRequestClose={() => setStorageQueueOpen(false)}>
        <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 10 }}>
          <View style={{ paddingHorizontal: 16, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <IconButton icon="close" onPress={() => setStorageQueueOpen(false)} />
            <View style={{ flex: 1 }}>
              <T v="h2">Upload Queue</T>
              <T v="cap" c={colors.muted}>
                Pending: {stats.pending} · Uploading: {stats.uploading} · Failed: {stats.failed} · Saved: {stats.backedUp}
              </T>
            </View>
          </View>

          <FlatList
            data={queueItems}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingBottom: insets.bottom + 40, gap: 12 }}
            ListHeaderComponent={
              <Card pad={16} r={24}>
                <QueueOverallProgress items={queueItems} />
                <View style={{ gap: 8, marginTop: queueItems.length ? 14 : 0 }}>
                  <Button
                    title={queueRunning ? 'Uploading in background…' : 'Start / Resume Queue'}
                    icon="cloud-upload"
                    accent="#3B4FF5"
                    loading={queueRunning}
                    onPress={() => {
                      showToast('Uploading in background…', 'info');
                      void startBackup().catch((e) => showToast(e.message, 'error'));
                    }}
                  />
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <Button title="Pause All" icon="pause" small variant="soft" accent={colors.warn} onPress={() => void pauseAllUploads()} />
                    <Button title="Resume All" icon="play" small variant="soft" accent={colors.success} onPress={resumeAllUploads} />
                    <Button title="Retry Failed" icon="refresh" small variant="soft" accent={A} onPress={retryFailedUploads} />
                    <Button
                      title="Cancel All"
                      icon="close-circle-outline"
                      small
                      variant="danger"
                      onPress={() => {
                        Alert.alert('Cancel pending uploads?', 'Already backed-up files remain safe in Telegram.', [
                          { text: 'Keep', style: 'cancel' },
                          { text: 'Cancel All', style: 'destructive', onPress: () => void cancelAllUploads() },
                        ]);
                      }}
                    />
                  </View>
                </View>
              </Card>
            }
            ListEmptyComponent={
              <Card pad={26} r={24}>
                <View style={{ alignItems: 'center', gap: 8 }}>
                  <Ionicons name="checkmark-circle-outline" size={40} color={colors.success} />
                  <T v="h3">Upload queue is clear</T>
                  <T v="small" style={{ textAlign: 'center' }}>Select photos, videos, or documents to add them here for background Telegram backup.</T>
                </View>
              </Card>
            }
            renderItem={({ item }) => (
              <QueueItemCard
                item={item}
                onPause={(id) => void pauseUpload(id)}
                onResume={resumeUpload}
                onRetry={retryUpload}
                onCancel={(id) => void cancelUpload(id)}
              />
            )}
          />
        </View>
      </Modal>

      {/* Storage Volume & Cloud Status Modal */}
      <Modal visible={statusOpen} animationType="slide" onRequestClose={() => setStatusOpen(false)}>
        <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 10 }}>
          <View style={{ paddingHorizontal: 16, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <IconButton icon="close" onPress={() => setStatusOpen(false)} />
            <T v="h2" style={{ flex: 1 }}>Storage Status</T>
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 40, gap: 14 }}>
            <Card pad={14} r={22} tint={channelInfo?.ready ? colors.success : A}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: withAlpha(channelInfo?.ready ? colors.success : A, 0.14), alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="paper-plane" size={20} color={channelInfo?.ready ? colors.success : A} />
                </View>
                <View style={{ flex: 1 }}>
                  <T v="h3">{channelInfo?.title || 'PattuVault Storage'}</T>
                  <T v="small" c={channelInfo?.ready ? colors.success : colors.ink2}>
                    {channelInfo?.ready ? `Private channel active · ${stats.backedUp} backed up` : 'Connect Telegram for private cloud backup'}
                  </T>
                </View>
                <Button
                  title={channelInfo?.ready ? 'Retrieve' : 'Setup'}
                  small
                  variant="soft"
                  accent={A}
                  loading={retrieveBusy || syncing || !hydrated}
                  onPress={() => channelInfo?.ready ? void handleRetrieveAll() : (setStatusOpen(false), push('telegram'))}
                />
              </View>
            </Card>
            <Card pad={18} r={24}>
              <MemoryGauge
                parts={stats.parts}
                usedLabel={formatBytes(stats.used)}
                availableLabel={formatBytes(stats.available)}
              />
            </Card>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

export const accountColor = (_accounts: unknown[], id: string): string => {
  const palette = ['#0A84FF', '#6D5EF6', '#12B76A', '#FF8A00', '#F43F75', '#00B8D9'];
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return palette[Math.abs(hash) % palette.length];
};

export function VolumeCard({ onAdd, onManage, compact }: { onAdd?: () => void; onManage?: () => void; compact?: boolean }) {
  const open = onManage ?? onAdd ?? (() => {});
  const files = useCloudStorage((s) => s.files);
  const usedBytes = files.reduce((sum, f) => sum + Math.max(0, f.size || 0), 0);
  const fraction = Math.min(1, usedBytes / DISPLAY_CAPACITY_BYTES);
  return (
    <Card pad={compact ? 14 : 18} r={24} style={{ marginTop: compact ? 0 : 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <T v="h3">PattuVault Storage</T>
          <T v="small">{files.length} items · {formatBytes(usedBytes)}</T>
        </View>
        <Button title="Open" small variant="soft" accent="#3B4FF5" onPress={open} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 16 }}>
        <Ring size={compact ? 108 : 132} stroke={compact ? 11 : 13} segments={[{ value: Math.max(fraction, usedBytes > 0 ? 0.015 : 0), color: '#3B4FF5' }]}>
          <View style={{ alignItems: 'center', justifyContent: 'center' }}>
            <T v="h3" c="#3B4FF5">{formatBytes(usedBytes)}</T>
            <T v="cap">used</T>
          </View>
        </Ring>
        <View style={{ flex: 1, gap: 5 }}>
          <T v="h2">{formatBytes(Math.max(0, DISPLAY_CAPACITY_BYTES - usedBytes))}</T>
          <T v="small">available · 100 TB display capacity</T>
        </View>
      </View>
    </Card>
  );
}
