package com.pattu.pattuvault

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.content.FileProvider
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipFile

/**
 * Foreground service that downloads and validates GitHub release APKs reliably in the background
 * with live progress notifications and a one-tap install handoff notification on completion.
 */
class ApkUpdateService : Service() {
  interface Listener {
    fun onProgress(downloadedBytes: Long, totalBytes: Long, progress: Double)
    fun onCompleted(apkFile: File)
    fun onFailed(message: String, error: Throwable?)
  }

  private val executor = Executors.newSingleThreadExecutor()
  private val cancelled = AtomicBoolean(false)
  private val running = AtomicBoolean(false)

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_CANCEL) {
      cancelled.set(true)
      stopSelfCompat()
      return START_NOT_STICKY
    }

    val apkUrl = intent?.getStringExtra(EXTRA_APK_URL)?.trim().orEmpty()
    if (apkUrl.isEmpty()) {
      stopSelfCompat()
      return START_NOT_STICKY
    }

    ensureChannels()
    val initNotif = buildProgressNotification(0, 0L, 0L, "Connecting to GitHub Releases…")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(PROGRESS_NOTIF_ID, initNotif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      startForeground(PROGRESS_NOTIF_ID, initNotif)
    }

    if (!running.compareAndSet(false, true)) {
      return START_NOT_STICKY
    }
    cancelled.set(false)

    executor.execute {
      var conn: HttpURLConnection? = null
      var apkFile: File? = null
      try {
        val updatesDir = File(filesDir, "pattuvault/updates").apply { mkdirs() }
        val targetFile = File(updatesDir, "PattuVault-update.apk")
        apkFile = targetFile
        if (targetFile.exists()) targetFile.delete()

        var currentUrl = apkUrl
        var redirects = 0
        var connected = false
        while (redirects < 6) {
          if (cancelled.get()) throw IllegalStateException("Update download cancelled.")
          val url = URL(currentUrl)
          if (url.protocol != "https") {
            throw SecurityException("Only HTTPS release downloads are allowed.")
          }
          conn = (url.openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            connectTimeout = 15_000
            readTimeout = 30_000
            setRequestProperty("User-Agent", "PattuVault-Android")
            setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*")
          }
          val code = conn.responseCode
          if (code in 300..399) {
            val next = conn.getHeaderField("Location")
              ?: throw IllegalStateException("Release download redirect missing Location header.")
            val resolvedNext = URL(url, next).toString()
            conn.disconnect()
            conn = null
            currentUrl = resolvedNext
            redirects += 1
            continue
          }
          if (code !in 200..299) {
            throw IllegalStateException("Release download failed with HTTP $code.")
          }
          connected = true
          break
        }

        if (!connected) {
          throw IllegalStateException("Too many redirects while downloading APK.")
        }

        val activeConn = conn ?: throw IllegalStateException("Connection failed.")
        val total = activeConn.contentLengthLong.coerceAtLeast(0L)
        val buffer = ByteArray(65536)
        var downloaded = 0L
        var lastUiEmit = 0L
        var lastNotifUpdate = 0L
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        BufferedInputStream(activeConn.inputStream, 65536).use { input ->
          BufferedOutputStream(FileOutputStream(targetFile), 65536).use { out ->
            while (true) {
              if (cancelled.get()) throw IllegalStateException("Update download cancelled.")
              val read = input.read(buffer)
              if (read <= 0) break
              out.write(buffer, 0, read)
              downloaded += read
              val now = System.currentTimeMillis()
              val progress = if (total > 0) (downloaded.toDouble() / total.toDouble()).coerceIn(0.0, 1.0) else 0.0
              if (now - lastUiEmit >= 120 || (total > 0 && downloaded >= total)) {
                lastUiEmit = now
                activeListener?.onProgress(downloaded, total, progress)
              }
              if (now - lastNotifUpdate >= 500 || (total > 0 && downloaded >= total)) {
                lastNotifUpdate = now
                val pct = (progress * 100.0).toInt().coerceIn(0, 100)
                val detail = if (total > 0) {
                  "${pct}% · ${fmtMb(downloaded)} / ${fmtMb(total)}"
                } else {
                  "Downloaded ${fmtMb(downloaded)}"
                }
                nm.notify(PROGRESS_NOTIF_ID, buildProgressNotification(pct, downloaded, total, detail))
              }
            }
            out.flush()
          }
        }

        if (downloaded <= 0L || (total > 0L && downloaded != total)) {
          targetFile.delete()
          throw IllegalStateException("Incomplete APK download ($downloaded bytes).")
        }

        val header = ByteArray(4)
        FileInputStream(targetFile).use { fis ->
          if (fis.read(header) < 4 || header[0] != 0x50.toByte() || header[1] != 0x4B.toByte()) {
            targetFile.delete()
            throw IllegalStateException("Downloaded file is not a valid APK package.")
          }
        }
        ZipFile(targetFile).use { zip ->
          if (zip.getEntry("AndroidManifest.xml") == null) {
            targetFile.delete()
            throw IllegalStateException("Downloaded APK is missing AndroidManifest.xml.")
          }
        }

        postReadyNotification(targetFile)
        val listener = activeListener
        activeListener = null
        listener?.onCompleted(targetFile)
      } catch (e: Throwable) {
        try { apkFile?.delete() } catch (_: Throwable) { }
        val msg = e.message ?: "Failed to download APK update."
        postFailedNotification(msg)
        val listener = activeListener
        activeListener = null
        listener?.onFailed(msg, e)
      } finally {
        try { conn?.disconnect() } catch (_: Throwable) { }
        running.set(false)
        stopSelfCompat()
      }
    }

    return START_NOT_STICKY
  }

  private fun stopSelfCompat() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    stopSelf()
  }

  private fun ensureChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(PROGRESS_CHANNEL_ID) == null) {
      nm.createNotificationChannel(
        NotificationChannel(PROGRESS_CHANNEL_ID, "App Update Downloads", NotificationManager.IMPORTANCE_LOW).apply {
          description = "Shows background APK download progress for PattuVault updates"
          setShowBadge(false)
        }
      )
    }
    if (nm.getNotificationChannel(ALERT_CHANNEL_ID) == null) {
      nm.createNotificationChannel(
        NotificationChannel(ALERT_CHANNEL_ID, "App Updates Ready", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Notifies when a downloaded PattuVault update is ready to install"
        }
      )
    }
  }

  private fun buildProgressNotification(pct: Int, downloaded: Long, total: Long, detail: String): Notification {
    val openIntent = PendingIntent.getActivity(
      this,
      10301,
      Intent(this, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
      },
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val cancelIntent = PendingIntent.getService(
      this,
      10302,
      Intent(this, ApkUpdateService::class.java).apply { action = ACTION_CANCEL },
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    return NotificationCompat.Builder(this, PROGRESS_CHANNEL_ID)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle("Downloading PattuVault update")
      .setContentText(detail)
      .setProgress(100, pct, total <= 0L)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setOngoing(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(openIntent)
      .addAction(0, "Cancel", cancelIntent)
      .build()
  }

  private fun postReadyNotification(apkFile: File) {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val needsPerm = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()
    val targetIntent = if (needsPerm) {
      Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    } else {
      val uri = FileProvider.getUriForFile(this, "$packageName.pvfileprovider", apkFile)
      Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    }
    val pi = PendingIntent.getActivity(
      this,
      10303,
      targetIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val notif = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle("PattuVault update ready")
      .setContentText(if (needsPerm) "Allow install permission, then install update" else "Tap to install the new version")
      .setAutoCancel(true)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setContentIntent(pi)
      .build()
    nm.notify(READY_NOTIF_ID, notif)
  }

  private fun postFailedNotification(msg: String) {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val openIntent = PendingIntent.getActivity(
      this,
      10304,
      Intent(this, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
      },
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val notif = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle("PattuVault update failed")
      .setContentText(msg)
      .setAutoCancel(true)
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setContentIntent(openIntent)
      .build()
    nm.notify(READY_NOTIF_ID, notif)
  }

  private fun fmtMb(bytes: Long): String =
    String.format(Locale.US, "%.1f MB", bytes.toDouble() / (1024.0 * 1024.0))

  override fun onDestroy() {
    executor.shutdownNow()
    super.onDestroy()
  }

  companion object {
    const val PROGRESS_CHANNEL_ID = "pv_apk_update_progress"
    const val ALERT_CHANNEL_ID = "pv_apk_update_ready"
    const val PROGRESS_NOTIF_ID = 99403
    const val READY_NOTIF_ID = 99404
    const val ACTION_CANCEL = "com.pattu.pattuvault.ACTION_CANCEL_APK_UPDATE"
    const val EXTRA_APK_URL = "apk_url"

    @Volatile
    var activeListener: Listener? = null

    fun startDownload(context: Context, apkUrl: String, listener: Listener) {
      activeListener = listener
      val intent = Intent(context, ApkUpdateService::class.java).apply {
        putExtra(EXTRA_APK_URL, apkUrl)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
    }
  }
}
