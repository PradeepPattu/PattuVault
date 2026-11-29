package com.pattu.pattuvault.alarms

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONObject

object ReminderAlarmScheduler {
  private const val PREFS = "pattuvault_alarms"
  private const val KEY_ITEMS = "items"

  const val ACTION_TRIGGER = "com.pattu.pattuvault.ACTION_TRIGGER_ALARM"
  const val ACTION_DISMISS = "com.pattu.pattuvault.ACTION_DISMISS_ALARM"
  const val ACTION_SNOOZE = "com.pattu.pattuvault.ACTION_SNOOZE_ALARM"

  const val EXTRA_TASK_ID = "task_id"
  const val EXTRA_TITLE = "title"
  const val EXTRA_SUBTITLE = "subtitle"
  const val EXTRA_NOTIF_ID = "notif_id"

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun loadMap(context: Context): JSONObject = try {
    JSONObject(prefs(context).getString(KEY_ITEMS, "{}") ?: "{}")
  } catch (_: Throwable) {
    JSONObject()
  }

  private fun saveMap(context: Context, obj: JSONObject) {
    prefs(context).edit().putString(KEY_ITEMS, obj.toString()).apply()
  }

  private fun alarmPendingIntent(
    context: Context,
    taskId: String,
    title: String,
    subtitle: String,
    flags: Int = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  ): PendingIntent {
    val intent = Intent(context, ReminderAlarmReceiver::class.java).apply {
      action = ACTION_TRIGGER
      putExtra(EXTRA_TASK_ID, taskId)
      putExtra(EXTRA_TITLE, title)
      putExtra(EXTRA_SUBTITLE, subtitle)
    }
    return PendingIntent.getBroadcast(context, ("alarm:$taskId").hashCode(), intent, flags)
  }

  fun schedule(
    context: Context,
    taskId: String,
    title: String,
    subtitle: String,
    triggerAtMs: Long,
    isAlarm: Boolean
  ): Boolean {
    if (!isAlarm || triggerAtMs <= System.currentTimeMillis() + 500L) {
      cancel(context, taskId)
      return false
    }

    val map = loadMap(context)
    map.put(
      taskId,
      JSONObject()
        .put("title", title)
        .put("subtitle", subtitle)
        .put("triggerAtMs", triggerAtMs)
    )
    saveMap(context, map)

    val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
    val pi = alarmPendingIntent(context, taskId, title, subtitle)
    val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) am.canScheduleExactAlarms() else true

    return try {
      if (canExact) {
        val showIntent = PendingIntent.getActivity(
          context,
          ("show:$taskId").hashCode(),
          Intent(context, ReminderAlarmActivity::class.java).apply {
            putExtra(EXTRA_TASK_ID, taskId)
            putExtra(EXTRA_TITLE, title)
            putExtra(EXTRA_SUBTITLE, subtitle)
          },
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        am.setAlarmClock(AlarmManager.AlarmClockInfo(triggerAtMs, showIntent), pi)
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
      } else {
        am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
      }
      true
    } catch (_: SecurityException) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
      } else {
        am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
      }
      true
    } catch (_: Throwable) {
      false
    }
  }

  fun cancel(context: Context, taskId: String) {
    val map = loadMap(context)
    if (map.has(taskId)) {
      map.remove(taskId)
      saveMap(context, map)
    }
    val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val pi = alarmPendingIntent(
      context,
      taskId,
      "",
      "",
      PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
    )
    if (pi != null) {
      am.cancel(pi)
      pi.cancel()
    }
  }

  fun markFired(context: Context, taskId: String) {
    val map = loadMap(context)
    if (map.has(taskId)) {
      map.remove(taskId)
      saveMap(context, map)
    }
  }

  fun rescheduleStored(context: Context) {
    val map = loadMap(context)
    val now = System.currentTimeMillis()
    val keys = map.keys()
    val toRemove = mutableListOf<String>()
    while (keys.hasNext()) {
      val id = keys.next()
      val item = map.optJSONObject(id) ?: continue
      val at = item.optLong("triggerAtMs", 0L)
      if (at <= now + 500L) {
        toRemove.add(id)
      } else {
        schedule(
          context,
          id,
          item.optString("title", "Reminder"),
          item.optString("subtitle", "PattuVault alarm"),
          at,
          true
        )
      }
    }
    if (toRemove.isNotEmpty()) {
      toRemove.forEach { map.remove(it) }
      saveMap(context, map)
    }
  }
}
