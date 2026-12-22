package com.valoparking.progress

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ServiceProgressModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ValoServiceProgress")
    Function("setCustomerId") { customerId: String? ->
      appContext.reactContext?.let { context ->
        ServiceProgressNotifications.setCustomer(context, customerId)
      }
    }
  }
}
