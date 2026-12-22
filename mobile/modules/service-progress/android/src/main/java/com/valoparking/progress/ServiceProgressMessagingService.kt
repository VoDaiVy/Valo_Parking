package com.valoparking.progress

import android.util.Log
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject

// Preserve Expo token registration and all existing notification behavior.
class ServiceProgressMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val data = try {
      remoteMessage.data["body"]?.let { JSONObject(it) }
        ?: JSONObject(remoteMessage.data as Map<*, *>)
    } catch (_: Exception) { null }
    if (data?.optString("kind") != "valo_service_progress") {
      super.onMessageReceived(remoteMessage)
      return
    }
    try {
      ServiceProgressNotifications.show(this, data)
    } catch (error: Exception) {
      Log.e("ValoServiceProgress", "Unable to display service progress", error)
    }
  }
}
