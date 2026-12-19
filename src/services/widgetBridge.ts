import { NativeModules, Platform } from 'react-native';
import { classifyMime, type CloudFile } from '../state/cloudStorage';
import { MoneyEntry, Task } from '../types';

type NativeBridge = {
  updateWidgetData?: (json: string) => void;
  startVoiceRecognition?: () => Promise<string>;
  startVoiceRecognitionWithLang?: (languageTag: string) => Promise<string>;
};

const native = NativeModules.PattuVaultNative as NativeBridge | undefined;

export function syncHomeWidgets(tasks: Task[], money: MoneyEntry[], locked = false, files: CloudFile[] = []) {
  if (Platform.OS !== 'android' || !native?.updateWidgetData) return;
  let usedBytes = 0;
  let photosCount = 0;
  let videosCount = 0;
  let docsCount = 0;
  let otherCount = 0;
  let backedUpCount = 0;
  for (const f of files) {
    usedBytes += Math.max(0, f.size || 0);
    const grp = classifyMime(f.mimeType);
    if (grp === 'photo') photosCount += 1;
    else if (grp === 'video') videosCount += 1;
    else if (grp === 'document') docsCount += 1;
    else otherCount += 1;
    if (f.uploadStatus === 'backed_up') backedUpCount += 1;
  }
  const payload = {
    locked,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      category: t.category ?? 'general',
      dueAt: t.dueAt,
      done: t.done,
      alarm: !!t.alarm,
      contactName: t.contactName ?? '',
    })),
    money: money.map((m) => ({
      id: m.id,
      person: m.person,
      kind: m.kind,
      amount: m.amount,
      date: m.date ?? m.createdAt ?? '',
      dueDate: m.dueDate ?? '',
      payments: m.payments.map((p) => ({ amount: p.amount, date: p.date ?? '' })),
    })),
    storage: {
      usedBytes,
      filesCount: files.length,
      photosCount,
      videosCount,
      docsCount,
      otherCount,
      backedUpCount,
    },
    updatedAt: new Date().toISOString(),
  };
  try { native.updateWidgetData(JSON.stringify(payload)); } catch { /* widgets refresh next time data sync succeeds */ }
}

export async function captureVoiceInput(languageTag = ''): Promise<string> {
  if (Platform.OS !== 'android' || (!native?.startVoiceRecognition && !native?.startVoiceRecognitionWithLang)) {
    throw new Error('Voice recognition is available in the Android app build.');
  }
  if (languageTag && native.startVoiceRecognitionWithLang) {
    return native.startVoiceRecognitionWithLang(languageTag);
  }
  return native.startVoiceRecognition!();
}
