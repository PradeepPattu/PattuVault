import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { dateStr, inr, sameDay } from '../lib/format';
import { outstanding } from '../services/ai';
import { syncHomeWidgets } from '../services/widgetBridge';
import { useCloudStorage } from '../state/cloudStorage';
import { flushNow, useApp } from '../state/store';
import { useUI } from '../state/ui';
import { accents, colors, withAlpha } from '../theme';
import { MoneyEntry } from '../types';
import { Page } from '../ui/Chrome';
import { Sheet } from '../ui/Sheet';
import { ContactPicker } from '../ui/ContactPicker';
import { Avatar, Bar, Button, Card, Chips, DateTimeField, EmptyState, Field, SectionTitle, Segmented, T } from '../ui/kit';

const A = accents.money;
const OWE = '#FF6B35';
type Filter = 'all' | 'receive' | 'pay' | 'settled';

export function Money() {
  const { money, addTask } = useApp();
  const S = useApp.getState;
  const toast = useUI((s) => s.showToast);
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<MoneyEntry | 'new' | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  async function onRefresh() {
    setRefreshing(true);
    try {
      await flushNow().catch(() => {});
      const s = useApp.getState();
      syncHomeWidgets(s.tasks, s.money, s.phase === 'locked', useCloudStorage.getState().files);
      toast('Payments refreshed.', 'ok');
    } finally {
      setRefreshing(false);
    }
  }

  const receive = money.filter((m) => m.kind === 'lent').reduce((s, m) => s + outstanding(m), 0);
  const owe = money.filter((m) => m.kind === 'borrowed').reduce((s, m) => s + outstanding(m), 0);
  const list = useMemo(() => money.filter((m) => {
    const open = outstanding(m) > 0;
    if (filter === 'receive' && !(m.kind === 'lent' && open)) return false;
    if (filter === 'pay' && !(m.kind === 'borrowed' && open)) return false;
    if (filter === 'settled' && open) return false;
    return !q.trim() || m.person.toLowerCase().includes(q.trim().toLowerCase());
  }), [money, filter, q]);
  const detail = money.find((m) => m.id === detailId) ?? null;

  return (
    <Page title="Money" subtitle="Who owes you and who you owe" accent={A} onRefresh={() => void onRefresh()} refreshing={refreshing}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
        <Card tint={A} style={{ flexGrow: 1, flexBasis: 145, minWidth: 0 }} pad={14}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Ionicons name="arrow-down-circle" size={18} color={A} /><T v="cap">YOU WILL GET</T></View>
          <T v="title" c={A} style={{ fontSize: 22, marginTop: 8 }} numberOfLines={1} adjustsFontSizeToFit>{inr(receive)}</T>
        </Card>
        <Card tint={OWE} style={{ flexGrow: 1, flexBasis: 145, minWidth: 0 }} pad={14}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Ionicons name="arrow-up-circle" size={18} color={OWE} /><T v="cap">YOU OWE</T></View>
          <T v="title" c={OWE} style={{ fontSize: 22, marginTop: 8 }} numberOfLines={1} adjustsFontSizeToFit>{inr(owe)}</T>
        </Card>
      </View>
      {money.length > 0 && (
        <View style={{ marginTop: 12, alignSelf: 'flex-start', paddingHorizontal: 14, height: 34, borderRadius: 17, backgroundColor: withAlpha(receive - owe >= 0 ? A : OWE, 0.12), justifyContent: 'center' }}>
          <T v="small" c={receive - owe >= 0 ? A : OWE} style={{ fontWeight: '700' }}>Net balance {inr(receive - owe)}</T>
        </View>
      )}
      <View style={{ marginTop: 18 }}><Button title="New entry" icon="add" accent={A} onPress={() => setEditing('new')} /></View>

      {money.length > 0 && (
        <View style={{ marginTop: 20, gap: 12 }}>
          <Field value={q} onChangeText={setQ} placeholder="Search by name" accent={A} style={{ marginBottom: 0 }} right={<Ionicons name="search" size={20} color={colors.muted} />} />
          <Chips accent={A} value={filter} onChange={setFilter} options={[{ key: 'all', label: 'All' }, { key: 'receive', label: 'To receive' }, { key: 'pay', label: 'To pay' }, { key: 'settled', label: 'Settled' }]} />
        </View>
      )}

      <SectionTitle>{filter === 'all' ? 'Entries' : filter === 'receive' ? 'To receive' : filter === 'pay' ? 'To pay' : 'Settled'}</SectionTitle>
      {list.length === 0 ? (
        <Card><EmptyState icon="wallet-outline" accent={A} title={money.length ? 'No entries match' : 'No money entries yet'} text={money.length ? 'Change the filter or search.' : 'Note down money you lent or borrowed, record part payments, and never forget who owes what.'} action={money.length ? undefined : { label: 'Add first entry', onPress: () => setEditing('new') }} /></Card>
      ) : (
        <View style={{ gap: 12 }}>
          {list.map((m) => {
            const rem = outstanding(m), paid = m.amount - rem, lent = m.kind === 'lent';
            const overdue = !!m.dueDate && rem > 0 && new Date(m.dueDate).getTime() < Date.now() && !sameDay(new Date(m.dueDate), new Date());
            return (
              <Card key={m.id} onPress={() => setDetailId(m.id)} pad={16} r={24}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                  <Avatar name={m.person} size={46} accent={lent ? A : OWE} />
                  <View style={{ flex: 1 }}>
                    <T v="h3" numberOfLines={1}>{m.person}</T>
                    <T v="small" numberOfLines={1} style={{ marginTop: 2 }}>{lent ? 'You lent' : 'You borrowed'} · {dateStr(m.date)}</T>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <T v="h2" c={rem === 0 ? colors.muted : lent ? A : OWE}>{rem === 0 ? 'Settled' : inr(rem)}</T>
                    {paid > 0 && rem > 0 ? <T v="small" style={{ fontSize: 12 }}>of {inr(m.amount)}</T> : null}
                  </View>
                </View>
                {paid > 0 && rem > 0 ? <View style={{ marginTop: 12 }}><Bar value={paid / m.amount} color={lent ? A : OWE} height={6} /></View> : null}
                {m.dueDate && rem > 0 ? <T v="small" c={overdue ? colors.danger : colors.ink2} style={{ marginTop: 10, fontWeight: '600' }}>{overdue ? 'Overdue · ' : 'Due '}{dateStr(m.dueDate)}</T> : null}
              </Card>
            );
          })}
        </View>
      )}

      <EntrySheet entry={editing} onClose={() => setEditing(null)} />

      <Sheet visible={!!detail} onClose={() => setDetailId(null)} title={detail?.person}>
        {detail && <Detail entry={detail} onEdit={() => { setEditing(detail); setDetailId(null); }} onClose={() => setDetailId(null)}
          onRemind={async () => {
            if (!detail.dueDate) return;
            const d = new Date(detail.dueDate); d.setHours(9, 0, 0, 0);
            if (d.getTime() < Date.now()) return toast('Due date has already passed.', 'error');
            await addTask({ title: `${detail.kind === 'lent' ? 'Collect from' : 'Pay'} ${detail.person} · ${inr(outstanding(detail))}`, category: 'pay', dueAt: d.toISOString(), recurrence: 'none' });
            toast('Reminder set for 9:00 AM on the due date.');
          }} />}
      </Sheet>
    </Page>
  );
}

