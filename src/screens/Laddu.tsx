import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Animated, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { openWithKey, sealWithKey, uid } from '../lib/crypto';
import { inr, whenStr } from '../lib/format';
import { AiAction, PROVIDERS, askLaddu } from '../services/ai';
import { nativeFiles } from '../services/nativeFiles';
import { KEYS, secure } from '../services/secure';
import { useApp } from '../state/store';
import { useUI } from '../state/ui';
import { ACCENT, colors, shadow, withAlpha } from '../theme';
import { Overlay } from '../ui/Chrome';
import { Button, Card, Chips, IconButton, T } from '../ui/kit';
import { captureVoiceInput } from '../services/widgetBridge';

interface Msg { id: string; role: 'user' | 'assistant'; text: string; clarification?: boolean; actions?: (AiAction & { state?: 'done' | 'dismissed' })[] }
const CHAT_KEY = 'pv.laddu.chat'; // legacy plaintext chat key
const ENCRYPTED_CHAT_KEY = 'pv.laddu.chat.v2';

function Dots() {
  const v = [useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current];
  useEffect(() => { v.forEach((a, i) => Animated.loop(Animated.sequence([Animated.delay(i * 140), Animated.timing(a, { toValue: 1, duration: 320, useNativeDriver: true }), Animated.timing(a, { toValue: 0, duration: 320, useNativeDriver: true })])).start()); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <View style={{ flexDirection: 'row', gap: 5, padding: 4 }}>{v.map((a, i) => <Animated.View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: ACCENT, opacity: a.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }), transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [0, -4] }) }] }} />)}</View>;
}

