import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { greeting, inr, whenStr } from '../lib/format';
import { outstanding } from '../services/ai';
import { performCommonBackup, retrieveAllFromTelegram } from '../services/autobackup';
import { syncHomeWidgets } from '../services/widgetBridge';
import { flushNow, useApp } from '../state/store';
import { classifyMime, DISPLAY_CAPACITY_BYTES, formatBytes, useCloudStorage } from '../state/cloudStorage';
import { useUI } from '../state/ui';
import { ACCENT, accents, colors, shadow, withAlpha } from '../theme';
import { Page } from '../ui/Chrome';
import { Button, Card, IconBadge, IconName, Ring, SectionTitle, T } from '../ui/kit';
import { CAT } from './Tasks';

function Stat({ icon, label, value, sub, color, onPress }: { icon: IconName; label: string; value: string; sub: string; color: string; onPress: () => void }) {
  return (
    <Card tint={color} onPress={onPress} style={{ flex: 1 }} pad={16} r={24}>
      <IconBadge icon={icon} color={color} size={38} />
      <T v="cap" style={{ marginTop: 14 }} numberOfLines={1}>{label}</T>
      <T v="title" style={{ fontSize: 22, marginTop: 2 }} numberOfLines={1} adjustsFontSizeToFit>{value}</T>
      <T v="small" numberOfLines={1} style={{ fontSize: 12.5, marginTop: 2 }}>{sub}</T>
    </Card>
  );
}

const QUICK = ['Plan my day', 'Who owes me money?', 'Remind me to call tomorrow 6 PM'];

