package com.pattu.pattuvault

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.speech.RecognizerIntent
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class PattuVaultNativeModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context), ActivityEventListener {
  private var voicePromise: Promise? = null

  init { context.addActivityEventListener(this) }

  override fun getName() = "PattuVaultNative"

  @ReactMethod
  fun updateWidgetData(json: String) {
    try {
      context.getSharedPreferences("pattuvault_widget_data", 0).edit()
        .putString("payload", json).apply()
      com.pattu.pattuvault.widgets.WidgetRenderer.refreshAll(context)
    } catch (_: Exception) { }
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

  override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode != REQUEST_VOICE) return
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
  }

  override fun onNewIntent(intent: Intent) {}

  private companion object {
    const val REQUEST_VOICE = 48271
  }
}