export function Laddu({ onClose }: { onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { settings, tasks, money, profile, addTask, addMoney } = useApp();
  const { push, ladduPrompt, setLadduPrompt, showToast, setTab } = useUI();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [chatLoaded, setChatLoaded] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceLang, setVoiceLang] = useState<'auto' | 'ta-IN' | 'en-IN'>('auto');
  const [speakReplies, setSpeakReplies] = useState(true);
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const scroll = useRef<ScrollView>(null);
  const provider = PROVIDERS.find((p) => p.id === settings.aiProvider)!;

  useEffect(() => {
    (async () => {
      try {
        const key = await secure.get(KEYS.vaultKey);
        const encrypted = await AsyncStorage.getItem(ENCRYPTED_CHAT_KEY);
        if (encrypted && key) setMsgs(openWithKey<Msg[]>(encrypted, key));
        else {
          const legacy = await AsyncStorage.getItem(CHAT_KEY);
          if (legacy) { try { setMsgs(JSON.parse(legacy)); } catch { /* ignore malformed legacy chat */ } }
        }
      } catch { showToast('Could not read the encrypted Laddu chat history.', 'error'); }
      finally { setChatLoaded(true); }
    })();
  }, []);
  useEffect(() => {
    secure.get(KEYS.ai(settings.aiProvider)).then((k) => {
      setHasKey(!!k);
      if (k) {
        nativeFiles.syncLadduConfig({
          provider: settings.aiProvider,
          model: settings.aiModels[settings.aiProvider] || provider.defaultModel,
          apiKey: k,
          userName: profile?.name ?? 'User',
          shareContext: settings.aiShareContext,
        });
      }
    });
  }, [settings.aiProvider, settings.aiModels, settings.aiShareContext, profile?.name, provider.defaultModel]);
  useEffect(() => () => { void nativeFiles.stopSpeaking(); }, []);
  useEffect(() => {
    if (!chatLoaded) return;
    (async () => {
      const key = await secure.get(KEYS.vaultKey);
      if (!key) return;
      await AsyncStorage.setItem(ENCRYPTED_CHAT_KEY, sealWithKey(msgs.slice(-40), key));
      await AsyncStorage.removeItem(CHAT_KEY);
    })().catch(() => {});
  }, [msgs, chatLoaded]);
  useEffect(() => { if (ladduPrompt && hasKey) { const p = ladduPrompt; setLadduPrompt(null); send(p); } }, [ladduPrompt, hasKey]); // eslint-disable-line react-hooks/exhaustive-deps

  async function send(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    const command = t.toLowerCase().replace(/[.!?]/g, '').trim();
    const routes: [RegExp, 'home' | 'storage' | 'tasks' | 'money' | 'vault'][] = [
      [/^(open|go to|show) (dashboard|home)( please)?$/, 'home'],
      [/^(open|go to|show) (file manager|files|storage)( please)?$/, 'storage'],
      [/^(open|go to|show) (reminders|tasks)( please)?$/, 'tasks'],
      [/^(open|go to|show) (payment|payments|money)( please)?$/, 'money'],
      [/^(open|go to|show) (password vault|vault)( please)?$/, 'vault'],
    ];
    const route = routes.find(([pattern]) => pattern.test(command));
    if (route) { setTab(route[1]); onClose(); return; }
    if (/^(open|go to|show) (settings|profile)( please)?$/.test(command)) { onClose(); push('profile'); return; }
    if (/^(open|go to|show) (backup|backup and restore)( please)?$/.test(command)) { onClose(); push('backup'); return; }
    if (/^(open|go to|show) security( please)?$/.test(command)) { onClose(); push('security'); return; }
    if (/^(open|go to|show) (ai settings|laddu settings)( please)?$/.test(command)) { onClose(); push('ai'); return; }
    const key = await secure.get(KEYS.ai(settings.aiProvider));
    if (!key) { push('ai'); return showToast('Add your API key first.', 'info'); }
    const next: Msg[] = [...msgs, { id: uid(), role: 'user', text: t }];
    setMsgs(next); setInput(''); setBusy(true);
    try {
      const r = await askLaddu({ provider: settings.aiProvider, model: settings.aiModels[settings.aiProvider] || provider.defaultModel, apiKey: key, history: next.map((m) => ({ role: m.role, text: m.text })), name: profile?.name ?? 'the user', tasks, money, shareContext: settings.aiShareContext });
      setMsgs((m) => [...m, { id: uid(), role: 'assistant', text: r.reply, clarification: r.clarificationNeeded, actions: r.actions }]);
      if (speakReplies && Platform.OS === 'android') {
        void nativeFiles.speakText(r.reply, voiceLang === 'auto' ? '' : voiceLang);
      }
    } catch (e: any) { setMsgs((m) => [...m, { id: uid(), role: 'assistant', text: `⚠️ ${e.message}` }]); }
    finally { setBusy(false); }
  }

  async function startVoice() {
    if (voiceBusy || busy) return;
    if (Platform.OS === 'android') {
      const mic = await nativeFiles.getMicrophonePermissionStatus();
      if (!mic.granted) {
        if (!mic.canAskAgain) {
          Alert.alert('Microphone permission required', 'Enable Microphone in Android settings to speak to Laddu.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open settings', onPress: () => void Linking.openSettings() },
          ]);
          return;
        }
        const req = await nativeFiles.requestMicrophonePermission();
        if (!req.granted) {
          showToast('Microphone access is needed for voice input.', 'error');
          return;
        }
      }
    }
    void nativeFiles.stopSpeaking();
    setVoiceBusy(true);
    try {
      const spoken = await captureVoiceInput(voiceLang === 'auto' ? '' : voiceLang);
      if (spoken.trim()) await send(spoken);
    } catch (e: any) {
      showToast(e?.message || 'Voice input could not start.', 'error');
    } finally { setVoiceBusy(false); }
  }

  async function run(msgId: string, idx: number, accept: boolean) {
    const m = msgs.find((x) => x.id === msgId);
    const a = m?.actions?.[idx];
    if (!a) return;
    if (accept) {
      if (a.type === 'add_task') await addTask({ title: a.title, category: a.category, dueAt: a.dueAt, recurrence: 'none', note: a.note, phone: a.phone, contactName: a.contactName });
      else addMoney({ person: a.person, kind: a.kind, amount: a.amount, date: new Date().toISOString(), note: a.note });
      showToast('Saved.');
    }
    setMsgs((all) => all.map((x) => (x.id === msgId ? { ...x, actions: x.actions?.map((y, i) => (i === idx ? { ...y, state: accept ? 'done' : 'dismissed' } : y)) } : x)));
  }

  return (
    <Overlay title="Laddu AI" onClose={() => { void nativeFiles.stopSpeaking(); onClose(); }} scroll={false}
      right={<View style={{ flexDirection: 'row', gap: 8 }}>
        <IconButton icon={speakReplies ? 'volume-high-outline' : 'volume-mute-outline'} size={20} onPress={() => { const next = !speakReplies; setSpeakReplies(next); if (!next) void nativeFiles.stopSpeaking(); }} />
        <IconButton icon="trash-outline" size={20} onPress={() => Alert.alert('Clear chat?', 'Deletes the conversation from this phone.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Clear', style: 'destructive', onPress: () => setMsgs([]) }])} />
        <IconButton icon="options-outline" size={21} onPress={() => push('ai')} />
      </View>}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 20, paddingBottom: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Chips
            accent={ACCENT}
            value={voiceLang}
            onChange={(v) => setVoiceLang(v as 'auto' | 'ta-IN' | 'en-IN')}
            options={[
              { key: 'auto', label: 'Auto' },
              { key: 'ta-IN', label: 'தமிழ்' },
              { key: 'en-IN', label: 'English' },
            ]}
          />
          {voiceBusy ? <T v="cap" c="#E5484D">Listening…</T> : busy ? <T v="cap" c={ACCENT}>Thinking…</T> : null}
        </View>
        <ScrollView ref={scroll} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })} contentContainerStyle={{ padding: 20, gap: 12, flexGrow: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {hasKey === false && (
            <Card tint={ACCENT}><T v="h2">Connect an AI</T><T v="small" style={{ marginTop: 6, lineHeight: 19 }}>Laddu uses your own {provider.name} API key, stored encrypted on this phone. Add it once to start chatting.</T><View style={{ marginTop: 14 }}><Button title={`Add ${provider.name} key`} onPress={() => push('ai')} small /></View></Card>
          )}
          {msgs.length === 0 && hasKey && (
            <View style={{ alignItems: 'center', marginTop: 40, gap: 10 }}>
              <LinearGradient colors={['#7A6CFF', '#4C46D8']} style={{ width: 70, height: 70, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="sparkles" size={32} color="#fff" /></LinearGradient>
              <T v="title" style={{ fontSize: 24 }}>Hi {profile?.name.split(' ')[0]}, I'm Laddu</T>
              <T v="small" style={{ textAlign: 'center', maxWidth: 280, lineHeight: 20 }}>Speak or type in Tamil, English, or Tanglish — e.g. “naalaiku 8 manikku call Ravi” or “who owes me money?”.</T>
            </View>
          )}
          {msgs.map((m) => (
            <View key={m.id} style={{ alignItems: m.role === 'user' ? 'flex-end' : 'flex-start', gap: 8 }}>
              <View style={[{ maxWidth: '86%', paddingHorizontal: 16, paddingVertical: 12, borderRadius: 22 }, m.role === 'user' ? { backgroundColor: ACCENT, borderBottomRightRadius: 6 } : [{ backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderBottomLeftRadius: 6 }, shadow(0.06, 12, 4)]]}>
                {m.clarification ? <T v="cap" c={ACCENT} style={{ marginBottom: 4 }}>FOLLOW-UP QUESTION</T> : null}
                <T v="body" c={m.role === 'user' ? '#fff' : colors.ink} selectable style={{ lineHeight: 22 }}>{m.text}</T>
              </View>
              {m.actions?.map((a, i) => (
                <Card key={i} pad={14} r={22} tint={ACCENT} style={{ maxWidth: '92%', width: 300 }}>
                  <T v="cap">{a.type === 'add_task' ? 'SAVE REMINDER?' : 'SAVE MONEY ENTRY?'}</T>
                  <T v="h3" style={{ marginTop: 6 }}>{a.type === 'add_task' ? a.title : `${a.kind === 'lent' ? 'Lent to' : 'Borrowed from'} ${a.person}`}</T>
                  <T v="small" style={{ marginTop: 2 }}>{a.type === 'add_task' ? whenStr(a.dueAt) : inr(a.amount)}</T>
                  {a.state ? <T v="small" c={a.state === 'done' ? colors.success : colors.muted} style={{ marginTop: 10, fontWeight: '700' }}>{a.state === 'done' ? '✓ Saved' : 'Dismissed'}</T> : (
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}><View style={{ flex: 1 }}><Button title="Confirm" small onPress={() => run(m.id, i, true)} /></View><View style={{ flex: 1 }}><Button title="Dismiss" small variant="soft" onPress={() => run(m.id, i, false)} /></View></View>
                  )}
                </Card>
              ))}
            </View>
          ))}
          {busy && <View style={{ alignSelf: 'flex-start', backgroundColor: '#fff', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 12, borderWidth: 1, borderColor: colors.line }}><Dots /></View>}
        </ScrollView>
        <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: insets.bottom + 10 }}>
          <View style={[{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, backgroundColor: '#fff', borderRadius: 28, borderWidth: 1, borderColor: colors.line, paddingLeft: 18, paddingRight: 6, paddingVertical: 6 }, shadow(0.1, 18, 6)]}>
            <TextInput value={input} onChangeText={setInput} placeholder={`Ask Laddu (${provider.name})`} placeholderTextColor={colors.muted} multiline style={{ flex: 1, maxHeight: 110, fontSize: 16, color: colors.ink, paddingVertical: 9 }} />
            <Pressable accessibilityLabel="Speak to Laddu" onPress={startVoice} disabled={voiceBusy || busy} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: voiceBusy ? '#E5484D' : withAlpha(ACCENT, 0.13), alignItems: 'center', justifyContent: 'center' }}><Ionicons name={voiceBusy ? "mic" : "mic-outline"} size={22} color={voiceBusy ? "#fff" : ACCENT} /></Pressable>
            <Pressable onPress={() => send(input)} disabled={!input.trim() || busy} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: input.trim() && !busy ? ACCENT : withAlpha(ACCENT, 0.3), alignItems: 'center', justifyContent: 'center' }}><Ionicons name="arrow-up" size={22} color="#fff" /></Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Overlay>
  );
}
