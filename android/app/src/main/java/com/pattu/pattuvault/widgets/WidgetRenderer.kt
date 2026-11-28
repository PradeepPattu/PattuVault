package com.pattu.pattuvault.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.widget.RemoteViews
import com.pattu.pattuvault.MainActivity
import com.pattu.pattuvault.R
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object WidgetRenderer {
  private fun data(context: Context): JSONObject = try {
    JSONObject(context.getSharedPreferences("pattuvault_widget_data", 0).getString("payload", "{}") ?: "{}")
  } catch (_: Exception) { JSONObject() }

  fun refreshAll(context: Context) {
    val manager = AppWidgetManager.getInstance(context)
    refresh(context, manager, manager.getAppWidgetIds(ComponentName(context, ReminderWidgetProvider::class.java)), "reminders")
    refresh(context, manager, manager.getAppWidgetIds(ComponentName(context, PaymentWidgetProvider::class.java)), "payments")
    refresh(context, manager, manager.getAppWidgetIds(ComponentName(context, QuickActionsWidgetProvider::class.java)), "quick")
    refresh(context, manager, manager.getAppWidgetIds(ComponentName(context, DashboardWidgetProvider::class.java)), "dashboard")
  }

  fun refresh(context: Context, manager: AppWidgetManager, ids: IntArray, kind: String) {
    val root = data(context)
    ids.forEach { id ->
      val views = RemoteViews(context.packageName, R.layout.pv_widget_glass)
      when (kind) {
        "reminders" -> renderReminders(views, root)
        "payments" -> renderPayments(views, root)
        else -> renderQuick(views, root)
      }
      val intent = Intent(context, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
      val pending = PendingIntent.getActivity(context, (kind + id).hashCode(), intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      views.setOnClickPendingIntent(R.id.pv_widget_root, pending)
      val options = manager.getAppWidgetOptions(id)
      val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 180)
      views.setViewVisibility(R.id.pv_widget_row2, if (height < 125) android.view.View.GONE else android.view.View.VISIBLE)
      views.setViewVisibility(R.id.pv_widget_row3, if (height < 165) android.view.View.GONE else android.view.View.VISIBLE)
      manager.updateAppWidget(id, views)
    }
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
      v.setTextColor(viewId, line?.second ?: Color.WHITE)
    }
  }

  private fun renderReminders(v: RemoteViews, root: JSONObject) {
    if (root.optBoolean("locked", false)) {
      base(v, "🔒", "Reminders", "•••", "Unlock PattuVault to view private data")
      rows(v, listOf(Pair("Your reminders are protected", Color.WHITE)))
      v.setTextViewText(R.id.pv_widget_footer, "Tap to open PattuVault")
      return
    }
    val all = root.optJSONArray("tasks") ?: JSONArray()
    val pending = (0 until all.length()).mapNotNull { all.optJSONObject(it) }
      .filter { !it.optBoolean("done", false) }
      .sortedBy { it.optString("dueAt") }
    val now = System.currentTimeMillis()
    val overdue = pending.count { parseDate(it.optString("dueAt")) < now }
    base(v, "⏰", "Reminders", pending.size.toString(), if (overdue > 0) "$overdue overdue • $pending pending" else "Your upcoming reminders")
    val lines = pending.take(3).map { task ->
      val late = parseDate(task.optString("dueAt")) < now
      val time = formatDate(task.optString("dueAt"))
      Pair((if (late) "🔴 " else "🟢 ") + task.optString("title", "Reminder") + "  ·  " + time,
        if (late) Color.rgb(255, 112, 112) else Color.WHITE)
    }
    rows(v, if (lines.isEmpty()) listOf(Pair("✨ No pending reminders", Color.WHITE)) else lines)
    v.setTextViewText(R.id.pv_widget_footer, "Tap to open • list updates with app data")
  }

  private fun renderPayments(v: RemoteViews, root: JSONObject) {
    if (root.optBoolean("locked", false)) {
      base(v, "🔒", "Payment tracker", "•••", "Unlock PattuVault to view private data")
      rows(v, listOf(Pair("Your payment details are protected", Color.WHITE)))
      v.setTextViewText(R.id.pv_widget_footer, "Tap to open PattuVault")
      return
    }
    val all = root.optJSONArray("money") ?: JSONArray()
    var lent = 0.0; var borrowed = 0.0; var open = 0
    val lines = mutableListOf<Pair<String, Int>>()
    for (i in 0 until all.length()) {
      val m = all.optJSONObject(i) ?: continue
      val payments = m.optJSONArray("payments") ?: JSONArray()
      var paid = 0.0
      for (j in 0 until payments.length()) paid += payments.optJSONObject(j)?.optDouble("amount", 0.0) ?: 0.0
      val remaining = (m.optDouble("amount", 0.0) - paid).coerceAtLeast(0.0)
      if (remaining <= 0) continue
      open++
      if (m.optString("kind") == "lent") lent += remaining else borrowed += remaining
      if (lines.size < 3) {
        val due = m.optString("dueDate")
        val late = due.isNotBlank() && parseDate(due) < System.currentTimeMillis()
        lines.add(Pair((if (late) "🔴 " else "🟢 ") + m.optString("person", "Entry") + " · ₹" + String.format(Locale.US, "%.0f", remaining),
          if (late) Color.rgb(255, 112, 112) else Color.WHITE))
      }
    }
    base(v, "💳", "Payment tracker", open.toString(), "Receive ₹${"%.0f".format(Locale.US, lent)}  •  Pay ₹${"%.0f".format(Locale.US, borrowed)}")
    rows(v, if (lines.isEmpty()) listOf(Pair("🎉 No pending payments", Color.WHITE)) else lines)
    v.setTextViewText(R.id.pv_widget_footer, "Red = overdue • Tap to manage")
  }

  private fun renderQuick(v: RemoteViews, root: JSONObject) {
    val tasks = root.optJSONArray("tasks")?.length() ?: 0
    val money = root.optJSONArray("money")?.length() ?: 0
    base(v, "✨", "PattuVault", "LIVE", "Private • Secure • Personal")
    rows(v, listOf(
      Pair("📁  File Manager", Color.WHITE),
      Pair("⏰  $tasks reminder records", Color.WHITE),
      Pair("💳  $money payment records", Color.WHITE)
    ))
    v.setTextViewText(R.id.pv_widget_footer, "Tap to open your Dashboard")
  }

  private fun parseDate(value: String): Long {
    val patterns = listOf("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", "yyyy-MM-dd'T'HH:mm:ssXXX", "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'", "yyyy-MM-dd")
    for (pattern in patterns) try {
      val format = SimpleDateFormat(pattern, Locale.US)
      format.timeZone = java.util.TimeZone.getTimeZone("UTC")
      return format.parse(value)?.time ?: continue
    } catch (_: Exception) { }
    return Long.MAX_VALUE
  }
  private fun formatDate(value: String): String = try {
    SimpleDateFormat("dd MMM, h:mm a", Locale.getDefault()).format(Date(parseDate(value)))
  } catch (_: Exception) { "" }
}