export function Home() {
  const { profile, tasks, money, vault, settings } = useApp();
  const files = useCloudStorage((s) => s.files);
  const uploadCount = useCloudStorage((s) => Object.keys(s.uploads).length);
  const channelInfo = useCloudStorage((s) => s.channelInfo);
  const queueRunning = useCloudStorage((s) => s.queueRunning);
  const { setTab, push, setLadduPrompt, showToast } = useUI();
  const [backupBusy, setBackupBusy] = useState<'backup' | 'retrieve' | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  async function onRefresh() {
    setRefreshing(true);
    try {
      await flushNow().catch(() => {});
      await useCloudStorage.getState().refreshChannelInfo().catch(() => {});
      const s = useApp.getState();
      syncHomeWidgets(s.tasks, s.money, s.phase === 'locked', useCloudStorage.getState().files);
      showToast('Dashboard refreshed.', 'ok');
    } finally {
      setRefreshing(false);
    }
  }

  const storageStats = useMemo(() => {
    let used = 0;
    let photos = 0;
    let videos = 0;
    let documents = 0;
    let other = 0;
    let pending = 0;
    let uploading = 0;
    let backedUp = 0;
    let failed = 0;
    for (const f of files) {
      used += Math.max(0, f.size || 0);
      const group = classifyMime(f.mimeType);
      if (group === 'photo') photos += 1;
      else if (group === 'video') videos += 1;
      else if (group === 'document') documents += 1;
      else other += 1;

      if (f.uploadStatus === 'backed_up') backedUp += 1;
      else if (f.uploadStatus === 'uploading') uploading += 1;
      else if (f.uploadStatus === 'failed') failed += 1;
      else pending += 1;
    }
    const available = Math.max(0, DISPLAY_CAPACITY_BYTES - used);
    const activeCount = uploadCount || uploading;
    return { used, available, photos, videos, documents, other, pending, uploading: activeCount, backedUp, failed };
  }, [files, uploadCount]);

  const receive = money.filter((m) => m.kind === 'lent').reduce((s, m) => s + outstanding(m), 0);
  const owe = money.filter((m) => m.kind === 'borrowed').reduce((s, m) => s + outstanding(m), 0);
  const pending = useMemo(() => tasks.filter((t) => !t.done).sort((a, b) => a.dueAt.localeCompare(b.dueAt)), [tasks]);
  const today = pending.filter((t) => new Date(t.dueAt).toDateString() === new Date().toDateString()).length;
  const first = profile?.name.split(' ')[0] ?? '';
  const d = new Date();
  const date = d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  const usedFraction = Math.min(1, storageStats.used / DISPLAY_CAPACITY_BYTES);

  return (
    <Page title={`${greeting()}, ${first}`} subtitle={date} onRefresh={() => void onRefresh()} refreshing={refreshing}>
      {/* 1. Storage */}
      <SectionTitle right={<Pressable onPress={() => setTab('storage')}><T v="h3" c={accents.storage}>Open</T></Pressable>}>Storage</SectionTitle>
      <Card onPress={() => setTab('storage')} pad={16} r={26}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Ring size={106} stroke={11} segments={[{ value: Math.max(usedFraction, storageStats.used > 0 ? 0.025 : 0), color: accents.storage }]}>
            <View style={{ alignItems: 'center', paddingHorizontal: 8 }}>
              <T v="h3" c={accents.storage} numberOfLines={1} adjustsFontSizeToFit>{formatBytes(storageStats.used)}</T>
              <T v="cap" style={{ fontSize: 10 }}>USED</T>
            </View>
          </Ring>
          <View style={{ flex: 1, gap: 3 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="paper-plane" size={14} color={channelInfo?.ready ? colors.success : accents.storage} />
              <T v="h3" numberOfLines={1}>{channelInfo?.title || 'PattuVault Storage'}</T>
            </View>
            <T v="small">Available: {formatBytes(storageStats.available)}</T>
            <T v="cap" c={colors.muted}>100 TB display capacity (UI mock)</T>
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
          {[
            { label: 'Photos', count: storageStats.photos, color: '#6D5EF6' },
            { label: 'Videos', count: storageStats.videos, color: '#0A84FF' },
            { label: 'Docs', count: storageStats.documents, color: '#12B76A' },
            { label: 'Other', count: storageStats.other, color: '#FF8A00' },
          ].map((b) => (
            <View key={b.label} style={{ flex: 1, borderRadius: 14, backgroundColor: colors.fill, paddingVertical: 9, paddingHorizontal: 8, alignItems: 'center' }}>
              <T v="h3" c={b.color}>{b.count}</T>
              <T v="cap" style={{ fontSize: 10 }}>{b.label.toUpperCase()}</T>
            </View>
          ))}
        </View>

        <View style={{ marginTop: 12, borderRadius: 14, backgroundColor: colors.fill, paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons
            name={queueRunning || storageStats.uploading > 0 ? 'cloud-upload' : storageStats.failed > 0 ? 'alert-circle' : 'checkmark-circle'}
            size={18}
            color={queueRunning || storageStats.uploading > 0 ? accents.storage : storageStats.failed > 0 ? colors.danger : colors.success}
          />
          <T v="small" style={{ flex: 1 }}>
            {queueRunning || storageStats.uploading > 0
              ? `Uploading ${storageStats.uploading} · ${storageStats.pending} pending`
              : storageStats.pending > 0 || storageStats.failed > 0
                ? `Queue: ${storageStats.pending} pending · ${storageStats.failed} failed · ${storageStats.backedUp} backed up`
                : `Upload activity: ${storageStats.backedUp} backed up to Telegram`}
          </T>
          <Ionicons name="chevron-forward" size={16} color={colors.muted} />
        </View>
      </Card>


      {/* 2. Reminder Details */}
      <SectionTitle right={<Pressable onPress={() => setTab('tasks')}><T v="h3" c={accents.tasks}>See all</T></Pressable>}>Reminder Details</SectionTitle>
      <View style={{ flexDirection: 'row', gap: 12, marginBottom: 12 }}>
        <Stat icon="alarm" label="TODAY" value={String(today)} sub={pending.length ? `${pending.length} pending` : 'No reminders'} color={accents.tasks} onPress={() => setTab('tasks')} />
        <Stat icon="calendar" label="UPCOMING" value={String(pending.length)} sub="Open reminders" color="#FF8A00" onPress={() => setTab('tasks')} />
      </View>
      {pending.length === 0 ? (
        <Card onPress={() => setTab('tasks')} pad={16} r={24}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <IconBadge icon="add-circle" color={accents.tasks} size={42} />
            <View style={{ flex: 1 }}><T v="h3">No reminders yet</T><T v="small">Tap to add your first reminder</T></View>
          </View>
        </Card>
      ) : (
        <Card pad={6} r={26}>
          {pending.slice(0, 3).map((t, i, a) => {
            const c = CAT[t.category];
            return (
              <Pressable key={t.id} onPress={() => setTab('tasks')} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderBottomWidth: i === a.length - 1 ? 0 : 0.6, borderColor: colors.line }}>
                <IconBadge icon={c.icon} color={c.color} size={42} />
                <View style={{ flex: 1 }}><T v="h3" numberOfLines={1}>{t.title}</T><T v="small" c={new Date(t.dueAt).getTime() < Date.now() ? colors.danger : colors.ink2} style={{ fontWeight: '600', fontSize: 12.5 }}>{whenStr(t.dueAt)}</T></View>
              </Pressable>
            );
          })}
        </Card>
      )}

      {/* 3. Payment */}
      <SectionTitle right={<Pressable onPress={() => setTab('money')}><T v="h3" c={accents.money}>View details</T></Pressable>}>Payment</SectionTitle>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Stat icon="arrow-down-circle" label="TO RECEIVE" value={inr(receive)} sub={money.length ? 'From people' : 'No entries'} color={accents.money} onPress={() => setTab('money')} />
        <Stat icon="arrow-up-circle" label="TO PAY" value={inr(owe)} sub={money.length ? 'To people' : 'No entries'} color="#FF6B35" onPress={() => setTab('money')} />
      </View>

      {/* Keep Password Vault directly accessible without changing its existing data or behaviour. */}
      <Pressable onPress={() => setTab('vault')} style={{ marginTop: 12 }}>
        <Card pad={13} r={20}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <IconBadge icon="key" color={accents.vault} size={38} />
            <View style={{ flex: 1 }}><T v="h3">Password Vault</T><T v="small">{vault.length} encrypted {vault.length === 1 ? 'entry' : 'entries'}</T></View>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </View>
        </Card>
      </Pressable>

      {/* Common Backup & Retrieve (Passwords, Money, Reminders, Files & Folders) */}
      <SectionTitle right={<Pressable onPress={() => push('backup')}><T v="h3" c={accents.storage}>Manage</T></Pressable>}>Common Backup</SectionTitle>
      <Card pad={16} r={24}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconBadge icon="cloud-done" color={accents.storage} size={42} />
          <View style={{ flex: 1 }}>
            <T v="h3">All data & Telegram cloud</T>
            <T v="small" style={{ marginTop: 2 }}>
              {vault.length} passwords · {money.length} money · {tasks.length} reminders · {files.length} files
            </T>
            {settings.lastBackupAt ? (
              <T v="cap" c={colors.muted} style={{ marginTop: 2 }}>Last backup: {new Date(settings.lastBackupAt).toLocaleDateString('en-IN')}</T>
            ) : null}
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
          <View style={{ flex: 1 }}>
            <Button
              title="Back up all"
              icon="cloud-upload-outline"
              small
              accent="#3B4FF5"
              loading={backupBusy === 'backup'}
              disabled={backupBusy !== null}
              onPress={async () => {
                setBackupBusy('backup');
                try {
                  const r = await performCommonBackup();
                  showToast(`Backed up ${r.vaultCount} passwords, ${r.moneyCount} money, ${r.tasksCount} reminders & ${r.filesCount} files.`, 'ok');
                } catch (e) {
                  showToast(e instanceof Error ? e.message : 'Backup failed.', 'error');
                } finally {
                  setBackupBusy(null);
                }
              }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              title="Retrieve"
              icon="cloud-download-outline"
              small
              variant="soft"
              accent={accents.storage}
              loading={backupBusy === 'retrieve'}
              disabled={backupBusy !== null}
              onPress={async () => {
                setBackupBusy('retrieve');
                try {
                  const r = await retrieveAllFromTelegram();
                  if (r.needsPassphrase) {
                    push('backup');
                    showToast('Backup found! Enter your backup password to restore.', 'info');
                  } else {
                    showToast(`Retrieved ${r.filesCount} files (${formatBytes(r.totalBytes)}), ${r.vaultCount} passwords & ${r.moneyCount} money records.`, 'ok');
                  }
                } catch (e) {
                  showToast(e instanceof Error ? e.message : 'Retrieve failed.', 'error');
                } finally {
                  setBackupBusy(null);
                }
              }}
            />
          </View>
        </View>
      </Card>

      {/* 4. Laddu AI */}
      <SectionTitle>Laddu AI</SectionTitle>
      <Pressable onPress={() => { setLadduPrompt(null); push('laddu'); }} style={[{ borderRadius: 28, marginBottom: 10 }, shadow(0.10, 20, 8, ACCENT)]}>
        <LinearGradient colors={[withAlpha(ACCENT, 0.12), withAlpha('#0A84FF', 0.05)]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderRadius: 28, padding: 18, borderWidth: 1, borderColor: colors.line, backgroundColor: '#fff' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <LinearGradient colors={['#7A6CFF', '#4C46D8']} style={{ width: 46, height: 46, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="sparkles" size={23} color="#fff" /></LinearGradient>
            <View style={{ flex: 1 }}><T v="h2">Talk to Laddu</T><T v="small">Your assistant for planning and notes</T></View>
            <Ionicons name="arrow-forward-circle" size={30} color={ACCENT} />
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 14 }} contentContainerStyle={{ gap: 8 }}>
            {QUICK.map((q) => (
              <Pressable key={q} onPress={() => { setLadduPrompt(q); push('laddu'); }} style={{ paddingHorizontal: 14, height: 36, borderRadius: 18, backgroundColor: '#FFFFFF', justifyContent: 'center', borderWidth: 1, borderColor: colors.line }}>
                <T v="small" c={ACCENT} style={{ fontWeight: '700' }}>{q}</T>
              </Pressable>
            ))}
          </ScrollView>
        </LinearGradient>
      </Pressable>
    </Page>
  );
}
