package com.staituned.aura.paymentdetection.data

import android.app.Application
import android.content.Context

internal class WrongPaymentDetectorStorageProcessException :
    IllegalStateException("Payment detection storage accessed outside its owning process.")

/**
 * The real detector's preferences and Room files have exactly one process
 * owner. SharedPreferences caches and Room handles are process-local. Do not
 * accidentally open the production files from a second same-UID process.
 *
 * The current owner is the default process. A future process migration must
 * change this policy together with all UI, worker, listener and action routing.
 * This is a fail-fast engineering invariant, not an OS security sandbox.
 */
internal object PaymentDetectorStorageOwner {
    const val PRODUCTION_NAMESPACE = "payment_detection"
    const val PRODUCTION_DATABASE = "aura_${PRODUCTION_NAMESPACE}_candidates.db"

    // The production switch changes this owner together with the Manifest.
    // Keep the current process until the migration is explicitly qualified.
    fun productionProcessName(context: Context): String = context.packageName

    fun productionAuthority(context: Context): String =
        "${context.packageName}.payment_detector"

    fun requireProductionProcess(context: Context) {
        if (Application.getProcessName() != productionProcessName(context)) {
            throw WrongPaymentDetectorStorageProcessException()
        }
    }

    fun requireNamespace(context: Context, namespace: String) {
        if (namespace == PRODUCTION_NAMESPACE) requireProductionProcess(context)
    }

    fun requireDatabase(context: Context, databaseName: String) {
        if (databaseName == PRODUCTION_DATABASE) requireProductionProcess(context)
    }
}
