package com.pattu.pattuvault.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.view.View
import android.widget.RemoteViews
import com.pattu.pattuvault.R
import com.pattu.pattuvault.laddu.LadduNativeStore
import com.pattu.pattuvault.laddu.LadduVoiceActivity
import org.json.JSONArray
import org.json.JSONObject
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

object WidgetRenderer {
  private val INK = Color.rgb(15, 23, 42)
  private val INK_OK = Color.rgb(5, 150, 105)
  private val INK_WARN = Color.rgb(220, 38, 38)
  private val INK_MUTED = Color.rgb(100, 116, 139)
  private const val DEFAULT_CAP_BYTES = 100.0 * 1024.0 * 1024.0 * 1024.0 * 1024.0 // 100 TB

  private fun data(context: Context): JSONObject = try {
    JSONObject(
      context.getSharedPreferences("pattuvault_widget_data", Context.MODE_PRIVATE)
        .getString("payload", "{}") ?: "{}"
    )
  } catch (_: Exception) {
    JSONObject()
  }

  fun refreshAll(context: Context) {
    val manager = AppWidgetManager.getInstance(context)
    refresh(context, manager, manager.getAppWidgetIds(ComponentName(context, ReminderWidgetProvider::class.java)), "reminders")
    refresh(context, manager, manager.getAppWidgetIds(ComponentName(context, PaymentWidgetProvider::class.java)), "payments")
    refresh(context, manager, manager.getAppWidgetIds(ComponentName(context, QuickActionsWidgetProvider::class.java)), "quick")
    refresh(context, manager, manager.getAppWidgetIds(ComponentName(context, DashboardWidgetProvider::class.java)), "dashboard")
    refresh(context, manager, manager.getAppWidgetIds(ComponentName(context, VoiceWidgetProvider::class.java)), "voice")
  }

  fun refresh(context: Context, manager: AppWidgetManager, ids: IntArray, kind: String) {
    if (ids.isEmpty()) return
    val root = data(context)
    ids.forEach { id ->
      val opts = manager.getAppWidgetOptions(id)
      val maxH = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 180)
      val minH = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 140)
      val availH = maxOf(maxH, minH)

