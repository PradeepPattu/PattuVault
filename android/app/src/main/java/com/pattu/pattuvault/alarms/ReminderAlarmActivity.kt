package com.pattu.pattuvault.alarms

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class ReminderAlarmActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
      val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
      km?.requestDismissKeyguard(this, null)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
          WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
          WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
      )
    }

    val taskId = intent?.getStringExtra(ReminderAlarmScheduler.EXTRA_TASK_ID) ?: "alarm"
    val title = intent?.getStringExtra(ReminderAlarmScheduler.EXTRA_TITLE) ?: "Reminder Alarm"
    val subtitle = intent?.getStringExtra(ReminderAlarmScheduler.EXTRA_SUBTITLE) ?: "Scheduled reminder"
    val nowTime = SimpleDateFormat("h:mm a", Locale.getDefault()).format(Date())

    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(Color.parseColor("#0F1322"))
      setPadding(56, 80, 56, 80)
    }

    val badge = TextView(this).apply {
      text = "🔔  PATTUVAULT ALARM"
      setTextColor(Color.parseColor("#A5B4FC"))
      textSize = 13f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
    }

    val clockView = TextView(this).apply {
      text = nowTime
      setTextColor(Color.WHITE)
      textSize = 52f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setPadding(0, 32, 0, 12)
    }

    val titleView = TextView(this).apply {
      text = title
      setTextColor(Color.WHITE)
      textSize = 26f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setPadding(0, 18, 0, 10)
    }

    val subView = TextView(this).apply {
      text = subtitle
      setTextColor(Color.parseColor("#CBD5E1"))
      textSize = 16f
      gravity = Gravity.CENTER
      setPadding(0, 0, 0, 64)
    }

    fun pillBg(hex: String) = GradientDrawable().apply {
      setColor(Color.parseColor(hex))
      cornerRadius = 48f
    }

    val dismissBtn = Button(this).apply {
      text = "Dismiss Alarm"
      setTextColor(Color.WHITE)
      textSize = 17f
      typeface = Typeface.DEFAULT_BOLD
      background = pillBg("#EF4444")
      setPadding(40, 28, 40, 28)
      setOnClickListener {
        sendBroadcast(Intent(this@ReminderAlarmActivity, ReminderAlarmReceiver::class.java).apply {
          action = ReminderAlarmScheduler.ACTION_DISMISS
          putExtra(ReminderAlarmScheduler.EXTRA_TASK_ID, taskId)
        })
        finish()
      }
    }

    val snoozeBtn = Button(this).apply {
      text = "Snooze 10 min"
      setTextColor(Color.WHITE)
      textSize = 16f
      typeface = Typeface.DEFAULT_BOLD
      background = pillBg("#334155")
      setPadding(40, 24, 40, 24)
      setOnClickListener {
        sendBroadcast(Intent(this@ReminderAlarmActivity, ReminderAlarmReceiver::class.java).apply {
          action = ReminderAlarmScheduler.ACTION_SNOOZE
          putExtra(ReminderAlarmScheduler.EXTRA_TASK_ID, taskId)
          putExtra(ReminderAlarmScheduler.EXTRA_TITLE, title)
          putExtra(ReminderAlarmScheduler.EXTRA_SUBTITLE, subtitle)
        })
        finish()
      }
    }

    val btnParams = LinearLayout.LayoutParams(
      LinearLayout.LayoutParams.MATCH_PARENT,
      LinearLayout.LayoutParams.WRAP_CONTENT
    ).apply { setMargins(0, 16, 0, 0) }

    root.addView(badge)
    root.addView(clockView)
    root.addView(titleView)
    root.addView(subView)
    root.addView(dismissBtn, btnParams)
    root.addView(snoozeBtn, btnParams)
    setContentView(root)
  }
}
