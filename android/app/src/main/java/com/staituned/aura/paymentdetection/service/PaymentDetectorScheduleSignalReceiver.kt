package com.staituned.aura.paymentdetection.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.staituned.aura.paymentdetection.data.PaymentDetectorStorageOwner

/** Explicit non-exported receiver, always in the WorkManager/default process. */
class PaymentDetectorScheduleSignalReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        PaymentDetectorSchedulerOwner.requireDefaultProcess(app)
        // No remote scheduling route is active in today's production topology.
        if (PaymentDetectorStorageOwner.productionProcessName(app) == app.packageName) return
        val hint = PaymentDetectorScheduleSignals.decode(app, intent) ?: return
        when (hint) {
            PaymentDetectorScheduleSignals.Hint.RECONCILE -> PaymentListenerRecoveryScheduler.sync(app)
            PaymentDetectorScheduleSignals.Hint.REPAIR -> PaymentListenerRecoveryScheduler.syncForRepair(app)
        }
    }
}
