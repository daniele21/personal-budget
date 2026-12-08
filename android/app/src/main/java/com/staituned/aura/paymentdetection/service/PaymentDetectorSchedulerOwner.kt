package com.staituned.aura.paymentdetection.service

import android.app.Application
import android.content.Context

/** WorkManager remains owned by the UI/default process even after migration. */
internal object PaymentDetectorSchedulerOwner {
    fun requireDefaultProcess(context: Context) {
        check(Application.getProcessName() == context.applicationContext.packageName) {
            "Payment detector WorkManager scheduling outside default process."
        }
    }
}
