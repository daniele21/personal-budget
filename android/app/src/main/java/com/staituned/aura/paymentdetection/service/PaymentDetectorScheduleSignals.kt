package com.staituned.aura.paymentdetection.service

import android.content.Context
import android.content.Intent
import com.staituned.aura.paymentdetection.data.PaymentDetectorStorageOwner

/**
 * Controller-side scheduling effects. Local behavior stays unchanged.
 * After migration the detector sends a content-free explicit hint to the
 * default process, never calls WorkManager or waits for a reply.
 * A delayed cancel/repair hint cannot override current persisted settings.
 */
internal object PaymentDetectorScheduleSignals {
    internal enum class Hint { RECONCILE, REPAIR }

    fun reconcile(context: Context) = dispatch(context, Hint.RECONCILE) {
        PaymentListenerRecoveryScheduler.sync(it)
    }

    fun cancel(context: Context) = dispatch(context, Hint.RECONCILE) {
        PaymentListenerRecoveryScheduler.cancel(it)
    }

    fun repair(context: Context) = dispatch(context, Hint.REPAIR) {
        PaymentListenerRecoveryScheduler.runSoon(it)
    }

    private fun dispatch(context: Context, hint: Hint, local: (Context) -> Unit) {
        val app = context.applicationContext
        PaymentDetectorStorageOwner.requireProductionProcess(app)
        if (PaymentDetectorStorageOwner.productionProcessName(app) == app.packageName) {
            local(app)
        } else {
            // Failure to deliver a scheduling hint cannot roll back committed
            // settings. Startup/resume and existing periodic work reconcile.
            runCatching { app.sendBroadcast(intent(app, hint)) }
        }
    }

    private fun action(context: Context, hint: Hint): String =
        "${context.packageName}.paymentdetection.RECOVERY_${hint.name}_V1"

    internal fun intent(context: Context, hint: Hint): Intent =
        Intent(context, PaymentDetectorScheduleSignalReceiver::class.java)
            .setPackage(context.packageName)
            .setAction(action(context, hint))

    internal fun decode(context: Context, intent: Intent): Hint? {
        if (intent.component != this.intent(context, Hint.RECONCILE).component ||
            intent.`package` != context.packageName ||
            intent.data != null || intent.type != null || intent.clipData != null ||
            intent.extras?.isEmpty == false || !intent.categories.isNullOrEmpty()
        ) return null
        return Hint.entries.firstOrNull { intent.action == action(context, it) }
    }
}
