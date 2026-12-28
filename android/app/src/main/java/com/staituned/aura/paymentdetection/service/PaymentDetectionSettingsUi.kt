package com.staituned.aura.paymentdetection.service

import android.app.Application
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import com.staituned.aura.paymentdetection.listener.currentNotificationListenerComponent
import com.staituned.aura.paymentdetection.notification.PaymentCandidateNotifier

/**
 * Local UI actions only. Do not construct NotificationAccessController here:
 * it owns migration preferences and must live with the detector.
 */
internal class PaymentDetectionSettingsUi(context: Context) {
    private val context = context.applicationContext

    init {
        check(Application.getProcessName() == this.context.packageName)
    }

    /**
     * Always opens the current V2 component. Existing installs that still have
     * only the legacy listener grant therefore receive an explicit one-time
     * path to a fresh OS filter configuration.
     */
    fun openNotificationAccessSettings(): Boolean {
        val detailIntent = if (Build.VERSION.SDK_INT >= 30) {
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                .putExtra(
                    Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                    currentNotificationListenerComponent(context).flattenToString(),
                )
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        } else null
        val fallbackIntent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val intent = when {
            detailIntent?.resolveActivity(context.packageManager) != null -> detailIntent
            fallbackIntent.resolveActivity(context.packageManager) != null -> fallbackIntent
            else -> return false
        }
        context.startActivity(intent)
        return true
    }

    fun openPaymentAlertSettings(): Boolean =
        PaymentCandidateNotifier(context).openCandidateAlertSettings()
}
