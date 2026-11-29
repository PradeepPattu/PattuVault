import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, Linking, Platform, Pressable, Switch, View } from 'react-native';
import { whenStr, dateStr, sameDay } from '../lib/format';
import { rescheduleAll, setupNotifications } from '../services/notifications';
import { telegramStorage } from '../services/telegram';
import { syncHomeWidgets } from '../services/widgetBridge';
import { useCloudStorage } from '../state/cloudStorage';
import { flushNow, useApp } from '../state/store';
import { useUI } from '../state/ui';
import { accents, colors, withAlpha } from '../theme';
import { Recurrence, Task, TaskCategory } from '../types';
import { Page } from '../ui/Chrome';
import { Sheet } from '../ui/Sheet';
import { ContactPicker } from '../ui/ContactPicker';
import { Button, Card, Chips, DateTimeField, EmptyState, Field, IconBadge, IconName, SectionTitle, Segmented, T } from '../ui/kit';

const A = accents.tasks;
export const CAT: Record<TaskCategory, { label: string; icon: IconName; color: string }> = {
  general: { label: 'General', icon: 'checkmark-circle', color: '#6D5EF6' },
  call: { label: 'Call', icon: 'call', color: '#12B76A' },
  pay: { label: 'Payment', icon: 'card', color: '#FF6B35' },
  meeting: { label: 'Meeting', icon: 'people', color: '#0A84FF' },
};
type View_ = 'upcoming' | 'overdue' | 'done';

function Check({ done, onPress, color }: { done: boolean; onPress: () => void; color: string }) {
  const s = useRef(new Animated.Value(1)).current;
  return (
    <Pressable hitSlop={10} onPress={() => { Animated.sequence([Animated.timing(s, { toValue: 0.7, duration: 90, useNativeDriver: true }), Animated.spring(s, { toValue: 1, useNativeDriver: true, bounciness: 18 })]).start(); onPress(); }}>
      <Animated.View style={{ width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: done ? color : 'rgba(15,23,42,0.22)', backgroundColor: done ? color : 'transparent', alignItems: 'center', justifyContent: 'center', transform: [{ scale: s }] }}>
        {done ? <Ionicons name="checkmark" size={17} color="#fff" /> : null}
      </Animated.View>
    </Pressable>
  );
}

