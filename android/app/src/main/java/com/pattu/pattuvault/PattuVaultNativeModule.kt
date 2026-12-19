package com.pattu.pattuvault

import android.Manifest
import android.app.Activity
import android.app.WallpaperManager
import android.content.ActivityNotFoundException
import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.util.Size
import android.webkit.MimeTypeMap
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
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
  ReactContextBaseJavaModule(context), ActivityEventListener, PermissionListener {
  private var voicePromise: Promise? = null
  private var inlineRecognizer: SpeechRecognizer? = null
  private var folderTreePromise: Promise? = null
  private var permPromise: Promise? = null
  private var tts: TextToSpeech? = null
  private var ttsReady = false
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
  fun startVoiceRecognition(promise: Promise) = startVoiceRecognitionWithLang("", promise)

  @ReactMethod
  fun startVoiceRecognitionWithLang(languageTag: String, promise: Promise) {
    val activity: Activity? = context.getCurrentActivity()
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "PattuVault is not active.")
      return
    }
    if (voicePromise != null) {
      promise.reject("VOICE_BUSY", "Voice recognition is already running.")
      return
    }
    if (!SpeechRecognizer.isRecognitionAvailable(context)) {
      promise.reject("VOICE_UNAVAILABLE", "No speech recognition service is available.")
      return
    }

    voicePromise = promise
    activity.runOnUiThread {
      try {
        try {
          inlineRecognizer?.cancel()
          inlineRecognizer?.destroy()
        } catch (_: Throwable) { }
        val recognizer = SpeechRecognizer.createSpeechRecognizer(activity)
        inlineRecognizer = recognizer
        recognizer.setRecognitionListener(object : RecognitionListener {
          private fun finishWith(block: (Promise) -> Unit) {
            val p = voicePromise
            voicePromise = null
            try { recognizer.destroy() } catch (_: Throwable) { }
            if (inlineRecognizer === recognizer) inlineRecognizer = null
            if (p != null) block(p)
          }
          override fun onReadyForSpeech(params: Bundle?) {}
          override fun onBeginningOfSpeech() {}
          override fun onRmsChanged(rmsdB: Float) {}
          override fun onBufferReceived(buffer: ByteArray?) {}
          override fun onEndOfSpeech() {}
          override fun onPartialResults(partialResults: Bundle?) {}
          override fun onEvent(eventType: Int, params: Bundle?) {}
          override fun onResults(results: Bundle?) {
            val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
            finishWith { p -> p.resolve(text) }
          }
          override fun onError(error: Int) {
            if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
              finishWith { p -> p.resolve("") }
            } else {
              finishWith { p -> p.reject("VOICE_ERROR", "Voice recognition error ($error).") }
            }
          }
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
          putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
          putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
          putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
          putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
          if (languageTag.isNotBlank()) {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, languageTag)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, languageTag)
          } else {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN")
          }
        }
        recognizer.startListening(intent)
      } catch (e: Throwable) {
        val p = voicePromise
        voicePromise = null
        inlineRecognizer = null
        p?.reject("VOICE_ERROR", e.message ?: "Could not start voice recognition.", e)
      }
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
  fun getFileInfo(uriString: String, promise: Promise) {
    ioPool.execute {
      try {
        val (size, name) = resolveUriSizeAndName(uriString)
        promise.resolve(Arguments.createMap().apply {
          putDouble("size", size.toDouble())
          putString("name", name)
        })
      } catch (e: Throwable) {
        promise.reject("FILE_INFO_FAILED", e.message ?: "Could not inspect file.", e)
      }
    }
  }

  private fun resolveUriSizeAndName(uriString: String): Pair<Long, String> {
    if (!uriString.startsWith("content://")) {
      val path = uriString.removePrefix("file://")
      val f = File(path)
      return (if (f.exists()) f.length() else 0L) to f.name.ifBlank { "file" }
    }
    val uri = Uri.parse(uriString)
    val resolver = context.contentResolver
    var size = 0L
    var name = "file"
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
      if (c.moveToFirst()) {
        name = c.getString(0)?.takeIf { it.isNotBlank() } ?: name
        if (!c.isNull(1)) size = c.getLong(1)
      }
    }
    if (size <= 0L) {
      try {
        resolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
          if (afd.length > 0L) size = afd.length
        }
      } catch (_: Throwable) { }
    }
    return size to name
  }

  @ReactMethod
  fun stageFileChunk(uriString: String, offsetBytes: Double, lengthBytes: Double, destName: String, promise: Promise) {
    ioPool.execute {
      try {
        val offset = offsetBytes.toLong().coerceAtLeast(0L)
        val length = lengthBytes.toLong().coerceAtLeast(1L)
        val stagingDir = File(context.filesDir, "pattuvault/upload-staging").apply { mkdirs() }
        val target = File(stagingDir, "${UUID.randomUUID()}-${safeName(destName)}")
        val buffer = ByteArray(262144)
        var copied = 0L

        val writeChunk = { fis: FileInputStream ->
          try {
            fis.channel.position(offset)
          } catch (_: Throwable) {
            var remainingSkip = offset
            while (remainingSkip > 0L) {
              val skipped = fis.skip(remainingSkip)
              if (skipped <= 0L) {
                if (fis.read() == -1) break
                remainingSkip -= 1L
              } else {
                remainingSkip -= skipped
              }
            }
          }
          BufferedOutputStream(FileOutputStream(target), 262144).use { out ->
            while (copied < length) {
              val toRead = minOf(buffer.size.toLong(), length - copied).toInt()
              val read = fis.read(buffer, 0, toRead)
              if (read <= 0) break
              out.write(buffer, 0, read)
              copied += read
            }
            out.flush()
          }
        }

        if (!uriString.startsWith("content://")) {
          FileInputStream(File(uriString.removePrefix("file://"))).use(writeChunk)
        } else {
          val uri = Uri.parse(uriString)
          val pfd = context.contentResolver.openFileDescriptor(uri, "r")
          if (pfd != null) {
            pfd.use { fd -> FileInputStream(fd.fileDescriptor).use(writeChunk) }
          } else {
            val input = context.contentResolver.openInputStream(uri)
              ?: throw IllegalStateException("Cannot open selected file for chunking.")
            input.use { stream ->
              var remainingSkip = offset
              while (remainingSkip > 0L) {
                val skipped = stream.skip(remainingSkip)
                if (skipped <= 0L) {
                  val r = stream.read(buffer, 0, minOf(buffer.size.toLong(), remainingSkip).toInt())
                  if (r <= 0) break
                  remainingSkip -= r.toLong()
                } else {
                  remainingSkip -= skipped
                }
              }
              BufferedOutputStream(FileOutputStream(target), 262144).use { out ->
                while (copied < length) {
                  val toRead = minOf(buffer.size.toLong(), length - copied).toInt()
                  val read = stream.read(buffer, 0, toRead)
                  if (read <= 0) break
                  out.write(buffer, 0, read)
                  copied += read
                }
                out.flush()
              }
            }
          }
        }

        promise.resolve(Arguments.createMap().apply {
          putString("path", target.absolutePath)
          putDouble("size", copied.toDouble())
        })
      } catch (e: Throwable) {
        promise.reject("STAGE_CHUNK_FAILED", e.message ?: "Failed to prepare file chunk.", e)
      }
    }
  }

  @ReactMethod
  fun mergeFileChunks(chunkPathsJson: String, destName: String, promise: Promise) {
    ioPool.execute {
      try {
        val arr = JSONArray(chunkPathsJson)
        val outDir = File(context.filesDir, "pattuvault/telegram-files").apply { mkdirs() }
        val target = File(outDir, safeName(destName))
        if (target.exists()) target.delete()
        val buffer = ByteArray(262144)
        var total = 0L

        BufferedOutputStream(FileOutputStream(target), 262144).use { out ->
          for (i in 0 until arr.length()) {
            val partPath = arr.getString(i).removePrefix("file://")
            val partFile = File(partPath)
            if (!partFile.exists()) throw IllegalStateException("Missing downloaded file part ${i + 1}.")
            FileInputStream(partFile).use { input ->
              while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                out.write(buffer, 0, read)
                total += read
              }
            }
          }
          out.flush()
        }

        promise.resolve(Arguments.createMap().apply {
          putString("path", target.absolutePath)
          putDouble("size", total.toDouble())
        })
      } catch (e: Throwable) {
        promise.reject("MERGE_CHUNKS_FAILED", e.message ?: "Failed to merge downloaded parts.", e)
      }
    }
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
  fun getAppVersion(promise: Promise) {
    try {
      val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0))
      } else {
        @Suppress("DEPRECATION")
        context.packageManager.getPackageInfo(context.packageName, 0)
      }
      val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        info.longVersionCode.toDouble()
      } else {
        @Suppress("DEPRECATION")
        info.versionCode.toDouble()
      }
      promise.resolve(Arguments.createMap().apply {
        putString("versionName", info.versionName ?: "0.0.0")
        putDouble("versionCode", code)
      })
    } catch (e: Throwable) {
      promise.reject("APP_VERSION_FAILED", e.message ?: "Could not read app version.", e)
    }
  }

  @ReactMethod
  fun canRequestPackageInstalls(promise: Promise) {
    try {
      val allowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.packageManager.canRequestPackageInstalls()
      } else {
        true
      }
      promise.resolve(allowed)
    } catch (e: Throwable) {
      promise.reject("INSTALL_PERMISSION_CHECK_FAILED", e.message ?: "Could not check install permission.", e)
    }
  }

  @ReactMethod
  fun downloadAndValidateApk(apkUrl: String, promise: Promise) {
    val settled = java.util.concurrent.atomic.AtomicBoolean(false)
    try {
      ApkUpdateService.startDownload(
        context,
        apkUrl,
        object : ApkUpdateService.Listener {
          override fun onProgress(downloadedBytes: Long, totalBytes: Long, progress: Double) {
            emit("pvUpdateProgress", Arguments.createMap().apply {
              putDouble("downloadedBytes", downloadedBytes.toDouble())
              putDouble("totalBytes", totalBytes.toDouble())
              putDouble("progress", progress)
            })
          }

          override fun onCompleted(apkFile: File) {
            if (!settled.compareAndSet(false, true)) return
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
          }

          override fun onFailed(message: String, error: Throwable?) {
            if (!settled.compareAndSet(false, true)) return
            promise.reject("UPDATE_DOWNLOAD_FAILED", message, error)
          }
        }
      )
    } catch (e: Throwable) {
      if (settled.compareAndSet(false, true)) {
        promise.reject("UPDATE_DOWNLOAD_FAILED", e.message ?: "Failed to start background APK update.", e)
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

      val activity = context.currentActivity
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
        val permIntent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${context.packageName}")
        )
        if (activity != null) {
          activity.startActivity(permIntent)
        } else {
          permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          context.startActivity(permIntent)
        }
        promise.resolve("permission_required")
        return
      }

      val uri = FileProvider.getUriForFile(context, "${context.packageName}.pvfileprovider", file)
      val installIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        if (activity == null) {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
      }
      if (activity != null) {
        activity.startActivity(installIntent)
      } else {
        context.startActivity(installIntent)
      }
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

  private fun permPrefs() = context.getSharedPreferences("pattuvault_perms", Context.MODE_PRIVATE)

  private fun evalSinglePerm(perm: String, askedKey: String): Pair<String, Boolean> {
    val granted = ContextCompat.checkSelfPermission(context, perm) == PackageManager.PERMISSION_GRANTED
    if (granted) return "granted" to true
    val activity = context.getCurrentActivity()
    val asked = permPrefs().getBoolean(askedKey, false)
    val rationale = activity?.let { ActivityCompat.shouldShowRequestPermissionRationale(it, perm) } ?: true
    if (asked && !rationale) return "permanently_denied" to false
    return "denied" to true
  }

  private fun mediaRowCount(contentUri: Uri): Int {
    return try {
      context.contentResolver.query(
        contentUri,
        arrayOf(MediaStore.MediaColumns._ID),
        null,
        null,
        null
      )?.use { it.count } ?: -1
    } catch (_: Throwable) {
      -1
    }
  }

  private fun hasAccessibleMediaRows(contentUri: Uri): Boolean = mediaRowCount(contentUri) > 0

  private fun mediaStatusMap(): com.facebook.react.bridge.WritableMap {
    val activity = context.getCurrentActivity()
    val checkCtx: Context = activity ?: context
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val imgGranted = ContextCompat.checkSelfPermission(checkCtx, Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
      val vidGranted = ContextCompat.checkSelfPermission(checkCtx, Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED
      val partialGranted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
        ContextCompat.checkSelfPermission(checkCtx, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) == PackageManager.PERMISSION_GRANTED

      val photosPermAsked = permPrefs().getBoolean("asked_photos", false)
      val videosPermAsked = permPrefs().getBoolean("asked_videos", false)
      val rawImgCount = if (imgGranted || partialGranted) mediaRowCount(MediaStore.Images.Media.EXTERNAL_CONTENT_URI) else 0
      val rawVidCount = if (vidGranted || partialGranted) mediaRowCount(MediaStore.Video.Media.EXTERNAL_CONTENT_URI) else 0
      val photosHasPartialRows = if (imgGranted) true else (partialGranted && rawImgCount > 0)
      val videosHasPartialRows = if (vidGranted) true else (partialGranted && rawVidCount > 0)

      val imgRationale = activity?.let { ActivityCompat.shouldShowRequestPermissionRationale(it, Manifest.permission.READ_MEDIA_IMAGES) } ?: true
      val vidRationale = activity?.let { ActivityCompat.shouldShowRequestPermissionRationale(it, Manifest.permission.READ_MEDIA_VIDEO) } ?: true

      val photosState = when {
        imgGranted -> "granted"
        partialGranted -> "partial"
        photosPermAsked && !imgRationale -> "permanently_denied"
        else -> "denied"
      }
      val videosState = when {
        vidGranted -> "granted"
        partialGranted -> "partial"
        videosPermAsked && !vidRationale -> "permanently_denied"
        else -> "denied"
      }
      val unifiedState = when {
        imgGranted && vidGranted -> "granted"
        partialGranted -> "partial"
        photosPermAsked && videosPermAsked && !imgRationale && !vidRationale && !imgGranted && !vidGranted -> "permanently_denied"
        else -> "denied"
      }
      val unifiedCanAsk = unifiedState != "permanently_denied" || partialGranted || !imgGranted || !vidGranted
      val diag = "SDK ${Build.VERSION.SDK_INT} · IMG=${if (imgGranted) "OK" else "NO"} · VID=${if (vidGranted) "OK" else "NO"} · PARTIAL=${if (partialGranted) "OK" else "NO"} · Rows(P:$rawImgCount,V:$rawVidCount)"
      return Arguments.createMap().apply {
        putString("photos", photosState)
        putString("videos", videosState)
        putString("media", unifiedState)
        putBoolean("photosGranted", photosState == "granted" || photosState == "partial" || rawImgCount > 0)
        putBoolean("videosGranted", videosState == "granted" || videosState == "partial" || rawVidCount > 0)
        putBoolean("mediaGranted", unifiedState == "granted" || unifiedState == "partial")
        putBoolean("photosHasItems", photosHasPartialRows || rawImgCount > 0)
        putBoolean("videosHasItems", videosHasPartialRows || rawVidCount > 0)
        putBoolean("photosCanAskAgain", photosState != "permanently_denied" || partialGranted || !photosPermAsked)
        putBoolean("videosCanAskAgain", videosState != "permanently_denied" || partialGranted || !videosPermAsked)
        putBoolean("mediaCanAskAgain", unifiedCanAsk)
        putString("diagnostic", diag)
      }
    } else {
      val (legacyState, canAsk) = evalSinglePerm(Manifest.permission.READ_EXTERNAL_STORAGE, "asked_legacy_media")
      val granted = legacyState == "granted"
      val rawImgCount = if (granted) mediaRowCount(MediaStore.Images.Media.EXTERNAL_CONTENT_URI) else 0
      val rawVidCount = if (granted) mediaRowCount(MediaStore.Video.Media.EXTERNAL_CONTENT_URI) else 0
      val diag = "SDK ${Build.VERSION.SDK_INT} · STORAGE=$legacyState · Rows(P:$rawImgCount,V:$rawVidCount)"
      return Arguments.createMap().apply {
        putString("photos", legacyState)
        putString("videos", legacyState)
        putString("media", legacyState)
        putBoolean("photosGranted", granted)
        putBoolean("videosGranted", granted)
        putBoolean("mediaGranted", granted)
        putBoolean("photosHasItems", granted && rawImgCount > 0)
        putBoolean("videosHasItems", granted && rawVidCount > 0)
        putBoolean("photosCanAskAgain", canAsk)
        putBoolean("videosCanAskAgain", canAsk)
        putBoolean("mediaCanAskAgain", canAsk)
        putString("diagnostic", diag)
      }
    }
  }

  @ReactMethod
  fun getMediaPermissionStatus(promise: Promise) {
    ioPool.execute {
      try {
        promise.resolve(mediaStatusMap())
      } catch (e: Throwable) {
        promise.reject("PERM_STATUS_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun requestMediaPermission(kind: String, promise: Promise) {
    val activity = context.getCurrentActivity() as? PermissionAwareActivity
    if (activity == null) {
      promise.resolve(mediaStatusMap())
      return
    }
    permPromise?.let { stale ->
      permPromise = null
      try { stale.resolve(mediaStatusMap()) } catch (_: Throwable) { }
    }
    // Always request Photos and Videos together to match Android's combined "Photos and videos" permission group
    val perms = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      permPrefs().edit()
        .putBoolean("asked_photos", true)
        .putBoolean("asked_videos", true)
        .apply()
      arrayOf(
        Manifest.permission.READ_MEDIA_IMAGES,
        Manifest.permission.READ_MEDIA_VIDEO
      )
    } else {
      permPrefs().edit().putBoolean("asked_legacy_media", true).apply()
      arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }
    permPromise = promise
    activity.requestPermissions(perms, REQUEST_MEDIA_PERMS, this)
  }

  @ReactMethod
  fun getMicrophonePermissionStatus(promise: Promise) {
    val (state, canAsk) = evalSinglePerm(Manifest.permission.RECORD_AUDIO, "asked_mic")
    promise.resolve(Arguments.createMap().apply {
      putString("status", state)
      putBoolean("granted", state == "granted")
      putBoolean("canAskAgain", canAsk)
    })
  }

  @ReactMethod
  fun requestMicrophonePermission(promise: Promise) {
    val activity = context.getCurrentActivity() as? PermissionAwareActivity
    if (activity == null) {
      getMicrophonePermissionStatus(promise)
      return
    }
    permPromise?.let { stale ->
      permPromise = null
      try { stale.reject("PERM_SUPERSEDED", "Permission request was replaced.") } catch (_: Throwable) { }
    }
    permPrefs().edit().putBoolean("asked_mic", true).apply()
    permPromise = promise
    activity.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQUEST_MIC_PERM, this)
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray): Boolean {
    if (requestCode == REQUEST_MEDIA_PERMS) {
      val p = permPromise ?: return false
      permPromise = null
      ioPool.execute { p.resolve(mediaStatusMap()) }
      return true
    }
    if (requestCode == REQUEST_MIC_PERM) {
      val p = permPromise ?: return false
      permPromise = null
      val (state, canAsk) = evalSinglePerm(Manifest.permission.RECORD_AUDIO, "asked_mic")
      p.resolve(Arguments.createMap().apply {
        putString("status", state)
        putBoolean("granted", state == "granted")
        putBoolean("canAskAgain", canAsk)
      })
      return true
    }
    return false
  }

  @ReactMethod
  fun queryPhoneBuckets(kind: String, promise: Promise) {
    ioPool.execute {
      try {
        val status = mediaStatusMap()
        val allowed = if (kind == "video") status.getBoolean("videosGranted") else status.getBoolean("photosGranted")
        if (!allowed) {
          promise.resolve(Arguments.createArray())
          return@execute
        }
        val uri = if (kind == "video") MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        val projection = arrayOf(MediaStore.MediaColumns.BUCKET_ID, MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)
        val counts = LinkedHashMap<String, Pair<String, Int>>()
        val cursor = try {
          context.contentResolver.query(uri, projection, null, null, "${MediaStore.MediaColumns.DATE_MODIFIED} DESC")
        } catch (_: Throwable) {
          context.contentResolver.query(uri, projection, null, null, null)
        }
        cursor?.use { c ->
          var scanned = 0
          val idCol = c.getColumnIndex(MediaStore.MediaColumns.BUCKET_ID)
          val nameCol = c.getColumnIndex(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)
          while (c.moveToNext() && scanned < 20000) {
            scanned++
            val bid = (if (idCol >= 0) c.getString(idCol) else null)?.takeIf { it.isNotBlank() } ?: "device_other"
            val bname = (if (nameCol >= 0) c.getString(nameCol) else null)?.takeIf { it.isNotBlank() } ?: "Device"
            val prev = counts[bid]
            counts[bid] = bname to ((prev?.second ?: 0) + 1)
          }
        }
        val arr = Arguments.createArray()
        counts.entries.sortedByDescending { it.value.second }.forEach { (bid, pair) ->
          arr.pushMap(Arguments.createMap().apply {
            putString("id", bid)
            putString("name", pair.first)
            putInt("count", pair.second)
          })
        }
        promise.resolve(arr)
      } catch (e: Throwable) {
        promise.reject("MEDIA_BUCKETS_FAILED", e.message, e)
      }
    }
  }

  private fun queryMediaCursor(
    contentUri: Uri,
    cols: Array<String>,
    selection: String?,
    selectionArgs: Array<String>?
  ): android.database.Cursor? {
    // Avoid QUERY_ARG_LIMIT/QUERY_ARG_OFFSET Bundle arguments that fail on some Android 11-14 OEM MediaProviders;
    // sort safely and paginate via cursor.moveToPosition(offset) so totalCount is exact across all Android versions.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      try {
        val queryArgs = Bundle().apply {
          putStringArray(
            ContentResolver.QUERY_ARG_SORT_COLUMNS,
            arrayOf(MediaStore.MediaColumns.DATE_MODIFIED, MediaStore.MediaColumns.DATE_ADDED, MediaStore.MediaColumns._ID)
          )
          putInt(ContentResolver.QUERY_ARG_SORT_DIRECTION, ContentResolver.QUERY_SORT_DIRECTION_DESCENDING)
          if (selection != null) {
            putString(ContentResolver.QUERY_ARG_SQL_SELECTION, selection)
            putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, selectionArgs)
          }
        }
        return context.contentResolver.query(contentUri, cols, queryArgs, null)
      } catch (_: Throwable) {
        // Fallback to SQL sortOrder string below
      }
    }
    return try {
      context.contentResolver.query(
        contentUri,
        cols,
        selection,
        selectionArgs,
        "${MediaStore.MediaColumns.DATE_MODIFIED} DESC, ${MediaStore.MediaColumns.DATE_ADDED} DESC"
      )
    } catch (_: Throwable) {
      context.contentResolver.query(contentUri, cols, selection, selectionArgs, null)
    }
  }

  @ReactMethod
  fun queryPhoneMedia(kind: String, bucketId: String?, offset: Int, limit: Int, promise: Promise) {
    ioPool.execute {
      try {
        val status = mediaStatusMap()
        val permState = if (kind == "video") status.getString("videos") ?: "denied" else status.getString("photos") ?: "denied"
        val isVideo = kind == "video"
        val primaryUri = if (isVideo) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        val cols = mutableListOf(
          MediaStore.MediaColumns._ID,
          MediaStore.MediaColumns.DISPLAY_NAME,
          MediaStore.MediaColumns.MIME_TYPE,
          MediaStore.MediaColumns.SIZE,
          MediaStore.MediaColumns.DATE_ADDED,
          MediaStore.MediaColumns.DATE_MODIFIED,
          MediaStore.MediaColumns.BUCKET_ID,
          MediaStore.MediaColumns.BUCKET_DISPLAY_NAME
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          cols.add(MediaStore.MediaColumns.IS_PENDING)
        }
        if (isVideo) cols.add(MediaStore.Video.VideoColumns.DURATION)

        val isOtherBucket = bucketId == "device_other"
        var selection = when {
          isOtherBucket -> "${MediaStore.MediaColumns.BUCKET_ID} IS NULL OR ${MediaStore.MediaColumns.BUCKET_ID} = ''"
          !bucketId.isNullOrBlank() -> "${MediaStore.MediaColumns.BUCKET_ID} = ?"
          else -> null
        }
        val selectionArgs = when {
          isOtherBucket -> null
          !bucketId.isNullOrBlank() -> arrayOf(bucketId)
          else -> null
        }

        val safeLimit = limit.coerceIn(10, 120)
        val safeOffset = offset.coerceAtLeast(0)
        val items = Arguments.createArray()
        var totalCount = 0
        var fetched = 0
        var hasMore = false

        var activeContentUri = primaryUri
        var cursor = queryMediaCursor(activeContentUri, cols.toTypedArray(), selection, selectionArgs)
        // Fallback: if MediaStore.Images.Media returned 0 at root, check MediaStore.Files images
        if (!isVideo && (permState == "granted" || permState == "partial") && selection == null && (cursor == null || cursor.count == 0)) {
          cursor?.close()
          activeContentUri = MediaStore.Files.getContentUri("external")
          val imgSelection = "${MediaStore.Files.FileColumns.MEDIA_TYPE} = ${MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE}"
          cursor = queryMediaCursor(activeContentUri, cols.toTypedArray(), imgSelection, null)
        }
        val itemBaseUri = activeContentUri
        cursor?.use { c ->
          totalCount = c.count
          val idIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
          val nameIdx = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
          val mimeIdx = c.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE)
          val sizeIdx = c.getColumnIndex(MediaStore.MediaColumns.SIZE)
          val dateAddedIdx = c.getColumnIndex(MediaStore.MediaColumns.DATE_ADDED)
          val dateModIdx = c.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED)
          val bIdIdx = c.getColumnIndex(MediaStore.MediaColumns.BUCKET_ID)
          val bNameIdx = c.getColumnIndex(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)
          val pendingIdx = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) c.getColumnIndex(MediaStore.MediaColumns.IS_PENDING) else -1
          val durIdx = if (isVideo) c.getColumnIndex(MediaStore.Video.VideoColumns.DURATION) else -1

          if (c.moveToPosition(safeOffset)) {
            do {
              if (fetched >= safeLimit) {
                hasMore = true
                break
              }
              if (pendingIdx >= 0 && !c.isNull(pendingIdx) && c.getInt(pendingIdx) != 0) {
                continue
              }
              val id = c.getLong(idIdx)
              val itemUri = ContentUris.withAppendedId(itemBaseUri, id).toString()
              val displayName = (if (nameIdx >= 0) c.getString(nameIdx) else null)?.takeIf { it.isNotBlank() }
                ?: (if (isVideo) "video_$id.mp4" else "photo_$id.jpg")
              val mime = (if (mimeIdx >= 0) c.getString(mimeIdx) else null)?.takeIf { it.isNotBlank() }
                ?: (if (isVideo) "video/mp4" else "image/jpeg")
              val size = if (sizeIdx >= 0 && !c.isNull(sizeIdx)) c.getLong(sizeIdx).toDouble() else 0.0
              val addedSec = if (dateAddedIdx >= 0 && !c.isNull(dateAddedIdx)) c.getLong(dateAddedIdx) else 0L
              val modSec = if (dateModIdx >= 0 && !c.isNull(dateModIdx)) c.getLong(dateModIdx) else 0L
              val tsSec = if (modSec > 0L) modSec else addedSec
              val durMs = if (durIdx >= 0 && !c.isNull(durIdx)) c.getLong(durIdx).toDouble() else 0.0

              items.pushMap(Arguments.createMap().apply {
                putString("id", id.toString())
                putString("uri", itemUri)
                putString("name", displayName)
                putString("mimeType", mime)
                putDouble("size", size)
                putDouble("dateAdded", (tsSec * 1000L).toDouble())
                putDouble("durationMs", durMs)
                putString("bucketId", (if (bIdIdx >= 0) c.getString(bIdIdx) else null) ?: "device_other")
                putString("bucketName", (if (bNameIdx >= 0) c.getString(bNameIdx) else null) ?: "Device")
              })
              fetched++
            } while (c.moveToNext())
          }
        } ?: throw IllegalStateException("Android MediaStore returned a null cursor.")

        promise.resolve(Arguments.createMap().apply {
          putString("permissionState", permState)
          putArray("items", items)
          putBoolean("hasMore", hasMore)
          putInt("totalCount", totalCount)
        })
      } catch (e: Throwable) {
        promise.reject("MEDIA_QUERY_FAILED", e.message ?: "Could not load phone media.", e)
      }
    }
  }

  private fun rotateBitmapIfNeeded(bmp: Bitmap, uri: Uri): Bitmap {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return bmp
    return try {
      val orientation = context.contentResolver.openInputStream(uri)?.use { stream ->
        ExifInterface(stream).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
      } ?: ExifInterface.ORIENTATION_NORMAL
      val deg = when (orientation) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90f
        ExifInterface.ORIENTATION_ROTATE_180 -> 180f
        ExifInterface.ORIENTATION_ROTATE_270 -> 270f
        else -> 0f
      }
      if (deg == 0f) return bmp
      val matrix = Matrix().apply { postRotate(deg) }
      val rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, matrix, true)
      if (rotated != bmp) bmp.recycle()
      rotated
    } catch (_: Throwable) {
      bmp
    }
  }

  private fun decodeImageThumbnailFallback(uri: Uri, mediaId: String): Bitmap? {
    // Tier A (Android 9+): ImageDecoder handles HEIC/WebP/PNG/JPEG and EXIF rotation in hardware
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      try {
        val src = ImageDecoder.createSource(context.contentResolver, uri)
        return ImageDecoder.decodeBitmap(src) { decoder, info, _ ->
          decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
          val maxDim = maxOf(info.size.width, info.size.height)
          if (maxDim > 320) {
            val scale = 320f / maxDim.toFloat()
            decoder.setTargetSize(
              (info.size.width * scale).toInt().coerceAtLeast(1),
              (info.size.height * scale).toInt().coerceAtLeast(1)
            )
          }
        }
      } catch (_: Throwable) { }
    }

    // Tier B: Universal ContentResolver stream downsampling + EXIF rotation
    try {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
      if (bounds.outWidth > 0 && bounds.outHeight > 0) {
        var sample = 1
        val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
        while (maxDim / (sample * 2) >= 256) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        val decoded = context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
        if (decoded != null) return rotateBitmapIfNeeded(decoded, uri)
      }
    } catch (_: Throwable) { }

    // Tier C: Legacy MediaStore thumbnail table
    val idLong = mediaId.toLongOrNull() ?: return null
    return try {
      @Suppress("DEPRECATION")
      MediaStore.Images.Thumbnails.getThumbnail(
        context.contentResolver,
        idLong,
        MediaStore.Images.Thumbnails.MINI_KIND,
        null
      )
    } catch (_: Throwable) {
      null
    }
  }

  @ReactMethod
  fun getPhoneThumbnail(mediaId: String, kind: String, contentUri: String, promise: Promise) {
    thumbPool.execute {
      try {
        val dir = File(context.cacheDir, "pv-media-thumbs").apply { mkdirs() }
        val outFile = File(dir, "${kind}_${safeName(mediaId)}.jpg")
        if (outFile.exists() && outFile.length() > 100L) {
          promise.resolve(outFile.absolutePath)
          return@execute
        }

        val uri = Uri.parse(contentUri)
        var bmp: Bitmap? = null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          try {
            bmp = context.contentResolver.loadThumbnail(uri, Size(256, 256), null)
          } catch (_: Throwable) { }
        }
        if (bmp == null) {
          if (kind == "video") {
            val retriever = MediaMetadataRetriever()
            try {
              retriever.setDataSource(context, uri)
              bmp = retriever.getFrameAtTime(500_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                ?: retriever.frameAtTime
            } catch (_: Throwable) {
            } finally {
              try { retriever.release() } catch (_: Throwable) { }
            }
          } else {
            bmp = decodeImageThumbnailFallback(uri, mediaId)
          }
        }

        if (bmp == null) {
          promise.resolve(null)
          return@execute
        }

        val ratio = minOf(256f / bmp.width.coerceAtLeast(1), 256f / bmp.height.coerceAtLeast(1), 1f)
        val w = (bmp.width * ratio).toInt().coerceAtLeast(1)
        val h = (bmp.height * ratio).toInt().coerceAtLeast(1)
        val scaled = if (w != bmp.width || h != bmp.height) {
          Bitmap.createScaledBitmap(bmp, w, h, true).also { if (it != bmp) bmp.recycle() }
        } else {
          bmp
        }
        val tmpFile = File(dir, "${kind}_${safeName(mediaId)}.tmp")
        FileOutputStream(tmpFile).use { out ->
          scaled.compress(Bitmap.CompressFormat.JPEG, 76, out)
          out.flush()
        }
        scaled.recycle()
        if (tmpFile.renameTo(outFile) || outFile.exists()) {
          promise.resolve(outFile.absolutePath)
        } else {
          promise.resolve(tmpFile.absolutePath)
        }
      } catch (_: Throwable) {
        promise.resolve(null)
      }
    }
  }

  private fun isDocumentCandidate(name: String, mime: String): Boolean {
    if (name.startsWith(".") || name.startsWith("~")) return false
    val m = mime.lowercase()
    if (m.startsWith("image/") || m.startsWith("video/")) return false
    val ext = name.substringAfterLast('.', "").lowercase()
    if (ext in setOf("jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "bmp", "svg", "mp4", "mkv", "mov", "avi", "webm", "3gp", "m4v")) {
      return false
    }
    return true
  }

  @ReactMethod
  fun getPersistedDocumentFolders(promise: Promise) {
    ioPool.execute {
      try {
        val resolver = context.contentResolver
        val arr = Arguments.createArray()
        for (perm in resolver.persistedUriPermissions) {
          if (!perm.isReadPermission) continue
          val treeUri = perm.uri
          try {
            val rootDocId = DocumentsContract.getTreeDocumentId(treeUri)
            val rootUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootDocId)
            var name = "Connected Folder"
            resolver.query(rootUri, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c ->
              if (c.moveToFirst()) {
                name = c.getString(0)?.takeIf { it.isNotBlank() } ?: name
              }
            }
            arr.pushMap(Arguments.createMap().apply {
              putString("uri", treeUri.toString())
              putString("name", name)
            })
          } catch (_: Throwable) { }
        }
        promise.resolve(arr)
      } catch (e: Throwable) {
        promise.reject("PERSISTED_FOLDERS_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun queryDeviceDocuments(treeUriFilter: String?, docIdFilter: String?, promise: Promise) {
    ioPool.execute {
      try {
        val resolver = context.contentResolver
        val foldersArr = Arguments.createArray()
        val docsArr = Arguments.createArray()
        val seenKeys = HashSet<String>()

        // 1. Scan persisted SAF folders if granted (supports nested folder browsing inside Documents)
        val persistedUris = resolver.persistedUriPermissions.filter { it.isReadPermission }.map { it.uri }
        val targetTreeUri = treeUriFilter?.takeIf { it.isNotBlank() }?.let { Uri.parse(it) }
        val treesToScan = if (targetTreeUri != null) listOf(targetTreeUri) else persistedUris

        val docProj = arrayOf(
          DocumentsContract.Document.COLUMN_DOCUMENT_ID,
          DocumentsContract.Document.COLUMN_DISPLAY_NAME,
          DocumentsContract.Document.COLUMN_MIME_TYPE,
          DocumentsContract.Document.COLUMN_SIZE,
          DocumentsContract.Document.COLUMN_LAST_MODIFIED
        )

        for (treeUri in treesToScan) {
          try {
            val parentDocId = docIdFilter?.takeIf { it.isNotBlank() } ?: DocumentsContract.getTreeDocumentId(treeUri)
            val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
            resolver.query(childrenUri, docProj, null, null, null)?.use { c ->
              while (c.moveToNext()) {
                val cid = c.getString(0) ?: continue
                val name = c.getString(1)?.takeIf { it.isNotBlank() } ?: "Document"
                val mime = c.getString(2) ?: "application/octet-stream"
                val size = if (c.isNull(3)) 0.0 else c.getLong(3).toDouble()
                val mod = if (c.isNull(4)) System.currentTimeMillis().toDouble() else c.getLong(4).toDouble()
                if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                  foldersArr.pushMap(Arguments.createMap().apply {
                    putString("treeUri", treeUri.toString())
                    putString("docId", cid)
                    putString("name", name)
                  })
                } else {
                  val ext = name.substringAfterLast('.', "").lowercase()
                  val resolvedMime = if (mime == "application/octet-stream" && ext.isNotEmpty()) {
                    MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: mime
                  } else mime
                  if (isDocumentCandidate(name, resolvedMime)) {
                    val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, cid).toString()
                    val dedupKey = "${name.lowercase()}|${size.toLong()}"
                    if (seenKeys.add(dedupKey)) {
                      docsArr.pushMap(Arguments.createMap().apply {
                        putString("id", "saf_${cid.hashCode()}")
                        putString("uri", docUri)
                        putString("name", name)
                        putString("mimeType", resolvedMime)
                        putDouble("size", size)
                        putDouble("dateModified", mod)
                        putString("source", "saf")
                      })
                    }
                  }
                }
              }
            }
          } catch (_: Throwable) { }
        }

        // 2. When at root of Documents (no SAF folder filter active), also fetch MediaStore-accessible documents
        var mediaStoreError: String? = null
        if (targetTreeUri == null && docIdFilter.isNullOrBlank()) {
          val urisToCheck = mutableListOf(MediaStore.Files.getContentUri("external"))
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            urisToCheck.add(0, MediaStore.Downloads.EXTERNAL_CONTENT_URI)
          }
          val msCols = arrayOf(
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DATE_MODIFIED
          )
          for (msUri in urisToCheck) {
            try {
              val cursor = queryMediaCursor(msUri, msCols, null, null)
              cursor?.use { c ->
                val idIdx = c.getColumnIndex(MediaStore.MediaColumns._ID)
                val nameIdx = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
                val mimeIdx = c.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE)
                val sizeIdx = c.getColumnIndex(MediaStore.MediaColumns.SIZE)
                val modIdx = c.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED)
                var count = 0
                while (c.moveToNext() && count < 2000) {
                  count++
                  if (idIdx < 0) continue
                  val id = c.getLong(idIdx)
                  val name = (if (nameIdx >= 0) c.getString(nameIdx) else null)?.takeIf { it.isNotBlank() } ?: continue
                  var mime = (if (mimeIdx >= 0) c.getString(mimeIdx) else null)?.takeIf { it.isNotBlank() } ?: ""
                  if (mime.isBlank()) {
                    val ext = name.substringAfterLast('.', "").lowercase()
                    mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
                  }
                  if (!isDocumentCandidate(name, mime)) continue
                  val size = if (sizeIdx >= 0 && !c.isNull(sizeIdx)) c.getLong(sizeIdx).toDouble() else 0.0
                  val modMs = if (modIdx >= 0 && !c.isNull(modIdx)) c.getLong(modIdx) * 1000.0 else System.currentTimeMillis().toDouble()
                  val itemUri = ContentUris.withAppendedId(msUri, id).toString()
                  val dedupKey = "${name.lowercase()}|${size.toLong()}"
                  if (seenKeys.add(dedupKey)) {
                    docsArr.pushMap(Arguments.createMap().apply {
                      putString("id", "ms_$id")
                      putString("uri", itemUri)
                      putString("name", name)
                      putString("mimeType", mime)
                      putDouble("size", size)
                      putDouble("dateModified", modMs)
                      putString("source", "mediastore")
                    })
                  }
                }
              }
            } catch (e: Throwable) {
              if (mediaStoreError == null) mediaStoreError = e.message
            }
          }
        }

        promise.resolve(Arguments.createMap().apply {
          putArray("folders", foldersArr)
          putArray("items", docsArr)
          putInt("persistedFoldersCount", persistedUris.size)
          putBoolean("scopedAccessLimited", Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && persistedUris.isEmpty())
          if (mediaStoreError != null && docsArr.size() == 0) {
            putString("warning", mediaStoreError)
          }
        })
      } catch (e: Throwable) {
        promise.reject("DOC_QUERY_FAILED", e.message ?: "Could not load documents.", e)
      }
    }
  }

  @ReactMethod
  fun openDocumentUri(uriString: String, mimeType: String, name: String, promise: Promise) {
    try {
      val resolvedUri = if (uriString.startsWith("content://")) {
        Uri.parse(uriString)
      } else {
        val f = File(uriString.removePrefix("file://"))
        if (!f.exists()) {
          promise.reject("FILE_MISSING", "Document is not cached locally yet. Download it first.")
          return
        }
        FileProvider.getUriForFile(context, "${context.packageName}.pvfileprovider", f)
      }
      val resolvedMime = mimeType.takeIf { it.isNotBlank() && it != "application/octet-stream" }
        ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
        ?: "*/*"
      val viewIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(resolvedUri, resolvedMime)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(viewIntent)
      promise.resolve(true)
    } catch (_: ActivityNotFoundException) {
      promise.reject("NO_VIEWER", "No viewer app is installed for this document type.")
    } catch (e: Throwable) {
      promise.reject("OPEN_DOC_FAILED", e.message ?: "Could not open document.", e)
    }
  }

  @ReactMethod
  fun syncLadduConfig(configJson: String) {
    com.pattu.pattuvault.laddu.LadduNativeStore.saveConfig(context, configJson)
  }

  @ReactMethod
  fun drainPendingNativeActions(promise: Promise) {
    try {
      promise.resolve(com.pattu.pattuvault.laddu.LadduNativeStore.drainPendingActions(context))
    } catch (e: Throwable) {
      promise.resolve("[]")
    }
  }

  @ReactMethod
  fun speakText(text: String, languageTag: String, promise: Promise) {
    try {
      val clean = text.trim()
      if (clean.isEmpty()) {
        promise.resolve(false)
        return
      }
      val runSpeak = {
        val engine = tts
        if (engine != null && ttsReady) {
          val hasTamil = Regex("[\u0B80-\u0BFF]").containsMatchIn(clean)
          val locale = when {
            hasTamil || languageTag == "ta-IN" -> java.util.Locale("ta", "IN")
            languageTag.isNotBlank() -> java.util.Locale.forLanguageTag(languageTag)
            else -> java.util.Locale("en", "IN")
          }
          engine.language = locale
          engine.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "pv_laddu_${System.currentTimeMillis()}")
          promise.resolve(true)
        } else {
          promise.resolve(false)
        }
      }
      if (tts != null && ttsReady) {
        runSpeak()
      } else {
        tts = TextToSpeech(context) { status ->
          ttsReady = status == TextToSpeech.SUCCESS
          runSpeak()
        }
      }
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun stopSpeaking(promise: Promise) {
    try {
      tts?.stop()
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  override fun invalidate() {
    try {
      tts?.stop()
      tts?.shutdown()
      tts = null
      ttsReady = false
    } catch (_: Throwable) { }
    super.invalidate()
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
    const val REQUEST_MEDIA_PERMS = 48273
    const val REQUEST_MIC_PERM = 48274
  }
}
