package com.pattu.pattuvault.laddu

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object LadduNativeStore {
  private const val PREFS = "pattuvault_laddu_native"
  private const val KEY_ALIAS = "PattuVaultLadduKey"

  private fun prefs(context: Context) =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun secretKey(): SecretKey {
    val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    if (ks.containsAlias(KEY_ALIAS)) {
      return (ks.getEntry(KEY_ALIAS, null) as KeyStore.SecretKeyEntry).secretKey
    }
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    gen.init(
      KeyGenParameterSpec.Builder(
        KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .build()
    )
    return gen.generateKey()
  }

  private fun seal(plain: String): String {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, secretKey())
    val out = cipher.iv + cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(out, Base64.NO_WRAP)
  }

  private fun unseal(encoded: String?): String? {
    if (encoded.isNullOrBlank()) return null
    return try {
      val all = Base64.decode(encoded, Base64.NO_WRAP)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, all.copyOfRange(0, 12)))
      String(cipher.doFinal(all.copyOfRange(12, all.size)), Charsets.UTF_8)
    } catch (_: Throwable) {
      null
    }
  }

  fun saveConfig(context: Context, jsonStr: String) {
    try {
      val obj = JSONObject(jsonStr)
      val key = obj.optString("apiKey", "")
      val sealedKey = if (key.isNotBlank()) seal(key) else ""
      obj.remove("apiKey")
      prefs(context).edit()
        .putString("config", obj.toString())
        .putString("sealed_key", sealedKey)
        .apply()
    } catch (_: Throwable) { }
  }

  data class Config(
    val provider: String,
    val model: String,
    val apiKey: String,
    val userName: String,
    val shareContext: Boolean
  )

  fun loadConfig(context: Context): Config? {
    return try {
      val p = prefs(context)
      val raw = p.getString("config", null) ?: return null
      val obj = JSONObject(raw)
      val apiKey = unseal(p.getString("sealed_key", null)) ?: ""
      Config(
        provider = obj.optString("provider", "gemini"),
        model = obj.optString("model", "gemini-2.5-flash"),
        apiKey = apiKey,
        userName = obj.optString("userName", "User"),
        shareContext = obj.optBoolean("shareContext", true)
      )
    } catch (_: Throwable) {
      null
    }
  }

  fun saveWidgetVoiceState(context: Context, status: String, lastReply: String) {
    prefs(context).edit()
      .putString("voice_status", status)
      .putString("voice_reply", lastReply)
      .putLong("voice_updated_at", System.currentTimeMillis())
      .apply()
  }

  fun getVoiceStatus(context: Context): String =
    prefs(context).getString("voice_status", "idle") ?: "idle"

  fun getVoiceReply(context: Context): String =
    prefs(context).getString("voice_reply", "") ?: ""

  fun appendPendingAction(context: Context, action: JSONObject) {
    val p = prefs(context)
    val arr = try {
      JSONArray(p.getString("pending_actions", "[]") ?: "[]")
    } catch (_: Throwable) {
      JSONArray()
    }
    arr.put(action)
    p.edit().putString("pending_actions", arr.toString()).apply()
  }

  fun drainPendingActions(context: Context): String {
    val p = prefs(context)
    val raw = p.getString("pending_actions", "[]") ?: "[]"
    p.edit().remove("pending_actions").apply()
    return raw
  }

  fun addToWidgetSnapshot(context: Context, action: JSONObject) {
    try {
      val wPrefs = context.getSharedPreferences("pattuvault_widget_data", Context.MODE_PRIVATE)
      val root = JSONObject(wPrefs.getString("payload", "{}") ?: "{}")
      when (action.optString("type")) {
        "add_task" -> {
          val tasks = root.optJSONArray("tasks") ?: JSONArray()
          tasks.put(
            JSONObject()
              .put("id", action.optString("id"))
              .put("title", action.optString("title"))
              .put("dueAt", action.optString("dueAt"))
              .put("done", false)
              .put("alarm", action.optBoolean("alarm", false))
              .put("contactName", action.optString("contactName", ""))
          )
          root.put("tasks", tasks)
        }
        "add_money" -> {
          val money = root.optJSONArray("money") ?: JSONArray()
          val next = JSONArray()
          next.put(
            JSONObject()
              .put("id", action.optString("id"))
              .put("person", action.optString("person"))
              .put("kind", action.optString("kind"))
              .put("amount", action.optDouble("amount", 0.0))
              .put("dueDate", action.optString("dueDate", ""))
              .put("payments", JSONArray())
          )
          for (i in 0 until money.length()) next.put(money.optJSONObject(i))
          root.put("money", next)
        }
      }
      root.put("updatedAt", java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US).format(java.util.Date()))
      wPrefs.edit().putString("payload", root.toString()).apply()
    } catch (_: Throwable) { }
  }
}
