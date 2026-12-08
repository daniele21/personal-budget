package com.staituned.aura.paymentdetection.service

import android.content.Context
import android.os.Looper
import com.staituned.aura.paymentdetection.data.PaymentDetectorStorageOwner
import com.staituned.aura.paymentdetection.ipc.PaymentDetectionNativeIpcClient

/** Default-process adapter route. Never fall back to local storage on IPC failure. */
internal object PaymentDetectionNativeRoute {
    fun requireWorkerThread() {
        check(Looper.myLooper() != Looper.getMainLooper()) {
            "Detector initialization and commands must run off the UI thread."
        }
    }

    fun endpoint(context: Context): PaymentDetectionNativeEndpoint {
        requireWorkerThread()
        val app = context.applicationContext
        PaymentDetectorSchedulerOwner.requireDefaultProcess(app)
        val ownerProcess = PaymentDetectorStorageOwner.productionProcessName(app)
        return if (ownerProcess == app.packageName) {
            PaymentDetectionNativeController(app)
        } else {
            PaymentDetectionNativeIpcClient(app, PaymentDetectorStorageOwner.productionAuthority(app), ownerProcess)
        }
    }
}
