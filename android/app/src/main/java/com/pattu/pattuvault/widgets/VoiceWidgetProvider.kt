package com.pattu.pattuvault.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.pattu.pattuvault.MainActivity
import com.pattu.pattuvault.R

class VoiceWidgetProvider : AppWidgetProvider() {
 override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
  ids.forEach { id ->
   val views = RemoteViews(context.packageName, R.layout.pv_widget_voice)
   views.setTextViewText(R.id.pv_widget_title, "🎙️ Talk to Laddu")
   views.setTextViewText(R.id.pv_widget_subtitle, "Tamil  •  Tanglish  •  English")
   views.setTextViewText(R.id.pv_widget_footer, "Tap to open Laddu voice")
   val intent = Intent(context, MainActivity::class.java).apply {
    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    data = android.net.Uri.parse("pattuvault://laddu?voice=1")
   }
   val pending = PendingIntent.getActivity(context, 42409, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
   views.setOnClickPendingIntent(R.id.pv_widget_root, pending)
   manager.updateAppWidget(id, views)
  }
 }
}
