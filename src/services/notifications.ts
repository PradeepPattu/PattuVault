import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { Task } from '../types';
import { nativeFiles } from './nativeFiles';

const CHANNEL = 'reminders';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export async function setupNotifications(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Reminders', importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 200, 250], lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    });
  }
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  return (await Notifications.requestPermissionsAsync()).granted;
}

export async function scheduleTask(t: Task): Promise<string | undefined> {
  const when = new Date(t.dueAt);
  if (t.done || when.getTime() <= Date.now() + 1000) {
    await nativeFiles.cancelTaskAlarm(t.id).catch(() => {});
    return undefined;
  }
  const title = t.category === 'call' ? `📞 Call: ${t.title}` : t.category === 'pay' ? `💸 ${t.title}` : t.title;
  const body = t.note || (t.phone ? `${t.contactName ? t.contactName + ' · ' : ''}${t.phone}` : 'Reminder from PattuVault');

  if (Platform.OS === 'android' && t.alarm) {
    try {
      const ok = await nativeFiles.scheduleTaskAlarm(t.id, title, body, when.getTime(), true);
      if (ok) return undefined; // Real Android AlarmManager + AlarmService handles ringing & lockscreen UI
    } catch { /* fall back to standard notification below */ }
  } else if (Platform.OS === 'android') {
    await nativeFiles.cancelTaskAlarm(t.id).catch(() => {});
  }

  try {
    return await Notifications.scheduleNotificationAsync({
      content: { title, body, data: { taskId: t.id }, sound: 'default' },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when, channelId: CHANNEL },
    });
  } catch { return undefined; }
}

export const cancelNotification = async (id?: string, taskId?: string) => {
  if (id) await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  if (taskId) await nativeFiles.cancelTaskAlarm(taskId).catch(() => {});
};

/** Rebuilds every pending alarm. Called on launch and after a restore so reminders always match stored tasks. */
export async function rescheduleAll(tasks: Task[]): Promise<Record<string, string | undefined>> {
  await Notifications.cancelAllScheduledNotificationsAsync();
  const ids: Record<string, string | undefined> = {};
  for (const t of tasks) {
    if (!t.done) ids[t.id] = await scheduleTask(t);
    else await nativeFiles.cancelTaskAlarm(t.id).catch(() => {});
  }
  return ids;
}
