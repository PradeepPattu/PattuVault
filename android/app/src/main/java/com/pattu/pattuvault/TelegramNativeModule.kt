package com.pattu.pattuvault

import android.content.Context
import android.content.Intent
import android.app.AlarmManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Base64
import com.facebook.react.bridge.*
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.SecureRandom
import java.security.KeyStore
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Official TDLib JSON-Java bridge. Runtime requires libtdjsonjava.so for the device ABI. */
class TelegramNativeModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "PattuVaultTelegram"
  private data class Pending(val promise: Promise, val transform: ((JSONObject) -> Unit)?)
  private var clientId: Int? = null
  @Volatile private var authState = "not_configured"
  @Volatile private var authorized = false
  @Volatile private var detail = "Configure Telegram API credentials to begin."
  @Volatile private var nativeRuntimeReady = false
  @Volatile private var codeType: String? = null
  @Volatile private var nextCodeType: String? = null
  @Volatile private var storageChatId = prefs().getLong("storage_chat_id", 0L)
  private val pending = ConcurrentHashMap<String, Pending>()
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

  private fun key(): SecretKey {
    val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val alias = "PattuVaultTelegramKey"
    if (ks.containsAlias(alias)) return (ks.getEntry(alias, null) as KeyStore.SecretKeyEntry).secretKey
    val gen = KeyGenerator.getInstance("AES", "AndroidKeyStore")
    gen.init(android.security.keystore.KeyGenParameterSpec.Builder(alias,
      android.security.keystore.KeyProperties.PURPOSE_ENCRYPT or android.security.keystore.KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE).build())
    return gen.generateKey()
  }
  private fun seal(value: String): String {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE, key())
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
  private fun ensureClient(): Int = synchronized(lock) {
    clientId?.let { return it }
    disableTdlibLogs()
    val id = createClientId(); clientId = id; nativeRuntimeReady = true
    Thread({ while (true) {
      try {
        val raw = receiveJson(1.0) ?: continue
        val obj = JSONObject(raw)
        if (obj.has("@extra")) {
          val item = pending.remove(obj.optString("@extra")) ?: continue
          if (obj.optString("@type") == "error") item.promise.reject("TDLIB_${obj.optInt("code")}", obj.optString("message"))
          else try { item.transform?.invoke(obj) ?: item.promise.resolve(obj.toString()) } catch (e: Throwable) { item.promise.reject("TDLIB_RESPONSE", e.message, e) }
        } else if (obj.optString("@type") == "updateAuthorizationState") {
          val authorization = obj.optJSONObject("authorization_state")
          val state = authorization?.optString("@type") ?: "unknown"
          authState = state.removePrefix("authorizationState").replaceFirstChar { it.lowercase() }
          authorized = state == "authorizationStateReady"
          val info = authorization?.optJSONObject("code_info")
          codeType = info?.optJSONObject("type")?.optString("@type")
          nextCodeType = info?.optJSONObject("next_type")?.optString("@type")
          detail = if (authorized) "Telegram account authorized." else "Telegram authorization: $authState"
        }
      } catch (_: Throwable) { detail = "Telegram connection interrupted." }
    } }, "PattuVault-TDLib-Receiver").apply { isDaemon = true; start() }
    // Restore encrypted TDLib parameters on process restart so an existing login can resume.
    val savedId = unseal(prefs().getString("api_id", null))?.toIntOrNull()
    val savedHash = unseal(prefs().getString("api_hash", null))
    val savedKey = unseal(prefs().getString("db_key", null))
    if (savedId != null && !savedHash.isNullOrBlank() && !savedKey.isNullOrBlank()) {
      val db = File(context.filesDir, "pattuvault/tdlib").apply { mkdirs() }
      val files = File(context.filesDir, "pattuvault/telegram-files").apply { mkdirs() }
      val restore = JSONObject().put("@type", "setTdlibParameters").put("use_test_dc", false)
        .put("database_directory", db.absolutePath).put("files_directory", files.absolutePath)
        .put("database_encryption_key", Base64.encodeToString(savedKey.toByteArray(), Base64.NO_WRAP))
        .put("use_file_database", true).put("use_chat_info_database", true).put("use_message_database", true)
        .put("use_secret_chats", false).put("api_id", savedId).put("api_hash", savedHash)
        .put("system_language_code", "en").put("device_model", Build.MODEL ?: "Android")
        .put("system_version", Build.VERSION.RELEASE ?: "Android").put("application_version", "1.0.0")
      sendJson(id, restore.toString())
    }
    id
  }
  private fun send(req: JSONObject, p: Promise, transform: ((JSONObject) -> Unit)? = null) {
    try { val id = ensureClient(); val extra = UUID.randomUUID().toString(); req.put("@extra", extra); pending[extra] = Pending(p, transform); sendJson(id, req.toString()) }
    catch (_: Throwable) { nativeRuntimeReady = false; p.reject("TDLIB_UNAVAILABLE", "The official Telegram TDLib Android runtime is unavailable.") }
  }
  private fun request(type: String, fields: JSONObject, p: Promise, transform: ((JSONObject) -> Unit)? = null) { fields.put("@type", type); send(fields, p, transform) }
  private fun authorized(p: Promise): Boolean { if (!authorized) { p.reject("TELEGRAM_NOT_AUTHORIZED", "Telegram login is not complete. State: $authState"); return false }; return true }
  private fun marker(name: String, path: String, kind: String) = "PVLT1:" + Base64.encodeToString(JSONObject().put("name", name).put("path", path).put("kind", kind).toString().toByteArray(), Base64.NO_WRAP)

  @ReactMethod fun getStatus(p: Promise) {
    try { ensureClient() } catch (_: Throwable) { nativeRuntimeReady = false; detail = "The official Telegram TDLib Android runtime is unavailable." }
    p.resolve(Arguments.createMap().apply {
      putString("state", authState); putBoolean("authorized", authorized); putString("detail", detail)
      putBoolean("nativeLibraryReady", nativeRuntimeReady); putBoolean("storageChannelReady", storageChatId != 0L)
      codeType?.let { putString("codeType", it) }; nextCodeType?.let { putString("nextCodeType", it) }
      if (storageChatId != 0L) putString("storageChatId", storageChatId.toString())
    })
  }
  @ReactMethod fun checkExactAlarmPermission(p: Promise) {
    val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
      (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).canScheduleExactAlarms()
    p.resolve(allowed)
  }
  @ReactMethod fun openExactAlarmSettings(p: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) { p.resolve(true); return }
    try {
      val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${context.packageName}"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
      p.resolve(true)
    } catch (error: Exception) {
      p.reject("EXACT_ALARM_SETTINGS_FAILED", "Could not open exact alarm settings.", error)
    }
  }

  @ReactMethod fun setTdlibParameters(apiId: Double, apiHash: String, p: Promise) {
    if (apiId <= 0 || apiId % 1.0 != 0.0 || !Regex("^[0-9a-fA-F]{32}$").matches(apiHash.trim())) { p.reject("INVALID_CONFIG", "A positive API ID and 32-character API hash are required."); return }
    try {
      ensureClient()
      val db = File(context.filesDir, "pattuvault/tdlib").apply { mkdirs() }; val files = File(context.filesDir, "pattuvault/telegram-files").apply { mkdirs() }
      val databaseKey = Base64.encodeToString(ByteArray(32).also { SecureRandom().nextBytes(it) }, Base64.NO_WRAP)
      prefs().edit().putString("api_id", seal(apiId.toInt().toString())).putString("api_hash", seal(apiHash.trim())).putString("db_key", seal(databaseKey)).apply()
      val req = JSONObject().put("@type", "setTdlibParameters").put("use_test_dc", false).put("database_directory", db.absolutePath).put("files_directory", files.absolutePath)
        .put("database_encryption_key", Base64.encodeToString(databaseKey.toByteArray(), Base64.NO_WRAP)).put("use_file_database", true).put("use_chat_info_database", true)
        .put("use_message_database", true).put("use_secret_chats", false).put("api_id", apiId.toInt()).put("api_hash", apiHash)
        .put("system_language_code", "en").put("device_model", Build.MODEL ?: "Android").put("system_version", Build.VERSION.RELEASE ?: "Android").put("application_version", "1.0.0")
      send(req, p)
    } catch (_: Throwable) { p.reject("TDLIB_UNAVAILABLE", "The official Telegram TDLib Android runtime is unavailable.") }
  }
  @ReactMethod fun sendPhoneNumber(phone: String, p: Promise) = request("setAuthenticationPhoneNumber", JSONObject().put("phone_number", phone.trim()).put("settings", JSONObject().put("@type", "phoneNumberAuthenticationSettings")), p)
  @ReactMethod fun checkAuthenticationCode(code: String, p: Promise) = request("checkAuthenticationCode", JSONObject().put("code", code.trim()), p)
  @ReactMethod fun checkAuthenticationPassword(password: String, p: Promise) = request("checkAuthenticationPassword", JSONObject().put("password", password), p)
  @ReactMethod fun resendAuthenticationCode(p: Promise) = request("resendAuthenticationCode", JSONObject(), p)
  @ReactMethod fun getAccountInfo(p: Promise) {
    if (!authorized(p)) return
    request("getMe", JSONObject(), p) { result ->
      val user = result.optJSONObject("user") ?: result
      val usernames = user.optJSONObject("usernames")?.optJSONArray("active_usernames")
      p.resolve(Arguments.createMap().apply {
        putString("firstName", user.optString("first_name"))
        putString("lastName", user.optString("last_name"))
        putString("phoneNumber", user.optString("phone_number"))
        if (usernames != null && usernames.length() > 0) putString("username", usernames.optString(0))
      })
    }
  }

  @ReactMethod fun createStorageChannel(title: String, p: Promise) {
    if (!authorized(p)) return
    val req = JSONObject().put("@type", "createNewSupergroupChat").put("title", title.ifBlank { "PattuVault Private Storage" }).put("is_forum", false).put("is_channel", true)
      .put("description", "Private PattuVault personal file storage").put("location", JSONObject.NULL).put("message_auto_delete_time", 0).put("for_import", false)
    send(req, p) { result -> val chat = result.optJSONObject("chat") ?: result; val id = chat.optLong("id", 0L); if (id != 0L) { storageChatId = id; prefs().edit().putLong("storage_chat_id", id).apply() }; p.resolve(Arguments.createMap().apply { putString("chatId", id.toString()); putString("title", chat.optString("title")) }) }
  }
  @ReactMethod fun setStorageChannel(chatId: String, p: Promise) { val id = chatId.toLongOrNull(); if (id == null) { p.reject("INVALID_CHAT_ID", "Invalid chat ID"); return }; storageChatId = id; prefs().edit().putLong("storage_chat_id", id).apply(); p.resolve(true) }
  @ReactMethod fun listFiles(folderPath: String, limit: Int, p: Promise) {
    if (!authorized(p)) return; if (storageChatId == 0L) { p.reject("STORAGE_CHANNEL_MISSING", "Create or select the private storage channel first."); return }
    val req = JSONObject().put("@type", "getChatHistory").put("chat_id", storageChatId).put("from_message_id", 0).put("offset", 0).put("limit", limit.coerceIn(1, 100)).put("only_local", false)
    send(req, p) { result -> val arr = result.optJSONArray("messages") ?: JSONArray(); val out = Arguments.createArray()
      for (i in 0 until arr.length()) { val msg = arr.optJSONObject(i) ?: continue; val content = msg.optJSONObject("content") ?: continue
        val caption = content.optJSONObject("caption")?.optString("text") ?: content.optJSONObject("text")?.optString("text") ?: ""
        if (!caption.startsWith("PVLT1:")) continue
        try { val meta = JSONObject(String(Base64.decode(caption.removePrefix("PVLT1:"), Base64.NO_WRAP))); if (meta.optString("path") != folderPath) continue
          val media = content.optJSONObject("document") ?: content.optJSONObject("video") ?: content.optJSONObject("audio") ?: content.optJSONObject("photo")
          val file = media?.optJSONObject("document") ?: media?.optJSONObject("video") ?: media?.optJSONObject("audio")
          out.pushMap(Arguments.createMap().apply { putString("messageId", msg.optString("id")); putString("name", meta.optString("name")); putString("path", meta.optString("path")); putString("kind", meta.optString("kind")); putInt("fileId", file?.optInt("id", 0) ?: 0); putString("mimeType", file?.optString("mime_type") ?: ""); putDouble("size", file?.optDouble("size", 0.0) ?: 0.0) })
        } catch (_: Exception) { }
      }; p.resolve(out)
    }
  }
  @ReactMethod fun uploadFile(localPath: String, fileName: String, folderPath: String, p: Promise) {
    if (!authorized(p)) return; if (storageChatId == 0L) { p.reject("STORAGE_CHANNEL_MISSING", "Create or select the private storage channel first."); return }
    val f = File(localPath); if (!f.exists() || !f.isFile) { p.reject("FILE_NOT_FOUND", "Local file does not exist."); return }
    val caption = marker(fileName, folderPath, "file")
    val content = JSONObject().put("@type", "inputMessageDocument").put("document", JSONObject().put("@type", "inputFileLocal").put("path", f.absolutePath)).put("caption", JSONObject().put("@type", "formattedText").put("text", caption).put("entities", JSONArray()))
    val req = JSONObject().put("@type", "sendMessage").put("chat_id", storageChatId).put("topic_id", JSONObject.NULL).put("reply_to", JSONObject.NULL).put("options", JSONObject.NULL).put("reply_markup", JSONObject.NULL).put("input_message_content", content)
    send(req, p) { result -> p.resolve(Arguments.createMap().apply { putString("messageId", result.optString("id")); putString("name", fileName); putString("path", folderPath) }) }
  }
  @ReactMethod fun createFolder(name: String, parentPath: String, p: Promise) {
    if (!authorized(p)) return; if (storageChatId == 0L) { p.reject("STORAGE_CHANNEL_MISSING", "Create or select the private storage channel first."); return }
    val text = marker(name, parentPath, "folder")
    val content = JSONObject().put("@type", "inputMessageText").put("text", JSONObject().put("@type", "formattedText").put("text", text).put("entities", JSONArray())).put("link_preview_options", JSONObject.NULL).put("clear_draft", true)
    send(JSONObject().put("@type", "sendMessage").put("chat_id", storageChatId).put("topic_id", JSONObject.NULL).put("reply_to", JSONObject.NULL).put("options", JSONObject.NULL).put("reply_markup", JSONObject.NULL).put("input_message_content", content), p)
  }
  @ReactMethod fun deleteMessage(messageId: String, p: Promise) { if (!authorized(p)) return; val id = messageId.toLongOrNull(); if (id == null) { p.reject("INVALID_MESSAGE_ID", "Invalid message ID"); return }; request("deleteMessages", JSONObject().put("chat_id", storageChatId).put("message_ids", JSONArray().put(id)).put("revoke", true), p) }
  @ReactMethod fun downloadFile(fileId: Int, p: Promise) { if (!authorized(p)) return; val req = JSONObject().put("@type", "downloadFile").put("file_id", fileId).put("priority", 16).put("offset", 0).put("limit", 0).put("synchronous", false); send(req, p) { r -> val local = r.optJSONObject("local") ?: JSONObject(); p.resolve(Arguments.createMap().apply { putString("path", local.optString("path")); putBoolean("isDownloadingCompleted", local.optBoolean("is_downloading_completed")) }) } }
  @ReactMethod fun renameMessage(messageId: String, newName: String, folderPath: String, p: Promise) { if (!authorized(p)) return; val id = messageId.toLongOrNull(); if (id == null) { p.reject("INVALID_MESSAGE_ID", "Invalid message ID"); return }; val cap = marker(newName, folderPath, "file"); request("editMessageCaption", JSONObject().put("chat_id", storageChatId).put("message_id", id).put("reply_markup", JSONObject.NULL).put("caption", JSONObject().put("@type", "formattedText").put("text", cap).put("entities", JSONArray())).put("show_caption_above_media", false), p) }
}