export function Tasks() {
  const { tasks, toggleTask, deleteTask } = useApp();
  const toast = useUI((s) => s.showToast);
  const [view, setView] = useState<View_>('upcoming');
  const [editing, setEditing] = useState<Task | 'new' | null>(null);
  const [perm, setPerm] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => { Notifications.getPermissionsAsync().then((p) => setPerm(p.granted)); }, []);

  async function onRefresh() {
    setRefreshing(true);
    try {
      const p = await Notifications.getPermissionsAsync();
      setPerm(p.granted);
      await rescheduleAll(useApp.getState().tasks).catch(() => {});
      await flushNow().catch(() => {});
      const s = useApp.getState();
      syncHomeWidgets(s.tasks, s.money, s.phase === 'locked', useCloudStorage.getState().files);
      toast('Reminders & alarms refreshed.', 'ok');
    } finally {
      setRefreshing(false);
    }
  }

  const now = Date.now();
  const { upcoming, overdue, done } = useMemo(() => {
    const byDue = (a: Task, b: Task) => a.dueAt.localeCompare(b.dueAt);
    return {
      upcoming: tasks.filter((t) => !t.done && new Date(t.dueAt).getTime() >= now).sort(byDue),
      overdue: tasks.filter((t) => !t.done && new Date(t.dueAt).getTime() < now).sort(byDue),
      done: tasks.filter((t) => t.done).sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? '')),
    };
  }, [tasks]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = view === 'upcoming' ? upcoming : view === 'overdue' ? overdue : done;

  const groups = useMemo(() => {
    const out: { label: string; items: Task[] }[] = [];
    for (const t of list) {
      const d = new Date(t.dueAt);
      const label = sameDay(d, new Date()) ? 'Today' : sameDay(d, new Date(Date.now() + 86_400_000)) ? 'Tomorrow' : dateStr(d);
      const g = out.find((x) => x.label === label);
      if (g) g.items.push(t); else out.push({ label, items: [t] });
    }
    return out;
  }, [list]);

  return (
    <Page title="Reminders" subtitle={upcoming.length ? `${upcoming.length} coming up` : 'Nothing pending'} accent={A} onRefresh={() => void onRefresh()} refreshing={refreshing}>
      {!perm && (
        <Card tint={A} pad={14} r={22} style={{ marginTop: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <IconBadge icon="notifications-off" color={A} size={42} />
            <View style={{ flex: 1 }}><T v="h3">Notifications are off</T><T v="small">Allow them so reminders can ring.</T></View>
            <Button title="Allow" small accent={A} onPress={async () => setPerm(await setupNotifications())} />
          </View>
        </Card>
      )}
      <View style={{ marginTop: 16 }}><Button title="New reminder" icon="add" accent={A} onPress={() => setEditing('new')} /></View>
      <View style={{ marginTop: 18 }}>
        <Segmented accent={A} value={view} onChange={setView} options={[{ key: 'upcoming', label: 'Upcoming' }, { key: 'overdue', label: overdue.length ? `Overdue · ${overdue.length}` : 'Overdue' }, { key: 'done', label: 'Done' }]} />
      </View>

      {groups.length === 0 ? (
        <View style={{ marginTop: 18 }}><Card><EmptyState accent={A} icon={view === 'done' ? 'checkmark-done' : view === 'overdue' ? 'happy-outline' : 'alarm-outline'} title={view === 'done' ? 'Nothing completed yet' : view === 'overdue' ? 'You are all caught up' : 'No reminders'} text={view === 'upcoming' ? 'Add a call, payment or meeting. We will notify you at the exact date and time.' : view === 'overdue' ? 'No missed reminders.' : 'Completed reminders will show up here.'} action={view === 'upcoming' ? { label: 'Add reminder', onPress: () => setEditing('new') } : undefined} /></Card></View>
      ) : groups.map((g) => (
        <View key={g.label}>
          <SectionTitle>{g.label}</SectionTitle>
          <View style={{ gap: 12 }}>
            {g.items.map((t) => {
              const c = CAT[t.category];
              const late = !t.done && new Date(t.dueAt).getTime() < Date.now();
              return (
                <Card key={t.id} pad={14} r={24} onPress={() => setEditing(t)}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <Check done={t.done} color={c.color} onPress={() => toggleTask(t.id)} />
                    <View style={{ flex: 1 }}>
                      <T v="h3" numberOfLines={2} style={t.done ? { textDecorationLine: 'line-through', color: colors.muted } : undefined}>{t.title}</T>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                        <Ionicons name={c.icon} size={13} color={c.color} />
                        <T v="small" c={late ? colors.danger : colors.ink2} style={{ fontWeight: '600', fontSize: 12.5 }}>{whenStr(t.dueAt)}{t.contactName ? ` · ${t.contactName}` : ''}</T>
                        {t.alarm ? <Ionicons name="alarm" size={14} color="#FF6B35" /> : null}
                        {t.recurrence !== 'none' && <Ionicons name="repeat" size={14} color={colors.muted} />}
                      </View>
                    </View>
                    {t.category === 'call' && t.phone && !t.done ? (
                      <Pressable onPress={() => Linking.openURL(`tel:${t.phone}`)} hitSlop={8} style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: withAlpha('#12B76A', 0.14), alignItems: 'center', justifyContent: 'center' }}><Ionicons name="call" size={19} color="#12B76A" /></Pressable>
                    ) : null}
                  </View>
                </Card>
              );
            })}
          </View>
        </View>
      ))}

      <TaskSheet task={editing} onClose={() => setEditing(null)} onDelete={(t) => Alert.alert('Delete reminder?', t.title, [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => { deleteTask(t.id); setEditing(null); toast('Deleted.'); } }])} />
    </Page>
  );
}

const nextHour = () => { const d = new Date(); d.setHours(d.getHours() + 1, 0, 0, 0); return d; };
const atTime = (addDays: number, h: number) => { const d = new Date(); d.setDate(d.getDate() + addDays); d.setHours(h, 0, 0, 0); return d; };