function Detail({ entry, onEdit, onClose, onRemind }: { entry: MoneyEntry; onEdit: () => void; onClose: () => void; onRemind: () => void }) {
  const { addPayment, removePayment, deleteMoney } = useApp();
  const toast = useUI((s) => s.showToast);
  const [amt, setAmt] = useState('');
  const rem = outstanding(entry), lent = entry.kind === 'lent', col = lent ? A : OWE;
  const pay = (value: number) => {
    if (!(value > 0)) return toast('Enter a valid amount.', 'error');
    if (value > rem + 0.001) return toast(`Only ${inr(rem)} is pending.`, 'error');
    addPayment(entry.id, { amount: Math.round(value * 100) / 100, date: new Date().toISOString() });
    setAmt(''); toast(value >= rem - 0.001 ? 'Fully settled.' : 'Payment recorded.');
  };
  return (
    <View>
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
        {[['Total', inr(entry.amount), colors.ink], ['Paid', inr(entry.amount - rem), A], ['Pending', inr(rem), rem ? col : colors.muted]].map(([l, v, c]) => (
          <View key={l} style={{ flex: 1, backgroundColor: colors.fill, borderRadius: 18, padding: 12 }}><T v="cap">{(l as string).toUpperCase()}</T><T v="h3" c={c as string} style={{ marginTop: 4 }} numberOfLines={1} adjustsFontSizeToFit>{v}</T></View>
        ))}
      </View>
      {entry.note ? <T v="small" style={{ marginBottom: 12, fontSize: 14 }}>{entry.note}</T> : null}
      {entry.dueDate ? <T v="small" style={{ marginBottom: 12, fontWeight: '600' }}>Due {dateStr(entry.dueDate)}</T> : null}
      {rem > 0 && (
        <View style={{ marginBottom: 10 }}>
          <Field label={lent ? 'Received amount' : 'Paid amount'} value={amt} onChangeText={setAmt} keyboardType="decimal-pad" placeholder={`Up to ${inr(rem)}`} accent={col} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Button title="Record" accent={col} onPress={() => pay(Number(amt))} small /></View>
            <View style={{ flex: 1.3 }}><Button title="Settle fully" variant="soft" accent={col} onPress={() => pay(rem)} small /></View>
          </View>
        </View>
      )}
      {entry.payments.length > 0 && (
        <View style={{ marginTop: 8 }}>
          <T v="cap" style={{ marginBottom: 6 }}>PAYMENT HISTORY</T>
          {entry.payments.map((p) => (
            <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 0.6, borderColor: colors.line }}>
              <T v="body" style={{ flex: 1 }}>{inr(p.amount)}</T>
              <T v="small" style={{ marginRight: 12 }}>{dateStr(p.date)}</T>
              <Pressable hitSlop={10} onPress={() => removePayment(entry.id, p.id)}><Ionicons name="close-circle-outline" size={20} color={colors.muted} /></Pressable>
            </View>
          ))}
        </View>
      )}
      <View style={{ gap: 10, marginTop: 18 }}>
        {entry.dueDate && rem > 0 ? <Button title="Remind me on due date" icon="notifications-outline" variant="soft" accent={A} onPress={onRemind} /> : null}
        <Button title="Edit entry" icon="create-outline" variant="soft" accent={A} onPress={onEdit} />
        <Button title="Delete entry" icon="trash-outline" variant="danger" onPress={() => Alert.alert('Delete entry?', `Remove the entry for ${entry.person}? This cannot be undone.`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => { deleteMoney(entry.id); onClose(); } }])} />
      </View>
    </View>
  );
}

