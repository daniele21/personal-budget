package com.staituned.aura.paymentdetection.service

import android.content.Context
import com.staituned.aura.paymentdetection.data.PaymentDetectorStorageOwner
import com.staituned.aura.paymentdetection.ipc.PaymentDetectorMaintenanceIpcClient

/**
 * One route for every default-process maintenance consumer. Only the
 * configured production owner may open the real detector stores. A missing
 * or unavailable remote endpoint never causes a local-storage fallback.
 */
internal object PaymentDetectorMaintenanceRoute {
    fun authority(context: Context): String =
        "${context.packageName}.payment_detector"

    fun endpoint(context: Context): PaymentDetectorMaintenanceEndpoint {
        val app = context.applicationContext
        PaymentDetectorSchedulerOwner.requireDefaultProcess(app)
        val ownerProcess = PaymentDetectorStorageOwner.productionProcessName(app)
        return if (ownerProcess == app.packageName) {
            PaymentDetectorMaintenanceCommands(app)
        } else {
            PaymentDetectorMaintenanceIpcClient(app, authority(app), ownerProcess)
        }
    }
}
