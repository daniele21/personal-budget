package com.staituned.aura.paymentdetection.listener

import android.content.ComponentName
import android.content.Context

/** Exact component shared by access management and the UI-only settings launcher. */
internal fun currentNotificationListenerComponent(context: Context): ComponentName =
    ComponentName(context, AuraNotificationListenerServiceV2::class.java)