function EntrySheet({ entry, onClose }: { entry: MoneyEntry | 'new' | null; onClose: () => void }) {
  const { addMoney, updateMoney } = useApp();
  const toast = useUI((s) => s.showToast);
  const isNew = entry === 'new';
  const e = entry && entry !== 'new' ? entry : null;
  const [kind, setKind] = useState<'lent' | 'borrowed'>('lent');
  const [person, setPerson] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date());
  const [due, setDue] = useState<Date | undefined>();
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(false);
  const key = entry === null ? 'x' : e ? e.id : 'new';
  const last = React.useRef('');
  if (entry !== null && last.current !== key) {
    last.current = key;
    setKind(e?.kind ?? 'lent'); setPerson(e?.person ?? ''); setAmount(e ? String(e.amount) : ''); setDate(e ? new Date(e.date) : new Date()); setDue(e?.dueDate ? new Date(e.dueDate) : undefined); setNote(e?.note ?? '');
  }
  if (entry === null && last.current !== 'x') last.current = 'x';
  function save() {
    const n = Number(amount.replace(/,/g, ''));
    if (person.trim().length < 1) return toast('Enter the person’s name.', 'error');
    if (!(n > 0) || !isFinite(n)) return toast('Enter a valid amount.', 'error');
    if (e && n < e.payments.reduce((s, p) => s + p.amount, 0)) return toast('Amount cannot be less than what is already paid.', 'error');
    const data = { person: person.trim(), kind, amount: Math.round(n * 100) / 100, date: date.toISOString(), dueDate: due?.toISOString(), note: note.trim() || undefined };
    if (isNew) addMoney(data); else if (e) updateMoney(e.id, data);
    onClose();
  }
  return (
    <Sheet visible={entry !== null} onClose={onClose} title={isNew ? 'New entry' : 'Edit entry'} footer={<Button title="Save" accent={A} onPress={save} />}>
      <View style={{ marginBottom: 18 }}><Segmented accent={A} value={kind} onChange={setKind} options={[{ key: 'lent', label: 'I lent (gave)' }, { key: 'borrowed', label: 'I borrowed' }]} /></View>
      <Field label="Person" value={person} onChangeText={setPerson} placeholder="Name" accent={A} autoCapitalize="words" right={<Pressable hitSlop={10} onPress={() => setPicking(true)}><Ionicons name="person-add-outline" size={22} color={A} /></Pressable>} />
      <Field label="Amount (₹)" value={amount} onChangeText={setAmount} placeholder="0" keyboardType="decimal-pad" accent={A} />
      <DateTimeField label="Date" mode="date" value={date} onChange={setDate} accent={A} />
      <DateTimeField label="Due date (optional)" mode="date" value={due} onChange={setDue} accent={A} clearable onClear={() => setDue(undefined)} placeholder="No due date" />
      <Field label="Note" value={note} onChangeText={setNote} placeholder="What was it for?" multiline accent={A} />
      <ContactPicker visible={picking} accent={A} onClose={() => setPicking(false)} onPick={(c) => setPerson(c.name)} />
    </Sheet>
  );
}
