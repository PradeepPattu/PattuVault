package com.pattu.pattuvault.alarms

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

class ReminderAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      ReminderAlarmScheduler.ACTION_TRIGGER -> {
        val taskId = intent.getStringExtra(ReminderAlarmScheduler.EXTRA_TASK_ID) ?: "alarm"
        val title = intent.getStringExtra(ReminderAlarmScheduler.EXTRA_TITLE) ?: "Reminder Alarm"
        val subtitle = intent.getStringExtra(ReminderAlarmScheduler.EXTRA_SUBTITLE) ?: "PattuVault reminder"
        ReminderAlarmScheduler.markFired(context, taskId)
        val serviceIntent = Intent(context, ReminderAlarmService::class.java).apply {
          putExtra(ReminderAlarmScheduler.EXTRA_TASK_ID, taskId)
          putExtra(ReminderAlarmScheduler.EXTRA_TITLE, title)
          putExtra(ReminderAlarmScheduler.EXTRA_SUBTITLE, subtitle)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(serviceIntent)
        } else {
          context.startService(serviceIntent)
        }
      }

      ReminderAlarmScheduler.ACTION_DISMISS -> {
        context.stopService(Intent(context, ReminderAlarmService::class.java))
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(ReminderAlarmService.NOTIF_ID)
      }

      ReminderAlarmScheduler.ACTION_SNOOZE -> {
        val taskId = intent.getStringExtra(ReminderAlarmScheduler.EXTRA_TASK_ID) ?: "alarm"
        val title = intent.getStringExtra(ReminderAlarmScheduler.EXTRA_TITLE) ?: "Reminder Alarm"
        val subtitle = intent.getStringExtra(ReminderAlarmScheduler.EXTRA_SUBTITLE) ?: "PattuVault reminder"
        context.stopService(Intent(context, ReminderAlarmService::class.java))
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(ReminderAlarmService.NOTIF_ID)
        ReminderAlarmScheduler.schedule(
          context,
          taskId,
          title,
          subtitle,
          System.currentTimeMillis() + 10 * 60_000L,
          true
        )
      }

      Intent.ACTION_BOOT_COMPLETED,
      Intent.ACTION_MY_PACKAGE_REPLACED -> {
        ReminderAlarmScheduler.rescheduleStored(context)
      }
    }
  }
}
