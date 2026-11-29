package com.pattu.pattuvault

import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Base64
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Official TDLib JSON-Java bridge. Runtime requires libtdjsonjava.so for the device ABI. */
class TelegramNativeModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "PattuVaultTelegram"

  private data class Pending(val promise: Promise?, val callback: ((Result<JSONObject>) -> Unit)?)

  private var clientId: Int? = null
  @Volatile private var authState = "not_configured"
  @Volatile private var authorized = false
  @Volatile private var detail = "Configure Telegram API credentials to begin."
  @Volatile private var nativeRuntimeReady = false
  @Volatile private var codeType: String? = null
  @Volatile private var nextCodeType: String? = null
  @Volatile private var storageChatId = prefs().getLong("storage_chat_id", 0L)
  private val pending = ConcurrentHashMap<String, Pending>()
  private val lastFileEmitAt = ConcurrentHashMap<Int, Long>()
  private val lock = Any()

  private fun prefs() = context.getSharedPreferences("pattuvault_tdlib", Context.MODE_PRIVATE)
  private fun tdlibClass(): Class<*> = Class.forName("org.drinkless.tdlib.JsonClient")
  private fun createClientId(): Int = tdlibClass().getMethod("createClientId").invoke(null) as Int
  private fun sendJson(id: Int, json: String) {
    tdlibClass().getMethod("send", Int::class.javaPrimitiveType, String::class.java).invoke(null, id, json)
  }
  private fun receiveJson(timeout: Double): String? =
    tdlibClass().getMethod("receive", Double::class.javaPrimitiveType).invoke(null, timeout) as String?

  private fun disableTdlibLogs() {
    val request = JSONObject().put("@type", "setLogVerbosityLevel").put("new_verbosity_level", 0)
    tdlibClass().getMethod("execute", String::class.java).invoke(null, request.toString())
  }

  private fun emit(event: String, params: WritableMap) {
    try {
      if (context.hasActiveReactInstance()) {
        context
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit(event, params)
      }
    } catch (_: Throwable) { }
  }

  @ReactMethod fun addListener(eventName: String) { }
  @ReactMethod fun removeListeners(count: Int) { }

  private fun key(): SecretKey {
    val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val alias = "PattuVaultTelegramKey"
    if (ks.containsAlias(alias)) return (ks.getEntry(alias, null) as KeyStore.SecretKeyEntry).secretKey
    val gen = KeyGenerator.getInstance("AES", "AndroidKeyStore")
    gen.init(
      android.security.keystore.KeyGenParameterSpec.Builder(
        alias,
        android.security.keystore.KeyProperties.PURPOSE_ENCRYPT or android.security.keystore.KeyProperties.PURPOSE_DECRYPT
      )
        .setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE)
        .build()
    )
    return gen.generateKey()
  }

  private fun seal(value: String): String {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key())
    return Base64.encodeToString(cipher.iv + cipher.doFinal(value.toByteArray()), Base64.NO_WRAP)
  }

  private fun unseal(value: String?): String? {
    return try {
      if (value.isNullOrBlank()) null else {
        val all = Base64.decode(value, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, all.copyOfRange(0, 12)))
        String(cipher.doFinal(all.copyOfRange(12, all.size)), Charsets.UTF_8)
      }
    } catch (_: Throwable) { null }
  }

  private fun fileToMap(file: JSONObject?): WritableMap = Arguments.createMap().apply {
    val local = file?.optJSONObject("local")
    val remote = file?.optJSONObject("remote")
    putInt("fileId", file?.optInt("id", 0) ?: 0)
    putDouble("size", file?.optDouble("size", 0.0) ?: 0.0)
    putDouble("expectedSize", file?.optDouble("expected_size", 0.0) ?: 0.0)
    putString("localPath", local?.optString("path") ?: "")
    putBoolean("isDownloadingActive", local?.optBoolean("is_downloading_active") ?: false)
    putBoolean("isDownloadingCompleted", local?.optBoolean("is_downloading_completed") ?: false)
    putDouble("downloadedPrefixSize", local?.optDouble("downloaded_prefix_size", 0.0) ?: 0.0)
    putDouble("downloadedSize", local?.optDouble("downloaded_size", 0.0) ?: 0.0)
    putString("remoteId", remote?.optString("id") ?: "")
    putString("uniqueId", remote?.optString("unique_id") ?: "")
    putBoolean("isUploadingActive", remote?.optBoolean("is_uploading_active") ?: false)
    putBoolean("isUploadingCompleted", remote?.optBoolean("is_uploading_completed") ?: false)
    putDouble("uploadedSize", remote?.optDouble("uploaded_size", 0.0) ?: 0.0)
  }

  private fun extractMediaFile(content: JSONObject?): JSONObject? {
    if (content == null) return null
    content.optJSONObject("document")?.optJSONObject("document")?.let { return it }
    content.optJSONObject("video")?.optJSONObject("video")?.let { return it }
    content.optJSONObject("audio")?.optJSONObject("audio")?.let { return it }
    content.optJSONObject("animation")?.optJSONObject("animation")?.let { return it }
    val sizes = content.optJSONObject("photo")?.optJSONArray("sizes")
    if (sizes != null && sizes.length() > 0) {
      return sizes.optJSONObject(sizes.length() - 1)?.optJSONObject("photo")
    }
    return null
  }

  private fun extractThumbFile(content: JSONObject?): JSONObject? {
    if (content == null) return null
    content.optJSONObject("document")?.optJSONObject("thumbnail")?.optJSONObject("file")?.let { return it }
    content.optJSONObject("video")?.optJSONObject("thumbnail")?.optJSONObject("file")?.let { return it }
    content.optJSONObject("audio")?.optJSONObject("album_cover_thumbnail")?.optJSONObject("file")?.let { return it }
    content.optJSONObject("animation")?.optJSONObject("thumbnail")?.optJSONObject("file")?.let { return it }
    val sizes = content.optJSONObject("photo")?.optJSONArray("sizes")
    if (sizes != null && sizes.length() > 0) {
      return sizes.optJSONObject(0)?.optJSONObject("photo")
    }
    return null
  }

  private fun extractMediaMeta(content: JSONObject?): Pair<String, String> {
    if (content == null) return "" to ""
    content.optJSONObject("document")?.let {
      return (it.optString("file_name") ?: "") to (it.optString("mime_type") ?: "")
    }
    content.optJSONObject("video")?.let {
      return (it.optString("file_name") ?: "") to (it.optString("mime_type") ?: "video/mp4")
    }
    content.optJSONObject("audio")?.let {
      return (it.optString("file_name") ?: "") to (it.optString("mime_type") ?: "audio/mpeg")
    }
    if (content.has("photo")) return "" to "image/jpeg"
    return "" to ""
  }

  private fun handleUpdate(obj: JSONObject) {
    when (obj.optString("@type")) {
      "updateAuthorizationState" -> {
        val authorization = obj.optJSONObject("authorization_state")
        val state = authorization?.optString("@type") ?: "unknown"
        authState = state.removePrefix("authorizationState").replaceFirstChar { it.lowercase() }
        authorized = state == "authorizationStateReady"
        val info = authorization?.optJSONObject("code_info")
        codeType = info?.optJSONObject("type")?.optString("@type")
        nextCodeType = info?.optJSONObject("next_type")?.optString("@type")
        detail = if (authorized) "Telegram account authorized." else "Telegram authorization: $authState"
        emit("pvTelegramAuth", Arguments.createMap().apply {
          putString("state", authState)
          putBoolean("authorized", authorized)
          putString("detail", detail)
          codeType?.let { putString("codeType", it) }
          nextCodeType?.let { putString("nextCodeType", it) }
        })
      }

      "updateFile" -> {
        val file = obj.optJSONObject("file") ?: return
        val fid = file.optInt("id", 0)
        val local = file.optJSONObject("local")
        val remote = file.optJSONObject("remote")
        val terminal = (local?.optBoolean("is_downloading_completed") == true) ||
          (remote?.optBoolean("is_uploading_completed") == true) ||
          (local?.optBoolean("is_downloading_active") == false && remote?.optBoolean("is_uploading_active") == false)
        val now = System.currentTimeMillis()
        val prev = lastFileEmitAt[fid] ?: 0L
        if (!terminal && now - prev < 350L) return
        if (terminal) lastFileEmitAt.remove(fid) else lastFileEmitAt[fid] = now
        emit("pvTelegramFile", fileToMap(file))
      }

      "updateMessageSendSucceeded" -> {
        val msg = obj.optJSONObject("message") ?: return
        val content = msg.optJSONObject("content")
        val file = extractMediaFile(content)
        val thumb = extractThumbFile(content)
        val (_, mime) = extractMediaMeta(content)
        emit("pvTelegramSendSucceeded", Arguments.createMap().apply {
          putString("oldMessageId", obj.optString("old_message_id"))
          putString("messageId", msg.optString("id"))
          putString("chatId", msg.optString("chat_id"))
          putDouble("date", msg.optDouble("date", 0.0))
          putInt("fileId", file?.optInt("id", 0) ?: 0)
          putString("remoteId", file?.optJSONObject("remote")?.optString("id") ?: "")
          putString("uniqueId", file?.optJSONObject("remote")?.optString("unique_id") ?: "")
          putString("mimeType", mime)
          putDouble("size", file?.optDouble("size", 0.0) ?: 0.0)
          putInt("thumbFileId", thumb?.optInt("id", 0) ?: 0)
          putString("thumbPath", thumb?.optJSONObject("local")?.optString("path") ?: "")
        })
      }

      "updateMessageSendFailed" -> {
        val msg = obj.optJSONObject("message")
        val err = obj.optJSONObject("error")
        emit("pvTelegramSendFailed", Arguments.createMap().apply {
          putString("oldMessageId", obj.optString("old_message_id"))
          putString("chatId", msg?.optString("chat_id") ?: "")
          putInt("errorCode", err?.optInt("code", 0) ?: 0)
          putString("errorMessage", err?.optString("message") ?: "Telegram upload failed.")
        })
      }
    }
  }

  private fun ensureClient(): Int = synchronized(lock) {
    clientId?.let { return it }
    disableTdlibLogs()
    val id = createClientId()
    clientId = id
    nativeRuntimeReady = true
    Thread({
      while (true) {
        try {
          val raw = receiveJson(10.0) ?: continue
          val obj = JSONObject(raw)
          if (obj.has("@extra")) {
            val item = pending.remove(obj.optString("@extra")) ?: continue
            if (obj.optString("@type") == "error") {
              val code = obj.optInt("code")
              val msg = obj.optString("message")
              item.promise?.reject("TDLIB_$code", msg)
              item.callback?.invoke(Result.failure(IllegalStateException("TDLIB_$code: $msg")))
            } else {
              try {
                if (item.callback != null) {
                  item.callback.invoke(Result.success(obj))
                } else {
                  item.promise?.resolve(obj.toString())
                }
              } catch (e: Throwable) {
                item.promise?.reject("TDLIB_RESPONSE", e.message, e)
              }
            }
          } else {
            handleUpdate(obj)
          }
        } catch (_: Throwable) {
          detail = "Telegram connection interrupted."
        }
      }
    }, "PattuVault-TDLib-Receiver").apply { isDaemon = true; start() }

    // Restore encrypted TDLib parameters on process restart so an existing login can resume.
    val savedId = unseal(prefs().getString("api_id", null))?.toIntOrNull()
    val savedHash = unseal(prefs().getString("api_hash", null))
    val savedKey = unseal(prefs().getString("db_key", null))
    if (savedId != null && !savedHash.isNullOrBlank() && !savedKey.isNullOrBlank()) {
      val db = File(context.filesDir, "pattuvault/tdlib").apply { mkdirs() }
      val files = File(context.filesDir, "pattuvault/telegram-files").apply { mkdirs() }
      val restore = JSONObject()
        .put("@type", "setTdlibParameters")
        .put("use_test_dc", false)
        .put("database_directory", db.absolutePath)
        .put("files_directory", files.absolutePath)
        .put("database_encryption_key", Base64.encodeToString(savedKey.toByteArray(), Base64.NO_WRAP))
        .put("use_file_database", true)
        .put("use_chat_info_database", true)
        .put("use_message_database", true)
        .put("use_secret_chats", false)
        .put("api_id", savedId)
        .put("api_hash", savedHash)
        .put("system_language_code", "en")
        .put("device_model", Build.MODEL ?: "Android")
        .put("system_version", Build.VERSION.RELEASE ?: "Android")
        .put("application_version", "1.0.0")
      sendJson(id, restore.toString())
    }
    id
  }

  private fun sendInternal(req: JSONObject, onResult: (Result<JSONObject>) -> Unit) {
    try {
      val id = ensureClient()
      val extra = UUID.randomUUID().toString()
      req.put("@extra", extra)
      pending[extra] = Pending(null, onResult)
      sendJson(id, req.toString())
    } catch (_: Throwable) {
      nativeRuntimeReady = false
      onResult(Result.failure(IllegalStateException("The official Telegram TDLib Android runtime is unavailable.")))
    }
  }

  private fun send(req: JSONObject, p: Promise, transform: ((JSONObject) -> Unit)? = null) {
    try {
      val id = ensureClient()
      val extra = UUID.randomUUID().toString()
      req.put("@extra", extra)
      pending[extra] = Pending(p, if (transform != null) { res ->
        res.onSuccess { obj ->
          try { transform(obj) } catch (e: Throwable) { p.reject("TDLIB_RESPONSE", e.message, e) }
        }.onFailure { err ->
          p.reject("TDLIB_ERROR", err.message, err)
        }
      } else null)
      sendJson(id, req.toString())
    } catch (_: Throwable) {
      nativeRuntimeReady = false
      p.reject("TDLIB_UNAVAILABLE", "The official Telegram TDLib Android runtime is unavailable.")
    }
  }

  private fun request(type: String, fields: JSONObject, p: Promise, transform: ((JSONObject) -> Unit)? = null) {
    fields.put("@type", type)
    send(fields, p, transform)
  }

  private fun authorized(p: Promise): Boolean {
    if (!authorized) {
      p.reject("TELEGRAM_NOT_AUTHORIZED", "Telegram login is not complete. State: $authState")
      return false
    }
    return true
  }

  private fun marker(name: String, path: String, kind: String) =
    "PVLT1:" + Base64.encodeToString(
      JSONObject().put("name", name).put("path", path).put("kind", kind).toString().toByteArray(),
      Base64.NO_WRAP
    )

  @ReactMethod
  fun getStatus(p: Promise) {
    try {
      ensureClient()
    } catch (_: Throwable) {
      nativeRuntimeReady = false
      detail = "The official Telegram TDLib Android runtime is unavailable."
    }
    val hasSavedConfig = !prefs().getString("api_id", null).isNullOrBlank() &&
      !prefs().getString("api_hash", null).isNullOrBlank()
    p.resolve(Arguments.createMap().apply {
      putString("state", authState)
      putBoolean("authorized", authorized)
      putString("detail", detail)
      putBoolean("nativeLibraryReady", nativeRuntimeReady)
      putBoolean("hasSavedConfig", hasSavedConfig)
      putBoolean("storageChannelReady", storageChatId != 0L)
      codeType?.let { putString("codeType", it) }
      nextCodeType?.let { putString("nextCodeType", it) }
      if (storageChatId != 0L) putString("storageChatId", storageChatId.toString())
    })
  }

  @ReactMethod
  fun setOnline(online: Boolean, p: Promise) {
    val id = clientId
    if (id == null || !authorized) {
      p.resolve(false)
      return
    }
    try {
      val req = JSONObject()
        .put("@type", "setOption")
        .put("name", "online")
        .put(
          "value",
          JSONObject()
            .put("@type", "optionValueBoolean")
            .put("value", online)
        )
      sendJson(id, req.toString())
      p.resolve(true)
    } catch (_: Throwable) {
      p.resolve(false)
    }
  }

  @ReactMethod
  fun checkExactAlarmPermission(p: Promise) {
    val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
      (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).canScheduleExactAlarms()
    p.resolve(allowed)
  }

  @ReactMethod
  fun openExactAlarmSettings(p: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      p.resolve(true)
      return
    }
    try {
      val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${context.packageName}"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
      p.resolve(true)
    } catch (error: Exception) {
      p.reject("EXACT_ALARM_SETTINGS_FAILED", "Could not open exact alarm settings.", error)
    }
  }

  @ReactMethod
  fun setTdlibParameters(apiId: Double, apiHash: String, p: Promise) {
    val cleanHash = apiHash.trim()
    if (apiId <= 0 || apiId % 1.0 != 0.0 || !Regex("^[0-9a-fA-F]{32}$").matches(cleanHash)) {
      p.reject("INVALID_CONFIG", "A positive API ID and 32-character API hash are required.")
      return
    }
    try {
      ensureClient()
      val db = File(context.filesDir, "pattuvault/tdlib").apply { mkdirs() }
      val files = File(context.filesDir, "pattuvault/telegram-files").apply { mkdirs() }
      val databaseKey = unseal(prefs().getString("db_key", null))
        ?: Base64.encodeToString(ByteArray(32).also { SecureRandom().nextBytes(it) }, Base64.NO_WRAP)
      prefs().edit()
        .putString("api_id", seal(apiId.toInt().toString()))
        .putString("api_hash", seal(cleanHash))
        .putString("db_key", seal(databaseKey))
        .apply()
      val req = JSONObject()
        .put("@type", "setTdlibParameters")
        .put("use_test_dc", false)
        .put("database_directory", db.absolutePath)
        .put("files_directory", files.absolutePath)
        .put("database_encryption_key", Base64.encodeToString(databaseKey.toByteArray(), Base64.NO_WRAP))
        .put("use_file_database", true)
        .put("use_chat_info_database", true)
        .put("use_message_database", true)
        .put("use_secret_chats", false)
        .put("api_id", apiId.toInt())
        .put("api_hash", cleanHash)
        .put("system_language_code", "en")
        .put("device_model", Build.MODEL ?: "Android")
        .put("system_version", Build.VERSION.RELEASE ?: "Android")
        .put("application_version", "1.0.0")
      send(req, p)
    } catch (_: Throwable) {
      p.reject("TDLIB_UNAVAILABLE", "The official Telegram TDLib Android runtime is unavailable.")
    }
  }

  @ReactMethod
  fun sendPhoneNumber(phone: String, p: Promise) =
    request(
      "setAuthenticationPhoneNumber",
      JSONObject()
        .put("phone_number", phone.trim())
        .put("settings", JSONObject().put("@type", "phoneNumberAuthenticationSettings")),
      p
    )

  @ReactMethod
  fun checkAuthenticationCode(code: String, p: Promise) =
    request("checkAuthenticationCode", JSONObject().put("code", code.trim()), p)

  @ReactMethod
  fun checkAuthenticationPassword(password: String, p: Promise) =
    request("checkAuthenticationPassword", JSONObject().put("password", password), p)

  @ReactMethod
  fun resendAuthenticationCode(p: Promise) =
    request("resendAuthenticationCode", JSONObject(), p)

  @ReactMethod
  fun getAccountInfo(p: Promise) {
    if (!authorized(p)) return
    request("getMe", JSONObject(), p) { result ->
      val user = result.optJSONObject("user") ?: result
      val usernames = user.optJSONObject("usernames")?.optJSONArray("active_usernames")
      p.resolve(Arguments.createMap().apply {
        putString("userId", user.optString("id"))
        putString("firstName", user.optString("first_name"))
        putString("lastName", user.optString("last_name"))
        putString("phoneNumber", user.optString("phone_number"))
        if (usernames != null && usernames.length() > 0) putString("username", usernames.optString(0))
      })
    }
  }

  @ReactMethod
  fun logout(p: Promise) {
    val cleanup: () -> Unit = {
      prefs().edit().clear().apply()
      storageChatId = 0L
      authorized = false
      authState = "not_configured"
      codeType = null
      nextCodeType = null
      detail = "Configure Telegram API credentials to begin."
      try { File(context.filesDir, "pattuvault/tdlib").deleteRecursively() } catch (_: Throwable) { }
    }
    if (clientId == null || !authorized) {
      cleanup()
      p.resolve(true)
      return
    }
    sendInternal(JSONObject().put("@type", "logOut")) {
      cleanup()
      p.resolve(true)
    }
  }

  private fun inspectChannelPrivacy(chat: JSONObject, cb: (Boolean, Boolean, Int) -> Unit) {
    val type = chat.optJSONObject("type")
    if (type?.optString("@type") != "chatTypeSupergroup" || !type.optBoolean("is_channel")) {
      cb(false, false, 0)
      return
    }
    val sgId = type.optLong("supergroup_id", 0L)
    if (sgId == 0L) {
      cb(false, false, 0)
      return
    }
    sendInternal(JSONObject().put("@type", "getSupergroup").put("supergroup_id", sgId)) { res ->
      res.onSuccess { sg ->
        val usernames = sg.optJSONObject("usernames")?.optJSONArray("active_usernames")
        val isPrivate = usernames == null || usernames.length() == 0
        val memberCount = sg.optInt("member_count", 1)
        val statusType = sg.optJSONObject("status")?.optString("@type") ?: ""
        val isOwned = statusType == "chatMemberStatusCreator" || statusType == "chatMemberStatusAdministrator"
        cb(isOwned, isPrivate, memberCount)
      }.onFailure {
        cb(false, false, 0)
      }
    }
  }

  @ReactMethod
  fun getStorageChannelInfo(p: Promise) {
    if (!authorized(p)) return
    if (storageChatId == 0L) {
      p.resolve(Arguments.createMap().apply {
        putBoolean("ready", false)
        putString("title", "PattuVault Storage")
      })
      return
    }
    sendInternal(JSONObject().put("@type", "getChat").put("chat_id", storageChatId)) { res ->
      res.onSuccess { chat ->
        inspectChannelPrivacy(chat) { owned, isPrivate, memberCount ->
          p.resolve(Arguments.createMap().apply {
            putBoolean("ready", owned)
            putString("chatId", storageChatId.toString())
            putString("title", chat.optString("title"))
            putBoolean("isPrivate", isPrivate)
            putInt("memberCount", memberCount)
          })
        }
      }.onFailure {
        p.resolve(Arguments.createMap().apply {
          putBoolean("ready", false)
          putString("title", "PattuVault Storage")
        })
      }
    }
  }

  @ReactMethod
  fun ensureStorageChannel(title: String, p: Promise) {
    if (!authorized(p)) return
    val targetTitle = title.ifBlank { "PattuVault Storage" }

    val createChannel: () -> Unit = {
      val req = JSONObject()
        .put("@type", "createNewSupergroupChat")
        .put("title", targetTitle)
        .put("is_forum", false)
        .put("is_channel", true)
        .put("description", "Private PattuVault cloud file storage")
        .put("location", JSONObject.NULL)
        .put("message_auto_delete_time", 0)
        .put("for_import", false)
      send(req, p) { chat ->
        val id = chat.optLong("id", 0L)
        if (id != 0L) {
          storageChatId = id
          prefs().edit().putLong("storage_chat_id", id).apply()
        }
        p.resolve(Arguments.createMap().apply {
          putString("chatId", id.toString())
          putString("title", chat.optString("title"))
          putBoolean("isPrivate", true)
          putInt("memberCount", 1)
          putBoolean("created", true)
        })
      }
    }

    val searchExisting: () -> Unit = {
      val mainList = JSONObject().put("@type", "chatListMain")
      sendInternal(JSONObject().put("@type", "searchChatsOnServer").put("query", targetTitle).put("limit", 30)) { serverRes ->
        sendInternal(JSONObject().put("@type", "loadChats").put("chat_list", mainList).put("limit", 200)) {
          sendInternal(JSONObject().put("@type", "getChats").put("chat_list", mainList).put("limit", 200)) { chatsRes ->
            val merged = LinkedHashSet<Long>()
            val serverIds = serverRes.getOrNull()?.optJSONArray("chat_ids")
            if (serverIds != null) {
              for (i in 0 until serverIds.length()) {
                val cid = serverIds.optLong(i, 0L)
                if (cid != 0L) merged.add(cid)
              }
            }
            val listIds = chatsRes.getOrNull()?.optJSONArray("chat_ids")
            if (listIds != null) {
              for (i in 0 until listIds.length()) {
                val cid = listIds.optLong(i, 0L)
                if (cid != 0L) merged.add(cid)
              }
            }
            val ids = merged.toList()
            if (ids.isEmpty()) {
              createChannel()
              return@sendInternal
            }
            var fallbackCandidate: Pair<Long, Triple<String, Boolean, Int>>? = null
            fun checkNext(index: Int) {
              if (index >= ids.size) {
                val fb = fallbackCandidate
                if (fb != null) {
                  storageChatId = fb.first
                  prefs().edit().putLong("storage_chat_id", fb.first).apply()
                  p.resolve(Arguments.createMap().apply {
                    putString("chatId", fb.first.toString())
                    putString("title", fb.second.first)
                    putBoolean("isPrivate", fb.second.second)
                    putInt("memberCount", fb.second.third)
                    putBoolean("created", false)
                  })
                } else {
                  createChannel()
                }
                return
              }
              val cid = ids[index]
              sendInternal(JSONObject().put("@type", "getChat").put("chat_id", cid)) { chatRes ->
                val chat = chatRes.getOrNull()
                if (chat != null && (chat.optString("title") == targetTitle || chat.optString("title") == "PattuVault Private Storage")) {
                  inspectChannelPrivacy(chat) { owned, isPrivate, memberCount ->
                    if (owned && isPrivate) {
                      val hasMessages = chat.has("last_message") && !chat.isNull("last_message")
                      if (hasMessages) {
                        storageChatId = cid
                        prefs().edit().putLong("storage_chat_id", cid).apply()
                        p.resolve(Arguments.createMap().apply {
                          putString("chatId", cid.toString())
                          putString("title", chat.optString("title"))
                          putBoolean("isPrivate", true)
                          putInt("memberCount", memberCount)
                          putBoolean("created", false)
                        })
                      } else {
                        if (fallbackCandidate == null) {
                          fallbackCandidate = cid to Triple(chat.optString("title"), isPrivate, memberCount)
                        }
                        checkNext(index + 1)
                      }
                    } else {
                      checkNext(index + 1)
                    }
                  }
                } else {
                  checkNext(index + 1)
                }
              }
            }
            checkNext(0)
          }
        }
      }
    }

    if (storageChatId != 0L) {
      sendInternal(JSONObject().put("@type", "getChat").put("chat_id", storageChatId)) { res ->
        val chat = res.getOrNull()
        if (chat != null) {
          inspectChannelPrivacy(chat) { owned, isPrivate, memberCount ->
            if (owned) {
              p.resolve(Arguments.createMap().apply {
                putString("chatId", storageChatId.toString())
                putString("title", chat.optString("title"))
                putBoolean("isPrivate", isPrivate)
                putInt("memberCount", memberCount)
                putBoolean("created", false)
              })
            } else {
              searchExisting()
            }
          }
        } else {
          searchExisting()
        }
      }
    } else {
      searchExisting()
    }
  }

  @ReactMethod
  fun createStorageChannel(title: String, p: Promise) = ensureStorageChannel(title, p)

  @ReactMethod
  fun setStorageChannel(chatId: String, p: Promise) {
    val id = chatId.toLongOrNull()
    if (id == null) {
      p.reject("INVALID_CHAT_ID", "Invalid chat ID")
      return
    }
    storageChatId = id
    prefs().edit().putLong("storage_chat_id", id).apply()
    p.resolve(true)
  }

  @ReactMethod
  fun listChannelMessages(fromMessageId: String, limit: Int, p: Promise) {
    if (!authorized(p)) return
    if (storageChatId == 0L) {
      p.reject("STORAGE_CHANNEL_MISSING", "Create or connect the PattuVault Storage channel first.")
      return
    }
    val fromId = fromMessageId.toLongOrNull() ?: 0L
    val req = JSONObject()
      .put("@type", "getChatHistory")
      .put("chat_id", storageChatId)
      .put("from_message_id", fromId)
      .put("offset", 0)
      .put("limit", limit.coerceIn(1, 100))
      .put("only_local", false)

    send(req, p) { result ->
      val arr = result.optJSONArray("messages") ?: JSONArray()
      val out = Arguments.createArray()
      var lastId = "0"
      for (i in 0 until arr.length()) {
        val msg = arr.optJSONObject(i) ?: continue
        lastId = msg.optString("id")
        val content = msg.optJSONObject("content") ?: continue
        val caption = content.optJSONObject("caption")?.optString("text")
          ?: content.optJSONObject("text")?.optString("text")
          ?: ""
        val file = extractMediaFile(content)
        val thumb = extractThumbFile(content)
        val (origName, mime) = extractMediaMeta(content)
        out.pushMap(Arguments.createMap().apply {
          putString("messageId", msg.optString("id"))
          putDouble("date", msg.optDouble("date", 0.0))
          putString("caption", caption)
          putInt("fileId", file?.optInt("id", 0) ?: 0)
          putString("remoteId", file?.optJSONObject("remote")?.optString("id") ?: "")
          putString("uniqueId", file?.optJSONObject("remote")?.optString("unique_id") ?: "")
          putString("fileName", origName)
          putString("mimeType", mime)
          putDouble("size", file?.optDouble("size", 0.0) ?: 0.0)
          putString("localPath", file?.optJSONObject("local")?.optString("path") ?: "")
          putBoolean("isDownloadingCompleted", file?.optJSONObject("local")?.optBoolean("is_downloading_completed") ?: false)
          putInt("thumbFileId", thumb?.optInt("id", 0) ?: 0)
          putString("thumbLocalPath", thumb?.optJSONObject("local")?.optString("path") ?: "")
        })
      }
      p.resolve(Arguments.createMap().apply {
        putArray("messages", out)
        putString("nextFromMessageId", if (arr.length() > 0) lastId else "0")
      })
    }
  }

  @ReactMethod
  fun listFiles(folderPath: String, limit: Int, p: Promise) {
    if (!authorized(p)) return
    if (storageChatId == 0L) {
      p.reject("STORAGE_CHANNEL_MISSING", "Create or select the private storage channel first.")
      return
    }
    val req = JSONObject()
      .put("@type", "getChatHistory")
      .put("chat_id", storageChatId)
      .put("from_message_id", 0)
      .put("offset", 0)
      .put("limit", limit.coerceIn(1, 100))
      .put("only_local", false)
    send(req, p) { result ->
      val arr = result.optJSONArray("messages") ?: JSONArray()
      val out = Arguments.createArray()
      for (i in 0 until arr.length()) {
        val msg = arr.optJSONObject(i) ?: continue
        val content = msg.optJSONObject("content") ?: continue
        val caption = content.optJSONObject("caption")?.optString("text")
          ?: content.optJSONObject("text")?.optString("text") ?: ""
        if (!caption.startsWith("PVLT1:")) continue
        try {
          val meta = JSONObject(String(Base64.decode(caption.removePrefix("PVLT1:"), Base64.NO_WRAP)))
          if (meta.optString("path") != folderPath) continue
          val file = extractMediaFile(content)
          val (_, mime) = extractMediaMeta(content)
          out.pushMap(Arguments.createMap().apply {
            putString("messageId", msg.optString("id"))
            putString("name", meta.optString("name"))
            putString("path", meta.optString("path"))
            putString("kind", meta.optString("kind"))
            putInt("fileId", file?.optInt("id", 0) ?: 0)
            putString("mimeType", mime)
            putDouble("size", file?.optDouble("size", 0.0) ?: 0.0)
          })
        } catch (_: Exception) { }
      }
      p.resolve(out)
    }
  }

  @ReactMethod
  fun uploadCloudFile(
    localPath: String,
    captionText: String,
    thumbPath: String?,
    thumbWidth: Int,
    thumbHeight: Int,
    p: Promise
  ) {
    if (!authorized(p)) return
    if (storageChatId == 0L) {
      p.reject("STORAGE_CHANNEL_MISSING", "Create or connect the PattuVault Storage channel first.")
      return
    }
    val cleanPath = localPath.removePrefix("file://")
    val f = File(cleanPath)
    if (!f.exists() || !f.isFile) {
      p.reject("FILE_NOT_FOUND", "Local file does not exist.")
      return
    }

    val thumbObj: Any = if (!thumbPath.isNullOrBlank() && File(thumbPath.removePrefix("file://")).exists()) {
      JSONObject()
        .put("@type", "inputThumbnail")
        .put("thumbnail", JSONObject().put("@type", "inputFileLocal").put("path", thumbPath.removePrefix("file://")))
        .put("width", thumbWidth.coerceIn(0, 320))
        .put("height", thumbHeight.coerceIn(0, 320))
    } else {
      JSONObject.NULL
    }

    val inputDoc = JSONObject()
      .put("@type", "inputDocument")
      .put("document", JSONObject().put("@type", "inputFileLocal").put("path", f.absolutePath))
      .put("thumbnail", thumbObj)
      .put("disable_content_type_detection", true)

    val content = JSONObject()
      .put("@type", "inputMessageDocument")
      .put("document", inputDoc)
      .put("caption", JSONObject().put("@type", "formattedText").put("text", captionText).put("entities", JSONArray()))

    val req = JSONObject()
      .put("@type", "sendMessage")
      .put("chat_id", storageChatId)
      .put("topic_id", JSONObject.NULL)
      .put("reply_to", JSONObject.NULL)
      .put("options", JSONObject.NULL)
      .put("reply_markup", JSONObject.NULL)
      .put("input_message_content", content)

    send(req, p) { result ->
      val msgContent = result.optJSONObject("content")
      val file = extractMediaFile(msgContent)
      val thumb = extractThumbFile(msgContent)
      p.resolve(Arguments.createMap().apply {
        putString("tempMessageId", result.optString("id"))
        putInt("fileId", file?.optInt("id", 0) ?: 0)
        putInt("thumbFileId", thumb?.optInt("id", 0) ?: 0)
      })
    }
  }

  @ReactMethod
  fun uploadFile(localPath: String, fileName: String, folderPath: String, p: Promise) {
    if (!authorized(p)) return
    if (storageChatId == 0L) {
      p.reject("STORAGE_CHANNEL_MISSING", "Create or select the private storage channel first.")
      return
    }
    val f = File(localPath.removePrefix("file://"))
    if (!f.exists() || !f.isFile) {
      p.reject("FILE_NOT_FOUND", "Local file does not exist.")
      return
    }
    val caption = marker(fileName, folderPath, "file")
    val inputDoc = JSONObject()
      .put("@type", "inputDocument")
      .put("document", JSONObject().put("@type", "inputFileLocal").put("path", f.absolutePath))
      .put("thumbnail", JSONObject.NULL)
      .put("disable_content_type_detection", true)
    val content = JSONObject()
      .put("@type", "inputMessageDocument")
      .put("document", inputDoc)
      .put("caption", JSONObject().put("@type", "formattedText").put("text", caption).put("entities", JSONArray()))
    val req = JSONObject()
      .put("@type", "sendMessage")
      .put("chat_id", storageChatId)
      .put("topic_id", JSONObject.NULL)
      .put("reply_to", JSONObject.NULL)
      .put("options", JSONObject.NULL)
      .put("reply_markup", JSONObject.NULL)
      .put("input_message_content", content)
    send(req, p) { result ->
      p.resolve(Arguments.createMap().apply {
        putString("messageId", result.optString("id"))
        putString("name", fileName)
        putString("path", folderPath)
      })
    }
  }

  @ReactMethod
  fun sendTextMessage(text: String, p: Promise) {
    if (!authorized(p)) return
    if (storageChatId == 0L) {
      p.reject("STORAGE_CHANNEL_MISSING", "Create or connect the PattuVault Storage channel first.")
      return
    }
    val content = JSONObject()
      .put("@type", "inputMessageText")
      .put("text", JSONObject().put("@type", "formattedText").put("text", text).put("entities", JSONArray()))
      .put("link_preview_options", JSONObject.NULL)
      .put("clear_draft", true)
    send(
      JSONObject()
        .put("@type", "sendMessage")
        .put("chat_id", storageChatId)
        .put("topic_id", JSONObject.NULL)
        .put("reply_to", JSONObject.NULL)
        .put("options", JSONObject.NULL)
        .put("reply_markup", JSONObject.NULL)
        .put("input_message_content", content),
      p
    ) { result ->
      p.resolve(Arguments.createMap().apply {
        putString("messageId", result.optString("id"))
      })
    }
  }

  @ReactMethod
  fun createFolder(name: String, parentPath: String, p: Promise) =
    sendTextMessage(marker(name, parentPath, "folder"), p)

  @ReactMethod
  fun cancelUpload(tempMessageId: String, p: Promise) = deleteMessage(tempMessageId, p)

  @ReactMethod
  fun deleteMessage(messageId: String, p: Promise) {
    if (!authorized(p)) return
    if (storageChatId == 0L) {
      p.reject("STORAGE_CHANNEL_MISSING", "Connect to PattuVault Storage channel first.")
      return
    }
    val id = messageId.toLongOrNull()
    if (id == null) {
      p.reject("INVALID_MESSAGE_ID", "Invalid message ID")
      return
    }
    sendInternal(JSONObject().put("@type", "getChat").put("chat_id", storageChatId)) {
      request(
        "deleteMessages",
        JSONObject()
          .put("chat_id", storageChatId)
          .put("message_ids", JSONArray().put(id))
          .put("revoke", true),
        p
      )
    }
  }

  @ReactMethod
  fun deleteMessages(messageIds: ReadableArray, p: Promise) {
    if (!authorized(p)) return
    if (storageChatId == 0L) {
      p.reject("STORAGE_CHANNEL_MISSING", "Connect to PattuVault Storage channel first.")
      return
    }
    val arr = JSONArray()
    for (i in 0 until messageIds.size()) {
      val id = messageIds.getString(i)?.toLongOrNull() ?: continue
      arr.put(id)
    }
    if (arr.length() == 0) {
      p.resolve(true)
      return
    }
    sendInternal(JSONObject().put("@type", "getChat").put("chat_id", storageChatId)) {
      request(
        "deleteMessages",
        JSONObject()
          .put("chat_id", storageChatId)
          .put("message_ids", arr)
          .put("revoke", true),
        p
      )
    }
  }

  @ReactMethod
  fun downloadFile(fileId: Int, p: Promise) {
    if (!authorized(p)) return
    val req = JSONObject()
      .put("@type", "downloadFile")
      .put("file_id", fileId)
      .put("priority", 16)
      .put("offset", 0)
      .put("limit", 0)
      .put("synchronous", false)
    send(req, p) { r ->
      p.resolve(fileToMap(r))
    }
  }

  @ReactMethod
  fun pauseDownload(fileId: Int, p: Promise) {
    if (!authorized(p)) return
    request(
      "cancelDownloadFile",
      JSONObject().put("file_id", fileId).put("only_if_pending", false),
      p
    )
  }

  @ReactMethod
  fun getFileInfo(fileId: Int, p: Promise) {
    if (!authorized(p)) return
    request("getFile", JSONObject().put("file_id", fileId), p) { r ->
      p.resolve(fileToMap(r))
    }
  }

  @ReactMethod
  fun getRemoteFile(remoteFileId: String, p: Promise) {
    if (!authorized(p)) return
    request(
      "getRemoteFile",
      JSONObject()
        .put("remote_file_id", remoteFileId)
        .put("file_type", JSONObject().put("@type", "fileTypeDocument")),
      p
    ) { r ->
      p.resolve(fileToMap(r))
    }
  }

  @ReactMethod
  fun updateMessageCaption(messageId: String, captionText: String, p: Promise) {
    if (!authorized(p)) return
    val id = messageId.toLongOrNull()
    if (id == null) {
      p.reject("INVALID_MESSAGE_ID", "Invalid message ID")
      return
    }
    request(
      "editMessageCaption",
      JSONObject()
        .put("chat_id", storageChatId)
        .put("message_id", id)
        .put("reply_markup", JSONObject.NULL)
        .put("caption", JSONObject().put("@type", "formattedText").put("text", captionText).put("entities", JSONArray()))
        .put("show_caption_above_media", false),
      p
    )
  }

  @ReactMethod
  fun renameMessage(messageId: String, newName: String, folderPath: String, p: Promise) =
    updateMessageCaption(messageId, marker(newName, folderPath, "file"), p)
}
