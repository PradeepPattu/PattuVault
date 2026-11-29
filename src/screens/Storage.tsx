import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { VideoView, useVideoPlayer } from 'expo-video';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  BackHandler,
  FlatList,
  Image,
  LayoutAnimation,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  UIManager,
  View,
  ViewToken,
  useWindowDimensions,
  type GestureResponderEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { performCommonBackup, retrieveAllFromTelegram } from '../services/autobackup';
import { nativeFiles } from '../services/nativeFiles';
import {
  CloudFile,
  CloudFolder,
  DISPLAY_CAPACITY_BYTES,
  StorageScope,
  classifyMime,
  formatBytes,
  useCloudStorage,
} from '../state/cloudStorage';
import { StorageSectionKey, useUI } from '../state/ui';
import { accents, colors, shadow, withAlpha } from '../theme';
import { Bar, Button, Card, Field, IconButton, Ring, T } from '../ui/kit';
import { Sheet } from '../ui/Sheet';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const A = accents.storage;
const COLUMN_STOPS = [1, 2, 3, 4, 5, 6, 8] as const;
const EMPTY_DOWNLOADS: Record<string, any> = {};

const SECTIONS: { key: StorageSectionKey; label: string; icon: keyof typeof Ionicons.glyphMap; color: string }[] = [
  { key: 'photos', label: 'Photos', icon: 'images-outline', color: '#1C1C1E' },
  { key: 'videos', label: 'Videos', icon: 'videocam-outline', color: '#0A84FF' },
  { key: 'files', label: 'Docs', icon: 'document-text-outline', color: '#3B4FF5' },
  { key: 'folders', label: 'Folders', icon: 'folder-outline', color: '#12B76A' },
  { key: 'queue', label: 'Queue', icon: 'cloud-upload-outline', color: '#FF8A00' },
  { key: 'overview', label: 'Status', icon: 'pie-chart-outline', color: '#6D5EF6' },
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

const toFileUri = (path: string) => (path.startsWith('file://') || path.startsWith('content://') ? path : `file://${path}`);

const dateHeaderLabel = (timestamp: number) => {
  const date = new Date(timestamp);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return 'Today';
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};

const monthLabel = (timestamp: number) =>
  new Date(timestamp).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

const formatRangePill = (items: CloudFile[], dense: boolean): string => {
  if (!items.length) return '';
  let minTs = items[0].createdAt;
  let maxTs = items[0].createdAt;
  for (const it of items) {
    if (it.createdAt < minTs) minTs = it.createdAt;
    if (it.createdAt > maxTs) maxTs = it.createdAt;
  }
  const d1 = new Date(minTs);
  const d2 = new Date(maxTs);
  if (dense) return monthLabel(maxTs);
  if (d1.toDateString() === d2.toDateString()) {
    return d2.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  if (d1.getFullYear() === d2.getFullYear() && d1.getMonth() === d2.getMonth()) {
    const mon = d2.toLocaleDateString('en-IN', { month: 'short' });
    return `${d1.getDate()}–${d2.getDate()} ${mon} ${d2.getFullYear()}`;
  }
  const s1 = d1.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: d1.getFullYear() === d2.getFullYear() ? undefined : 'numeric' });
  const s2 = d2.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${s1} – ${s2}`;
};

const polar = (cx: number, cy: number, r: number, deg: number) => {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
};

const arcPath = (cx: number, cy: number, r: number, start: number, end: number) => {
  const a = polar(cx, cy, r, start);
  const b = polar(cx, cy, r, end);
  return `M ${a.x} ${a.y} A ${r} ${r} 0 ${end - start > 180 ? 1 : 0} 1 ${b.x} ${b.y}`;
};

function GlassPillButton({
  icon,
  label,
  onPress,
  color = colors.ink,
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  label?: string;
  onPress: () => void;
  color?: string;
}) {
  return (
    <Pressable onPress={onPress} hitSlop={8}>
      <View
        style={{
          height: 40,
          minWidth: 40,
          paddingHorizontal: label ? 14 : 0,
          borderRadius: 20,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 6,
          backgroundColor: 'rgba(255,255,255,0.92)',
          borderWidth: 1,
          borderColor: 'rgba(15,23,42,0.09)',
          ...shadow(0.06, 10, 3),
        }}
      >
        {icon ? <Ionicons name={icon} size={19} color={color} /> : null}
        {label ? <T v="small" c={color} style={{ fontWeight: '700' }}>{label}</T> : null}
      </View>
    </Pressable>
  );
}

function SearchPill({ value, onChangeText, placeholder = 'Search photos, videos & files' }: { value: string; onChangeText: (v: string) => void; placeholder?: string }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        height: 44,
        borderRadius: 22,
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
        style={{ flex: 1, fontSize: 14.5, fontWeight: '500', color: colors.ink, paddingVertical: 6 }}
      />
      {value.length > 0 ? (
        <Pressable onPress={() => onChangeText('')} hitSlop={8} accessibilityLabel="Clear search">
          <Ionicons name="close-circle" size={18} color={colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

function MemoryGauge({
  parts,
  usedLabel,
  availableLabel,
}: {
  parts: { label: string; color: string; value: number }[];
  usedLabel: string;
  availableLabel: string;
}) {
  const size = 186;
  const stroke = 18;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const active = parts.filter((part) => part.value > 0);
  const total = active.reduce((sum, part) => sum + part.value, 0);
  let offset = 0;

  return (
    <View style={{ alignItems: 'center', paddingTop: 14, paddingBottom: 6 }}>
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
        <View style={{ alignItems: 'center', paddingHorizontal: 20 }}>
          <T v="title" style={{ fontSize: 25 }} numberOfLines={1} adjustsFontSizeToFit>{usedLabel}</T>
          <T v="cap" c={colors.muted} style={{ marginTop: 2 }}>USED VOLUME</T>
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 8, marginTop: 16, width: '100%' }}>
        <View style={{ flex: 1, borderRadius: 14, backgroundColor: colors.fill, paddingVertical: 10, paddingHorizontal: 10, alignItems: 'center' }}>
          <T v="h3" c="#3B4FF5" numberOfLines={1} adjustsFontSizeToFit>{usedLabel}</T>
          <T v="cap" style={{ fontSize: 10 }}>USED</T>
        </View>
        <View style={{ flex: 1, borderRadius: 14, backgroundColor: colors.fill, paddingVertical: 10, paddingHorizontal: 10, alignItems: 'center' }}>
          <T v="h3" c={colors.success} numberOfLines={1} adjustsFontSizeToFit>{availableLabel}</T>
          <T v="cap" style={{ fontSize: 10 }}>AVAILABLE</T>
        </View>
        <View style={{ flex: 1, borderRadius: 14, backgroundColor: colors.fill, paddingVertical: 10, paddingHorizontal: 10, alignItems: 'center' }}>
          <T v="h3" numberOfLines={1}>100 TB</T>
          <T v="cap" style={{ fontSize: 10 }}>DISPLAY CAP</T>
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

const folderSilhouettePath = (w: number, h: number) => {
  const tabW = Math.min(w * 0.48, 74);
  const dip = 10;
  const r = 18;
  const tr = 11;
  return [
    `M 0 ${r}`,
    `Q 0 0 ${r} 0`,
    `L ${tabW - tr} 0`,
    `Q ${tabW} 0 ${tabW + 5} ${dip * 0.55}`,
    `Q ${tabW + 10} ${dip} ${tabW + 18} ${dip}`,
    `L ${w - r} ${dip}`,
    `Q ${w} ${dip} ${w} ${dip + r}`,
    `L ${w} ${h - r}`,
    `Q ${w} ${h} ${w - r} ${h}`,
    `L ${r} ${h}`,
    `Q 0 ${h} 0 ${h - r}`,
    'Z',
  ].join(' ');
};

const FolderCard = memo(function FolderCard({
  folder,
  width,
  meta,
  onOpen,
  onActions,
}: {
  folder: CloudFolder;
  width: number;
  meta: { count: number; bytes: number };
  onOpen: (f: CloudFolder) => void;
  onActions: (f: CloudFolder) => void;
}) {
  const [boxH, setBoxH] = useState(118);
  const tint = folder.scope === 'photos' ? '#6D5EF6' : '#0A84FF';
  const bubble = folder.scope === 'photos' ? '#EFEDFF' : '#E6F1FF';
  return (
    <View
      onLayout={(e) => {
        const h = Math.round(e.nativeEvent.layout.height);
        if (h > 60 && h !== boxH) setBoxH(h);
      }}
      style={[{ width, borderRadius: 20 }, shadow(0.05, 14, 5)]}
    >
      <Svg width={width} height={boxH} style={StyleSheet.absoluteFill}>
        <Path d={folderSilhouettePath(width, boxH)} fill="#FFFFFF" stroke={colors.line} strokeWidth={1.2} />
      </Svg>
      <Pressable
        onPress={() => onActions(folder)}
        hitSlop={8}
        accessibilityLabel={`Actions for ${folder.name}`}
        style={{ position: 'absolute', top: 14, right: 6, zIndex: 2, width: 28, height: 28, alignItems: 'center', justifyContent: 'center' }}
      >
        <Ionicons name="ellipsis-vertical" size={16} color={colors.muted} />
      </Pressable>
      <Pressable onPress={() => onOpen(folder)} onLongPress={() => onActions(folder)} delayLongPress={360} style={{ paddingHorizontal: 13, paddingTop: 18, paddingBottom: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: bubble, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={folder.scope === 'photos' ? 'images' : 'folder'} size={21} color={tint} />
          </View>
          {folder.favorite ? <Ionicons name="star" size={14} color="#F5B700" /> : null}
        </View>
        <T v="h3" numberOfLines={1} style={{ marginTop: 12, paddingRight: 14 }}>{folder.name}</T>
        <T v="small" numberOfLines={1} c={colors.muted} style={{ marginTop: 2, fontSize: 12 }}>
          {meta.count} {meta.count === 1 ? 'item' : 'items'} · {formatBytes(meta.bytes)}
        </T>
      </Pressable>
    </View>
  );
});

const StatusPill = ({ status }: { status: CloudFile['uploadStatus'] }) => {
  const cfg =
    status === 'backed_up'
      ? { label: 'Backed up', bg: withAlpha(colors.success, 0.12), fg: colors.success }
      : status === 'uploading'
        ? { label: 'Uploading', bg: withAlpha(A, 0.12), fg: A }
        : status === 'paused'
          ? { label: 'Paused', bg: withAlpha(colors.warn, 0.14), fg: colors.warn }
          : status === 'failed'
            ? { label: 'Failed', bg: withAlpha(colors.danger, 0.12), fg: colors.danger }
            : { label: 'Pending', bg: colors.fill, fg: colors.ink2 };
  return (
    <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: cfg.bg }}>
      <T v="cap" c={cfg.fg} style={{ fontSize: 10.5 }}>{cfg.label.toUpperCase()}</T>
    </View>
  );
};

const FileRow = memo(function FileRow({
  file,
  last,
  selectMode,
  selected,
  onPress,
  onLongPress,
  onActions,
}: {
  file: CloudFile;
  last: boolean;
  selectMode: boolean;
  selected: boolean;
  onPress: (f: CloudFile) => void;
  onLongPress: (f: CloudFile) => void;
  onActions: (f: CloudFile) => void;
}) {
  const downloadRt = useCloudStorage((s) => s.downloads[file.id]);
  const ensureThumb = useCloudStorage((s) => s.ensureThumbnail);
  const thumb = file.localThumbPath || (file.mimeType.startsWith('image/') ? file.localPath : undefined);
  const isMedia = file.mimeType.startsWith('image/') || file.mimeType.startsWith('video/');

  useEffect(() => {
    if (isMedia && !thumb && file.thumbFileId) void ensureThumb(file.id);
  }, [file.id, file.thumbFileId, isMedia, thumb, ensureThumb]);

  const icon =
    file.mimeType.startsWith('image/')
      ? 'image-outline'
      : file.mimeType.startsWith('video/')
        ? 'videocam-outline'
        : file.mimeType.startsWith('audio/')
          ? 'musical-notes-outline'
          : 'document-text-outline';

  return (
    <View style={{ borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.line, backgroundColor: selected ? withAlpha('#3B4FF5', 0.06) : 'transparent' }}>
      <Pressable
        onPress={() => onPress(file)}
        onLongPress={() => onLongPress(file)}
        delayLongPress={320}
        style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 11, gap: 11 }}
      >
        {selectMode ? (
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: 12,
              borderWidth: 2,
              borderColor: selected ? '#3B4FF5' : colors.muted,
              backgroundColor: selected ? '#3B4FF5' : 'transparent',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {selected ? <Ionicons name="checkmark" size={15} color="#fff" /> : null}
          </View>
        ) : null}
        <View style={{ width: 48, height: 48, borderRadius: 12, backgroundColor: '#F3F5FA', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
          {thumb ? (
            <Image source={{ uri: toFileUri(thumb) }} resizeMode="cover" style={{ width: '100%', height: '100%' }} />
          ) : (
            <Ionicons name={icon} size={22} color={A} />
          )}
          {file.mimeType.startsWith('video/') ? (
            <View style={{ position: 'absolute', width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="play" size={12} color="#fff" />
            </View>
          ) : null}
        </View>
        <View style={{ flex: 1 }}>
          <T v="h3" numberOfLines={1}>{file.name}</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 }}>
            <T v="cap" c={colors.muted}>{fileTypeLabel(file.mimeType)} · {formatBytes(file.size)}</T>
            <StatusPill status={file.uploadStatus} />
          </View>
          {downloadRt?.status === 'downloading' ? (
            <View style={{ marginTop: 6 }}>
              <Bar value={downloadRt.progress} color={A} height={5} />
              <T v="cap" c={A} style={{ marginTop: 2 }}>Downloading {Math.round(downloadRt.progress * 100)}%</T>
            </View>
          ) : null}
        </View>
        {!selectMode ? (
          <Pressable onPress={() => onActions(file)} hitSlop={8} style={{ padding: 6 }}>
            <Ionicons name="ellipsis-vertical" size={17} color={colors.muted} />
          </Pressable>
        ) : null}
      </Pressable>
    </View>
  );
});

/** Tight edge-to-edge Google-Photos-style media tile with crisp selection highlight & tick mark */
const MediaTile = memo(function MediaTile({
  file,
  size,
  dense,
  selectMode,
  selected,
  monthBadge,
  onPress,
  onLongPress,
}: {
  file: CloudFile;
  size: number;
  dense: boolean;
  selectMode: boolean;
  selected: boolean;
  monthBadge?: string | null;
  onPress: (f: CloudFile) => void;
  onLongPress: (f: CloudFile) => void;
}) {
  const ensureThumb = useCloudStorage((s) => s.ensureThumbnail);
  const thumb = file.localThumbPath || (file.mimeType.startsWith('image/') ? file.localPath : undefined);
  const isVideo = file.mimeType.startsWith('video/');

  useEffect(() => {
    if (!thumb && file.thumbFileId) void ensureThumb(file.id);
  }, [file.id, file.thumbFileId, thumb, ensureThumb]);

  return (
    <Pressable
      onPress={() => onPress(file)}
      onLongPress={() => onLongPress(file)}
      delayLongPress={280}
      style={{
        width: size,
        height: size,
        backgroundColor: '#EEF1F6',
        overflow: 'hidden',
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
        {thumb ? (
          <Image source={{ uri: toFileUri(thumb) }} resizeMode="cover" style={{ width: '100%', height: '100%' }} />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EDF0F7' }}>
            <Ionicons name={isVideo ? 'videocam' : 'image'} size={dense ? 16 : 26} color={A} />
          </View>
        )}

        {selected && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(59,79,245,0.18)' }]} />}

        {isVideo && !dense ? (
          <View style={{ position: 'absolute', bottom: 5, left: 5, flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: 'rgba(15,18,28,0.68)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8 }}>
            <Ionicons name="play" size={10} color="#fff" />
            <T style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>Video</T>
          </View>
        ) : null}

        {!dense && !selectMode ? (
          <View
            style={{
              position: 'absolute',
              top: 5,
              right: 5,
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: file.uploadStatus === 'backed_up' ? colors.success : file.uploadStatus === 'failed' ? colors.danger : colors.warn,
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.9)',
            }}
          />
        ) : null}

        {selectMode ? (
          <View
            style={{
              position: 'absolute',
              top: 6,
              left: 6,
              width: 22,
              height: 22,
              borderRadius: 11,
              backgroundColor: selected ? '#3B4FF5' : 'rgba(15,23,42,0.42)',
              borderWidth: 1.8,
              borderColor: '#FFFFFF',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {selected ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
          </View>
        ) : null}
      </View>

      {monthBadge ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 6, bottom: 6, backgroundColor: 'rgba(255,255,255,0.92)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 }}>
          <T style={{ fontSize: 11, fontWeight: '800', color: colors.ink }}>{monthBadge}</T>
        </View>
      ) : null}
    </Pressable>
  );
});

function VideoPreview({ uri, active }: { uri: string; active: boolean }) {
  const player = useVideoPlayer(toFileUri(uri), (instance) => {
    if (active) instance.play();
  });
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (active) player.play();
    else player.pause();
  }, [active, player]);
  useEffect(() => {
    const sub = player.addListener('statusChange', (event) => setFailed(event.status === 'error'));
    return () => sub.remove();
  }, [player]);
  return failed ? (
    <T v="body" c="#fff" style={{ textAlign: 'center' }}>This video could not be played on this device.</T>
  ) : (
    <VideoView style={{ width: '100%', flex: 1 }} player={player} contentFit="contain" nativeControls allowsFullscreen />
  );
}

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

export function Storage() {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const storageSection = useUI((s) => s.storageSection);
  const setStorageSection = useUI((s) => s.setStorageSection);
  const showToast = useUI((s) => s.showToast);
  const push = useUI((s) => s.push);
  const setTab = useUI((s) => s.setTab);

  const hydrated = useCloudStorage((s) => s.hydrated);
  const syncing = useCloudStorage((s) => s.syncing);
  const queueRunning = useCloudStorage((s) => s.queueRunning);
  const channelInfo = useCloudStorage((s) => s.channelInfo);
  const folders = useCloudStorage((s) => s.folders);
  const files = useCloudStorage((s) => s.files);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const downloads = useCloudStorage((s) => (previewId ? s.downloads : EMPTY_DOWNLOADS));

  const hydrate = useCloudStorage((s) => s.hydrate);
  const createFolder = useCloudStorage((s) => s.createFolder);
  const renameFolder = useCloudStorage((s) => s.renameFolder);
  const moveFolder = useCloudStorage((s) => s.moveFolder);
  const toggleFolderFavorite = useCloudStorage((s) => s.toggleFolderFavorite);
  const deleteFolder = useCloudStorage((s) => s.deleteFolder);
  const addPickedFiles = useCloudStorage((s) => s.addPickedFiles);
  const addPickedFolder = useCloudStorage((s) => s.addPickedFolder);
  const startBackup = useCloudStorage((s) => s.startBackup);
  const pauseUpload = useCloudStorage((s) => s.pauseUpload);
  const resumeUpload = useCloudStorage((s) => s.resumeUpload);
  const cancelUpload = useCloudStorage((s) => s.cancelUpload);
  const retryUpload = useCloudStorage((s) => s.retryUpload);
  const pauseAllUploads = useCloudStorage((s) => s.pauseAllUploads);
  const resumeAllUploads = useCloudStorage((s) => s.resumeAllUploads);
  const cancelAllUploads = useCloudStorage((s) => s.cancelAllUploads);
  const retryFailedUploads = useCloudStorage((s) => s.retryFailedUploads);
  const renameFile = useCloudStorage((s) => s.renameFile);
  const moveFile = useCloudStorage((s) => s.moveFile);
  const copyFiles = useCloudStorage((s) => s.copyFiles);
  const queueFilesForBackup = useCloudStorage((s) => s.queueFilesForBackup);
  const deleteFiles = useCloudStorage((s) => s.deleteFiles);
  const downloadFile = useCloudStorage((s) => s.downloadFile);
  const pauseDownload = useCloudStorage((s) => s.pauseDownload);
  const retryDownload = useCloudStorage((s) => s.retryDownload);
  const downloadFolderAsZip = useCloudStorage((s) => s.downloadFolderAsZip);

  const [photosFolderId, setPhotosFolderId] = useState<string | null>(null);
  const [filesFolderId, setFilesFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [gridColumns, setGridColumns] = useState(3);
  const [isPinching, setIsPinching] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [actionSheetOpen, setActionSheetOpen] = useState(false);
  const [folderModal, setFolderModal] = useState<{ mode: 'create' | 'rename-folder' | 'rename-file'; scope?: StorageScope; id?: string } | null>(null);
  const [modalText, setModalText] = useState('');
  const [folderOpTarget, setFolderOpTarget] = useState<{ kind: 'files'; mode: 'move' | 'copy'; ids: string[]; scope: StorageScope } | { kind: 'folder'; id: string; scope: StorageScope } | null>(null);
  const [folderActionTarget, setFolderActionTarget] = useState<CloudFolder | null>(null);
  const [fileActionTarget, setFileActionTarget] = useState<CloudFile | null>(null);
  const [retrieveBusy, setRetrieveBusy] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [zipBusy, setZipBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [visibleRangeLabel, setVisibleRangeLabel] = useState('');
  const [scrolling, setScrolling] = useState(false);

  const prevSectionRef = useRef<StorageSectionKey>(storageSection);
  const sectionSlideX = useRef(new Animated.Value(0)).current;
  const scrollThumbRatioAnim = useRef(new Animated.Value(0)).current;
  const scrollingRef = useRef(false);
  const scrollHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sectionTabsRef = useRef<ScrollView>(null);
  const pinchScale = useRef(new Animated.Value(1)).current;
  const pinchStartDist = useRef<number | null>(null);
  const pinchStartIdx = useRef<number>(COLUMN_STOPS.indexOf(3));
  const lastColUpdateAt = useRef(0);
  const previewListRef = useRef<FlatList<CloudFile>>(null);

  const swipeContextRef = useRef({
    storageSection,
    selectMode,
    previewId,
    isPinching,
    searchOpen,
    windowWidth,
    hasModal: false,
  });
  swipeContextRef.current = {
    storageSection,
    selectMode,
    previewId,
    isPinching,
    searchOpen,
    windowWidth,
    hasModal: !!(folderActionTarget || fileActionTarget || folderOpTarget || folderModal || actionSheetOpen),
  };

  const storageSwipe = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (event, gesture) => {
        const ctx = swipeContextRef.current;
        if (ctx.selectMode || ctx.previewId || ctx.isPinching || ctx.searchOpen || ctx.hasModal) return false;
        const touches = event.nativeEvent.touches?.length ?? 1;
        return (
          touches <= 1 &&
          Math.abs(gesture.dx) >= 14 &&
          Math.abs(gesture.dx) > Math.abs(gesture.dy) * 0.95
        );
      },
      onMoveShouldSetPanResponder: (event, gesture) => {
        const ctx = swipeContextRef.current;
        if (ctx.selectMode || ctx.previewId || ctx.isPinching || ctx.searchOpen || ctx.hasModal) return false;
        const touches = event.nativeEvent.touches?.length ?? 1;
        return (
          touches <= 1 &&
          Math.abs(gesture.dx) >= 14 &&
          Math.abs(gesture.dx) > Math.abs(gesture.dy) * 0.95
        );
      },
      onPanResponderMove: (_event, gesture) => {
        const ctx = swipeContextRef.current;
        if (ctx.isPinching || ctx.selectMode || ctx.previewId || ctx.hasModal) return;
        const idx = SECTIONS.findIndex((s) => s.key === ctx.storageSection);
        const atFirst = idx <= 0 && gesture.dx > 0;
        const damped = gesture.dx * (atFirst ? 0.16 : 0.52);
        sectionSlideX.setValue(Math.max(-180, Math.min(180, damped)));
      },
      onPanResponderRelease: (_event, gesture) => {
        const ctx = swipeContextRef.current;
        if (ctx.isPinching || ctx.selectMode || ctx.previewId || ctx.hasModal) {
          Animated.spring(sectionSlideX, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 240 }).start();
          return;
        }
        const longSlideLeft = gesture.dx <= -Math.max(140, ctx.windowWidth * 0.36);
        if (longSlideLeft && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 0.85) {
          setTab('money');
          return;
        }
        const triggered = (Math.abs(gesture.dx) >= 42 || Math.abs(gesture.vx) >= 0.35) && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 0.85;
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

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim().toLowerCase()), 180);
    return () => clearTimeout(t);
  }, [query]);

  const activeScope: StorageScope = storageSection === 'photos' || storageSection === 'videos' ? 'photos' : 'files';
  const activeFolderId = storageSection === 'photos' ? photosFolderId : storageSection === 'files' ? filesFolderId : null;
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const breadcrumbs = useMemo(() => {
    const chain: CloudFolder[] = [];
    let cur = activeFolderId;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const f = folderById.get(cur);
      if (!f) break;
      chain.unshift(f);
      cur = f.parentId;
    }
    return chain;
  }, [activeFolderId, folderById]);

  const exitSelection = useCallback(() => {
    setSelectMode(false);
    setSelectedIds([]);
    setActionSheetOpen(false);
  }, []);

  const goBackStep = useCallback(() => {
    if (previewId) { setPreviewId(null); return true; }
    if (folderActionTarget) { setFolderActionTarget(null); return true; }
    if (fileActionTarget) { setFileActionTarget(null); return true; }
    if (actionSheetOpen) { setActionSheetOpen(false); return true; }
    if (folderOpTarget) { setFolderOpTarget(null); return true; }
    if (selectMode) { exitSelection(); return true; }
    if (searchOpen) { setSearchOpen(false); setQuery(''); return true; }
    if (storageSection === 'photos' && photosFolderId) {
      setPhotosFolderId(folderById.get(photosFolderId)?.parentId ?? null);
      return true;
    }
    if (storageSection === 'files' && filesFolderId) {
      setFilesFolderId(folderById.get(filesFolderId)?.parentId ?? null);
      return true;
    }
    if (storageSection !== 'photos') {
      setStorageSection('photos');
      setQuery('');
      return true;
    }
    return false;
  }, [previewId, folderActionTarget, fileActionTarget, actionSheetOpen, folderOpTarget, selectMode, searchOpen, storageSection, photosFolderId, filesFolderId, folderById, exitSelection, setStorageSection]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', goBackStep);
    return () => sub.remove();
  }, [goBackStep]);

  // Clear selection and run crisp horizontal slide when switching storage sections
  useEffect(() => {
    exitSelection();
    const prevIdx = SECTIONS.findIndex((s) => s.key === prevSectionRef.current);
    const nextIdx = SECTIONS.findIndex((s) => s.key === storageSection);
    if (nextIdx >= 0) {
      sectionTabsRef.current?.scrollTo({ x: Math.max(0, nextIdx * 82 - windowWidth * 0.25), animated: true });
    }
    if (prevIdx !== nextIdx && prevIdx >= 0 && nextIdx >= 0) {
      sectionSlideX.setValue((nextIdx > prevIdx ? 1 : -1) * Math.min(72, windowWidth * 0.16));
      Animated.spring(sectionSlideX, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 240, mass: 0.8 }).start();
    }
    prevSectionRef.current = storageSection;
  }, [storageSection, exitSelection, sectionSlideX, windowWidth]);

  const stats = useMemo(() => {
    let used = 0;
    let photos = 0;
    let videos = 0;
    let documents = 0;
    let other = 0;
    let pending = 0;
    let uploading = 0;
    let paused = 0;
    let failed = 0;
    let backedUp = 0;
    for (const f of files) {
      used += Math.max(0, f.size || 0);
      const grp = classifyMime(f.mimeType);
      if (grp === 'photo') photos += 1;
      else if (grp === 'video') videos += 1;
      else if (grp === 'document') documents += 1;
      else other += 1;
      if (f.uploadStatus === 'backed_up') backedUp += 1;
      else if (f.uploadStatus === 'uploading') uploading += 1;
      else if (f.uploadStatus === 'paused') paused += 1;
      else if (f.uploadStatus === 'failed') failed += 1;
      else pending += 1;
    }
    return {
      used,
      available: Math.max(0, DISPLAY_CAPACITY_BYTES - used),
      photos,
      videos,
      documents,
      other,
      pending,
      uploading,
      paused,
      failed,
      backedUp,
      queueTotal: pending + uploading + paused + failed,
    };
  }, [files]);

  const folderStats = useMemo(() => {
    const map = new Map<string, { count: number; bytes: number; cover?: string }>();
    for (const file of files) {
      let cur = file.folderId;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        const curStat = map.get(cur) ?? { count: 0, bytes: 0 };
        curStat.count += 1;
        curStat.bytes += Math.max(0, file.size || 0);
        if (!curStat.cover && (file.localThumbPath || (file.mimeType.startsWith('image/') && file.localPath))) {
          curStat.cover = file.localThumbPath || file.localPath;
        }
        map.set(cur, curStat);
        cur = folderById.get(cur)?.parentId ?? null;
      }
    }
    return map;
  }, [files, folderById]);

  const visibleFolders = useMemo(() => {
    if (storageSection === 'folders') {
      return folders.filter((f) => !debouncedQuery || f.name.toLowerCase().includes(debouncedQuery));
    }
    if (storageSection === 'photos' || storageSection === 'files') {
      const sc: StorageScope = storageSection;
      return folders
        .filter((f) => f.scope === sc && (debouncedQuery ? f.name.toLowerCase().includes(debouncedQuery) : f.parentId === activeFolderId))
        .sort((a, b) => a.name.localeCompare(b.name));
    }
    return [];
  }, [folders, storageSection, debouncedQuery, activeFolderId]);

  // Strict separation: Photos = images only, Videos = videos only, Docs = non-media documents/files only
  const mediaGridItems = useMemo(() => {
    if (storageSection === 'videos') {
      return files
        .filter((f) => {
          if (!f.mimeType.startsWith('video/')) return false;
          if (debouncedQuery) return f.name.toLowerCase().includes(debouncedQuery);
          return photosFolderId ? f.folderId === photosFolderId : true;
        })
        .sort((a, b) => b.createdAt - a.createdAt);
    }
    if (storageSection === 'photos') {
      return files
        .filter((f) => {
          if (!f.mimeType.startsWith('image/')) return false;
          if (debouncedQuery) return f.name.toLowerCase().includes(debouncedQuery);
          return f.folderId === photosFolderId;
        })
        .sort((a, b) => b.createdAt - a.createdAt);
    }
    return [];
  }, [files, storageSection, debouncedQuery, photosFolderId]);

  const filesTabItems = useMemo(() => {
    if (storageSection !== 'files') return [];
    return files
      .filter((f) => {
        if (f.mimeType.startsWith('image/') || f.mimeType.startsWith('video/')) return false;
        if (debouncedQuery) return f.name.toLowerCase().includes(debouncedQuery);
        return f.folderId === filesFolderId;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [files, storageSection, debouncedQuery, filesFolderId]);

  const currentSelectableList = useMemo(
    () => (storageSection === 'files' ? filesTabItems : mediaGridItems),
    [storageSection, filesTabItems, mediaGridItems]
  );

  useEffect(() => {
    if (mediaGridItems.length > 0) {
      setVisibleRangeLabel(formatRangePill(mediaGridItems.slice(0, gridColumns * 3), gridColumns >= 5));
    } else {
      setVisibleRangeLabel('');
    }
  }, [mediaGridItems, gridColumns]);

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

  const previewMediaList = useMemo(
    () => (storageSection === 'videos' || storageSection === 'photos' || storageSection === 'overview'
      ? mediaGridItems
      : files.filter((f) => f.mimeType.startsWith('image/') || f.mimeType.startsWith('video/'))),
    [storageSection, mediaGridItems, files]
  );
  const previewIndex = previewId ? previewMediaList.findIndex((f) => f.id === previewId) : -1;
  const previewFile = previewIndex >= 0 ? previewMediaList[previewIndex] : null;

  useEffect(() => {
    if (!previewFile) return;
    if (!previewFile.localPath && previewFile.uploadStatus === 'backed_up' && !downloads[previewFile.id]) {
      void downloadFile(previewFile.id).catch(() => {});
    }
  }, [previewFile?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Smooth Google-Photos-style 2-finger pinch-in / pinch-out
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
        pinchStartIdx.current = Math.max(0, COLUMN_STOPS.indexOf(gridColumns as (typeof COLUMN_STOPS)[number]));
        setIsPinching(true);
      }
    }
  };

  const onGridTouchMove = (e: GestureResponderEvent) => {
    if (e.nativeEvent.touches.length < 2) return;
    if (!isPinching) setIsPinching(true);
    const d = touchDist(e);
    if (d === null) return;
    if (pinchStartDist.current === null) {
      pinchStartDist.current = d;
      pinchStartIdx.current = Math.max(0, COLUMN_STOPS.indexOf(gridColumns as (typeof COLUMN_STOPS)[number]));
      return;
    }
    const ratio = d / Math.max(10, pinchStartDist.current);
    pinchScale.setValue(Math.max(0.86, Math.min(1.14, 1 + (ratio - 1) * 0.35)));

    // Pinch out (ratio > 1) -> smaller index (larger tiles); pinch in (ratio < 1) -> larger index (more columns)
    const stepDelta = Math.round(-Math.log2(ratio) * 2.2);
    const nextIdx = Math.max(0, Math.min(COLUMN_STOPS.length - 1, pinchStartIdx.current + stepDelta));
    const nextCol = COLUMN_STOPS[nextIdx];
    const now = Date.now();
    if (nextCol !== gridColumns && now - lastColUpdateAt.current > 140) {
      lastColUpdateAt.current = now;
      LayoutAnimation.configureNext({
        duration: 210,
        update: { type: LayoutAnimation.Types.easeInEaseOut },
      });
      setGridColumns(nextCol);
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

  const onViewableChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const visible = viewableItems.map((v) => v.item as CloudFile).filter(Boolean);
    if (visible.length > 0) {
      setVisibleRangeLabel(formatRangePill(visible, gridColumns >= 5));
    }
  }).current;

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      if (next.length === 0) setSelectMode(false);
      return next;
    });
  }, []);

  const handleTilePress = useCallback(
    (file: CloudFile) => {
      if (selectMode) {
        toggleSelect(file.id);
        return;
      }
      if (file.mimeType.startsWith('image/') || file.mimeType.startsWith('video/')) {
        setHudVisible(true);
        setPreviewId(file.id);
        return;
      }
      void openOrDownloadFile(file);
    },
    [selectMode, toggleSelect] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const handleTileLongPress = useCallback(
    (file: CloudFile) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      if (!selectMode) {
        setSelectMode(true);
        setSelectedIds([file.id]);
      } else {
        toggleSelect(file.id);
      }
    },
    [selectMode, toggleSelect]
  );

  async function openOrDownloadFile(file: CloudFile) {
    try {
      const local = await downloadFile(file.id);
      if (!local) return;
      if (Platform.OS === 'android') {
        await nativeFiles.shareMultipleFiles([{ path: local, mimeType: file.mimeType }], file.name);
      } else {
        showToast(`Downloaded ${file.name}.`, 'ok');
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Download failed.', 'error');
    }
  }

  async function shareSelected(ids: string[]) {
    try {
      const targets = files.filter((f) => ids.includes(f.id));
      if (!targets.length) return;
      const resolved: { path: string; mimeType: string }[] = [];
      for (const f of targets) {
        const local = await downloadFile(f.id);
        if (local) resolved.push({ path: local, mimeType: f.mimeType });
      }
      if (!resolved.length) return showToast('No media available to share.', 'error');
      await nativeFiles.shareMultipleFiles(resolved, resolved.length === 1 ? targets[0].name : `Share ${resolved.length} items`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not share selected items.', 'error');
    }
  }

  async function downloadSelected(ids: string[]) {
    if (!ids.length) return;
    let ok = 0;
    for (const id of ids) {
      try {
        const path = await downloadFile(id);
        if (path) ok += 1;
      } catch { /* continue */ }
    }
    showToast(ok > 0 ? `Downloaded ${ok} of ${ids.length} item(s).` : 'Could not download selected media.', ok > 0 ? 'ok' : 'error');
  }

  async function backupSelected(ids: string[]) {
    const queued = await queueFilesForBackup(ids);
    if (queued > 0) {
      showToast(`Added ${queued} item(s) to Telegram upload queue.`, 'ok');
    } else {
      showToast('Selected items are already backed up to Telegram.', 'info');
    }
  }

  function confirmDeleteSelected(ids: string[]) {
    if (!ids.length) return;
    const targets = files.filter((f) => ids.includes(f.id));
    const hasCloud = targets.some((f) => !!f.telegramMessageId);
    Alert.alert(
      `Delete ${targets.length} ${targets.length === 1 ? 'item' : 'items'}?`,
      hasCloud
        ? 'Some selected items are backed up to Telegram. Deleting will permanently remove their cloud messages from PattuVault Storage.'
        : 'Remove the selected items from PattuVault?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            exitSelection();
            await deleteFiles(ids, true);
            const left = useCloudStorage.getState().pendingCloudDeletes.length;
            showToast(
              left > 0
                ? `Deleted ${targets.length} item(s). Cloud removal will sync when online.`
                : `Permanently deleted ${targets.length} item(s) from app & Telegram.`,
              'ok'
            );
          },
        },
      ]
    );
  }

  async function handleSetWallpaper(file: CloudFile) {
    try {
      const local = await downloadFile(file.id);
      if (!local) return;
      Alert.alert('Set as wallpaper', 'Apply this photo to:', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Home screen', onPress: () => void applyWallpaper(local, 'home') },
        { text: 'Lock screen', onPress: () => void applyWallpaper(local, 'lock') },
        { text: 'Both', onPress: () => void applyWallpaper(local, 'both') },
      ]);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Download image before setting wallpaper.', 'error');
    }
  }

  async function applyWallpaper(localPath: string, target: 'home' | 'lock' | 'both') {
    try {
      await nativeFiles.setWallpaper(localPath, target);
      showToast('Wallpaper updated.', 'ok');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not set wallpaper.', 'error');
    }
  }

  async function handleAddFiles(scope?: StorageScope) {
    try {
      const pickerType = storageSection === 'photos' ? 'image/*' : storageSection === 'videos' ? 'video/*' : '*/*';
      const targetFolder = storageSection === 'photos' || storageSection === 'videos' ? photosFolderId : storageSection === 'files' ? filesFolderId : null;
      const count = await addPickedFiles(targetFolder, scope, pickerType);
      if (count > 0) showToast(`${count} item(s) queued — uploading automatically in background.`, 'ok');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not add files.', 'error');
    }
  }

  async function handleAddFolder() {
    try {
      const scope: StorageScope = storageSection === 'photos' || storageSection === 'videos' ? 'photos' : 'files';
      const parentId = storageSection === 'photos' ? photosFolderId : storageSection === 'files' ? filesFolderId : null;
      const count = await addPickedFolder(parentId, scope);
      if (count > 0) showToast(`Folder & ${count} file(s) added to Upload Queue.`, 'ok');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not add folder.';
      if (!msg.toLowerCase().includes('cancelled')) showToast(msg, 'error');
    }
  }

  async function handleZipFolder(folder: CloudFolder) {
    setZipBusy(true);
    try {
      await downloadFolderAsZip(folder.id, folder.name);
      showToast(`${folder.name}.zip ready.`, 'ok');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not create folder ZIP.', 'error');
    } finally {
      setZipBusy(false);
    }
  }

  async function onPullRefresh() {
    setRefreshing(true);
    try {
      await useCloudStorage.getState().refreshChannelInfo().catch(() => {});
      const info = useCloudStorage.getState().channelInfo;
      if (info?.ready) {
        const res = await useCloudStorage.getState().syncFromChannel();
        showToast(res.added ? `Synced ${res.added} new item(s) from Telegram.` : 'Storage synced with Telegram.', 'ok');
      } else {
        showToast('Storage refreshed.', 'ok');
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not refresh storage.', 'error');
    } finally {
      setRefreshing(false);
    }
  }

  async function handleRetrieveAll() {
    setRetrieveBusy(true);
    try {
      const r = await retrieveAllFromTelegram();
      if (r.needsPassphrase) {
        push('backup');
        showToast(`Retrieved ${r.filesCount} cloud files. Enter backup password to restore app data.`, 'info');
      } else {
        showToast(`Retrieved ${r.filesCount} files (${formatBytes(r.totalBytes)}), ${r.vaultCount} passwords & ${r.moneyCount} money records.`, 'ok');
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not retrieve from Telegram.', 'error');
    } finally {
      setRetrieveBusy(false);
    }
  }

  function openMoreMenu() {
    const currentFolder = activeFolderId ? folderById.get(activeFolderId) : undefined;
    const buttons: { text: string; onPress?: () => void; style?: 'cancel' | 'destructive' }[] = [
      { text: 'Select items', onPress: () => { setSelectMode(true); setSelectedIds([]); } },
      { text: 'Add Photos / Files', onPress: () => void handleAddFiles(activeScope) },
      { text: 'Add Folder (with subfolders)', onPress: () => void handleAddFolder() },
      { text: 'New Virtual Folder', onPress: () => { setModalText(''); setFolderModal({ mode: 'create', scope: activeScope }); } },
      { text: 'Back up All to Telegram', onPress: () => void performCommonBackup().then((r) => showToast(`Backed up ${r.filesCount} files, ${r.vaultCount} passwords & ${r.moneyCount} money records.`, 'ok')).catch((e) => showToast(e.message, 'error')) },
      { text: 'Retrieve from Telegram', onPress: () => void handleRetrieveAll() },
    ];
    if (currentFolder) {
      buttons.push({ text: 'Download Folder as ZIP', onPress: () => void handleZipFolder(currentFolder) });
    }
    buttons.push({ text: 'Cancel', style: 'cancel' });
    Alert.alert('Storage Options', undefined, buttons);
  }

  function promptFolderActions(folder: CloudFolder) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setFolderActionTarget(folder);
  }

  function promptFileActions(file: CloudFile) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setFileActionTarget(file);
  }

  function submitFolderModal() {
    const clean = modalText.trim();
    if (!clean || !folderModal) return;
    if (folderModal.mode === 'create') {
      const sc = folderModal.scope ?? activeScope;
      const parent = sc === 'photos' ? photosFolderId : filesFolderId;
      createFolder(clean, parent, sc);
    } else if (folderModal.mode === 'rename-folder' && folderModal.id) {
      renameFolder(folderModal.id, clean);
    } else if (folderModal.mode === 'rename-file' && folderModal.id) {
      void renameFile(folderModal.id, clean);
    }
    setFolderModal(null);
    setModalText('');
  }

  const gapPx = gridColumns >= 5 ? 1.5 : 2;
  const mediaTileSize = Math.floor((windowWidth - gapPx * (gridColumns - 1)) / gridColumns);
  const folderCardWidth = Math.max(120, Math.floor((windowWidth - 76) / 2));

  const isMediaGridView = storageSection === 'photos' || storageSection === 'videos';
  const currentFolderObj = activeFolderId ? folderById.get(activeFolderId) ?? null : null;
  const headerTitle = currentFolderObj
    ? currentFolderObj.name
    : SECTIONS.find((s) => s.key === storageSection)?.label ?? 'Photos';

  const allSelected = currentSelectableList.length > 0 && selectedIds.length === currentSelectableList.length;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const gaugeParts = useMemo(() => {
    const by = { photo: 0, video: 0, doc: 0, other: 0 };
    for (const f of files) {
      const grp = classifyMime(f.mimeType);
      if (grp === 'photo') by.photo += f.size || 0;
      else if (grp === 'video') by.video += f.size || 0;
      else if (grp === 'document') by.doc += f.size || 0;
      else by.other += f.size || 0;
    }
    return [
      { label: 'Photos', color: '#5E72FF', value: by.photo },
      { label: 'Videos', color: '#3D8BFF', value: by.video },
      { label: 'Docs', color: '#12B76A', value: by.doc },
      { label: 'Other', color: '#F5CD47', value: by.other },
    ];
  }, [files]);

  // Month label badges on first item of each month when zoomed out (dense >= 5 columns, matching the video)
  const monthBadgeById = useMemo(() => {
    const map = new Map<string, string>();
    if (gridColumns < 5) return map;
    let lastMonth = '';
    for (const item of mediaGridItems) {
      const lbl = monthLabel(item.createdAt);
      if (lbl !== lastMonth) {
        map.set(item.id, lbl);
        lastMonth = lbl;
      }
    }
    return map;
  }, [mediaGridItems, gridColumns]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* ==================== TOP HEADER (matches video clean white + frosted floating pills) ==================== */}
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 14, paddingBottom: 8, backgroundColor: '#FFFFFF', zIndex: 30, elevation: 12 }}>
        {selectMode ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <GlassPillButton icon="close" onPress={exitSelection} />
              <View>
                <T v="h2" style={{ fontSize: 18 }}>{selectedIds.length} items selected</T>
                <T v="cap" c={colors.muted}>Selection mode</T>
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <GlassPillButton
                label={allSelected ? 'Clear' : 'Select All'}
                color="#3B4FF5"
                onPress={() => {
                  if (allSelected) setSelectedIds([]);
                  else setSelectedIds(currentSelectableList.map((f) => f.id));
                }}
              />
              <GlassPillButton icon="ellipsis-vertical" onPress={() => setActionSheetOpen(true)} />
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, paddingRight: 8 }}>
              {((storageSection === 'photos' && photosFolderId) || (storageSection === 'files' && filesFolderId)) ? (
                <GlassPillButton icon="chevron-back" onPress={goBackStep} />
              ) : null}
              <View style={{ flex: 1 }}>
                <T v="title" style={{ fontSize: 28 }} numberOfLines={1}>{headerTitle}</T>
                {breadcrumbs.length > 0 ? (
                  <T v="cap" c={colors.muted} numberOfLines={1}>{breadcrumbs.map((b) => b.name).join(' / ')}</T>
                ) : null}
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {currentFolderObj && (
                <GlassPillButton icon="archive-outline" onPress={() => void handleZipFolder(currentFolderObj)} />
              )}
              <GlassPillButton icon={retrieveBusy || syncing ? 'sync' : 'cloud-download-outline'} color={channelInfo?.ready ? colors.success : A} onPress={() => void handleRetrieveAll()} />
              <GlassPillButton icon={searchOpen ? 'close' : 'search'} onPress={() => { setSearchOpen((v) => !v); if (searchOpen) setQuery(''); }} />
              <GlassPillButton icon="ellipsis-vertical" onPress={openMoreMenu} />
            </View>
          </View>
        )}

        {/* Search input when toggled */}
        {searchOpen && !selectMode && (
          <View style={{ marginTop: 8 }}>
            <SearchPill value={query} onChangeText={setQuery} />
          </View>
        )}

        {/* Section Tabs */}
        {!selectMode && (
          <ScrollView ref={sectionTabsRef} horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }} contentContainerStyle={{ gap: 7, paddingRight: 10 }}>
            {SECTIONS.map((sec) => {
              const active = storageSection === sec.key || (storageSection === 'overview' && sec.key === 'overview');
              const badge = sec.key === 'queue' && stats.queueTotal > 0 ? ` (${stats.queueTotal})` : '';
              return (
                <Pressable
                  key={sec.key}
                  onPress={() => setStorageSection(sec.key)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    paddingHorizontal: 13,
                    height: 34,
                    borderRadius: 17,
                    backgroundColor: active ? sec.color : colors.fill,
                  }}
                >
                  <Ionicons name={sec.icon} size={15} color={active ? '#fff' : colors.ink2} />
                  <T v="small" c={active ? '#fff' : colors.ink2} style={{ fontWeight: '700', fontSize: 13 }}>{sec.label}{badge}</T>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </View>

      <Animated.View style={{ flex: 1, transform: [{ translateX: sectionSlideX }] }} {...storageSwipe.panHandlers}>
      {/* ==================== MEDIA GRID (Photos / Videos / Album Contents / Folder Contents) ==================== */}
      {isMediaGridView && (
        <View
          style={{ flex: 1 }}
          onTouchStart={onGridTouchStart}
          onTouchMove={onGridTouchMove}
          onTouchEnd={onGridTouchEnd}
          onTouchCancel={onGridTouchEnd}
        >
          {/* Floating frosted date-range pill while scrolling */}
          {visibleRangeLabel ? (
            <View pointerEvents="none" style={{ position: 'absolute', top: 10, left: 12, zIndex: 15 }}>
              <View
                style={{
                  borderRadius: 18,
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  backgroundColor: 'rgba(255,255,255,0.92)',
                  borderWidth: 1,
                  borderColor: 'rgba(15,23,42,0.08)',
                  ...shadow(0.06, 10, 3),
                }}
              >
                <T v="small" style={{ fontWeight: '700', fontSize: 13 }}>{visibleRangeLabel}</T>
              </View>
            </View>
          ) : null}

          <Animated.View style={{ flex: 1, transform: [{ scale: pinchScale }] }}>
            <FlatList
              key={`grid-${gridColumns}`}
              data={mediaGridItems}
              keyExtractor={(item) => item.id}
              numColumns={gridColumns}
              overScrollMode="always"
              scrollEnabled={!isPinching}
              refreshControl={<RefreshControl refreshing={refreshing || syncing} onRefresh={() => void onPullRefresh()} tintColor={A} colors={[A]} />}
              removeClippedSubviews
              initialNumToRender={18}
              maxToRenderPerBatch={12}
              windowSize={5}
              onViewableItemsChanged={onViewableChanged}
              viewabilityConfig={{ itemVisiblePercentThreshold: 30 }}
              onScroll={(e) => {
                const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
                const max = Math.max(1, contentSize.height - layoutMeasurement.height);
                scrollThumbRatioAnim.setValue(Math.max(0, Math.min(1, contentOffset.y / max)));
                if (!scrollingRef.current) {
                  scrollingRef.current = true;
                  setScrolling(true);
                }
                if (scrollHideTimer.current) clearTimeout(scrollHideTimer.current);
                scrollHideTimer.current = setTimeout(() => {
                  scrollingRef.current = false;
                  setScrolling(false);
                }, 1000);
              }}
              scrollEventThrottle={32}
              columnWrapperStyle={gridColumns > 1 ? { gap: gapPx, marginBottom: gapPx } : undefined}
              contentContainerStyle={{ flexGrow: 1, paddingTop: visibleRangeLabel ? 48 : 12, paddingBottom: insets.bottom + (selectMode ? 170 : 120), gap: gridColumns === 1 ? gapPx : undefined }}
              ListHeaderComponent={
                <View style={{ paddingHorizontal: 14, paddingBottom: 10, gap: 10 }}>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Button
                        title={storageSection === 'videos' ? 'Add Videos' : 'Add Photos'}
                        icon="add"
                        small
                        variant="soft"
                        accent={storageSection === 'videos' ? '#0A84FF' : A}
                        onPress={() => void handleAddFiles('photos')}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Button
                        title="Add Folder"
                        icon="folder-open-outline"
                        small
                        variant="soft"
                        accent="#12B76A"
                        onPress={() => void handleAddFolder()}
                      />
                    </View>
                    {storageSection === 'photos' && (
                      <View style={{ flex: 0.9 }}>
                        <Button
                          title="New Folder"
                          icon="create-outline"
                          small
                          variant="soft"
                          accent="#6D5EF6"
                          onPress={() => { setModalText(''); setFolderModal({ mode: 'create', scope: 'photos' }); }}
                        />
                      </View>
                    )}
                  </View>
                  {storageSection === 'photos' && visibleFolders.length > 0 ? (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                      {visibleFolders.map((folder) => (
                        <FolderCard
                          key={folder.id}
                          folder={folder}
                          width={148}
                          meta={folderStats.get(folder.id) ?? { count: 0, bytes: 0 }}
                          onOpen={(f) => setPhotosFolderId(f.id)}
                          onActions={promptFolderActions}
                        />
                      ))}
                    </ScrollView>
                  ) : null}
                </View>
              }
              ListEmptyComponent={
                <View style={{ padding: 24, alignItems: 'center', marginTop: 24 }}>
                  <Ionicons name={storageSection === 'videos' ? 'videocam-outline' : 'images-outline'} size={44} color={colors.muted} />
                  <T v="h3" style={{ marginTop: 12 }}>
                    {storageSection === 'videos' ? 'No videos yet' : 'No photos here'}
                  </T>
                  <T v="small" style={{ textAlign: 'center', marginTop: 4 }}>
                    {storageSection === 'videos'
                      ? 'Add videos or an entire folder — uploads run automatically in the background.'
                      : 'Add photos or an entire folder — uploads run automatically in the background.'}
                  </T>
                </View>
              }
              renderItem={({ item }) => (
                <MediaTile
                  file={item}
                  size={mediaTileSize}
                  dense={gridColumns >= 5}
                  selectMode={selectMode}
                  selected={selectedSet.has(item.id)}
                  monthBadge={monthBadgeById.get(item.id) ?? null}
                  onPress={handleTilePress}
                  onLongPress={handleTileLongPress}
                />
              )}
            />
          </Animated.View>

          {/* Fast-scroll pill thumb on right edge */}
          {scrolling && mediaGridItems.length > 15 && (
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                right: 6,
                top: 56,
                transform: [{
                  translateY: scrollThumbRatioAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, Math.max(80, windowHeight - 300)],
                  }),
                }],
                width: 34,
                height: 46,
                borderRadius: 17,
                backgroundColor: 'rgba(255,255,255,0.92)',
                borderWidth: 1,
                borderColor: colors.line,
                alignItems: 'center',
                justifyContent: 'center',
                ...shadow(0.12, 12, 4),
              }}
            >
              <Ionicons name="swap-vertical" size={16} color={colors.ink} />
            </Animated.View>
          )}
        </View>
      )}

      {/* ==================== DOCS & FILES ==================== */}
      {storageSection === 'files' && (
        <ScrollView overScrollMode="always" refreshControl={<RefreshControl refreshing={refreshing || syncing} onRefresh={() => void onPullRefresh()} tintColor={A} colors={[A]} />} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 10, paddingBottom: insets.bottom + (selectMode ? 170 : 120) }}>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
            <View style={{ flex: 1 }}><Button title="Add Docs" icon="document-attach-outline" small variant="soft" accent={A} onPress={() => void handleAddFiles('files')} /></View>
            <View style={{ flex: 1 }}><Button title="Add Folder" icon="folder-open-outline" small variant="soft" accent="#12B76A" onPress={() => void handleAddFolder()} /></View>
            <View style={{ flex: 1 }}><Button title="New Folder" icon="add" small variant="soft" accent={A} onPress={() => { setModalText(''); setFolderModal({ mode: 'create', scope: 'files' }); }} /></View>
          </View>

          {currentFolderObj && (
            <View style={{ marginBottom: 12 }}>
              <Button
                title={zipBusy ? 'Building ZIP…' : 'Download Folder as ZIP'}
                icon="archive-outline"
                small
                variant="soft"
                accent="#3B4FF5"
                loading={zipBusy}
                onPress={() => void handleZipFolder(currentFolderObj)}
              />
            </View>
          )}

          {visibleFolders.length > 0 && (
            <View style={{ marginBottom: 14, borderRadius: 24, padding: 12, backgroundColor: '#F7F8FC', borderWidth: 1, borderColor: colors.line }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                {visibleFolders.map((folder) => (
                  <FolderCard
                    key={folder.id}
                    folder={folder}
                    width={folderCardWidth}
                    meta={folderStats.get(folder.id) ?? { count: 0, bytes: 0 }}
                    onOpen={(f) => setFilesFolderId(f.id)}
                    onActions={promptFolderActions}
                  />
                ))}
              </View>
            </View>
          )}

          {filesTabItems.length > 0 ? (
            <Card pad={8} r={24}>
              {filesTabItems.map((file, i, arr) => (
                <FileRow
                  key={file.id}
                  file={file}
                  last={i === arr.length - 1}
                  selectMode={selectMode}
                  selected={selectedSet.has(file.id)}
                  onPress={handleTilePress}
                  onLongPress={handleTileLongPress}
                  onActions={promptFileActions}
                />
              ))}
            </Card>
          ) : visibleFolders.length === 0 ? (
            <Card pad={26} r={24}>
              <View style={{ alignItems: 'center', gap: 8 }}>
                <Ionicons name="folder-open-outline" size={38} color={colors.muted} />
                <T v="h3">This folder is empty</T>
                <T v="small" style={{ textAlign: 'center' }}>Create a folder or add files/folders to back up to Telegram.</T>
              </View>
            </Card>
          ) : null}
        </ScrollView>
      )}

      {/* ==================== FOLDERS ==================== */}
      {storageSection === 'folders' && (
        <ScrollView overScrollMode="always" refreshControl={<RefreshControl refreshing={refreshing || syncing} onRefresh={() => void onPullRefresh()} tintColor={A} colors={[A]} />} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 10, paddingBottom: insets.bottom + 120 }}>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <View style={{ flex: 1 }}><Button title="Add Folder" icon="folder-open-outline" small variant="soft" accent="#12B76A" onPress={() => void handleAddFolder()} /></View>
            <View style={{ flex: 1 }}><Button title="New Docs Folder" icon="folder-outline" small variant="soft" accent={A} onPress={() => { setModalText(''); setFolderModal({ mode: 'create', scope: 'files' }); }} /></View>
            <View style={{ flex: 1 }}><Button title="New Photos Folder" icon="images-outline" small variant="soft" accent="#6D5EF6" onPress={() => { setModalText(''); setFolderModal({ mode: 'create', scope: 'photos' }); }} /></View>
          </View>
          {visibleFolders.length === 0 ? (
            <Card pad={26} r={24}>
              <View style={{ alignItems: 'center', gap: 8 }}>
                <Ionicons name="folder-outline" size={38} color={colors.muted} />
                <T v="h3">No folders created yet</T>
                <T v="small" style={{ textAlign: 'center' }}>PattuVault maintains your virtual folder structure and maps every file to Telegram.</T>
              </View>
            </Card>
          ) : (
            <View style={{ borderRadius: 24, padding: 12, backgroundColor: '#F7F8FC', borderWidth: 1, borderColor: colors.line }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                {visibleFolders.map((folder) => (
                  <FolderCard
                    key={folder.id}
                    folder={folder}
                    width={folderCardWidth}
                    meta={folderStats.get(folder.id) ?? { count: 0, bytes: 0 }}
                    onOpen={(f) => {
                      if (f.scope === 'photos') { setPhotosFolderId(f.id); setStorageSection('photos'); }
                      else { setFilesFolderId(f.id); setStorageSection('files'); }
                    }}
                    onActions={promptFolderActions}
                  />
                ))}
              </View>
            </View>
          )}
        </ScrollView>
      )}

      {/* ==================== UPLOAD QUEUE ==================== */}
      {storageSection === 'queue' && (
        <FlatList
          data={queueItems}
          keyExtractor={(item) => item.id}
          overScrollMode="always"
          refreshControl={<RefreshControl refreshing={refreshing || syncing} onRefresh={() => void onPullRefresh()} tintColor={A} colors={[A]} />}
          initialNumToRender={10}
          maxToRenderPerBatch={8}
          windowSize={5}
          contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 10, paddingBottom: insets.bottom + 120, gap: 12 }}
          ListHeaderComponent={
            <Card pad={16} r={24}>
              <T v="h2">Upload Queue</T>
              <T v="small" style={{ marginTop: 4 }}>
                Pending: {stats.pending} · Uploading: {stats.uploading} · Paused: {stats.paused} · Failed: {stats.failed} · Backed up: {stats.backedUp}
              </T>
              <View style={{ gap: 8, marginTop: 14 }}>
                <Button
                  title={queueRunning ? 'Uploading in background…' : 'Back up to Telegram'}
                  icon="cloud-upload"
                  accent="#3B4FF5"
                  loading={queueRunning}
                  onPress={() => {
                    showToast('Uploading in background… you can keep using the app.', 'info');
                    void startBackup().then(() => showToast('Backup queue finished.', 'ok')).catch((e) => showToast(e.message, 'error'));
                  }}
                />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}><Button title="Add Files" icon="add" small variant="soft" accent={A} onPress={() => void handleAddFiles()} /></View>
                  <View style={{ flex: 1 }}><Button title="Add Folder" icon="folder-open-outline" small variant="soft" accent="#12B76A" onPress={() => void handleAddFolder()} /></View>
                </View>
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
                      Alert.alert(
                        'Cancel all pending uploads?',
                        'Pending and paused uploads will be removed from the queue. Files already backed up to Telegram will not be deleted.',
                        [
                          { text: 'Keep Queue', style: 'cancel' },
                          { text: 'Cancel All', style: 'destructive', onPress: () => void cancelAllUploads() },
                        ]
                      );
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
                <T v="small" style={{ textAlign: 'center' }}>Select files or folders to queue them for private Telegram cloud backup.</T>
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
      )}

      {/* ==================== STATUS / OVERVIEW ==================== */}
      {storageSection === 'overview' && (
        <ScrollView overScrollMode="always" refreshControl={<RefreshControl refreshing={refreshing || syncing} onRefresh={() => void onPullRefresh()} tintColor={A} colors={[A]} />} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 10, paddingBottom: insets.bottom + 120, gap: 14 }}>
          <Card pad={14} r={22} tint={channelInfo?.ready ? colors.success : A}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: withAlpha(channelInfo?.ready ? colors.success : A, 0.14), alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="paper-plane" size={20} color={channelInfo?.ready ? colors.success : A} />
              </View>
              <View style={{ flex: 1 }}>
                <T v="h3">{channelInfo?.title || 'PattuVault Storage'}</T>
                <T v="small" c={channelInfo?.ready ? colors.success : colors.ink2}>
                  {channelInfo?.ready ? `Private channel active · ${channelInfo.memberCount ?? 1} member` : 'Connect Telegram to enable private cloud backup'}
                </T>
              </View>
              <Button title={channelInfo?.ready ? 'Retrieve' : 'Setup'} small variant="soft" accent={A} loading={retrieveBusy || syncing} onPress={() => channelInfo?.ready ? void handleRetrieveAll() : push('telegram')} />
            </View>
          </Card>

          <Card pad={18} r={26}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Ionicons name="hardware-chip-outline" size={20} color={colors.ink} />
              <T v="h2" style={{ flex: 1, fontSize: 17.5 }}>Cloud Storage Volume</T>
              <T v="cap" c={colors.muted}>{files.length} items</T>
            </View>
            <MemoryGauge
              parts={gaugeParts}
              usedLabel={formatBytes(stats.used)}
              availableLabel={formatBytes(stats.available)}
            />
          </Card>

          <View style={{ gap: 10 }}>
            <Button
              title={queueRunning ? 'Backing up to Telegram…' : `Common Backup · All Files & App Data${stats.pending > 0 ? ` (${stats.pending} queued)` : ''}`}
              icon="cloud-upload"
              accent="#3B4FF5"
              loading={queueRunning}
              onPress={() => void performCommonBackup().then((r) => showToast(`Backed up ${r.filesCount} files, ${r.vaultCount} passwords, ${r.moneyCount} money & ${r.tasksCount} reminders.`, 'ok')).catch((e) => showToast(e.message, 'error'))}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}><Button title="Add Files" icon="document-attach-outline" variant="soft" accent={A} small onPress={() => void handleAddFiles()} /></View>
              <View style={{ flex: 1 }}><Button title="Add Folder" icon="folder-open-outline" variant="soft" accent="#12B76A" small onPress={() => void handleAddFolder()} /></View>
            </View>
            <Button title="Retrieve Uploaded Files & Data from Telegram" icon="cloud-download-outline" variant="soft" accent="#168ACD" small loading={retrieveBusy || syncing} onPress={() => void handleRetrieveAll()} />
          </View>
        </ScrollView>
      )}
      </Animated.View>

      {/* ==================== FLOATING SELECTION ACTION BAR ==================== */}
      {selectMode && selectedIds.length > 0 && (
        <View
          style={{
            position: 'absolute',
            left: 14,
            right: 14,
            bottom: Math.max(insets.bottom, 10) + 84,
            zIndex: 40,
            borderRadius: 24,
            overflow: 'hidden',
            backgroundColor: 'rgba(255,255,255,0.94)',
            borderWidth: 1,
            borderColor: colors.line,
            ...shadow(0.16, 22, 8),
          }}
        >
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 10, gap: 6 }}>
            {[
              { label: 'Download', icon: 'download-outline' as const, color: A, onPress: () => void downloadSelected(selectedIds) },
              { label: 'Share', icon: 'share-outline' as const, color: '#6D5EF6', onPress: () => void shareSelected(selectedIds) },
              { label: 'Move', icon: 'folder-open-outline' as const, color: '#12B76A', onPress: () => setFolderOpTarget({ kind: 'files', mode: 'move', ids: selectedIds, scope: activeScope }) },
              { label: 'Copy', icon: 'copy-outline' as const, color: '#0A84FF', onPress: () => setFolderOpTarget({ kind: 'files', mode: 'copy', ids: selectedIds, scope: activeScope }) },
              { label: 'Back up', icon: 'cloud-upload-outline' as const, color: '#FF8A00', onPress: () => void backupSelected(selectedIds) },
              { label: 'Delete', icon: 'trash-outline' as const, color: colors.danger, onPress: () => confirmDeleteSelected(selectedIds) },
            ].map((act) => (
              <Pressable
                key={act.label}
                onPress={act.onPress}
                style={{ alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, backgroundColor: withAlpha(act.color, 0.1) }}
              >
                <Ionicons name={act.icon} size={19} color={act.color} />
                <T v="cap" c={act.color} style={{ marginTop: 3, fontSize: 10.5 }}>{act.label}</T>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      {!hydrated && (
        <View style={{ padding: 24, alignItems: 'center' }}>
          <ActivityIndicator color={A} />
        </View>
      )}

      {/* ==================== SELECTION ACTION MENU SHEET (matches prompt section 2) ==================== */}
      <Sheet visible={actionSheetOpen} onClose={() => setActionSheetOpen(false)} title={`${selectedIds.length} items selected`}>
        <T v="small" c={colors.muted} style={{ marginBottom: 14 }}>Selection mode · Selected media actions</T>
        <View style={{ gap: 8 }}>
          <Button title="Download" icon="download-outline" variant="soft" accent={A} onPress={() => { setActionSheetOpen(false); void downloadSelected(selectedIds); }} />
          <Button title="Share" icon="share-outline" variant="soft" accent="#6D5EF6" onPress={() => { setActionSheetOpen(false); void shareSelected(selectedIds); }} />
          <Button title="Move" icon="folder-open-outline" variant="soft" accent="#12B76A" onPress={() => { setActionSheetOpen(false); setFolderOpTarget({ kind: 'files', mode: 'move', ids: selectedIds, scope: activeScope }); }} />
          <Button title="Copy" icon="copy-outline" variant="soft" accent="#0A84FF" onPress={() => { setActionSheetOpen(false); setFolderOpTarget({ kind: 'files', mode: 'copy', ids: selectedIds, scope: activeScope }); }} />
          <Button title="Back up" icon="cloud-upload-outline" variant="soft" accent="#FF8A00" onPress={() => { setActionSheetOpen(false); void backupSelected(selectedIds); }} />
          <Button title="Delete" icon="trash-outline" variant="danger" onPress={() => { setActionSheetOpen(false); confirmDeleteSelected(selectedIds); }} />
          <Button title="Cancel" variant="ghost" onPress={() => { setActionSheetOpen(false); exitSelection(); }} />
        </View>
      </Sheet>

      {/* ==================== FOLDER LONG-PRESS ACTION SHEET ==================== */}
      <Sheet visible={!!folderActionTarget} onClose={() => setFolderActionTarget(null)} title={folderActionTarget?.name ?? 'Folder'}>
        {folderActionTarget && (
          <View style={{ gap: 8 }}>
            <T v="small" c={colors.muted} style={{ marginBottom: 6 }}>
              {folderStats.get(folderActionTarget.id)?.count ?? 0} items · {formatBytes(folderStats.get(folderActionTarget.id)?.bytes ?? 0)}
            </T>
            <Button
              title="Open folder"
              icon="folder-open-outline"
              variant="soft"
              accent={A}
              onPress={() => {
                const target = folderActionTarget;
                setFolderActionTarget(null);
                setStorageSection(target.scope);
                if (target.scope === 'photos') setPhotosFolderId(target.id);
                else setFilesFolderId(target.id);
              }}
            />
            <Button
              title="Download folder as ZIP"
              icon="archive-outline"
              variant="soft"
              accent="#3B4FF5"
              onPress={() => {
                const target = folderActionTarget;
                setFolderActionTarget(null);
                void handleZipFolder(target);
              }}
            />
            <Button
              title="Rename"
              icon="create-outline"
              variant="soft"
              accent="#12B76A"
              onPress={() => {
                const target = folderActionTarget;
                setFolderActionTarget(null);
                setModalText(target.name);
                setFolderModal({ mode: 'rename-folder', id: target.id, scope: target.scope });
              }}
            />
            <Button
              title="Move folder"
              icon="swap-horizontal-outline"
              variant="soft"
              accent="#0A84FF"
              onPress={() => {
                const target = folderActionTarget;
                setFolderActionTarget(null);
                setFolderOpTarget({ kind: 'folder', id: target.id, scope: target.scope });
              }}
            />
            <Button
              title={folderActionTarget.favorite ? 'Remove from favorites' : 'Add to favorites'}
              icon={folderActionTarget.favorite ? 'star' : 'star-outline'}
              variant="soft"
              accent="#FF8A00"
              onPress={() => {
                toggleFolderFavorite(folderActionTarget.id);
                setFolderActionTarget(null);
              }}
            />
            <Button
              title="Delete folder"
              icon="trash-outline"
              variant="danger"
              onPress={() => {
                const target = folderActionTarget;
                setFolderActionTarget(null);
                Alert.alert(
                  `Delete "${target.name}"?`,
                  'Deleting removes this folder and deletes any backed-up Telegram cloud messages inside it.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Delete',
                      style: 'destructive',
                      onPress: async () => {
                        await deleteFolder(target.id, true);
                        const left = useCloudStorage.getState().pendingCloudDeletes.length;
                        showToast(
                          left > 0
                            ? `Deleted "${target.name}". Cloud removal will sync when online.`
                            : `Permanently deleted "${target.name}" from app & Telegram.`,
                          'ok'
                        );
                      },
                    },
                  ]
                );
              }}
            />
            <Button title="Cancel" variant="ghost" onPress={() => setFolderActionTarget(null)} />
          </View>
        )}
      </Sheet>

      {/* ==================== FILE ACTION SHEET ==================== */}
      <Sheet visible={!!fileActionTarget} onClose={() => setFileActionTarget(null)} title={fileActionTarget?.name ?? 'File'}>
        {fileActionTarget && (() => {
          const f = fileActionTarget;
          const dl = downloads[f.id];
          return (
            <View style={{ gap: 8 }}>
              <T v="small" c={colors.muted} style={{ marginBottom: 6 }}>{fileTypeLabel(f.mimeType)} · {formatBytes(f.size)}</T>
              <Button
                title={f.mimeType.startsWith('image/') || f.mimeType.startsWith('video/') ? 'Preview' : 'Open / Share'}
                icon="eye-outline"
                variant="soft"
                accent={A}
                onPress={() => { setFileActionTarget(null); handleTilePress(f); }}
              />
              {dl?.status === 'downloading' ? (
                <Button title="Pause download" icon="pause" variant="soft" accent={colors.warn} onPress={() => { setFileActionTarget(null); void pauseDownload(f.id); }} />
              ) : dl?.status === 'paused' || dl?.status === 'failed' ? (
                <Button title="Resume / Retry download" icon="play" variant="soft" accent={colors.success} onPress={() => { setFileActionTarget(null); void retryDownload(f.id); }} />
              ) : (
                <Button title="Download locally" icon="download-outline" variant="soft" accent={A} onPress={() => { setFileActionTarget(null); void downloadSelected([f.id]); }} />
              )}
              <Button title="Share" icon="share-outline" variant="soft" accent="#6D5EF6" onPress={() => { setFileActionTarget(null); void shareSelected([f.id]); }} />
              {f.mimeType.startsWith('image/') && Platform.OS === 'android' ? (
                <Button title="Set as wallpaper" icon="phone-portrait-outline" variant="soft" accent="#3B4FF5" onPress={() => { setFileActionTarget(null); void handleSetWallpaper(f); }} />
              ) : null}
              <Button title="Move to folder" icon="folder-open-outline" variant="soft" accent="#12B76A" onPress={() => { setFileActionTarget(null); setFolderOpTarget({ kind: 'files', mode: 'move', ids: [f.id], scope: f.scope }); }} />
              <Button title="Copy to folder" icon="copy-outline" variant="soft" accent="#0A84FF" onPress={() => { setFileActionTarget(null); setFolderOpTarget({ kind: 'files', mode: 'copy', ids: [f.id], scope: f.scope }); }} />
              {f.uploadStatus !== 'backed_up' && (
                <Button title="Back up to Telegram" icon="cloud-upload-outline" variant="soft" accent="#FF8A00" onPress={() => { setFileActionTarget(null); void backupSelected([f.id]); }} />
              )}
              <Button title="Rename" icon="create-outline" variant="soft" accent={colors.ink2} onPress={() => { setFileActionTarget(null); setModalText(f.name); setFolderModal({ mode: 'rename-file', id: f.id, scope: f.scope }); }} />
              <Button title="Delete" icon="trash-outline" variant="danger" onPress={() => { setFileActionTarget(null); confirmDeleteSelected([f.id]); }} />
              <Button title="Cancel" variant="ghost" onPress={() => setFileActionTarget(null)} />
            </View>
          );
        })()}
      </Sheet>

      {/* Create / Rename Modal */}
      <Modal visible={!!folderModal} transparent animationType="fade" onRequestClose={() => setFolderModal(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,20,35,0.35)', justifyContent: 'center', padding: 22 }}>
          <View style={{ backgroundColor: '#fff', borderRadius: 24, padding: 20 }}>
            <T v="h2">
              {folderModal?.mode === 'create' ? 'Create folder' : folderModal?.mode === 'rename-folder' ? 'Rename folder' : 'Rename file'}
            </T>
            <Field label="Name" value={modalText} onChangeText={setModalText} placeholder="Enter name" accent="#3B4FF5" autoFocus />
            <View style={{ flexDirection: 'row', gap: 9 }}>
              <View style={{ flex: 1 }}><Button title="Cancel" variant="soft" accent="#3B4FF5" onPress={() => setFolderModal(null)} /></View>
              <View style={{ flex: 1 }}><Button title="Save" accent="#3B4FF5" disabled={!modalText.trim()} onPress={submitFolderModal} /></View>
            </View>
          </View>
        </View>
      </Modal>

      {/* Move / Copy Folder Sheet */}
      <Sheet
        visible={!!folderOpTarget}
        onClose={() => setFolderOpTarget(null)}
        title={folderOpTarget?.kind === 'files' && folderOpTarget.mode === 'copy' ? 'Copy to folder' : 'Move to folder'}
      >
        <View style={{ gap: 8 }}>
          <Button
            title="Root folder"
            variant="soft"
            icon="home-outline"
            onPress={async () => {
              if (!folderOpTarget) return;
              if (folderOpTarget.kind === 'folder') {
                moveFolder(folderOpTarget.id, null);
              } else if (folderOpTarget.mode === 'copy') {
                const n = await copyFiles(folderOpTarget.ids, null);
                showToast(`Copied ${n} item(s) to Root.`, 'ok');
              } else {
                for (const id of folderOpTarget.ids) await moveFile(id, null);
                showToast(`Moved ${folderOpTarget.ids.length} item(s) to Root.`, 'ok');
              }
              setFolderOpTarget(null);
              exitSelection();
            }}
          />
          {folders
            .filter((f) => folderOpTarget && f.scope === folderOpTarget.scope && (folderOpTarget.kind !== 'folder' || f.id !== folderOpTarget.id))
            .map((f) => (
              <Button
                key={f.id}
                title={f.name}
                variant="soft"
                icon="folder-outline"
                onPress={async () => {
                  if (!folderOpTarget) return;
                  if (folderOpTarget.kind === 'folder') {
                    moveFolder(folderOpTarget.id, f.id);
                  } else if (folderOpTarget.mode === 'copy') {
                    const n = await copyFiles(folderOpTarget.ids, f.id);
                    showToast(`Copied ${n} item(s) to ${f.name}.`, 'ok');
                  } else {
                    for (const id of folderOpTarget.ids) await moveFile(id, f.id);
                    showToast(`Moved ${folderOpTarget.ids.length} item(s) to ${f.name}.`, 'ok');
                  }
                  setFolderOpTarget(null);
                  exitSelection();
                }}
              />
            ))}
        </View>
      </Sheet>

      {/* ==================== GOOGLE-PHOTOS-STYLE FULL-SCREEN HORIZONTAL SWIPE PREVIEW ==================== */}
      <Modal visible={!!previewFile} transparent animationType="fade" onRequestClose={() => setPreviewId(null)}>
        <View style={{ flex: 1, backgroundColor: '#05070B' }}>
          <FlatList
            ref={previewListRef}
            data={previewMediaList}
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
              const next = previewMediaList[idx];
              if (next && next.id !== previewId) setPreviewId(next.id);
            }}
            renderItem={({ item }) => {
              const dl = downloads[item.id];
              return (
                <Pressable
                  onPress={() => setHudVisible((v) => !v)}
                  style={{ width: windowWidth, height: windowHeight, alignItems: 'center', justifyContent: 'center' }}
                >
                  {item.localPath ? (
                    item.mimeType.startsWith('video/') ? (
                      <VideoPreview key={item.id} uri={item.localPath} active={item.id === previewId} />
                    ) : (
                      <Image source={{ uri: toFileUri(item.localPath) }} resizeMode="contain" style={{ width: '100%', height: '100%' }} />
                    )
                  ) : dl?.status === 'downloading' ? (
                    <View style={{ alignItems: 'center', gap: 12, width: '74%' }}>
                      <ActivityIndicator size="large" color="#fff" />
                      <T v="small" c="#fff">Downloading from Telegram… {Math.round(dl.progress * 100)}%</T>
                      <Bar value={dl.progress} color={A} height={6} />
                    </View>
                  ) : (
                    <View style={{ alignItems: 'center', gap: 12 }}>
                      <Ionicons name={item.mimeType.startsWith('video/') ? 'videocam-outline' : 'image-outline'} size={44} color="#8E99A8" />
                      <T v="small" c="#fff">Media stored in Telegram cloud</T>
                      <Button title="Download now" small onPress={() => void downloadFile(item.id)} />
                    </View>
                  )}
                </Pressable>
              );
            }}
          />

          {hudVisible && previewFile && (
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
                  <T v="h3" c="#fff" numberOfLines={1}>{previewFile.name}</T>
                  <T v="cap" c="#CBD5E1">
                    {dateHeaderLabel(previewFile.createdAt)} · {formatBytes(previewFile.size)}
                  </T>
                </View>
                <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.14)' }}>
                  <T v="cap" c="#fff">{previewIndex + 1} / {previewMediaList.length}</T>
                </View>
              </View>

              {/* Bottom Preview Tools Bar (Prev · Download · Share · Wallpaper · Delete · Next) */}
              <View
                pointerEvents="box-none"
                style={{
                  position: 'absolute',
                  left: 12,
                  right: 12,
                  bottom: insets.bottom + 14,
                  borderRadius: 24,
                  backgroundColor: 'rgba(18,22,32,0.84)',
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.14)',
                  paddingVertical: 10,
                  paddingHorizontal: 8,
                }}
              >
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, justifyContent: 'space-around', alignItems: 'center', gap: 6 }}>
                  <Pressable
                    disabled={previewIndex <= 0}
                    onPress={() => {
                      if (previewIndex > 0) {
                        const target = previewMediaList[previewIndex - 1];
                        previewListRef.current?.scrollToIndex({ index: previewIndex - 1, animated: true });
                        setPreviewId(target.id);
                      }
                    }}
                    style={{ alignItems: 'center', paddingHorizontal: 10, opacity: previewIndex > 0 ? 1 : 0.35 }}
                  >
                    <Ionicons name="chevron-back-circle-outline" size={22} color="#fff" />
                    <T v="cap" c="#fff" style={{ marginTop: 3, fontSize: 10 }}>Prev</T>
                  </Pressable>

                  <Pressable onPress={() => void downloadSelected([previewFile.id])} style={{ alignItems: 'center', paddingHorizontal: 10 }}>
                    <Ionicons name="download-outline" size={22} color="#fff" />
                    <T v="cap" c="#fff" style={{ marginTop: 3, fontSize: 10 }}>Download</T>
                  </Pressable>

                  <Pressable onPress={() => void shareSelected([previewFile.id])} style={{ alignItems: 'center', paddingHorizontal: 10 }}>
                    <Ionicons name="share-outline" size={22} color="#fff" />
                    <T v="cap" c="#fff" style={{ marginTop: 3, fontSize: 10 }}>Share</T>
                  </Pressable>

                  {previewFile.mimeType.startsWith('image/') && Platform.OS === 'android' ? (
                    <Pressable onPress={() => void handleSetWallpaper(previewFile)} style={{ alignItems: 'center', paddingHorizontal: 10 }}>
                      <Ionicons name="phone-portrait-outline" size={22} color="#fff" />
                      <T v="cap" c="#fff" style={{ marginTop: 3, fontSize: 10 }}>Wallpaper</T>
                    </Pressable>
                  ) : null}

                  <Pressable onPress={() => { setPreviewId(null); confirmDeleteSelected([previewFile.id]); }} style={{ alignItems: 'center', paddingHorizontal: 10 }}>
                    <Ionicons name="trash-outline" size={22} color="#FF6B6B" />
                    <T v="cap" c="#FF6B6B" style={{ marginTop: 3, fontSize: 10 }}>Delete</T>
                  </Pressable>

                  <Pressable
                    disabled={previewIndex < 0 || previewIndex >= previewMediaList.length - 1}
                    onPress={() => {
                      if (previewIndex >= 0 && previewIndex < previewMediaList.length - 1) {
                        const target = previewMediaList[previewIndex + 1];
                        previewListRef.current?.scrollToIndex({ index: previewIndex + 1, animated: true });
                        setPreviewId(target.id);
                      }
                    }}
                    style={{ alignItems: 'center', paddingHorizontal: 10, opacity: previewIndex < previewMediaList.length - 1 ? 1 : 0.35 }}
                  >
                    <Ionicons name="chevron-forward-circle-outline" size={22} color="#fff" />
                    <T v="cap" c="#fff" style={{ marginTop: 3, fontSize: 10 }}>Next</T>
                  </Pressable>
                </ScrollView>
              </View>
            </>
          )}
        </View>
      </Modal>
    </View>
  );
}

/** Compatibility exports retained for Settings and Home imports. */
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
