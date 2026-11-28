import { NativeModules, Platform } from 'react-native';
import { MoneyEntry, Task } from '../types';

type NativeBridge = {
  updateWidgetData?: (json: string) => void;
  startVoiceRecognition?: () => Promise<string>;
};

const native = NativeModules.PattuVaultNative as NativeBridge | undefined;

export function syncHomeWidgets(tasks: Task[], money: MoneyEntry[], locked = false) {
  if (Platform.OS !== 'android' || !native?.updateWidgetData) return;
  const payload = {
    locked,
    tasks: tasks.map((t) => ({ id: t.id, title: t.title, dueAt: t.dueAt, done: t.done })),
    money: money.map((m) => ({
      id: m.id, person: m.person, kind: m.kind, amount: m.amount,
      dueDate: m.dueDate ?? '', payments: m.payments.map((p) => ({ amount: p.amount })),
    })),
    updatedAt: new Date().toISOString(),
  };
  try { native.updateWidgetData(JSON.stringify(payload)); } catch { /* widgets refresh next time data sync succeeds */ }
}

export async function captureVoiceInput(): Promise<string> {
  if (Platform.OS !== 'android' || !native?.startVoiceRecognition) {
    throw new Error('Voice recognition is available in the Android app build.');
  }
  return native.startVoiceRecognition();
}
