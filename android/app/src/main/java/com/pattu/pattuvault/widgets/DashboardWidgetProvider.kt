package com.pattu.pattuvault.widgets

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent

class DashboardWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    WidgetRenderer.refresh(context, manager, ids, "dashboard")
  }

  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    if (intent.action == WidgetRenderer.ACTION_WIDGET_ACTION) {
      WidgetRenderer.handleAction(context, intent)
    }
  }
}
