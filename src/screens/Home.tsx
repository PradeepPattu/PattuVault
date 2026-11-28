import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useMemo } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { greeting, inr, whenStr } from '../lib/format';
import { outstanding } from '../services/ai';
import { useApp } from '../state/store';
import { useUI } from '../state/ui';
import { ACCENT, accents, colors, shadow, withAlpha } from '../theme';
import { Page } from '../ui/Chrome';
import { Card, IconBadge, IconName, SectionTitle, T } from '../ui/kit';
import { CAT } from './Tasks';
import { VolumeCard } from './Storage';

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
  const { profile, tasks, money, vault } = useApp();
  const { setTab, push, setLadduPrompt } = useUI();

  const receive = money.filter((m) => m.kind === 'lent').reduce((s, m) => s + outstanding(m), 0);
  const owe = money.filter((m) => m.kind === 'borrowed').reduce((s, m) => s + outstanding(m), 0);
  const pending = useMemo(() => tasks.filter((t) => !t.done).sort((a, b) => a.dueAt.localeCompare(b.dueAt)), [tasks]);
  const today = pending.filter((t) => new Date(t.dueAt).toDateString() === new Date().toDateString()).length;
  const first = profile?.name.split(' ')[0] ?? '';
  const d = new Date();
  const date = d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <Page title={`${greeting()}, ${first}`} subtitle={date}>
      {/* 1. File Manager */}
      <SectionTitle right={<Pressable onPress={() => setTab('storage')}><T v="h3" c={accents.storage}>Open</T></Pressable>}>File Manager</SectionTitle>
      <VolumeCard compact onManage={() => setTab('storage')} />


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