function TaskSheet({ task, onClose, onDelete }: { task: Task | 'new' | null; onClose: () => void; onDelete: (t: Task) => void }) {
  const { addTask, updateTask } = useApp();
  const toast = useUI((s) => s.showToast);
  const e = task && task !== 'new' ? task : null;
  const [title, setTitle] = useState('');
  const [cat, setCat] = useState<TaskCategory>('general');
  const [phone, setPhone] = useState('');
  const [when, setWhen] = useState<Date>(nextHour());
  const [rec, setRec] = useState<Recurrence>('none');
  const [alarm, setAlarm] = useState(false);
  const [note, setNote] = useState('');
  const [cname, setCname] = useState('');
  const [picking, setPicking] = useState(false);
  const last = useRef('');
  const key = task === null ? 'x' : e ? e.id : 'new';
  if (task !== null && last.current !== key) {
    last.current = key;
    setTitle(e?.title ?? ''); setCat(e?.category ?? 'general'); setPhone(e?.phone ?? ''); setCname(e?.contactName ?? ''); setWhen(e ? new Date(e.dueAt) : nextHour()); setRec(e?.recurrence ?? 'none'); setAlarm(!!e?.alarm); setNote(e?.note ?? '');
  }
  if (task === null && last.current !== 'x') last.current = 'x';

  async function toggleAlarm(next: boolean) {
    setAlarm(next);
    if (next && Platform.OS === 'android') {
      try {
        const ok = await telegramStorage.checkExactAlarmPermission();
        if (!ok) {
          Alert.alert(
            'Allow exact alarms?',
            'Android needs "Alarms & reminders" permission so this real alarm rings at the exact second.',
            [
              { text: 'Not now', style: 'cancel' },
              { text: 'Allow in Settings', onPress: () => void telegramStorage.openExactAlarmSettings().catch(() => {}) },
            ]
          );
        }
      } catch { /* ignore */ }
    }
  }

  async function save() {
    if (title.trim().length < 1) return toast('Add a title.', 'error');
    if (cat === 'call' && phone && !/^[+\d][\d\s-]{5,}$/.test(phone.trim())) return toast('Enter a valid phone number.', 'error');
    if (!e && when.getTime() < Date.now() - 60_000) return toast('Pick a time in the future.', 'error');
    const data = { title: title.trim(), category: cat, phone: cat === 'call' ? phone.trim() || undefined : undefined, contactName: cat === 'call' ? cname || undefined : undefined, dueAt: when.toISOString(), recurrence: rec, alarm, note: note.trim() || undefined };
    if (e) await updateTask(e.id, data); else await addTask(data);
    onClose();
  }
  return (
    <Sheet visible={task !== null} onClose={onClose} title={e ? 'Edit reminder' : 'New reminder'} footer={<View style={{ gap: 10 }}><Button title="Save reminder" accent={A} onPress={save} />{e ? <Button title="Delete" variant="danger" small onPress={() => onDelete(e)} /> : null}</View>}>
      <Field label="Title" value={title} onChangeText={setTitle} placeholder={cat === 'call' ? 'Call Ravi about the order' : 'What should I remind you?'} accent={A} />
      <T v="cap" style={{ marginBottom: 8, marginLeft: 4 }}>TYPE</T>
      <View style={{ marginBottom: 16 }}><Chips accent={A} value={cat} onChange={setCat} options={(Object.keys(CAT) as TaskCategory[]).map((k) => ({ key: k, label: CAT[k].label, icon: CAT[k].icon }))} /></View>
      {cat === 'call' && (
        <View>
          <View style={{ marginBottom: 12 }}><Button title={cname ? `Contact: ${cname}` : 'Choose from contacts'} icon="person-add-outline" variant="soft" accent={A} small onPress={() => setPicking(true)} /></View>
          <Field label="Phone number" value={phone} onChangeText={(v) => { setPhone(v); setCname(''); }} placeholder="+91 98765 43210" keyboardType="phone-pad" accent={A} />
        </View>
      )}
      <DateTimeField label="Date & time" value={when} onChange={setWhen} accent={A} />
      <View style={{ marginTop: -4, marginBottom: 16 }}>
        <Chips accent={A} value={'' as any} onChange={(k: string) => setWhen(k === 'h' ? nextHour() : k === 'n' ? atTime(0, 20) : atTime(1, 9))} options={[{ key: 'h', label: 'In 1 hour' }, { key: 'n', label: 'Tonight 8 PM' }, { key: 't', label: 'Tomorrow 9 AM' }]} />
      </View>
      <T v="cap" style={{ marginBottom: 8, marginLeft: 4 }}>REPEAT</T>
      <View style={{ marginBottom: 16 }}><Chips accent={A} value={rec} onChange={setRec} options={[{ key: 'none', label: 'Never' }, { key: 'daily', label: 'Daily' }, { key: 'weekly', label: 'Weekly' }, { key: 'monthly', label: 'Monthly' }]} /></View>

      <T v="cap" style={{ marginBottom: 8, marginLeft: 4 }}>ALARM OPTION</T>
      <Card pad={14} r={18} tint={alarm ? '#FF6B35' : undefined} style={{ marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconBadge icon={alarm ? 'alarm' : 'notifications-outline'} color={alarm ? '#FF6B35' : A} size={40} />
          <View style={{ flex: 1 }}>
            <T v="h3">Ring real alarm at this time?</T>
            <T v="small" style={{ marginTop: 2 }}>
              {alarm ? 'Rings aloud with alarm tone, vibration & lockscreen Dismiss/Snooze' : 'Off — sends a normal reminder notification'}
            </T>
          </View>
          <Switch value={alarm} onValueChange={(v) => void toggleAlarm(v)} trackColor={{ true: '#FF6B35', false: 'rgba(15,23,42,0.16)' }} thumbColor="#fff" />
        </View>
      </Card>

      <Field label="Note" value={note} onChangeText={setNote} placeholder="Optional" multiline accent={A} />
      <ContactPicker visible={picking} needPhone accent={A} onClose={() => setPicking(false)} onPick={(c) => { setPhone(c.phone ?? ''); setCname(c.name); if (!title.trim()) setTitle(`Call ${c.name}`); }} />
    </Sheet>
  );
}
