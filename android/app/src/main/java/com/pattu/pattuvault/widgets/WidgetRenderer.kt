package com.pattu.pattuvault.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.view.View
import android.widget.RemoteViews
import com.pattu.pattuvault.R
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object WidgetRenderer {
  const val ACTION_WIDGET_ACTION = "com.pattu.pattuvault.WIDGET_ACTION"
  const val EXTRA_WIDGET_ID = "pv_widget_id"
  const val EXTRA_WIDGET_KIND = "pv_widget_kind"
  const val EXTRA_OP = "pv_widget_op"

  private const val OP_NEXT = "next"
  private const val OP_PREV = "prev"
  private const val OP_REFRESH = "refresh"
  private const val OP_PRIVACY = "privacy"

  private val INK = Color.rgb(30, 41, 59)
  private val INK_OK = Color.rgb(5, 150, 105)
  private val INK_WARN = Color.rgb(220, 38, 38)
  private val INK_MUTED = Color.rgb(100, 116, 139)

  private fun data(context: Context): JSONObject = try {
    JSONObject(context.getSharedPreferences("pattuvault_widget_data", 0).getString("payload", "{}") ?: "{}")
  } catch (_: Exception) {
    JSONObject()
  }

  private fun statePrefs(context: Context) =
    context.getSharedPreferences("pattuvault_widget_ui", Context.MODE_PRIVATE)

  private fun providerFor(kind: String): Class<*> = when (kind) {
    "reminders" -> ReminderWidgetProvider::class.java
    "payments" -> PaymentWidgetProvider::class.java
    "quick" -> QuickActionsWidgetProvider::class.java
    "voice" -> VoiceWidgetProvider::class.java
    else -> DashboardWidgetProvider::class.java
  }

  fun handleAction(context: Context, intent: Intent) {
    val widgetId = intent.getIntExtra(EXTRA_WIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    val kind = intent.getStringExtra(EXTRA_WIDGET_KIND) ?: "dashboard"
    val op = intent.getStringExtra(EXTRA_OP) ?: OP_NEXT
    val prefs = statePrefs(context)
    val pageKey = "page_$widgetId"
    val curPage = prefs.getInt(pageKey, 0)

    when (op) {
      OP_NEXT -> prefs.edit().putInt(pageKey, curPage + 1).apply()
      OP_PREV -> prefs.edit().putInt(pageKey, curPage - 1).apply()
      OP_PRIVACY -> {
        val masked = prefs.getBoolean("masked_$widgetId", false)
        prefs.edit().putBoolean("masked_$widgetId", !masked).apply()
      }
      OP_REFRESH -> Unit
    }

    val manager = AppWidgetManager.getInstance(context)
    if (widgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
      refresh(context, manager, intArrayOf(widgetId), kind)
    } else {
      refreshAll(context)
    }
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
    val root = data(context)
    val prefs = statePrefs(context)
    ids.forEach { id ->
      val page = prefs.getInt("page_$id", 0)
      val masked = prefs.getBoolean("masked_$id", false)
      val views = RemoteViews(context.packageName, R.layout.pv_widget_glass)

      views.setTextViewText(R.id.pv_widget_btn_privacy, if (masked) "🔒" else "👁")

      if (masked) {
        base(v = views, icon = "🔒", title = "PattuVault Hidden", badge = "MASKED", subtitle = "Private details masked on Home screen")
        rows(
          views,
          listOf(
            Pair("••• Reminders, Payments & Cloud safe", INK_MUTED),
            Pair("Tap 👁 above to reveal details", INK),
            Pair("Stays on Home screen — never opens app", INK_MUTED)
          )
        )
        views.setTextViewText(R.id.pv_widget_footer, "Privacy mask on · Tap 👁 to show")
      } else {
        when (kind) {
          "reminders" -> renderReminders(views, root, page)
          "payments" -> renderPayments(views, root, page)
          "voice" -> renderVoice(views, root, page)
          else -> renderDashboardOrQuick(views, root, kind, page)
        }
      }

      // All clicks stay strictly inside the widget (Broadcast only — never launch MainActivity).
      views.setOnClickPendingIntent(R.id.pv_widget_root, actionPending(context, id, kind, OP_NEXT))
      views.setOnClickPendingIntent(R.id.pv_widget_btn_next, actionPending(context, id, kind, OP_NEXT))
      views.setOnClickPendingIntent(R.id.pv_widget_btn_prev, actionPending(context, id, kind, OP_PREV))
      views.setOnClickPendingIntent(R.id.pv_widget_btn_refresh, actionPending(context, id, kind, OP_REFRESH))
      views.setOnClickPendingIntent(R.id.pv_widget_btn_privacy, actionPending(context, id, kind, OP_PRIVACY))

      val options = manager.getAppWidgetOptions(id)
      val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 180)
      views.setViewVisibility(R.id.pv_widget_row2, if (height < 115) View.GONE else View.VISIBLE)
      views.setViewVisibility(R.id.pv_widget_row3, if (height < 155) View.GONE else View.VISIBLE)
      manager.updateAppWidget(id, views)
    }
  }

  private fun actionPending(context: Context, widgetId: Int, kind: String, op: String): PendingIntent {
    val intent = Intent(context, providerFor(kind)).apply {
      action = ACTION_WIDGET_ACTION
      putExtra(EXTRA_WIDGET_ID, widgetId)
      putExtra(EXTRA_WIDGET_KIND, kind)
      putExtra(EXTRA_OP, op)
    }
    return PendingIntent.getBroadcast(
      context,
      "$kind:$widgetId:$op".hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun base(v: RemoteViews, icon: String, title: String, badge: String, subtitle: String) {
    v.setTextViewText(R.id.pv_widget_icon, icon)
    v.setTextViewText(R.id.pv_widget_title, title)
    v.setTextViewText(R.id.pv_widget_badge, badge)
    v.setTextViewText(R.id.pv_widget_subtitle, subtitle)
  }

  private fun rows(v: RemoteViews, lines: List<Pair<String, Int>>) {
    val ids = intArrayOf(R.id.pv_widget_row1, R.id.pv_widget_row2, R.id.pv_widget_row3)
    ids.forEachIndexed { index, viewId ->
      val line = lines.getOrNull(index)
      v.setTextViewText(viewId, line?.first ?: "")
      v.setTextColor(viewId, line?.second ?: INK)
    }
  }

  private fun renderDashboardOrQuick(v: RemoteViews, root: JSONObject, kind: String, rawPage: Int) {
    val viewIdx = ((rawPage % 3) + 3) % 3
    when (viewIdx) {
      0 -> {
        val tasks = root.optJSONArray("tasks") ?: JSONArray()
        var pendingCount = 0
        for (i in 0 until tasks.length()) {
          if (tasks.optJSONObject(i)?.optBoolean("done", false) == false) pendingCount++
        }
        val money = root.optJSONArray("money") ?: JSONArray()
        val storage = root.optJSONObject("storage")
        val filesCount = storage?.optInt("filesCount", 0) ?: 0
        val usedStr = formatBytes(storage?.optDouble("usedBytes", 0.0) ?: 0.0)
        base(
          v,
          if (kind == "quick") "✨" else "🏠",
          if (kind == "quick") "Quick Overview" else "Dashboard",
          "1 / 3",
          "Private • Live Widget"
        )
        rows(
          v,
          listOf(
            Pair("☁️  Storage: $filesCount files · $usedStr used", INK),
            Pair("⏰  Reminders: $pendingCount pending", if (pendingCount > 0) INK_OK else INK_MUTED),
            Pair("💳  Money records: ${money.length()} tracked", INK)
          )
        )
        v.setTextViewText(R.id.pv_widget_footer, "Tap card or ‹ › for Reminders & Payments")
      }
      1 -> renderReminders(v, root, 0, "2 / 3")
      else -> renderPayments(v, root, 0, "3 / 3")
    }
  }

  private fun renderReminders(v: RemoteViews, root: JSONObject, rawPage: Int, customBadge: String? = null) {
    if (root.optBoolean("locked", false)) {
      base(v, "🔒", "Reminders", "LOCKED", "Unlock PattuVault once to refresh")
      rows(v, listOf(Pair("Your reminders stay private while locked", INK_MUTED)))
      v.setTextViewText(R.id.pv_widget_footer, "Tap 👁 to mask · Stays on Home screen")
      return
    }
    val all = root.optJSONArray("tasks") ?: JSONArray()
    val pending = (0 until all.length()).mapNotNull { all.optJSONObject(it) }
      .filter { !it.optBoolean("done", false) }
      .sortedBy { it.optString("dueAt") }
    val now = System.currentTimeMillis()
    val overdue = pending.count { parseDate(it.optString("dueAt")) < now }
    val pageCount = ((pending.size + 2) / 3).coerceAtLeast(1)
    val page = ((rawPage % pageCount) + pageCount) % pageCount
    val slice = pending.drop(page * 3).take(3)

    base(
      v,
      "⏰",
      "Reminders",
      customBadge ?: "${pending.size}",
      if (overdue > 0) "$overdue overdue • ${pending.size} pending" else "${pending.size} upcoming reminders"
    )
    val lines = slice.map { task ->
      val late = parseDate(task.optString("dueAt")) < now
      val alarm = task.optBoolean("alarm", false)
      val prefix = when {
        late -> "🔴 "
        alarm -> "🔔 "
        else -> "🟢 "
      }
      val time = formatDate(task.optString("dueAt"))
      Pair(
        "$prefix${task.optString("title", "Reminder")} · $time",
        if (late) INK_WARN else INK
      )
    }
    rows(v, if (lines.isEmpty()) listOf(Pair("✨ All caught up — no pending reminders", INK_OK)) else lines)
    v.setTextViewText(
      R.id.pv_widget_footer,
      if (customBadge != null) "Tap › for Payments · Red = overdue" else "Page ${page + 1}/$pageCount · Tap ‹ › to browse"
    )
  }

  private fun renderPayments(v: RemoteViews, root: JSONObject, rawPage: Int, customBadge: String? = null) {
    if (root.optBoolean("locked", false)) {
      base(v, "🔒", "Payments", "LOCKED", "Unlock PattuVault once to refresh")
      rows(v, listOf(Pair("Your payment records stay private while locked", INK_MUTED)))
      v.setTextViewText(R.id.pv_widget_footer, "Tap 👁 to mask · Stays on Home screen")
      return
    }
    val all = root.optJSONArray("money") ?: JSONArray()
    var lent = 0.0
    var borrowed = 0.0
    val openEntries = mutableListOf<Pair<String, Int>>()
    for (i in 0 until all.length()) {
      val m = all.optJSONObject(i) ?: continue
      val payments = m.optJSONArray("payments") ?: JSONArray()
      var paid = 0.0
      for (j in 0 until payments.length()) paid += payments.optJSONObject(j)?.optDouble("amount", 0.0) ?: 0.0
      val remaining = (m.optDouble("amount", 0.0) - paid).coerceAtLeast(0.0)
      if (remaining <= 0) continue
      val isLent = m.optString("kind") == "lent"
      if (isLent) lent += remaining else borrowed += remaining
      val due = m.optString("dueDate")
      val late = due.isNotBlank() && parseDate(due) < System.currentTimeMillis()
      val tag = if (isLent) "↑ Receive" else "↓ Pay"
      openEntries.add(
        Pair(
          (if (late) "🔴 " else if (isLent) "🟢 " else "🟠 ") +
            "${m.optString("person", "Entry")} · $tag ₹${String.format(Locale.US, "%.0f", remaining)}",
          if (late) INK_WARN else INK
        )
      )
    }

    val pageCount = ((openEntries.size + 2) / 3).coerceAtLeast(1)
    val page = ((rawPage % pageCount) + pageCount) % pageCount
    val slice = openEntries.drop(page * 3).take(3)

    base(
      v,
      "💳",
      "Payment Tracker",
      customBadge ?: "${openEntries.size}",
      "Receive ₹${"%.0f".format(Locale.US, lent)}  •  Pay ₹${"%.0f".format(Locale.US, borrowed)}"
    )
    rows(v, if (slice.isEmpty()) listOf(Pair("🎉 No pending dues", INK_OK)) else slice)
    v.setTextViewText(
      R.id.pv_widget_footer,
      if (customBadge != null) "Tap › for Overview · Red = overdue" else "Page ${page + 1}/$pageCount · Tap ‹ › to browse"
    )
  }

  private fun renderVoice(v: RemoteViews, root: JSONObject, rawPage: Int) {
    val storage = root.optJSONObject("storage")
    val filesCount = storage?.optInt("filesCount", 0) ?: 0
    val backedUp = storage?.optInt("backedUpCount", 0) ?: 0
    val used = formatBytes(storage?.optDouble("usedBytes", 0.0) ?: 0.0)
    val card = ((rawPage % 2) + 2) % 2
    if (card == 0) {
      base(v, "☁️", "Cloud Storage", "LIVE", "Telegram Private Vault")
      rows(
        v,
        listOf(
          Pair("📦  $used used · $filesCount total items", INK),
          Pair("🖼️  ${storage?.optInt("photosCount", 0) ?: 0} photos · 🎬 ${storage?.optInt("videosCount", 0) ?: 0} videos", INK),
          Pair("✅  $backedUp synced to PattuVault Storage", INK_OK)
        )
      )
      v.setTextViewText(R.id.pv_widget_footer, "Tap card for Quick Summary")
    } else {
      renderDashboardOrQuick(v, root, "quick", 0)
    }
  }

  private fun formatBytes(bytes: Double): String {
    if (bytes <= 0.0) return "0 B"
    if (bytes < 1024.0) return "${bytes.toInt()} B"
    if (bytes < 1024.0 * 1024.0) return String.format(Locale.US, "%.1f KB", bytes / 1024.0)
    if (bytes < 1024.0 * 1024.0 * 1024.0) return String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    return String.format(Locale.US, "%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0))
  }

  private fun parseDate(value: String): Long {
    val patterns = listOf(
      "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
      "yyyy-MM-dd'T'HH:mm:ssXXX",
      "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
      "yyyy-MM-dd'T'HH:mm:ss'Z'",
      "yyyy-MM-dd"
    )
    for (pattern in patterns) {
      try {
        val format = SimpleDateFormat(pattern, Locale.US)
        format.timeZone = java.util.TimeZone.getTimeZone("UTC")
        return format.parse(value)?.time ?: continue
      } catch (_: Exception) { }
    }
    return Long.MAX_VALUE
  }

  private fun formatDate(value: String): String = try {
    SimpleDateFormat("dd MMM, h:mm a", Locale.getDefault()).format(Date(parseDate(value)))
  } catch (_: Exception) {
    ""
  }
}
