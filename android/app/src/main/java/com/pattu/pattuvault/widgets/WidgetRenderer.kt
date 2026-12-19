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
  private val INDIGO = Color.rgb(79, 70, 229)
  private val SKY = Color.rgb(14, 165, 233)
  private val EMERALD = Color.rgb(16, 185, 129)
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
          // Launch ONLY the floating home voice overlay activity in its own task (never MainActivity).
          val voiceIntent = Intent(context, LadduVoiceActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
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
      // Storage, Reminder, Payment, and Overview widgets deliberately have ZERO PendingIntents (never open PattuVault).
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
    val docsCount = storage?.optInt("docsCount", (filesCount - photosCount - videosCount).coerceAtLeast(0)) ?: 0
    val otherCount = storage?.optInt("otherCount", 0) ?: 0
    val backedUpCount = storage?.optInt("backedUpCount", 0) ?: 0
    val filesTabCount = docsCount + otherCount

    v.setTextViewText(R.id.pv_storage_badge, "${formatBytes(capBytes)} Cap")
    v.setTextViewText(R.id.pv_storage_used, formatBytes(usedBytes))
    v.setTextViewText(R.id.pv_storage_total, "of ${formatBytes(capBytes)} total")
    v.setTextViewText(R.id.pv_storage_avail, formatBytes(availBytes))
    v.setTextViewText(R.id.pv_storage_count, filesCount.toString())
    v.setTextViewText(
      R.id.pv_storage_meta,
      "Photos $photosCount  ·  Videos $videosCount  ·  Files $filesTabCount  ·  $backedUpCount synced"
    )
    v.setViewVisibility(R.id.pv_storage_meta, if (availH < 135) View.GONE else View.VISIBLE)
    v.setImageViewBitmap(
      R.id.pv_storage_ring,
      createStorageRingBitmap(context, usedBytes, capBytes, photosCount, videosCount, filesTabCount)
    )
  }

  private fun createStorageRingBitmap(
    context: Context,
    usedBytes: Double,
    totalBytes: Double,
    photosCount: Int,
    videosCount: Int,
    docsCount: Int
  ): Bitmap {
    val density = context.resources.displayMetrics.density
    val sizePx = (96f * density).toInt().coerceAtLeast(180)
    val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bmp)

    val stroke = sizePx * 0.12f
    val pad = stroke / 2f + 6f
    val rect = RectF(pad, pad, sizePx - pad, sizePx - pad)

    val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = stroke
      color = Color.argb(120, 255, 255, 255)
    }
    canvas.drawArc(rect, 0f, 360f, false, trackPaint)

    val rawFraction = if (totalBytes > 0.0) (usedBytes / totalBytes).coerceIn(0.0, 1.0) else 0.0
    val totalSweep = when {
      usedBytes <= 0.0 -> 0f
      rawFraction * 360.0 < 14.0 -> 14f
      else -> (rawFraction * 360.0).toFloat()
    }
    if (totalSweep > 0f) {
      val sumCount = (photosCount + videosCount + docsCount).coerceAtLeast(1).toFloat()
      val segs = listOf(
        Pair(photosCount / sumCount, INDIGO),
        Pair(videosCount / sumCount, SKY),
        Pair(docsCount / sumCount, EMERALD)
      ).filter { it.first > 0f }

      val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = stroke
        strokeCap = Paint.Cap.ROUND
      }
      if (segs.isEmpty()) {
        paint.color = INDIGO
        canvas.drawArc(rect, -90f, totalSweep, false, paint)
      } else {
        var angle = -90f
        segs.forEach { (frac, color) ->
          val sw = (totalSweep * frac).coerceAtLeast(4f)
          paint.color = color
          canvas.drawArc(rect, angle, sw, false, paint)
          angle += sw
        }
      }
    }

    val pctLabel = when {
      usedBytes <= 0.0 -> "0%"
      rawFraction * 100.0 < 0.01 -> "<0.01%"
      rawFraction * 100.0 < 1.0 -> String.format(Locale.US, "%.2f%%", rawFraction * 100.0)
      rawFraction * 100.0 < 10.0 -> String.format(Locale.US, "%.1f%%", rawFraction * 100.0)
      else -> String.format(Locale.US, "%.0f%%", rawFraction * 100.0)
    }

    val pctPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = INK
      textSize = if (pctLabel.length > 5) sizePx * 0.165f else sizePx * 0.21f
      typeface = Typeface.DEFAULT_BOLD
      textAlign = Paint.Align.CENTER
    }
    val subPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = INK_MUTED
      textSize = sizePx * 0.11f
      typeface = Typeface.DEFAULT_BOLD
      textAlign = Paint.Align.CENTER
    }
    val cx = sizePx / 2f
    val cy = sizePx / 2f
    canvas.drawText(pctLabel, cx, cy + pctPaint.textSize * 0.16f, pctPaint)
    canvas.drawText("USED", cx, cy + pctPaint.textSize * 0.90f, subPaint)
    return bmp
  }

  private fun renderTodayReminders(v: RemoteViews, root: JSONObject, availH: Int) {
    val todayLabel = SimpleDateFormat("EEE, dd MMM", Locale.getDefault()).format(Date())
    v.setTextViewText(R.id.pv_rem_date, todayLabel)

    val all = root.optJSONArray("tasks") ?: JSONArray()
    val todayCal = Calendar.getInstance()
    val todayYear = todayCal.get(Calendar.YEAR)
    val todayDay = todayCal.get(Calendar.DAY_OF_YEAR)

    val openTasks = (0 until all.length()).mapNotNull { all.optJSONObject(it) }
      .filter { !it.optBoolean("done", false) }
      .sortedBy { parseDate(it.optString("dueAt")) }

    val todaysTasks = openTasks.filter { task ->
      val ms = parseDate(task.optString("dueAt"))
      if (ms == Long.MAX_VALUE) return@filter false
      val c = Calendar.getInstance().apply { timeInMillis = ms }
      c.get(Calendar.YEAR) == todayYear && c.get(Calendar.DAY_OF_YEAR) == todayDay
    }

    val showingUpcomingFallback = todaysTasks.isEmpty() && openTasks.isNotEmpty()
    val displayList = if (todaysTasks.isNotEmpty()) todaysTasks else openTasks
    v.setTextViewText(
      R.id.pv_rem_heading,
      if (showingUpcomingFallback) "Upcoming Reminders" else "Today's Reminders"
    )

    val now = System.currentTimeMillis()
    v.setTextViewText(
      R.id.pv_rem_badge,
      when {
        todaysTasks.isNotEmpty() -> "${todaysTasks.size} Today"
        openTasks.isNotEmpty() -> "${openTasks.size} Open"
        else -> "Clear"
      }
    )

    if (displayList.isEmpty()) {
      v.setViewVisibility(R.id.pv_rem_list, View.GONE)
      v.setViewVisibility(R.id.pv_rem_empty, View.VISIBLE)
      v.setTextViewText(R.id.pv_rem_empty_title, "All clear for today")
      v.setTextViewText(R.id.pv_rem_empty_sub, "No reminders scheduled")
      return
    }

    v.setViewVisibility(R.id.pv_rem_list, View.VISIBLE)
    v.setViewVisibility(R.id.pv_rem_empty, View.GONE)

    data class RemSlot(val row: Int, val bar: Int, val title: Int, val contact: Int, val time: Int)
    val slots = arrayOf(
      RemSlot(R.id.pv_rem_row1, R.id.pv_rem_bar1, R.id.pv_rem_title1, R.id.pv_rem_contact1, R.id.pv_rem_time1),
      RemSlot(R.id.pv_rem_row2, R.id.pv_rem_bar2, R.id.pv_rem_title2, R.id.pv_rem_contact2, R.id.pv_rem_time2),
      RemSlot(R.id.pv_rem_row3, R.id.pv_rem_bar3, R.id.pv_rem_title3, R.id.pv_rem_contact3, R.id.pv_rem_time3),
      RemSlot(R.id.pv_rem_row4, R.id.pv_rem_bar4, R.id.pv_rem_title4, R.id.pv_rem_contact4, R.id.pv_rem_time4),
      RemSlot(R.id.pv_rem_row5, R.id.pv_rem_bar5, R.id.pv_rem_title5, R.id.pv_rem_contact5, R.id.pv_rem_time5)
    )
    val paletteBars = intArrayOf(
      R.drawable.pv_widget_bar_accent,
      R.drawable.pv_widget_bar_emerald,
      R.drawable.pv_widget_bar_amber,
      R.drawable.pv_widget_bar_sky,
      R.drawable.pv_widget_bar_accent
    )
    val paletteColors = intArrayOf(
      Color.rgb(67, 56, 202),
      Color.rgb(5, 150, 105),
      Color.rgb(217, 119, 6),
      Color.rgb(2, 132, 199),
      Color.rgb(79, 70, 229)
    )

    slots.forEachIndexed { idx, slot ->
      val task = displayList.getOrNull(idx)
      val hideForSize =
        (idx == 2 && availH < 145) ||
        (idx == 3 && availH < 195) ||
        (idx == 4 && availH < 245)
      if (task == null || hideForSize) {
        v.setViewVisibility(slot.row, View.GONE)
      } else {
        v.setViewVisibility(slot.row, View.VISIBLE)
        val ms = parseDate(task.optString("dueAt"))
        val overdue = ms != Long.MAX_VALUE && ms < now
        val cat = task.optString("category", "")
        val colorIdx = when (cat) {
          "pay" -> 1
          "meeting" -> 2
          "call" -> 3
          else -> idx % paletteBars.size
        }
        v.setImageViewResource(
          slot.bar,
          if (overdue) R.drawable.pv_widget_bar_warn else paletteBars[colorIdx]
        )
        v.setTextViewText(slot.title, task.optString("title", "Reminder"))
        v.setTextColor(slot.title, INK)
        val timeText = if (showingUpcomingFallback && ms != Long.MAX_VALUE) {
          SimpleDateFormat("dd MMM · h:mm a", Locale.getDefault()).format(Date(ms))
        } else {
          formatTimeOnly(ms)
        }
        v.setTextViewText(slot.time, timeText)
        v.setTextColor(slot.time, if (overdue) INK_WARN else paletteColors[colorIdx])

        val contact = task.optString("contactName", "").trim()
        if (contact.isNotEmpty()) {
          v.setViewVisibility(slot.contact, View.VISIBLE)
          v.setTextViewText(slot.contact, contact)
        } else {
          v.setViewVisibility(slot.contact, View.GONE)
        }
      }
    }
  }

  private fun renderPayments(v: RemoteViews, root: JSONObject, availH: Int) {
    val all = root.optJSONArray("money") ?: JSONArray()
    var toReceiveTotal = 0.0
    var receiveOpenCount = 0
    var toPayTotal = 0.0
    var payOpenCount = 0
    var totalTxns = 0
    val rowItems = mutableListOf<Triple<String, String, Int>>() // leftLabel, rightAmt, kindFlag (1=receive, -1=pay, 0=settled)

    for (i in 0 until all.length()) {
      val m = all.optJSONObject(i) ?: continue
      totalTxns++
      val amount = m.optDouble("amount", 0.0).coerceAtLeast(0.0)
      val payments = m.optJSONArray("payments") ?: JSONArray()
      var paidForEntry = 0.0
      for (j in 0 until payments.length()) {
        val p = payments.optJSONObject(j) ?: continue
        paidForEntry += p.optDouble("amount", 0.0).coerceAtLeast(0.0)
      }
      val remaining = (amount - paidForEntry).coerceAtLeast(0.0)
      val isLent = m.optString("kind") == "lent"
      if (remaining > 0.0) {
        if (isLent) {
          toReceiveTotal += remaining
          receiveOpenCount++
        } else {
          toPayTotal += remaining
          payOpenCount++
        }
      }

      if (rowItems.size < 4) {
        val person = m.optString("person", "Entry")
        if (remaining > 0.0) {
          val tag = if (isLent) "Receive" else "Pay"
          rowItems.add(Triple("$person · $tag", formatInr(remaining), if (isLent) 1 else -1))
        } else {
          rowItems.add(Triple("$person · Settled", formatInr(amount), 0))
        }
      }
    }

    v.setTextViewText(R.id.pv_pay_badge, "$totalTxns ${if (totalTxns == 1) "entry" else "entries"}")
    v.setTextViewText(R.id.pv_pay_paid_label, "TO RECEIVE")
    v.setTextViewText(R.id.pv_pay_paid_val, formatInr(toReceiveTotal))
    v.setTextViewText(R.id.pv_pay_paid_sub, "$receiveOpenCount open")
    v.setTextViewText(R.id.pv_pay_pending_val, formatInr(toPayTotal))
    v.setTextViewText(R.id.pv_pay_pending_sub, "$payOpenCount open")

    if (availH < 120) {
      v.setViewVisibility(R.id.pv_pay_rows, View.GONE)
      return
    }
    v.setViewVisibility(R.id.pv_pay_rows, View.VISIBLE)

    data class PaySlot(val box: Int, val bar: Int, val left: Int, val right: Int)
    val slots = arrayOf(
      PaySlot(R.id.pv_pay_row1_box, R.id.pv_pay_bar1, R.id.pv_pay_l1, R.id.pv_pay_r1),
      PaySlot(R.id.pv_pay_row2_box, R.id.pv_pay_bar2, R.id.pv_pay_l2, R.id.pv_pay_r2),
      PaySlot(R.id.pv_pay_row3_box, R.id.pv_pay_bar3, R.id.pv_pay_l3, R.id.pv_pay_r3),
      PaySlot(R.id.pv_pay_row4_box, R.id.pv_pay_bar4, R.id.pv_pay_l4, R.id.pv_pay_r4)
    )

    if (rowItems.isEmpty()) {
      v.setViewVisibility(R.id.pv_pay_row1_box, View.VISIBLE)
      v.setImageViewResource(R.id.pv_pay_bar1, R.drawable.pv_widget_bar_sky)
      v.setTextViewText(R.id.pv_pay_l1, "No money entries yet")
      v.setTextViewText(R.id.pv_pay_r1, "")
      for (idx in 1 until slots.size) v.setViewVisibility(slots[idx].box, View.GONE)
      return
    }

    slots.forEachIndexed { idx, slot ->
      val item = rowItems.getOrNull(idx)
      val hideForSize =
        (idx == 1 && availH < 155) ||
        (idx == 2 && availH < 195) ||
        (idx == 3 && availH < 235)
      if (item == null || hideForSize) {
        v.setViewVisibility(slot.box, View.GONE)
      } else {
        v.setViewVisibility(slot.box, View.VISIBLE)
        v.setTextViewText(slot.left, item.first)
        v.setTextViewText(slot.right, item.second)
        val (barRes, amtColor) = when (item.third) {
          1 -> R.drawable.pv_widget_bar_emerald to INK_OK
          -1 -> R.drawable.pv_widget_bar_warn to INK_WARN
          else -> R.drawable.pv_widget_bar_sky to INK_MUTED
        }
        v.setImageViewResource(slot.bar, barRes)
        v.setTextColor(slot.right, amtColor)
      }
    }
  }

  private fun renderSummary(v: RemoteViews, root: JSONObject, availH: Int) {
    val tasks = root.optJSONArray("tasks") ?: JSONArray()
    val todayCal = Calendar.getInstance()
    val todayYear = todayCal.get(Calendar.YEAR)
    val todayDay = todayCal.get(Calendar.DAY_OF_YEAR)
    var todayCount = 0
    var nextTaskTitle = ""
    var nextTaskMs = Long.MAX_VALUE
    for (i in 0 until tasks.length()) {
      val t = tasks.optJSONObject(i) ?: continue
      if (t.optBoolean("done", false)) continue
      val ms = parseDate(t.optString("dueAt"))
      if (ms != Long.MAX_VALUE) {
        if (ms < nextTaskMs) {
          nextTaskMs = ms
          nextTaskTitle = t.optString("title", "Reminder")
        }
        val c = Calendar.getInstance().apply { timeInMillis = ms }
        if (c.get(Calendar.YEAR) == todayYear && c.get(Calendar.DAY_OF_YEAR) == todayDay) todayCount++
      }
    }

    val money = root.optJSONArray("money") ?: JSONArray()
    var pendingAmt = 0.0
    var receiveAmt = 0.0
    var payAmt = 0.0
    for (i in 0 until money.length()) {
      val m = money.optJSONObject(i) ?: continue
      val amt = m.optDouble("amount", 0.0)
      val pays = m.optJSONArray("payments") ?: JSONArray()
      var paid = 0.0
      for (j in 0 until pays.length()) paid += pays.optJSONObject(j)?.optDouble("amount", 0.0) ?: 0.0
      val rem = (amt - paid).coerceAtLeast(0.0)
      pendingAmt += rem
      if (m.optString("kind") == "lent") receiveAmt += rem else payAmt += rem
    }

    val storage = root.optJSONObject("storage")
    val usedBytes = (storage?.optDouble("usedBytes", 0.0) ?: 0.0).coerceAtLeast(0.0)
    val capBytes = storage?.optDouble("capBytes", 0.0)?.takeIf { it > 0.0 } ?: DEFAULT_CAP_BYTES
    val availBytes = (capBytes - usedBytes).coerceAtLeast(0.0)
    val filesCount = storage?.optInt("filesCount", 0) ?: 0
    val photosCount = storage?.optInt("photosCount", 0) ?: 0
    val videosCount = storage?.optInt("videosCount", 0) ?: 0
    val docsCount = storage?.optInt("docsCount", (filesCount - photosCount - videosCount).coerceAtLeast(0)) ?: 0
    val otherCount = storage?.optInt("otherCount", 0) ?: 0
    val backedUpCount = storage?.optInt("backedUpCount", 0) ?: 0

    v.setTextViewText(R.id.pv_summary_row1, formatBytes(usedBytes))
    v.setTextViewText(R.id.pv_summary_row2, "$todayCount due")
    v.setTextViewText(R.id.pv_summary_row3, formatInr(pendingAmt))
    v.setTextViewText(R.id.pv_summary_badge, "$filesCount items")

    if (availH >= 135) {
      v.setViewVisibility(R.id.pv_sum_expand_volume, View.VISIBLE)
      v.setTextViewText(R.id.pv_sum_vol_title, "Volume · ${formatBytes(availBytes)} Free")
      v.setTextViewText(R.id.pv_sum_vol_backed, "$backedUpCount/$filesCount synced")
      v.setTextViewText(R.id.pv_sum_c_photos, "$photosCount Photos")
      v.setTextViewText(R.id.pv_sum_c_videos, "$videosCount Videos")
      v.setTextViewText(R.id.pv_sum_c_docs, "${docsCount + otherCount} Files")
    } else {
      v.setViewVisibility(R.id.pv_sum_expand_volume, View.GONE)
    }

    if (availH >= 185) {
      v.setViewVisibility(R.id.pv_sum_expand_details, View.VISIBLE)
      val nextLabel = if (nextTaskTitle.isNotBlank()) {
        "Next: $nextTaskTitle · ${formatTimeOnly(nextTaskMs)}"
      } else {
        "Next: All reminders clear"
      }
      v.setTextViewText(R.id.pv_sum_next_rem, nextLabel)
      v.setTextViewText(
        R.id.pv_sum_money_line,
        "Receive ${formatInr(receiveAmt)}  ·  Pay ${formatInr(payAmt)}"
      )
    } else {
      v.setViewVisibility(R.id.pv_sum_expand_details, View.GONE)
    }
  }

  private fun renderVoice(context: Context, v: RemoteViews, availH: Int) {
    val status = LadduNativeStore.getVoiceStatus(context)
    val reply = LadduNativeStore.getVoiceReply(context).trim()
    val cfg = LadduNativeStore.loadConfig(context)
    val keyReady = cfg != null && cfg.apiKey.isNotBlank()

    val pillText = when {
      !keyReady -> "Setup"
      status == "listening" -> "Listening"
      status == "processing" -> "Thinking"
      else -> "Ready"
    }
    v.setTextViewText(R.id.pv_voice_status_pill, pillText)

    val replyText = when {
      !keyReady -> "Connect your AI key in PattuVault → Profile → AI Assistant"
      status == "listening" -> "Listening to your voice…"
      status == "processing" -> "Thinking about your request…"
      reply.isNotEmpty() -> reply
      else -> "Say \"Naalaiku 7 mani alarm vai\" or \"Arun ku 500 kuduthen\""
    }
    v.setTextViewText(R.id.pv_voice_reply, replyText)
    v.setViewVisibility(R.id.pv_voice_reply, if (availH < 120) View.GONE else View.VISIBLE)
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
