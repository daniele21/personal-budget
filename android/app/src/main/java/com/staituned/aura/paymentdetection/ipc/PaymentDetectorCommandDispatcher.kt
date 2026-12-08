package com.staituned.aura.paymentdetection.ipc

import android.os.Binder
import android.os.Bundle
import android.os.Process
import com.staituned.aura.paymentdetection.service.PaymentDetectionNativeEndpoint
import com.staituned.aura.paymentdetection.service.PaymentDetectorBulkEndpoint
import com.staituned.aura.paymentdetection.service.PaymentDetectorMaintenanceEndpoint

/** Shared production/synthetic dispatch; no endpoint is opened for unknown commands. */
internal class PaymentDetectorCommandDispatcher(
    private val ownerBoundary: PaymentDetectorOwnerCommandBoundary,
    private val native: () -> PaymentDetectionNativeEndpoint,
    private val bulk: () -> PaymentDetectorBulkEndpoint,
    private val maintenance: () -> PaymentDetectorMaintenanceEndpoint,
) {
    fun dispatch(method: String, arg: String?, extras: Bundle?): Bundle? {
        if (Binder.getCallingUid() != Process.myUid()) throw SecurityException("Private detector IPC.")
        return when {
            PaymentDetectorNativeProtocol.recognizes(method) ->
                PaymentDetectorNativeProtocol.respond(method, arg, extras, ownerBoundary, native)
            PaymentDetectorBulkProtocol.recognizes(method) ->
                PaymentDetectorBulkProtocol.respond(method, arg, extras, ownerBoundary, bulk)
            PaymentDetectorMaintenanceProtocol.recognizes(method) -> ownerBoundary.run {
                PaymentDetectorMaintenanceProtocol.respond(method, arg, extras, maintenance)
            }
            else -> null
        }
    }
}
