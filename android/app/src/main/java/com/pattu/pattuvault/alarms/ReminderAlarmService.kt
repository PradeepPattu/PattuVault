package com.pattu.pattuvault.alarms

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import com.pattu.pattuvault.R

class ReminderAlarmService : Service() {
  private var player: MediaPlayer? = null
  private var vibrator: Vibrator? = null
  private val handler = Handler(Looper.getMainLooper())
  private val autoStopRunnable = Runnable { stopSelf() }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val taskId = intent?.getStringExtra(ReminderAlarmScheduler.EXTRA_TASK_ID) ?: "alarm"
    val title = intent?.getStringExtra(ReminderAlarmScheduler.EXTRA_TITLE) ?: "Reminder Alarm"
    val subtitle = intent?.getStringExtra(ReminderAlarmScheduler.EXTRA_SUBTITLE) ?: "PattuVault reminder"

    ensureChannel()
    val notification = buildNotification(taskId, title, subtitle)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    } else {
      startForeground(NOTIF_ID, notification)
    }

    startRinging()
    // Safety auto-stop after 60s so an unanswered alarm never drains battery
    handler.removeCallbacks(autoStopRunnable)
    handler.postDelayed(autoStopRunnable, 60_000L)

    return START_NOT_STICKY
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(CHANNEL_ID) != null) return
    val ch = NotificationChannel(
      CHANNEL_ID,
      "Reminder Alarms",
      NotificationManager.IMPORTANCE_HIGH
    ).apply {
      description = "Full-screen ringing alarms for reminders"
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      setSound(null, null)
      enableVibration(false)
    }
    nm.createNotificationChannel(ch)
  }

  private fun buildNotification(taskId: String, title: String, subtitle: String): Notification {
    val fullScreenIntent = Intent(this, ReminderAlarmActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
      putExtra(ReminderAlarmScheduler.EXTRA_TASK_ID, taskId)
      putExtra(ReminderAlarmScheduler.EXTRA_TITLE, title)
      putExtra(ReminderAlarmScheduler.EXTRA_SUBTITLE, subtitle)
    }
    val fullScreenPi = PendingIntent.getActivity(
      this,
      ("fs:$taskId").hashCode(),
      fullScreenIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val dismissPi = PendingIntent.getBroadcast(
      this,
      ("dismiss:$taskId").hashCode(),
      Intent(this, ReminderAlarmReceiver::class.java).apply {
        action = ReminderAlarmScheduler.ACTION_DISMISS
        putExtra(ReminderAlarmScheduler.EXTRA_TASK_ID, taskId)
      },
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val snoozePi = PendingIntent.getBroadcast(
      this,
      ("snooze:$taskId").hashCode(),
      Intent(this, ReminderAlarmReceiver::class.java).apply {
        action = ReminderAlarmScheduler.ACTION_SNOOZE
        putExtra(ReminderAlarmScheduler.EXTRA_TASK_ID, taskId)
        putExtra(ReminderAlarmScheduler.EXTRA_TITLE, title)
        putExtra(ReminderAlarmScheduler.EXTRA_SUBTITLE, subtitle)
      },
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle("🔔 $title")
      .setContentText(subtitle)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setFullScreenIntent(fullScreenPi, true)
      .setContentIntent(fullScreenPi)
      .addAction(0, "Dismiss", dismissPi)
      .addAction(0, "Snooze 10m", snoozePi)
      .build()
  }

  private fun startRinging() {
    stopAudioAndVibe()
    val alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

    if (alarmUri != null) {
      try {
        player = MediaPlayer().apply {
          setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_ALARM)
              .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
              .build()
          )
          setDataSource(applicationContext, alarmUri)
          isLooping = true
          prepare()
          start()
        }
      } catch (_: Throwable) {
        stopAudioOnly()
      }
    }

    try {
      vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
        vm.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
      }
      val pattern = longArrayOf(0, 600, 400)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        vibrator?.vibrate(VibrationEffect.createWaveform(pattern, 0))
      } else {
        @Suppress("DEPRECATION")
        vibrator?.vibrate(pattern, 0)
      }
    } catch (_: Throwable) { }
  }

  private fun stopAudioOnly() {
    try { player?.stop() } catch (_: Throwable) { }
    try { player?.release() } catch (_: Throwable) { }
    player = null
  }

  private fun stopAudioAndVibe() {
    stopAudioOnly()
    try { vibrator?.cancel() } catch (_: Throwable) { }
  }

  override fun onDestroy() {
    handler.removeCallbacks(autoStopRunnable)
    stopAudioAndVibe()
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    nm.cancel(NOTIF_ID)
    super.onDestroy()
  }

  companion object {
    const val CHANNEL_ID = "pv_real_alarms"
    const val NOTIF_ID = 99401
  }
}
