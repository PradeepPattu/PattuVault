package com.pattu.pattuvault.laddu

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.pattu.pattuvault.alarms.ReminderAlarmScheduler
import com.pattu.pattuvault.widgets.WidgetRenderer
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.Executors

/**
 * Floating frosted-glass voice assistant launched strictly by the Laddu AI home widget.
 * Uses inline SpeechRecognizer (never opens the external Google Voice Search popup or MainActivity),
 * executes validated actions natively, schedules exact alarms, updates all home widgets immediately,
 * and speaks replies back in Tamil/English.
 */
class LadduVoiceActivity : Activity(), TextToSpeech.OnInitListener {
  companion object {
    private const val REQ_MIC = 7402
  }

  private val executor = Executors.newSingleThreadExecutor()
  private var tts: TextToSpeech? = null
  private var ttsReady = false
  private var ttsMuted = false

  private var speechRecognizer: SpeechRecognizer? = null
  private var voiceLang = "auto" // "auto" | "ta-IN" | "en-IN"
  private var isListening = false
  private var isThinking = false
  private var destroyed = false

  private data class Turn(val role: String, val text: String, val badge: String = "")
  private val turns = mutableListOf<Turn>()

  private lateinit var statusPill: TextView
  private lateinit var liveSpeechText: TextView
  private lateinit var langAutoBtn: TextView
  private lateinit var langTaBtn: TextView
  private lateinit var langEnBtn: TextView
  private lateinit var muteBtn: TextView
  private lateinit var transcriptBox: LinearLayout
  private lateinit var transcriptScroll: ScrollView
  private lateinit var speakBtn: TextView
  private lateinit var quickInput: EditText

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    tts = TextToSpeech(this, this)
    buildUi()

