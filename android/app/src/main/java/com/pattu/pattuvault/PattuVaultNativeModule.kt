package com.pattu.pattuvault

import android.app.Activity
import android.app.WallpaperManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.provider.Settings
import android.speech.RecognizerIntent
import androidx.core.content.FileProvider
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONArray
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

class PattuVaultNativeModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context), ActivityEventListener {
  private var voicePromise: Promise? = null
  private var folderTreePromise: Promise? = null
  private val ioPool = Executors.newFixedThreadPool(3)
  private val thumbPool = Executors.newSingleThreadExecutor()

  init {
    context.addActivityEventListener(this)
  }

  override fun getName() = "PattuVaultNative"

  private fun emit(event: String, params: com.facebook.react.bridge.WritableMap) {
    try {
      if (context.hasActiveReactInstance()) {
        context
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit(event, params)
      }
    } catch (_: Throwable) { }
  }

  private fun safeName(name: String): String =
    name.replace(Regex("[^\\w.\\- ]"), "_").trim().ifEmpty { "file" }.take(100)

  @ReactMethod
  fun addListener(eventName: String) {
    // Required by React Native NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required by React Native NativeEventEmitter
  }

  @ReactMethod
  fun updateWidgetData(json: String) {
    try {
      context.getSharedPreferences("pattuvault_widget_data", 0).edit()
        .putString("payload", json).apply()
      com.pattu.pattuvault.widgets.WidgetRenderer.refreshAll(context)
    } catch (_: Exception) { }
  }

  @ReactMethod
  fun scheduleTaskAlarm(
    taskId: String,
    title: String,
    subtitle: String,
    triggerAtMs: Double,
    isAlarm: Boolean,
    promise: Promise
  ) {
    try {
      val scheduled = com.pattu.pattuvault.alarms.ReminderAlarmScheduler.schedule(
        context,
        taskId,
        title,
        subtitle,
        triggerAtMs.toLong(),
        isAlarm
      )
      promise.resolve(scheduled)
    } catch (e: Throwable) {
      promise.reject("ALARM_SCHEDULE_FAILED", e.message ?: "Failed to schedule alarm.", e)
    }
  }

  @ReactMethod
  fun cancelTaskAlarm(taskId: String, promise: Promise) {
    try {
      com.pattu.pattuvault.alarms.ReminderAlarmScheduler.cancel(context, taskId)
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("ALARM_CANCEL_FAILED", e.message ?: "Failed to cancel alarm.", e)
    }
  }

  @ReactMethod
  fun stopRingingAlarm(promise: Promise) {
    try {
      context.sendBroadcast(
        Intent(context, com.pattu.pattuvault.alarms.ReminderAlarmReceiver::class.java).apply {
          action = com.pattu.pattuvault.alarms.ReminderAlarmScheduler.ACTION_DISMISS
        }
      )
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("ALARM_STOP_FAILED", e.message ?: "Failed to stop alarm.", e)
    }
  }

