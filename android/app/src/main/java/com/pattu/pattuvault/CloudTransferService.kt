package com.pattu.pattuvault

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/** Keeps multi-file Telegram cloud uploads alive in the background, stopping immediately when idle. */
class CloudTransferService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopSelf()
      return START_NOT_STICKY
    }

    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Pattu Cloud Backup"
    val detail = intent?.getStringExtra(EXTRA_DETAIL) ?: "Uploading files in background…"
    ensureChannel()
    val notification = buildNotification(title, detail)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      startForeground(NOTIF_ID, notification)
    }
    return START_NOT_STICKY
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(CHANNEL_ID) != null) return
    nm.createNotificationChannel(
      NotificationChannel(
        CHANNEL_ID,
        "Cloud Uploads & Sync",
        NotificationManager.IMPORTANCE_LOW
      ).apply {
        description = "Shows background upload progress for Pattu Cloud"
        setShowBadge(false)
      }
    )
  }

  private fun buildNotification(title: String, detail: String): Notification {
    val openIntent = PendingIntent.getActivity(
      this,
      10202,
      Intent(this, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
      },
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle(title)
      .setContentText(detail)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setOngoing(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(openIntent)
      .build()
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // Stop foreground transfer service cleanly only when user swipes the app away from Recents
    stopSelf()
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    nm.cancel(NOTIF_ID)
    super.onDestroy()
  }

  companion object {
    const val CHANNEL_ID = "pv_cloud_transfer"
    const val NOTIF_ID = 99402
    const val ACTION_STOP = "com.pattu.pattuvault.ACTION_STOP_TRANSFER"
    const val EXTRA_TITLE = "title"
    const val EXTRA_DETAIL = "detail"
  }
}
