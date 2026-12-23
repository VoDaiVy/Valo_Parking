package com.valoparking.progress

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Locale

object ServiceProgressNotifications {
  private const val CHANNEL = "valo-service-progress"
  private const val PREFIX = "valo-service-"
  private const val PREFS = "valo-service-progress"
  private val idPattern = Regex("^[a-fA-F0-9]{24}$")

  @Synchronized fun setCustomer(context: Context, customerId: String?) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val next = customerId ?: ""
    if (prefs.getString("customerId", "") != next) {
      val manager = context.getSystemService(NotificationManager::class.java)
      manager.activeNotifications.filter { it.tag?.startsWith(PREFIX) == true }
        .forEach { manager.cancel(it.tag, it.id) }
      prefs.edit().clear().putString("customerId", next).commit()
    }
  }

  @Synchronized fun show(context: Context, data: JSONObject) {
    val bookingId = data.optString("bookingId")
    val requestId = data.optString("serviceRequestId")
    val customerId = data.optString("customerId")
    if (!idPattern.matches(bookingId) || !idPattern.matches(requestId) || !idPattern.matches(customerId)) return
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    // A push queued for an old login must never appear on a different account.
    if (prefs.getString("customerId", "") != customerId) return
    val completed = when (data.optString("eventType")) {
      "SERVICE_STARTED" -> false
      "SERVICE_COMPLETED" -> true
      else -> return
    }
    val stage = if (completed) 3 else 2
    // Push delivery can be duplicated or arrive out of order.
    if (prefs.getInt(requestId, 0) >= stage) return
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context,
        Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return

    val manager = context.getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) {
      val channel = NotificationChannel(CHANNEL, "Tiến trình dịch vụ", NotificationManager.IMPORTANCE_DEFAULT)
      channel.description = "Cập nhật tiến trình chăm sóc xe trong booking của bạn"
      channel.lockscreenVisibility = NotificationCompat.VISIBILITY_PRIVATE
      manager.createNotificationChannel(channel)
    }
    val title = data.optString("serviceName", "Dịch vụ chăm sóc xe")
    val vehicle = listOf(data.optString("licensePlate"), data.optString("slotInfo")).filter { it.isNotBlank() }.joinToString(" · ")
    val status = if (completed) "Đã hoàn thành" else "Đang thực hiện"
    val eta = if (completed) "" else formatEta(data.optString("estimatedCompletionAt"))
    val tag = PREFIX + requestId
    val click = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    click.action = Intent.ACTION_VIEW
    click.data = Uri.parse("valo://bookings/$bookingId?serviceRequestId=$requestId&customerId=$customerId")
    click.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val pending = PendingIntent.getActivity(context, 0, click,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val view = RemoteViews(context.packageName, R.layout.valo_service_progress)
    view.setTextViewText(R.id.valo_title, title)
    view.setTextViewText(R.id.valo_vehicle, vehicle)
    view.setTextViewText(R.id.valo_status, listOf(status, eta).filter { it.isNotBlank() }.joinToString(" · "))
    view.setTextViewText(R.id.valo_step_requested, "✓ Yêu cầu")
    view.setTextViewText(R.id.valo_step_working, if (completed) "✓ Thực hiện" else "● Thực hiện")
    view.setTextViewText(R.id.valo_step_done, if (completed) "✓ Hoàn thành" else "○ Hoàn thành")
    view.setProgressBar(R.id.valo_progress, 2, if (completed) 2 else 1, false)
    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      .takeIf { it != 0 } ?: android.R.drawable.ic_menu_info_details
    val publicVersion = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(icon).setContentTitle("VALO Parking")
      .setContentText("Có cập nhật dịch vụ chăm sóc xe").build()
    val notification = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(icon).setColor(Color.rgb(226, 186, 75))
      .setContentTitle(title).setContentText("$status · $vehicle")
      .setCustomBigContentView(view)
      .setStyle(NotificationCompat.DecoratedCustomViewStyle())
      .setProgress(2, if (completed) 2 else 1, false)
      .setContentIntent(pending).setOnlyAlertOnce(true)
      .setOngoing(!completed).setAutoCancel(completed)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPublicVersion(publicVersion)
      .setCategory(if (completed) NotificationCompat.CATEGORY_STATUS else NotificationCompat.CATEGORY_PROGRESS)
      .build()
    manager.notify(tag, 1, notification)
    prefs.edit().putInt(requestId, stage).apply()
  }

  private fun formatEta(value: String): String = try {
    val parser = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSX", Locale.US)
    parser.parse(value)?.let { "Dự kiến ${DateFormat.getTimeInstance(DateFormat.SHORT).format(it)}" } ?: ""
  } catch (_: Exception) { "" }
}