  @ReactMethod
  fun startVoiceRecognition(promise: Promise) {
    // Use the Java getter explicitly; avoid Kotlin synthetic-property resolution differences.
    val activity: Activity? = context.getCurrentActivity()
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "PattuVault is not active.")
      return
    }
    if (voicePromise != null) {
      promise.reject("VOICE_BUSY", "Voice recognition is already running.")
      return
    }

    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak to Laddu")
      putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
    }

    try {
      voicePromise = promise
      activity.startActivityForResult(intent, REQUEST_VOICE)
    } catch (e: ActivityNotFoundException) {
      voicePromise = null
      promise.reject("VOICE_UNAVAILABLE", "No speech recognition service is available.")
    } catch (e: Exception) {
      voicePromise = null
      promise.reject("VOICE_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun pickDirectoryTree(promise: Promise) {
    val activity: Activity? = context.getCurrentActivity()
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "PattuVault is not active.")
      return
    }
    if (folderTreePromise != null) {
      promise.reject("PICKER_BUSY", "A folder picker is already open.")
      return
    }
    try {
      folderTreePromise = promise
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
      }
      activity.startActivityForResult(intent, REQUEST_FOLDER_TREE)
    } catch (e: Exception) {
      folderTreePromise = null
      promise.reject("FOLDER_PICKER_FAILED", e.message ?: "Could not open folder picker.", e)
    }
  }

  private fun walkTree(treeUri: Uri): com.facebook.react.bridge.WritableArray {
    val results = Arguments.createArray()
    val resolver = context.contentResolver
    val rootDocId = DocumentsContract.getTreeDocumentId(treeUri)
    val rootDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootDocId)

    var rootName = "Folder"
    resolver.query(
      rootDocUri,
      arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
      null,
      null,
      null
    )?.use { cursor ->
      if (cursor.moveToFirst()) {
        rootName = cursor.getString(0)?.takeIf { it.isNotBlank() } ?: "Folder"
      }
    }

    val queue = ArrayDeque<Pair<String, String>>()
    queue.add(rootDocId to rootName)

    val projection = arrayOf(
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_MIME_TYPE,
      DocumentsContract.Document.COLUMN_SIZE
    )

    while (queue.isNotEmpty()) {
      val (docId, relPath) = queue.removeFirst()
      val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId)
      resolver.query(childrenUri, projection, null, null, null)?.use { cursor ->
        while (cursor.moveToNext()) {
          val childId = cursor.getString(0) ?: continue
          val childName = cursor.getString(1)?.takeIf { it.isNotBlank() } ?: "file"
          val mime = cursor.getString(2) ?: "application/octet-stream"
          val size = if (cursor.isNull(3)) 0.0 else cursor.getLong(3).toDouble()
          if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
            queue.add(childId to "$relPath/$childName")
          } else {
            val childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childId)
            results.pushMap(Arguments.createMap().apply {
              putString("relativeDir", relPath)
              putString("name", childName)
              putString("mimeType", mime)
              putDouble("size", size)
              putString("uri", childUri.toString())
            })
          }
        }
      }
    }
    return results
  }

  @ReactMethod
  fun stageContentUri(uriString: String, destName: String, promise: Promise) {
    ioPool.execute {
      try {
        val uri = Uri.parse(uriString)
        val resolver = context.contentResolver
        var resolvedName = destName
        var sizeHint = 0L

        if (resolvedName.isBlank() || uri.scheme == "content") {
          resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
              if (resolvedName.isBlank()) {
                resolvedName = cursor.getString(0) ?: "file"
              }
              if (!cursor.isNull(1)) {
                sizeHint = cursor.getLong(1)
              }
            }
          }
        }

        if (uri.scheme == "file" && uri.path != null) {
          val src = File(uri.path!!)
          if (src.exists() && src.isFile) {
            promise.resolve(Arguments.createMap().apply {
              putString("path", src.absolutePath)
              putDouble("size", src.length().toDouble())
            })
            return@execute
          }
        }

        val stagingDir = File(context.filesDir, "pattuvault/upload-staging").apply { mkdirs() }
        val target = File(stagingDir, "${UUID.randomUUID()}-${safeName(resolvedName)}")
        var total = 0L
        val buffer = ByteArray(262144)

        val input = resolver.openInputStream(uri)
          ?: throw IllegalStateException("Cannot read selected file.")
        input.use { stream ->
          BufferedOutputStream(FileOutputStream(target), 262144).use { out ->
            while (true) {
              val read = stream.read(buffer)
              if (read <= 0) break
              out.write(buffer, 0, read)
              total += read
            }
            out.flush()
          }
        }

        promise.resolve(Arguments.createMap().apply {
          putString("path", target.absolutePath)
          putDouble("size", (if (total > 0) total else sizeHint).toDouble())
        })
      } catch (e: Throwable) {
        promise.reject("STAGE_FAILED", e.message ?: "Failed to stage file for upload.", e)
      }
    }
  }

  @ReactMethod
  fun deleteLocalFile(localPath: String, promise: Promise) {
    ioPool.execute {
      try {
        val normalized = localPath.removePrefix("file://")
        val f = File(normalized)
        val deleted = if (f.exists()) f.delete() else true
        promise.resolve(deleted)
      } catch (e: Throwable) {
        promise.reject("DELETE_LOCAL_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun setTransferForeground(active: Boolean, title: String, detail: String, promise: Promise) {
    try {
      val intent = Intent(context, CloudTransferService::class.java)
      if (!active) {
        context.stopService(intent)
      } else {
        intent.putExtra(CloudTransferService.EXTRA_TITLE, title)
        intent.putExtra(CloudTransferService.EXTRA_DETAIL, detail)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
      }
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun generateThumbnail(localPath: String, mimeType: String, promise: Promise) {
    thumbPool.execute {
      try {
        val isContent = localPath.startsWith("content://")
        val cleanPath = localPath.removePrefix("file://")
        if (!isContent) {
          val src = File(cleanPath)
          if (!src.exists() || !src.isFile) {
            promise.resolve(null)
            return@execute
          }
        }

        var bitmap: Bitmap? = null
        if (mimeType.startsWith("video/")) {
          val retriever = MediaMetadataRetriever()
          try {
            if (isContent) {
              retriever.setDataSource(context, Uri.parse(localPath))
            } else {
              retriever.setDataSource(cleanPath)
            }
            bitmap = retriever.getFrameAtTime(1_000_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
              ?: retriever.frameAtTime
          } finally {
            try { retriever.release() } catch (_: Throwable) { }
          }
        } else if (mimeType.startsWith("image/")) {
          if (isContent) {
            val uri = Uri.parse(localPath)
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            var sample = 1
            val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
            while (maxDim / sample > 640) sample *= 2
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            bitmap = context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
          } else {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(cleanPath, bounds)
            var sample = 1
            val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
            while (maxDim / sample > 640) sample *= 2
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            bitmap = BitmapFactory.decodeFile(cleanPath, opts)
          }
        }

        if (bitmap == null) {
          promise.resolve(null)
          return@execute
        }

        val ratio = minOf(320f / bitmap.width.coerceAtLeast(1), 320f / bitmap.height.coerceAtLeast(1), 1f)
        val w = (bitmap.width * ratio).toInt().coerceAtLeast(1)
        val h = (bitmap.height * ratio).toInt().coerceAtLeast(1)
        val scaled = if (w != bitmap.width || h != bitmap.height) {
          Bitmap.createScaledBitmap(bitmap, w, h, true).also {
            if (it != bitmap) bitmap.recycle()
          }
        } else {
          bitmap
        }

        val thumbDir = File(context.cacheDir, "pattuvault-thumbs").apply { mkdirs() }
        val outFile = File(thumbDir, "${UUID.randomUUID()}.jpg")
        FileOutputStream(outFile).use { out ->
          scaled.compress(Bitmap.CompressFormat.JPEG, 78, out)
          out.flush()
        }
        val outW = scaled.width
        val outH = scaled.height
        scaled.recycle()

        promise.resolve(Arguments.createMap().apply {
          putString("path", outFile.absolutePath)
          putInt("width", outW)
          putInt("height", outH)
        })
      } catch (_: Throwable) {
        promise.resolve(null)
      }
    }
  }

  @ReactMethod
  fun createZipArchive(entriesJson: String, zipName: String, promise: Promise) {
    ioPool.execute {
      try {
        val items = JSONArray(entriesJson)
        val exportDir = File(context.cacheDir, "pattuvault-exports").apply { mkdirs() }
        val base = safeName(zipName).removeSuffix(".zip")
        val outFile = File(exportDir, "$base-${System.currentTimeMillis()}.zip")
        val buffer = ByteArray(65536)
        val usedNames = HashSet<String>()

        ZipOutputStream(BufferedOutputStream(FileOutputStream(outFile), 65536)).use { zip ->
          for (i in 0 until items.length()) {
            val obj = items.optJSONObject(i) ?: continue
            val srcPath = obj.optString("path").removePrefix("file://")
            var entryName = obj.optString("archivePath").trim().trimStart('/')
            if (srcPath.isBlank() || entryName.isBlank()) continue
            val src = File(srcPath)
            if (!src.exists() || !src.isFile) continue

            while (!usedNames.add(entryName)) {
              val dot = entryName.lastIndexOf('.')
              entryName = if (dot > 0) "${entryName.substring(0, dot)}_$i${entryName.substring(dot)}" else "${entryName}_$i"
            }

            zip.putNextEntry(ZipEntry(entryName))
            BufferedInputStream(FileInputStream(src), 65536).use { input ->
              while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                zip.write(buffer, 0, read)
              }
            }
            zip.closeEntry()
          }
          zip.flush()
        }

        promise.resolve(Arguments.createMap().apply {
          putString("path", outFile.absolutePath)
          putDouble("size", outFile.length().toDouble())
        })
      } catch (e: Throwable) {
        promise.reject("ZIP_FAILED", e.message ?: "Failed to create ZIP archive.", e)
      }
    }
  }

  @ReactMethod
  fun setWallpaper(localPath: String, target: String, promise: Promise) {
    ioPool.execute {
      try {
        val cleanPath = localPath.removePrefix("file://")
        val src = File(cleanPath)
        if (!src.exists() || !src.isFile) {
          promise.reject("FILE_MISSING", "Local image is unavailable. Download it first.")
          return@execute
        }

        val manager = WallpaperManager.getInstance(context)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !manager.isWallpaperSupported) {
          promise.reject("WALLPAPER_UNSUPPORTED", "Wallpaper changes are not supported on this device.")
          return@execute
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
          when (target) {
            "home" -> WallpaperManager.FLAG_SYSTEM
            "lock" -> WallpaperManager.FLAG_LOCK
            else -> WallpaperManager.FLAG_SYSTEM or WallpaperManager.FLAG_LOCK
          }
        } else {
          0
        }

        try {
          FileInputStream(src).use { stream ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
              manager.setStream(stream, null, true, flags)
            } else {
              manager.setStream(stream)
            }
          }
          promise.resolve(true)
        } catch (_: Throwable) {
          // Fallback for OEMs/formats where setStream fails: downsample cleanly and apply via setBitmap
          val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
          BitmapFactory.decodeFile(cleanPath, bounds)
          var sample = 1
          val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
          while (maxDim / sample > 2560) sample *= 2
          val bmp = BitmapFactory.decodeFile(cleanPath, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw IllegalStateException("Could not decode image for wallpaper.")
          try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
              manager.setBitmap(bmp, null, true, flags)
            } else {
              manager.setBitmap(bmp)
            }
          } finally {
            bmp.recycle()
          }
          promise.resolve(true)
        }
      } catch (e: Throwable) {
        promise.reject("WALLPAPER_FAILED", e.message ?: "Could not set wallpaper.", e)
      }
    }
  }

  private fun dirSize(file: File): Long {
    if (!file.exists()) return 0L
    if (file.isFile) return file.length()
    var sum = 0L
    file.listFiles()?.forEach { sum += dirSize(it) }
    return sum
  }

  private fun clearDirContents(file: File) {
    if (!file.exists()) return
    file.listFiles()?.forEach { child ->
      if (child.isDirectory) child.deleteRecursively() else child.delete()
    }
  }

  @ReactMethod
  fun getCacheInfo(promise: Promise) {
    ioPool.execute {
      try {
        val thumbs = dirSize(File(context.cacheDir, "pattuvault-thumbs"))
        val exports = dirSize(File(context.cacheDir, "pattuvault-exports"))
        val tgDownloads = dirSize(File(context.filesDir, "pattuvault/telegram-files"))
        val updates = dirSize(File(context.filesDir, "pattuvault/updates"))
        val staging = dirSize(File(context.filesDir, "pattuvault/upload-staging"))
        promise.resolve(Arguments.createMap().apply {
          putDouble("thumbsBytes", thumbs.toDouble())
          putDouble("exportsBytes", exports.toDouble())
          putDouble("downloadsBytes", tgDownloads.toDouble())
          putDouble("updatesBytes", updates.toDouble())
          putDouble("stagingBytes", staging.toDouble())
          putDouble("totalBytes", (thumbs + exports + tgDownloads + updates).toDouble())
        })
      } catch (e: Throwable) {
        promise.reject("CACHE_INFO_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun clearCache(includeDownloads: Boolean, promise: Promise) {
    ioPool.execute {
      try {
        clearDirContents(File(context.cacheDir, "pattuvault-thumbs"))
        clearDirContents(File(context.cacheDir, "pattuvault-exports"))
        clearDirContents(File(context.filesDir, "pattuvault/updates"))
        if (includeDownloads) {
          clearDirContents(File(context.filesDir, "pattuvault/telegram-files"))
        }
        promise.resolve(true)
      } catch (e: Throwable) {
        promise.reject("CLEAR_CACHE_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun downloadAndValidateApk(apkUrl: String, promise: Promise) {
    ioPool.execute {
      var conn: HttpURLConnection? = null
      try {
        val updatesDir = File(context.filesDir, "pattuvault/updates").apply { mkdirs() }
        val apkFile = File(updatesDir, "PattuVault-update.apk")
        if (apkFile.exists()) apkFile.delete()

        var currentUrl = apkUrl
        var redirects = 0
        while (redirects < 5) {
          val url = URL(currentUrl)
          if (url.protocol != "https") {
            throw SecurityException("Only HTTPS release downloads are allowed.")
          }
          conn = (url.openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            connectTimeout = 15_000
            readTimeout = 30_000
            setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*")
          }
          val code = conn.responseCode
          if (code in 300..399) {
            val next = conn.getHeaderField("Location") ?: break
            conn.disconnect()
            currentUrl = next
            redirects += 1
            continue
          }
          if (code !in 200..299) {
            throw IllegalStateException("Release download failed with HTTP $code.")
          }
          break
        }

        val activeConn = conn ?: throw IllegalStateException("Connection failed.")
        val total = activeConn.contentLengthLong.coerceAtLeast(0L)
        val buffer = ByteArray(65536)
        var downloaded = 0L
        var lastEmit = 0L

        BufferedInputStream(activeConn.inputStream, 65536).use { input ->
          BufferedOutputStream(FileOutputStream(apkFile), 65536).use { out ->
            while (true) {
              val read = input.read(buffer)
              if (read <= 0) break
              out.write(buffer, 0, read)
              downloaded += read
              val now = System.currentTimeMillis()
              if (now - lastEmit >= 120 || (total > 0 && downloaded >= total)) {
                lastEmit = now
                emit("pvUpdateProgress", Arguments.createMap().apply {
                  putDouble("downloadedBytes", downloaded.toDouble())
                  putDouble("totalBytes", total.toDouble())
                  putDouble("progress", if (total > 0) (downloaded.toDouble() / total.toDouble()).coerceIn(0.0, 1.0) else 0.0)
                })
              }
            }
            out.flush()
          }
        }

        // Basic APK validation: verify ZIP magic header and AndroidManifest.xml entry
        val header = ByteArray(4)
        FileInputStream(apkFile).use { fis ->
          if (fis.read(header) < 4 || header[0] != 0x50.toByte() || header[1] != 0x4B.toByte()) {
            apkFile.delete()
            throw IllegalStateException("Downloaded file is not a valid APK package.")
          }
        }
        ZipFile(apkFile).use { zip ->
          if (zip.getEntry("AndroidManifest.xml") == null) {
            apkFile.delete()
            throw IllegalStateException("Downloaded APK is missing AndroidManifest.xml.")
          }
        }

        val canInstall = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.packageManager.canRequestPackageInstalls()
        } else {
          true
        }

        promise.resolve(Arguments.createMap().apply {
          putString("apkPath", apkFile.absolutePath)
          putDouble("size", apkFile.length().toDouble())
          putBoolean("canRequestPackageInstalls", canInstall)
        })
      } catch (e: Throwable) {
        promise.reject("UPDATE_DOWNLOAD_FAILED", e.message ?: "Failed to download APK update.", e)
      } finally {
        try { conn?.disconnect() } catch (_: Throwable) { }
      }
    }
  }

  @ReactMethod
  fun launchApkInstaller(apkPath: String, promise: Promise) {
    try {
      val file = File(apkPath.removePrefix("file://"))
      if (!file.exists() || !file.isFile) {
        promise.reject("APK_MISSING", "Downloaded APK could not be found.")
        return
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
        val permIntent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${context.packageName}")
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(permIntent)
        promise.resolve("permission_required")
        return
      }

      val uri = FileProvider.getUriForFile(context, "${context.packageName}.pvfileprovider", file)
      val installIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(installIntent)
      promise.resolve("installer_launched")
    } catch (e: Throwable) {
      promise.reject("INSTALL_HANDOFF_FAILED", e.message ?: "Could not open Android package installer.", e)
    }
  }

  @ReactMethod
  fun shareMultipleFiles(itemsJson: String, title: String, promise: Promise) {
    try {
      val items = JSONArray(itemsJson)
      val uris = ArrayList<Uri>()
      var hasImage = false
      var hasVideo = false
      var hasOther = false

      for (i in 0 until items.length()) {
        val obj = items.optJSONObject(i) ?: continue
        val path = obj.optString("path").removePrefix("file://")
        val mime = obj.optString("mimeType").lowercase()
        if (path.isBlank()) continue
        val f = File(path)
        if (!f.exists() || !f.isFile) continue

        val uri = try {
          FileProvider.getUriForFile(context, "${context.packageName}.pvfileprovider", f)
        } catch (_: Throwable) {
          val copyDir = File(context.cacheDir, "pattuvault-exports").apply { mkdirs() }
          val copyTarget = File(copyDir, "${i}_${safeName(f.name)}")
          FileInputStream(f).use { input ->
            FileOutputStream(copyTarget).use { output -> input.copyTo(output, 65536) }
          }
          FileProvider.getUriForFile(context, "${context.packageName}.pvfileprovider", copyTarget)
        }
        uris.add(uri)
        if (mime.startsWith("image/")) hasImage = true
        else if (mime.startsWith("video/")) hasVideo = true
        else hasOther = true
      }

      if (uris.isEmpty()) {
        promise.reject("NO_FILES", "No cached files available to share.")
        return
      }

      val mimeType = when {
        hasOther || (hasImage && hasVideo) -> "*/*"
        hasImage -> "image/*"
        hasVideo -> "video/*"
        else -> "*/*"
      }

      val shareIntent = if (uris.size == 1) {
        Intent(Intent.ACTION_SEND).apply {
          type = mimeType
          putExtra(Intent.EXTRA_STREAM, uris[0])
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
      } else {
        Intent(Intent.ACTION_SEND_MULTIPLE).apply {
          type = mimeType
          putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
      }

      val chooser = Intent.createChooser(shareIntent, title.ifBlank { "Share media" }).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(chooser)
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("SHARE_FAILED", e.message ?: "Could not open share sheet.", e)
    }
  }

  override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode == REQUEST_VOICE) {
      val promise = voicePromise ?: return
      voicePromise = null
      if (resultCode == Activity.RESULT_OK) {
        val spoken = data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
          ?.firstOrNull()?.trim().orEmpty()
        if (spoken.isNotEmpty()) promise.resolve(spoken)
        else promise.reject("NO_SPEECH", "I could not hear any words. Try again.")
      } else {
        promise.reject("VOICE_CANCELLED", "Voice input was cancelled.")
      }
      return
    }

    if (requestCode == REQUEST_FOLDER_TREE) {
      val promise = folderTreePromise ?: return
      folderTreePromise = null
      val treeUri = if (resultCode == Activity.RESULT_OK) data?.data else null
      if (treeUri == null) {
        promise.reject("FOLDER_CANCELLED", "Folder selection was cancelled.")
        return
      }
      ioPool.execute {
        try {
          try {
            context.contentResolver.takePersistableUriPermission(
              treeUri,
              Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
          } catch (_: Throwable) { }
          promise.resolve(walkTree(treeUri))
        } catch (e: Throwable) {
          promise.reject("FOLDER_WALK_FAILED", e.message ?: "Could not read selected folder.", e)
        }
      }
    }
  }

  override fun onNewIntent(intent: Intent) {}

  private companion object {
    const val REQUEST_VOICE = 48271
    const val REQUEST_FOLDER_TREE = 48272
  }
}
