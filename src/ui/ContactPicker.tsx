import { Ionicons } from '@expo/vector-icons';
import * as Contacts from 'expo-contacts';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Linking, Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { withoutLock } from '../services/security';
import { ACCENT, colors } from '../theme';
import { Avatar, Button, Field, IconButton, T } from './kit';

export interface PickedContact { name: string; phone?: string }
interface Entry { key: string; name: string; phone?: string }

/** In-app searchable contact list. Asks for the Contacts permission the first time. */
export function ContactPicker({ visible, onClose, onPick, accent = ACCENT, needPhone }: { visible: boolean; onClose: () => void; onPick: (c: PickedContact) => void; accent?: string; needPhone?: boolean }) {
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<'loading' | 'denied' | 'blocked' | 'ready'>('loading');
  const [all, setAll] = useState<Entry[]>([]);
  const [q, setQ] = useState('');

  async function load() {
    setState('loading');
    try {
      const perm = await withoutLock(() => Contacts.requestPermissionsAsync());
      if (perm.status !== 'granted') return setState(perm.canAskAgain ? 'denied' : 'blocked');
      const { data } = await Contacts.getContactsAsync({ fields: [Contacts.Fields.PhoneNumbers], sort: Contacts.SortTypes.FirstName });
      const rows: Entry[] = [];
      for (const c of data) {
        const name = (c.name || '').trim();
        if (!name) continue;
        const phones = (c.phoneNumbers ?? []).map((p) => (p.number ?? '').replace(/[^\d+]/g, '')).filter((n) => n.length >= 6);
        if (phones.length) [...new Set(phones)].forEach((ph, i) => rows.push({ key: `${c.id}-${i}`, name, phone: ph }));
        else if (!needPhone) rows.push({ key: `${c.id}`, name });
      }
      setAll(rows); setState('ready');
    } catch { setState('denied'); }
  }
  useEffect(() => { if (visible) { setQ(''); load(); } }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? all.filter((c) => c.name.toLowerCase().includes(t) || (c.phone ?? '').includes(t)) : all;
  }, [all, q]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 10 }}>
          <IconButton icon="close" onPress={onClose} />
          <T v="h2" style={{ flex: 1, fontSize: 21 }}>Choose contact</T>
        </View>
        {state === 'ready' && (
          <View style={{ paddingHorizontal: 20 }}>
            <Field value={q} onChangeText={setQ} placeholder="Search name or number" accent={accent} autoCapitalize="none" style={{ marginBottom: 6 }} right={<Ionicons name="search" size={20} color={colors.muted} />} />
          </View>
        )}
        {state === 'loading' && <ActivityIndicator color={accent} style={{ marginTop: 60 }} />}
        {(state === 'denied' || state === 'blocked') && (
          <View style={{ padding: 32, alignItems: 'center', gap: 12 }}>
            <Ionicons name="people-circle-outline" size={64} color={accent} />
            <T v="h2" style={{ textAlign: 'center' }}>Contacts permission needed</T>
            <T v="small" style={{ textAlign: 'center', lineHeight: 19 }}>Allow access so you can pick a person instead of typing their name and number. Contacts are only read on this phone and never uploaded.</T>
            <View style={{ alignSelf: 'stretch', marginTop: 10 }}>
              {state === 'denied' ? <Button title="Allow access" accent={accent} onPress={load} /> : <Button title="Open phone settings" accent={accent} onPress={() => withoutLock(() => Linking.openSettings())} />}
            </View>
          </View>
        )}
        {state === 'ready' && (
          <FlatList data={list} keyExtractor={(c) => c.key} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 24 }}
            ListEmptyComponent={<T v="small" style={{ textAlign: 'center', marginTop: 40 }}>{all.length ? 'No matches.' : needPhone ? 'No contacts with a phone number found.' : 'No contacts found.'}</T>}
            renderItem={({ item }) => (
              <Pressable onPress={() => { onPick({ name: item.name, phone: item.phone }); onClose(); }} android_ripple={{ color: colors.fill }} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 11, borderBottomWidth: 0.6, borderColor: colors.line }}>
                <Avatar name={item.name} size={44} accent={accent} />
                <View style={{ flex: 1 }}><T v="h3" numberOfLines={1}>{item.name}</T>{item.phone ? <T v="small">{item.phone}</T> : null}</View>
              </Pressable>
            )} />
        )}
      </View>
    </Modal>
  );
}