    val cfg = LadduNativeStore.loadConfig(this)
    if (cfg == null || cfg.apiKey.isBlank()) {
      turns.add(
        Turn(
          "assistant",
          "No AI API key configured yet. Open PattuVault → Profile → Laddu AI to save your Gemini, OpenAI, or Claude key.",
          "Setup Needed"
        )
      )
      renderTranscript()
      updateStatus("Key Missing", Color.rgb(220, 38, 38))
      LadduNativeStore.saveWidgetVoiceState(this, "idle", "Configure AI key in PattuVault first")
      WidgetRenderer.refreshAll(this)
    } else {
      turns.add(
        Turn(
          "assistant",
          "Vanakkam ${cfg.userName}! Ask me in தமிழ் or English to add a reminder, alarm, or money entry.",
          "Laddu Ready"
        )
      )
      renderTranscript()
      beginListening()
    }
  }

  override fun onInit(status: Int) {
    ttsReady = status == TextToSpeech.SUCCESS
  }

  override fun onDestroy() {
    destroyed = true
    stopInlineRecognizer()
    LadduNativeStore.saveWidgetVoiceState(
      this,
      "idle",
      turns.lastOrNull { it.role == "assistant" }?.text?.take(120) ?: ""
    )
    WidgetRenderer.refreshAll(this)
    try {
      tts?.stop()
      tts?.shutdown()
    } catch (_: Throwable) { }
    executor.shutdownNow()
    super.onDestroy()
  }

  private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

  private fun pillBg(fill: Int, stroke: Int = Color.TRANSPARENT, radiusDp: Int = 14): GradientDrawable {
    return GradientDrawable().apply {
      setColor(fill)
      cornerRadius = dp(radiusDp).toFloat()
      if (stroke != Color.TRANSPARENT) setStroke(dp(1), stroke)
    }
  }

  private fun buildUi() {
    val scrim = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(Color.argb(120, 10, 15, 32))
      setPadding(dp(16), dp(32), dp(16), dp(32))
      setOnClickListener { finish() }
    }

    val card = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      // Apple-style frosted light glass overlay
      background = pillBg(Color.argb(238, 248, 250, 255), Color.argb(230, 255, 255, 255), 28)
      setPadding(dp(18), dp(16), dp(18), dp(16))
      elevation = dp(16).toFloat()
      isClickable = true
      isFocusable = true
    }

    // Header row
    val header = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    val titleCol = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
    }
    val title = TextView(this).apply {
      text = "✨ Laddu AI Voice"
      textSize = 18f
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(Color.rgb(15, 23, 42))
    }
    val sub = TextView(this).apply {
      text = "Home screen assistant · தமிழ் & English"
      textSize = 11.5f
      setTextColor(Color.rgb(71, 85, 105))
    }
    titleCol.addView(title)
    titleCol.addView(sub)

    statusPill = TextView(this).apply {
      text = "Ready"
      textSize = 11f
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(Color.rgb(79, 70, 229))
      background = pillBg(Color.argb(170, 238, 242, 255), Color.argb(200, 199, 210, 254), 12)
      setPadding(dp(10), dp(4), dp(10), dp(4))
    }

    val closeBtn = TextView(this).apply {
      text = "✕"
      textSize = 15f
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(Color.rgb(71, 85, 105))
      gravity = Gravity.CENTER
      background = pillBg(Color.argb(180, 241, 245, 249), Color.argb(210, 226, 232, 240), 16)
      val lp = LinearLayout.LayoutParams(dp(32), dp(32))
      lp.marginStart = dp(8)
      layoutParams = lp
      setOnClickListener { finish() }
    }

    header.addView(titleCol)
    header.addView(statusPill)
    header.addView(closeBtn)
    card.addView(header)

    // Language & mute row
    val controlsRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
      lp.topMargin = dp(12)
      layoutParams = lp
    }

    langAutoBtn = makeChip("Auto") { voiceLang = "auto"; refreshLangChips() }
    langTaBtn = makeChip("தமிழ்") { voiceLang = "ta-IN"; refreshLangChips() }
    langEnBtn = makeChip("English") { voiceLang = "en-IN"; refreshLangChips() }
    muteBtn = makeChip("🔊 Voice") {
      ttsMuted = !ttsMuted
      if (ttsMuted) {
        try { tts?.stop() } catch (_: Throwable) { }
      }
      refreshLangChips()
    }

    controlsRow.addView(langAutoBtn)
    controlsRow.addView(space(dp(6)))
    controlsRow.addView(langTaBtn)
    controlsRow.addView(space(dp(6)))
    controlsRow.addView(langEnBtn)
    controlsRow.addView(View(this).apply {
      layoutParams = LinearLayout.LayoutParams(0, 1, 1f)
    })
    controlsRow.addView(muteBtn)
    card.addView(controlsRow)
    refreshLangChips()

    // Transcript box
    transcriptScroll = ScrollView(this).apply {
      val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(200))
      lp.topMargin = dp(12)
      layoutParams = lp
      background = pillBg(Color.argb(165, 255, 255, 255), Color.argb(210, 226, 232, 240), 18)
      setPadding(dp(12), dp(10), dp(12), dp(10))
    }
    transcriptBox = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
    }
    transcriptScroll.addView(transcriptBox)
    card.addView(transcriptScroll)

    // Live inline speech preview bar (no external Google popup)
    liveSpeechText = TextView(this).apply {
      visibility = View.GONE
      textSize = 13f
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(Color.rgb(5, 150, 105))
      background = pillBg(Color.argb(180, 236, 253, 245), Color.argb(200, 167, 243, 208), 14)
      setPadding(dp(12), dp(8), dp(12), dp(8))
      val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
      lp.topMargin = dp(8)
      layoutParams = lp
    }
    card.addView(liveSpeechText)

    // Quick inline type-and-send row
    val inputRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
      lp.topMargin = dp(10)
      layoutParams = lp
    }
    quickInput = EditText(this).apply {
      hint = "Or type a command…"
      textSize = 13.5f
      setTextColor(Color.rgb(15, 23, 42))
      setHintTextColor(Color.rgb(100, 116, 139))
      background = pillBg(Color.argb(200, 255, 255, 255), Color.argb(220, 203, 213, 225), 14)
      setPadding(dp(12), dp(9), dp(12), dp(9))
      maxLines = 2
      imeOptions = EditorInfo.IME_ACTION_SEND
      val lp = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
      layoutParams = lp
      setOnEditorActionListener { _, actionId, _ ->
        if (actionId == EditorInfo.IME_ACTION_SEND) {
          submitTypedPrompt()
          true
        } else false
      }
    }
    val sendBtn = TextView(this).apply {
      text = "Send"
      textSize = 13f
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(Color.WHITE)
      gravity = Gravity.CENTER
      background = pillBg(Color.rgb(79, 70, 229), Color.TRANSPARENT, 14)
      setPadding(dp(14), dp(10), dp(14), dp(10))
      val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
      lp.marginStart = dp(8)
      layoutParams = lp
      setOnClickListener { submitTypedPrompt() }
    }
    inputRow.addView(quickInput)
    inputRow.addView(sendBtn)
    card.addView(inputRow)

    // Speak / Stop button
    speakBtn = TextView(this).apply {
      text = "🎙  Tap to Speak"
      textSize = 15f
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(Color.WHITE)
      gravity = Gravity.CENTER
      background = pillBg(Color.rgb(79, 70, 229), Color.TRANSPARENT, 18)
      setPadding(dp(16), dp(13), dp(16), dp(13))
      val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
      lp.topMargin = dp(10)
      layoutParams = lp
      setOnClickListener {
        if (isThinking) return@setOnClickListener
        if (isListening) {
          try { speechRecognizer?.stopListening() } catch (_: Throwable) { }
        } else {
          beginListening()
        }
      }
    }
    card.addView(speakBtn)

    val cardLp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
    scrim.addView(card, cardLp)
    setContentView(scrim)
  }

  private fun submitTypedPrompt() {
    val msg = quickInput.text?.toString()?.trim().orEmpty()
    if (msg.isEmpty() || isThinking) return
    quickInput.setText("")
    if (isListening) stopInlineRecognizer()
    turns.add(Turn("user", msg))
    renderTranscript()
    processWithAi(msg)
  }

  private fun space(widthPx: Int): View = View(this).apply {
    layoutParams = LinearLayout.LayoutParams(widthPx, 1)
  }

  private fun makeChip(label: String, onClick: () -> Unit): TextView {
    return TextView(this).apply {
      text = label
      textSize = 11.5f
      setTypeface(typeface, Typeface.BOLD)
      setPadding(dp(10), dp(5), dp(10), dp(5))
      setOnClickListener { onClick() }
    }
  }

  private fun styleChip(tv: TextView, active: Boolean) {
    tv.background = pillBg(
      if (active) Color.rgb(79, 70, 229) else Color.argb(180, 241, 245, 249),
      if (active) Color.rgb(79, 70, 229) else Color.argb(210, 203, 213, 225),
      12
    )
    tv.setTextColor(if (active) Color.WHITE else Color.rgb(51, 65, 85))
  }

  private fun refreshLangChips() {
    styleChip(langAutoBtn, voiceLang == "auto")
    styleChip(langTaBtn, voiceLang == "ta-IN")
    styleChip(langEnBtn, voiceLang == "en-IN")
    muteBtn.text = if (ttsMuted) "🔇 Muted" else "🔊 Voice"
    styleChip(muteBtn, !ttsMuted)
  }

  private fun updateStatus(label: String, fg: Int) {
    runOnUiThread {
      if (destroyed) return@runOnUiThread
      statusPill.text = label
      statusPill.setTextColor(fg)
      speakBtn.text = when {
        isListening -> "⏹  Listening… (Tap to Finish)"
        isThinking -> "✨  Laddu is thinking…"
        else -> "🎙  Tap to Speak / Reply"
      }
      speakBtn.background = pillBg(
        if (isListening) Color.rgb(5, 150, 105) else Color.rgb(79, 70, 229),
        Color.TRANSPARENT,
        18
      )
      speakBtn.alpha = if (isThinking) 0.72f else 1f
    }
  }

  private fun renderTranscript() {
    runOnUiThread {
      if (destroyed) return@runOnUiThread
      transcriptBox.removeAllViews()
      turns.forEach { t ->
        val isUser = t.role == "user"
        val wrap = LinearLayout(this).apply {
          orientation = LinearLayout.VERTICAL
          val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
          lp.bottomMargin = dp(8)
          layoutParams = lp
          gravity = if (isUser) Gravity.END else Gravity.START
        }
        val bubble = LinearLayout(this).apply {
          orientation = LinearLayout.VERTICAL
          background = pillBg(
            if (isUser) Color.rgb(79, 70, 229) else Color.WHITE,
            if (isUser) Color.TRANSPARENT else Color.rgb(226, 232, 240),
            14
          )
          setPadding(dp(12), dp(8), dp(12), dp(8))
          val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
          layoutParams = lp
        }
        if (t.badge.isNotBlank()) {
          bubble.addView(TextView(this).apply {
            text = t.badge
            textSize = 10.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(if (isUser) Color.rgb(224, 231, 255) else Color.rgb(5, 150, 105))
            setPadding(0, 0, 0, dp(3))
          })
        }
        bubble.addView(TextView(this).apply {
          text = t.text
          textSize = 13.5f
          setTextColor(if (isUser) Color.WHITE else Color.rgb(15, 23, 42))
          ellipsize = TextUtils.TruncateAt.END
        })
        wrap.addView(bubble)
        transcriptBox.addView(wrap)
      }
      transcriptScroll.post { transcriptScroll.fullScroll(View.FOCUS_DOWN) }
    }
  }

  private fun stopInlineRecognizer() {
    isListening = false
    runOnUiThread {
      liveSpeechText.visibility = View.GONE
      liveSpeechText.text = ""
      try {
        speechRecognizer?.cancel()
        speechRecognizer?.destroy()
      } catch (_: Throwable) { }
      speechRecognizer = null
    }
  }

  private fun beginListening() {
    val cfg = LadduNativeStore.loadConfig(this)
    if (cfg == null || cfg.apiKey.isBlank()) {
      updateStatus("Key Missing", Color.rgb(220, 38, 38))
      return
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
      checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
    ) {
      requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC)
      return
    }
    if (!SpeechRecognizer.isRecognitionAvailable(this)) {
      updateStatus("Type Below", Color.rgb(217, 119, 6))
      turns.add(Turn("assistant", "On-device speech service is unavailable. Type your command below and tap Send.", "Voice Unavailable"))
      renderTranscript()
      return
    }

    try { tts?.stop() } catch (_: Throwable) { }
    stopInlineRecognizer()

    isListening = true
    updateStatus("Listening…", Color.rgb(5, 150, 105))
    liveSpeechText.visibility = View.VISIBLE
    liveSpeechText.text = "🎙 Listening… speak now"
    LadduNativeStore.saveWidgetVoiceState(this, "listening", "Listening to your voice…")
    WidgetRenderer.refreshAll(this)

    val recognizer = SpeechRecognizer.createSpeechRecognizer(this)
    speechRecognizer = recognizer
    recognizer.setRecognitionListener(object : RecognitionListener {
      override fun onReadyForSpeech(params: Bundle?) {
        if (destroyed) return
        liveSpeechText.visibility = View.VISIBLE
        liveSpeechText.text = "🎙 Listening… speak now"
      }

      override fun onBeginningOfSpeech() {}
      override fun onRmsChanged(rmsdB: Float) {}
      override fun onBufferReceived(buffer: ByteArray?) {}

      override fun onEndOfSpeech() {
        if (destroyed) return
        liveSpeechText.text = "Processing speech…"
      }

      override fun onPartialResults(partialResults: Bundle?) {
        if (destroyed) return
        val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()
        if (!text.isNullOrBlank()) {
          liveSpeechText.visibility = View.VISIBLE
          liveSpeechText.text = "“$text”"
        }
      }

      override fun onResults(results: Bundle?) {
        if (destroyed) return
        val heard = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
        stopInlineRecognizer()
        if (heard.isBlank()) {
          updateStatus("Ready", Color.rgb(79, 70, 229))
          LadduNativeStore.saveWidgetVoiceState(this@LadduVoiceActivity, "idle", "Tap to speak")
          WidgetRenderer.refreshAll(this@LadduVoiceActivity)
          return
        }
        turns.add(Turn("user", heard))
        renderTranscript()
        processWithAi(heard)
      }

      override fun onError(error: Int) {
        if (destroyed) return
        stopInlineRecognizer()
        val msg = when (error) {
          SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Didn't catch that. Tap Speak or type below."
          SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Enable Microphone permission for PattuVault."
          SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Speech recognition needs network. You can type below."
          else -> "Tap Speak again or type your command below."
        }
        updateStatus("Ready", Color.rgb(79, 70, 229))
        liveSpeechText.visibility = View.VISIBLE
        liveSpeechText.text = msg
        LadduNativeStore.saveWidgetVoiceState(this@LadduVoiceActivity, "idle", msg.take(120))
        WidgetRenderer.refreshAll(this@LadduVoiceActivity)
      }

      override fun onEvent(eventType: Int, params: Bundle?) {}
    })

    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
      putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
      putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      if (voiceLang != "auto") {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, voiceLang)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, voiceLang)
      } else {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN")
      }
    }

    try {
      recognizer.startListening(intent)
    } catch (_: Throwable) {
      stopInlineRecognizer()
      updateStatus("Ready", Color.rgb(79, 70, 229))
      turns.add(Turn("assistant", "Could not start inline mic. Type your command below instead.", "Mic Notice"))
      renderTranscript()
    }
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == REQ_MIC) {
      if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
        beginListening()
      } else {
        updateStatus("Mic Denied", Color.rgb(220, 38, 38))
        turns.add(Turn("assistant", "Microphone permission was denied. Enable it in Settings to use voice commands.", "Permission Needed"))
        renderTranscript()
      }
    }
  }

  private fun processWithAi(promptText: String) {
    val cfg = LadduNativeStore.loadConfig(this) ?: return
    isThinking = true
    updateStatus("Thinking…", Color.rgb(217, 119, 6))
    LadduNativeStore.saveWidgetVoiceState(this, "processing", "Thinking about \"$promptText\"")
    WidgetRenderer.refreshAll(this)

    executor.execute {
      try {
        val systemPrompt = buildSystemPrompt(cfg)
        val raw = callModel(cfg, systemPrompt)
        val parsed = parseAiJson(raw)
        val reply = parsed.optString("reply", "").trim().ifBlank { "Done." }
        val clarif = parsed.optBoolean("clarificationNeeded", false)
        val actions = parsed.optJSONArray("actions") ?: JSONArray()
        val executedBadges = mutableListOf<String>()

        for (i in 0 until actions.length()) {
          val a = actions.optJSONObject(i) ?: continue
          when (a.optString("type")) {
            "add_task" -> {
              val title = a.optString("title", "").trim()
              if (title.isNotEmpty()) {
                val id = "voice_task_${UUID.randomUUID().toString().take(8)}"
                val dueAt = a.optString("dueAt", "").trim().ifBlank { defaultDueIso() }
                val alarm = a.optBoolean("alarm", false)
                val contactName = a.optString("contactName", "").trim()
                val rec = JSONObject()
                  .put("type", "add_task")
                  .put("id", id)
                  .put("title", title)
                  .put("dueAt", dueAt)
                  .put("alarm", alarm)
                  .put("contactName", contactName)
                LadduNativeStore.appendPendingAction(applicationContext, rec)
                LadduNativeStore.addToWidgetSnapshot(applicationContext, rec)
                if (alarm) {
                  val triggerMs = parseIsoMillis(dueAt)
                  if (triggerMs > System.currentTimeMillis() + 500L) {
                    ReminderAlarmScheduler.schedule(
                      applicationContext,
                      id,
                      title,
                      if (contactName.isNotEmpty()) "Contact: $contactName" else "Laddu Voice Reminder",
                      triggerMs,
                      true
                    )
                  }
                }
                executedBadges.add(if (alarm) "🔔 Alarm Set" else "✅ Reminder Saved")
              }
            }
            "add_money" -> {
              val person = a.optString("person", "").trim()
              val amount = a.optDouble("amount", 0.0)
              val kind = a.optString("kind", "").trim()
              if (person.isNotEmpty() && amount > 0.0 && (kind == "lent" || kind == "borrowed")) {
                val id = "voice_money_${UUID.randomUUID().toString().take(8)}"
                val rec = JSONObject()
                  .put("type", "add_money")
                  .put("id", id)
                  .put("person", person)
                  .put("kind", kind)
                  .put("amount", amount)
                  .put("dueDate", a.optString("dueDate", ""))
                LadduNativeStore.appendPendingAction(applicationContext, rec)
                LadduNativeStore.addToWidgetSnapshot(applicationContext, rec)
                executedBadges.add("💳 Payment Saved")
              }
            }
          }
        }

        val badge = when {
          executedBadges.isNotEmpty() -> executedBadges.joinToString(" · ")
          clarif -> "Clarification Needed"
          else -> "Laddu"
        }

        turns.add(Turn("assistant", reply, badge))
        renderTranscript()
        isThinking = false
        updateStatus(if (clarif) "Reply Needed" else "Ready", if (clarif) Color.rgb(217, 119, 6) else Color.rgb(79, 70, 229))
        LadduNativeStore.saveWidgetVoiceState(applicationContext, "idle", reply.take(120))
        WidgetRenderer.refreshAll(applicationContext)
        speakReply(reply)
      } catch (e: Throwable) {
        val msg = e.message?.takeIf { it.isNotBlank() } ?: "Could not reach AI provider."
        turns.add(Turn("assistant", "Error: $msg", "Failed"))
        renderTranscript()
        isThinking = false
        updateStatus("Error", Color.rgb(220, 38, 38))
        LadduNativeStore.saveWidgetVoiceState(applicationContext, "idle", msg.take(120))
        WidgetRenderer.refreshAll(applicationContext)
      }
    }
  }

  private fun buildSystemPrompt(cfg: LadduNativeStore.Config): String {
    val nowIso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
      timeZone = TimeZone.getTimeZone("UTC")
    }.format(Date())

    val contextSummary = if (cfg.shareContext) {
      try {
        val raw = getSharedPreferences("pattuvault_widget_data", MODE_PRIVATE).getString("payload", "{}") ?: "{}"
        val root = JSONObject(raw)
        val tasks = root.optJSONArray("tasks")?.length() ?: 0
        val money = root.optJSONArray("money")?.length() ?: 0
        val files = root.optJSONObject("storage")?.optInt("filesCount", 0) ?: 0
        "Context counts -> reminders: $tasks, money entries: $money, vault files: $files."
      } catch (_: Throwable) {
        ""
      }
    } else ""

    return """You are Laddu AI, ${cfg.userName}'s voice assistant inside PattuVault.
Current UTC time: $nowIso. $contextSummary
Respond strictly with valid JSON matching:
{
  "intent": "add_task" | "add_money" | "chat",
  "clarificationNeeded": boolean,
  "reply": "Short friendly reply in same language (Tamil / English / Tanglish)",
  "actions": [
    {"type": "add_task", "title": "...", "dueAt": "ISO-8601", "alarm": boolean, "contactName": "optional"},
    {"type": "add_money", "person": "...", "kind": "lent"|"borrowed", "amount": number, "dueDate": "optional YYYY-MM-DD"}
  ]
}
Rules:
1. Understand Tamil, English, and Tanglish naturally. Reply in the language the user spoke.
2. If crucial detail is missing (e.g. amount/who/lent-vs-borrowed for payment, or date/time for reminder), set "clarificationNeeded": true, keep "actions": [], and ask a clear short question in "reply".
3. Never invent fake totals or fake completed actions. Keep "reply" concise (1-2 sentences) so it reads well when spoken aloud."""
  }

  private fun callModel(cfg: LadduNativeStore.Config, systemPrompt: String): String {
    val model = cfg.model.trim()
    val recentTurns = turns.takeLast(8)
    return when (cfg.provider) {
      "openai" -> {
        val msgs = JSONArray().put(JSONObject().put("role", "system").put("content", systemPrompt))
        recentTurns.forEach { msgs.put(JSONObject().put("role", it.role).put("content", it.text)) }
        val body = JSONObject()
          .put("model", model.ifBlank { "gpt-4.1-mini" })
          .put("response_format", JSONObject().put("type", "json_object"))
          .put("messages", msgs)
        val res = postJson(
          "https://api.openai.com/v1/chat/completions",
          mapOf("Authorization" to "Bearer ${cfg.apiKey}"),
          body.toString()
        )
        JSONObject(res).getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content")
      }
      "claude" -> {
        val msgs = JSONArray()
        recentTurns.forEach { msgs.put(JSONObject().put("role", if (it.role == "user") "user" else "assistant").put("content", it.text)) }
        val body = JSONObject()
          .put("model", model.ifBlank { "claude-sonnet-4-5-20250929" })
          .put("max_tokens", 512)
          .put("system", systemPrompt)
          .put("messages", msgs)
        val res = postJson(
          "https://api.anthropic.com/v1/messages",
          mapOf("x-api-key" to cfg.apiKey, "anthropic-version" to "2023-06-01"),
          body.toString()
        )
        JSONObject(res).getJSONArray("content").getJSONObject(0).getString("text")
      }
      else -> {
        val k = URLEncoder.encode(cfg.apiKey, "UTF-8")
        val contents = JSONArray()
        recentTurns.forEach {
          contents.put(
            JSONObject()
              .put("role", if (it.role == "assistant") "model" else "user")
              .put("parts", JSONArray().put(JSONObject().put("text", it.text)))
          )
        }
        val body = JSONObject()
          .put("systemInstruction", JSONObject().put("parts", JSONArray().put(JSONObject().put("text", systemPrompt))))
          .put("contents", contents)
          .put("generationConfig", JSONObject().put("responseMimeType", "application/json"))

        val candidates = listOf(
          model.ifBlank { "gemini-2.5-flash" },
          "gemini-2.5-flash",
          "gemini-2.5-flash-lite",
          "gemini-2.0-flash"
        ).distinct()

        var lastError: Throwable? = null
        for (candidate in candidates) {
          try {
            val m = URLEncoder.encode(candidate, "UTF-8")
            val res = postJson(
              "https://generativelanguage.googleapis.com/v1beta/models/$m:generateContent?key=$k",
              emptyMap(),
              body.toString()
            )
            return JSONObject(res)
              .getJSONArray("candidates").getJSONObject(0)
              .getJSONObject("content").getJSONArray("parts").getJSONObject(0)
              .getString("text")
          } catch (e: Throwable) {
            lastError = e
            val msg = e.message?.lowercase().orEmpty()
            val isKeyError = msg.contains("api key") || msg.contains("permission") || msg.contains("unauthorized")
            if (isKeyError) throw e
          }
        }
        throw lastError ?: IllegalStateException("Could not reach Gemini.")
      }
    }
  }

  private fun postJson(urlStr: String, headers: Map<String, String>, jsonBody: String): String {
    val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
      requestMethod = "POST"
      connectTimeout = 20_000
      readTimeout = 25_000
      doOutput = true
      setRequestProperty("Content-Type", "application/json")
      headers.forEach { (k, v) -> setRequestProperty(k, v) }
    }
    try {
      OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(jsonBody) }
      val code = conn.responseCode
      val stream = if (code in 200..299) conn.inputStream else conn.errorStream
      val text = stream?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText() }.orEmpty()
      if (code !in 200..299) {
        val msg = try {
          JSONObject(text).optJSONObject("error")?.optString("message") ?: text
        } catch (_: Throwable) {
          text
        }
        throw IllegalStateException(msg.take(160).ifBlank { "HTTP $code" })
      }
      return text
    } finally {
      conn.disconnect()
    }
  }

  private fun parseAiJson(raw: String): JSONObject {
    val cleaned = raw.trim()
      .removePrefix("```json")
      .removePrefix("```")
      .removeSuffix("```")
      .trim()
    return try {
      JSONObject(cleaned)
    } catch (_: Throwable) {
      val s = cleaned.indexOf('{')
      val e = cleaned.lastIndexOf('}')
      if (s >= 0 && e > s) {
        try { JSONObject(cleaned.substring(s, e + 1)) } catch (_: Throwable) { JSONObject().put("reply", cleaned) }
      } else {
        JSONObject().put("reply", cleaned)
      }
    }
  }

  private fun speakReply(text: String) {
    if (ttsMuted || !ttsReady || text.isBlank()) return
    runOnUiThread {
      if (destroyed) return@runOnUiThread
      try {
        val hasTamil = text.any { it in '\u0B80'..'\u0BFF' }
        val loc = if (hasTamil) Locale("ta", "IN") else Locale("en", "IN")
        val avail = tts?.isLanguageAvailable(loc) ?: TextToSpeech.LANG_NOT_SUPPORTED
        if (avail >= TextToSpeech.LANG_AVAILABLE) {
          tts?.language = loc
        }
        tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "laddu_voice_${System.currentTimeMillis()}")
      } catch (_: Throwable) { }
    }
  }

  private fun defaultDueIso(): String {
    val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    fmt.timeZone = TimeZone.getTimeZone("UTC")
    return fmt.format(Date(System.currentTimeMillis() + 3600_000L))
  }

  private fun parseIsoMillis(value: String): Long {
    val patterns = listOf(
      "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
      "yyyy-MM-dd'T'HH:mm:ssXXX",
      "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
      "yyyy-MM-dd'T'HH:mm:ss'Z'",
      "yyyy-MM-dd HH:mm",
      "yyyy-MM-dd"
    )
    for (p in patterns) {
      try {
        val f = SimpleDateFormat(p, Locale.US)
        f.timeZone = TimeZone.getTimeZone("UTC")
        f.parse(value)?.time?.let { return it }
      } catch (_: Throwable) { }
    }
    return 0L
  }
}