      val views = when (kind) {
        "dashboard" -> RemoteViews(context.packageName, R.layout.pv_widget_storage).also {
          renderStorage(context, it, root, availH)
        }
        "reminders" -> RemoteViews(context.packageName, R.layout.pv_widget_reminders).also {
          renderTodayReminders(it, root, availH)
        }
        "payments" -> RemoteViews(context.packageName, R.layout.pv_widget_payment).also {
          renderPayments(it, root, availH)
        }
        "voice" -> RemoteViews(context.packageName, R.layout.pv_widget_voice).also { v ->
          renderVoice(context, v, availH)
          // Strictly launch ONLY the home voice overlay activity (never MainActivity).
          val voiceIntent = Intent(context, LadduVoiceActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
          }
          val pi = PendingIntent.getActivity(
            context,
            ("laddu_voice_$id").hashCode(),
            voiceIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
          )
          v.setOnClickPendingIntent(R.id.pv_voice_root, pi)
          v.setOnClickPendingIntent(R.id.pv_voice_cta, pi)
        }
        else -> RemoteViews(context.packageName, R.layout.pv_widget_quick_actions).also {
          renderSummary(it, root, availH)
        }
      }
      // Storage, Reminder, Payment, and Summary widgets deliberately have ZERO PendingIntents (never open PattuVault).
      manager.updateAppWidget(id, views)
    }
  }

  private fun renderStorage(context: Context, v: RemoteViews, root: JSONObject, availH: Int) {
    val storage = root.optJSONObject("storage")
    val usedBytes = (storage?.optDouble("usedBytes", 0.0) ?: 0.0).coerceAtLeast(0.0)
    val capBytes = storage?.optDouble("capBytes", 0.0)?.takeIf { it > 0.0 } ?: DEFAULT_CAP_BYTES
    val availBytes = (capBytes - usedBytes).coerceAtLeast(0.0)
    val filesCount = storage?.optInt("filesCount", 0) ?: 0
    val photosCount = storage?.optInt("photosCount", 0) ?: 0
    val videosCount = storage?.optInt("videosCount", 0) ?: 0
    val docsCount = (filesCount - photosCount - videosCount).coerceAtLeast(0)

    v.setTextViewText(R.id.pv_storage_badge, "${formatBytes(capBytes)} Cap")
    v.setTextViewText(R.id.pv_storage_used, formatBytes(usedBytes))
    v.setTextViewText(R.id.pv_storage_avail, "Available: ${formatBytes(availBytes)}")
    v.setTextViewText(R.id.pv_storage_total, "Total: ${formatBytes(capBytes)}")
    v.setTextViewText(R.id.pv_storage_meta, "$photosCount photos · $videosCount videos · $docsCount docs")
    v.setViewVisibility(R.id.pv_storage_meta, if (availH < 138) View.GONE else View.VISIBLE)
    v.setImageViewBitmap(R.id.pv_storage_ring, createStorageRingBitmap(context, usedBytes, capBytes))
  }

  private fun createStorageRingBitmap(context: Context, usedBytes: Double, totalBytes: Double): Bitmap {
    val density = context.resources.displayMetrics.density
    val sizePx = (94f * density).toInt().coerceAtLeast(168)
    val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bmp)

    val stroke = sizePx * 0.115f
    val pad = stroke / 2f + 6f
    val rect = RectF(pad, pad, sizePx - pad, sizePx - pad)

    val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = stroke
      color = Color.rgb(226, 232, 240)
    }
    canvas.drawArc(rect, 0f, 360f, false, trackPaint)

    val rawFraction = if (totalBytes > 0.0) (usedBytes / totalBytes).coerceIn(0.0, 1.0) else 0.0
    val sweep = when {
      usedBytes <= 0.0 -> 0f
      rawFraction * 360.0 < 10.0 -> 10f
      else -> (rawFraction * 360.0).toFloat()
    }
    if (sweep > 0f) {
      val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = stroke
        strokeCap = Paint.Cap.ROUND
        color = if (rawFraction > 0.85) Color.rgb(220, 38, 38) else Color.rgb(67, 56, 202)
      }
      canvas.drawArc(rect, -90f, sweep, false, fillPaint)
    }

    val pctLabel = when {
      usedBytes <= 0.0 -> "0%"
      rawFraction * 100.0 < 0.01 -> "<0.01%"
      rawFraction * 100.0 < 1.0 -> String.format(Locale.US, "%.2f%%", rawFraction * 100.0)
      rawFraction * 100.0 < 10.0 -> String.format(Locale.US, "%.1f%%", rawFraction * 100.0)
      else -> String.format(Locale.US, "%.0f%%", rawFraction * 100.0)
    }

    val pctPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.rgb(15, 23, 42)
      textSize = if (pctLabel.length > 5) sizePx * 0.165f else sizePx * 0.21f
      typeface = Typeface.DEFAULT_BOLD
      textAlign = Paint.Align.CENTER
    }
    val subPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.rgb(100, 116, 139)
      textSize = sizePx * 0.115f
      typeface = Typeface.DEFAULT_BOLD
      textAlign = Paint.Align.CENTER
    }
    val cx = sizePx / 2f
    val cy = sizePx / 2f
    canvas.drawText(pctLabel, cx, cy + pctPaint.textSize * 0.18f, pctPaint)
    canvas.drawText("USED", cx, cy + pctPaint.textSize * 0.92f, subPaint)
    return bmp
  }

  private fun renderTodayReminders(v: RemoteViews, root: JSONObject, availH: Int) {
    if (root.optBoolean("locked", false)) {
      v.setTextViewText(R.id.pv_rem_badge, "Locked")
      v.setViewVisibility(R.id.pv_rem_list, View.GONE)
      v.setViewVisibility(R.id.pv_rem_empty, View.VISIBLE)
      v.setTextViewText(R.id.pv_rem_empty_title, "Reminders protected")
      v.setTextViewText(R.id.pv_rem_empty_sub, "Unlock PattuVault once to sync")
      return
    }

    val all = root.optJSONArray("tasks") ?: JSONArray()
    val todayCal = Calendar.getInstance()
    val todayYear = todayCal.get(Calendar.YEAR)
    val todayDay = todayCal.get(Calendar.DAY_OF_YEAR)

    val todaysTasks = (0 until all.length()).mapNotNull { all.optJSONObject(it) }
      .filter { task ->
        if (task.optBoolean("done", false)) return@filter false
        val ms = parseDate(task.optString("dueAt"))
        if (ms == Long.MAX_VALUE) return@filter false
        val c = Calendar.getInstance().apply { timeInMillis = ms }
        c.get(Calendar.YEAR) == todayYear && c.get(Calendar.DAY_OF_YEAR) == todayDay
      }
      .sortedBy { parseDate(it.optString("dueAt")) }

    val now = System.currentTimeMillis()
    v.setTextViewText(
      R.id.pv_rem_badge,
      if (todaysTasks.isEmpty()) "Clear" else "${todaysTasks.size} Due"
    )

    if (todaysTasks.isEmpty()) {
      v.setViewVisibility(R.id.pv_rem_list, View.GONE)
      v.setViewVisibility(R.id.pv_rem_empty, View.VISIBLE)
      v.setTextViewText(R.id.pv_rem_empty_title, "No reminders today")
      v.setTextViewText(R.id.pv_rem_empty_sub, "You're all caught up")
      return
    }

    v.setViewVisibility(R.id.pv_rem_list, View.VISIBLE)
    v.setViewVisibility(R.id.pv_rem_empty, View.GONE)

    val rowIds = arrayOf(
      Triple(R.id.pv_rem_row1, R.id.pv_rem_time1, Pair(R.id.pv_rem_title1, R.id.pv_rem_contact1)),
      Triple(R.id.pv_rem_row2, R.id.pv_rem_time2, Pair(R.id.pv_rem_title2, R.id.pv_rem_contact2)),
      Triple(R.id.pv_rem_row3, R.id.pv_rem_time3, Pair(R.id.pv_rem_title3, R.id.pv_rem_contact3))
    )

    rowIds.forEachIndexed { idx, ids ->
      val task = todaysTasks.getOrNull(idx)
      val hideForSize = (idx == 1 && availH < 125) || (idx == 2 && availH < 175)
      if (task == null || hideForSize) {
        v.setViewVisibility(ids.first, View.GONE)
      } else {
        v.setViewVisibility(ids.first, View.VISIBLE)
        val ms = parseDate(task.optString("dueAt"))
        val overdue = ms < now
        v.setTextViewText(ids.second, formatTimeOnly(ms))
        v.setTextColor(ids.second, if (overdue) INK_WARN else Color.rgb(67, 56, 202))
        v.setTextViewText(ids.third.first, task.optString("title", "Reminder"))
        v.setTextColor(ids.third.first, INK)

        val contact = task.optString("contactName", "").trim()
        if (contact.isNotEmpty()) {
          v.setViewVisibility(ids.third.second, View.VISIBLE)
          v.setTextViewText(ids.third.second, contact)
        } else {
          v.setViewVisibility(ids.third.second, View.GONE)
        }
      }
    }
  }

  private fun renderPayments(v: RemoteViews, root: JSONObject, availH: Int) {
    if (root.optBoolean("locked", false)) {
      v.setTextViewText(R.id.pv_pay_badge, "Locked")
      v.setTextViewText(R.id.pv_pay_paid_val, "—")
      v.setTextViewText(R.id.pv_pay_pending_val, "—")
      v.setTextViewText(R.id.pv_pay_row1, "Unlock PattuVault once to refresh summary")
      v.setTextViewText(R.id.pv_pay_row2, "")
      return
    }

    val all = root.optJSONArray("money") ?: JSONArray()
    val todayCal = Calendar.getInstance()
    val todayYear = todayCal.get(Calendar.YEAR)
    val todayDay = todayCal.get(Calendar.DAY_OF_YEAR)

    var paidToday = 0.0
    var paidTotal = 0.0
    var pendingTotal = 0.0
    var totalTxns = 0
    val latestLines = mutableListOf<Pair<String, Int>>()

    for (i in 0 until all.length()) {
      val m = all.optJSONObject(i) ?: continue
      totalTxns++
      val amount = m.optDouble("amount", 0.0).coerceAtLeast(0.0)
      val payments = m.optJSONArray("payments") ?: JSONArray()
      var paidForEntry = 0.0
      for (j in 0 until payments.length()) {
        val p = payments.optJSONObject(j) ?: continue
        val amt = p.optDouble("amount", 0.0).coerceAtLeast(0.0)
        paidForEntry += amt
        val pMs = parseDate(p.optString("date"))
        if (pMs != Long.MAX_VALUE) {
          val c = Calendar.getInstance().apply { timeInMillis = pMs }
          if (c.get(Calendar.YEAR) == todayYear && c.get(Calendar.DAY_OF_YEAR) == todayDay) {
            paidToday += amt
          }
        }
      }
      paidTotal += paidForEntry.coerceAtMost(amount)
      val remaining = (amount - paidForEntry).coerceAtLeast(0.0)
      pendingTotal += remaining

      if (latestLines.size < 2) {
        val person = m.optString("person", "Entry")
        val isLent = m.optString("kind") == "lent"
        val line = if (remaining > 0.0) {
          val tag = if (isLent) "Receive" else "Pay"
          "$person · $tag ${formatInr(remaining)}"
        } else {
          "$person · Settled ${formatInr(amount)}"
        }
        val color = if (remaining <= 0.0) INK_OK else if (!isLent) INK_WARN else INK
        latestLines.add(line to color)
      }
    }

    v.setTextViewText(R.id.pv_pay_badge, "$totalTxns txns")
    if (paidToday > 0.0) {
      v.setTextViewText(R.id.pv_pay_paid_label, "PAID TODAY")
      v.setTextViewText(R.id.pv_pay_paid_val, formatInr(paidToday))
    } else {
      v.setTextViewText(R.id.pv_pay_paid_label, "TOTAL PAID")
      v.setTextViewText(R.id.pv_pay_paid_val, formatInr(paidTotal))
    }
    v.setTextViewText(R.id.pv_pay_pending_val, formatInr(pendingTotal))

    if (availH < 125) {
      v.setViewVisibility(R.id.pv_pay_rows, View.GONE)
    } else {
      v.setViewVisibility(R.id.pv_pay_rows, View.VISIBLE)
      val r1 = latestLines.getOrNull(0)
      val r2 = latestLines.getOrNull(1)
      v.setTextViewText(R.id.pv_pay_row1, r1?.first ?: "No payment entries yet")
      v.setTextColor(R.id.pv_pay_row1, r1?.second ?: INK_MUTED)
      if (r2 != null && availH >= 155) {
        v.setViewVisibility(R.id.pv_pay_row2, View.VISIBLE)
        v.setTextViewText(R.id.pv_pay_row2, r2.first)
        v.setTextColor(R.id.pv_pay_row2, r2.second)
      } else {
        v.setViewVisibility(R.id.pv_pay_row2, View.GONE)
      }
    }
  }

  private fun renderSummary(v: RemoteViews, root: JSONObject, availH: Int) {
    val tasks = root.optJSONArray("tasks") ?: JSONArray()
    val todayCal = Calendar.getInstance()
    val todayYear = todayCal.get(Calendar.YEAR)
    val todayDay = todayCal.get(Calendar.DAY_OF_YEAR)
    var todayCount = 0
    for (i in 0 until tasks.length()) {
      val t = tasks.optJSONObject(i) ?: continue
      if (t.optBoolean("done", false)) continue
      val ms = parseDate(t.optString("dueAt"))
      if (ms != Long.MAX_VALUE) {
        val c = Calendar.getInstance().apply { timeInMillis = ms }
        if (c.get(Calendar.YEAR) == todayYear && c.get(Calendar.DAY_OF_YEAR) == todayDay) todayCount++
      }
    }

    val money = root.optJSONArray("money") ?: JSONArray()
    var pendingAmt = 0.0
    for (i in 0 until money.length()) {
      val m = money.optJSONObject(i) ?: continue
      val amt = m.optDouble("amount", 0.0)
      val pays = m.optJSONArray("payments") ?: JSONArray()
      var paid = 0.0
      for (j in 0 until pays.length()) paid += pays.optJSONObject(j)?.optDouble("amount", 0.0) ?: 0.0
      pendingAmt += (amt - paid).coerceAtLeast(0.0)
    }

    val storage = root.optJSONObject("storage")
    val filesCount = storage?.optInt("filesCount", 0) ?: 0
    val used = formatBytes(storage?.optDouble("usedBytes", 0.0) ?: 0.0)

    v.setTextViewText(R.id.pv_summary_row1, "Storage: $used ($filesCount files)")
    v.setTextViewText(R.id.pv_summary_row2, "Today's reminders: $todayCount scheduled")
    v.setTextViewText(R.id.pv_summary_row3, "Pending payments: ${formatInr(pendingAmt)}")
    v.setViewVisibility(R.id.pv_summary_row3, if (availH < 130) View.GONE else View.VISIBLE)
  }

  private fun renderVoice(context: Context, v: RemoteViews, availH: Int) {
    val status = LadduNativeStore.getVoiceStatus(context)
    val reply = LadduNativeStore.getVoiceReply(context).trim()
    val cfg = LadduNativeStore.loadConfig(context)
    val keyReady = cfg != null && cfg.apiKey.isNotBlank()

    val pillText = when {
      !keyReady -> "Setup"
      status == "listening" -> "Listening…"
      status == "processing" -> "Thinking…"
      else -> "Ready"
    }
    v.setTextViewText(R.id.pv_voice_status_pill, pillText)

    val replyText = when {
      !keyReady -> "Add an AI key in PattuVault → Profile → AI Assistant"
      status == "listening" -> "Listening to your voice…"
      status == "processing" -> "Thinking about your request…"
      reply.isNotEmpty() -> reply
      else -> "Say \"Naalaiku 7 mani alarm vai\" or \"Arun ku 500 kuduthen\""
    }
    v.setTextViewText(R.id.pv_voice_reply, replyText)
    v.setViewVisibility(R.id.pv_voice_reply, if (availH < 115) View.GONE else View.VISIBLE)
    v.setTextViewText(
      R.id.pv_voice_cta_label,
      when (status) {
        "listening" -> "Listening…"
        "processing" -> "Processing…"
        else -> "Speak with Laddu"
      }
    )
  }

  private fun formatInr(value: Double): String {
    val nf = NumberFormat.getNumberInstance(Locale("en", "IN")).apply {
      maximumFractionDigits = 0
    }
    return "₹${nf.format(value)}"
  }

  private fun formatBytes(bytes: Double): String {
    if (bytes <= 0.0) return "0 B"
    val kb = 1024.0
    val mb = kb * 1024.0
    val gb = mb * 1024.0
    val tb = gb * 1024.0
    return when {
      bytes < kb -> "${bytes.toInt()} B"
      bytes < mb -> String.format(Locale.US, "%.1f KB", bytes / kb)
      bytes < gb -> String.format(Locale.US, "%.1f MB", bytes / mb)
      bytes < tb -> String.format(Locale.US, "%.2f GB", bytes / gb)
      else -> String.format(Locale.US, "%.2f TB", bytes / tb)
    }
  }

  private fun parseDate(value: String): Long {
    if (value.isBlank()) return Long.MAX_VALUE
    val utcPatterns = listOf(
      "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
      "yyyy-MM-dd'T'HH:mm:ssXXX",
      "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
      "yyyy-MM-dd'T'HH:mm:ss'Z'"
    )
    for (pattern in utcPatterns) {
      try {
        val format = SimpleDateFormat(pattern, Locale.US)
        format.timeZone = TimeZone.getTimeZone("UTC")
        return format.parse(value)?.time ?: continue
      } catch (_: Exception) { }
    }
    val localPatterns = listOf("yyyy-MM-dd HH:mm", "yyyy-MM-dd")
    for (pattern in localPatterns) {
      try {
        val format = SimpleDateFormat(pattern, Locale.US)
        return format.parse(value)?.time ?: continue
      } catch (_: Exception) { }
    }
    return Long.MAX_VALUE
  }

  private fun formatTimeOnly(ms: Long): String = try {
    SimpleDateFormat("h:mm a", Locale.getDefault()).format(Date(ms))
  } catch (_: Exception) {
    ""
  }
}
