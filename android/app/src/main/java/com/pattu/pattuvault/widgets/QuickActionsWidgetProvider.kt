package com.pattu.pattuvault.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.pattu.pattuvault.MainActivity
import com.pattu.pattuvault.R

class QuickActionsWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    ids.forEach { id ->
      val views = RemoteViews(context.packageName, R.layout.pv_widget_glass)
      views.setTextViewText(R.id.pv_widget_title, "PattuVault")
      views.setTextViewText(R.id.pv_widget_subtitle, "Your files and shortcuts")
      views.setTextViewText(R.id.pv_widget_footer, "Open PattuVault")
      val intent = Intent(context, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
      val pending = PendingIntent.getActivity(context, 42407, intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      views.setOnClickPendingIntent(R.id.pv_widget_root, pending)
      manager.updateAppWidget(id, views)
    }
  }
}
