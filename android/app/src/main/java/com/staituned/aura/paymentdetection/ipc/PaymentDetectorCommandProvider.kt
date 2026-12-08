package com.staituned.aura.paymentdetection.ipc

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import android.os.Process
import android.os.Looper
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectorStorageOwner
import com.staituned.aura.paymentdetection.service.PaymentDetectionNativeController
import com.staituned.aura.paymentdetection.service.PaymentDetectorMaintenanceCommands

/**
 * Actual detector command adapter. Deliberately not registered in the current
 * manifest: the coordinated production process migration remains gated.
 */
class PaymentDetectorCommandProvider : ContentProvider() {
    private val dispatcher by lazy {
        val app = checkNotNull(context).applicationContext
        val owner = PaymentDetectionPrivacyStore(app)
        val ownerBoundary = PaymentDetectorOwnerCommandBoundary(commandLock, owner, owner::activeOwnerSession)
        PaymentDetectorCommandDispatcher(
            ownerBoundary = ownerBoundary,
            native = { PaymentDetectionNativeController(app) },
            bulk = { PaymentDetectionNativeController(app) },
            maintenance = { PaymentDetectorMaintenanceCommands(app) },
        )
    }

    private fun requireDedicatedOwner() {
        val app = checkNotNull(context).applicationContext
        check(PaymentDetectorStorageOwner.productionProcessName(app) != app.packageName)
        PaymentDetectorStorageOwner.requireProductionProcess(app)
    }

    override fun onCreate(): Boolean {
        requireDedicatedOwner()
        return true
    }

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        if (Binder.getCallingUid() != Process.myUid()) throw SecurityException("Private detector IPC.")
        requireDedicatedOwner()
        check(Looper.myLooper() != Looper.getMainLooper())
        return dispatcher.dispatch(method, arg, extras)
            ?: throw IllegalArgumentException("Unknown detector command.")
    }

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?,
        selectionArgs: Array<out String>?, sortOrder: String?): Cursor? =
        throw UnsupportedOperationException("Command provider only.")
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? =
        throw UnsupportedOperationException("Command provider only.")
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int =
        throw UnsupportedOperationException("Command provider only.")
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int =
        throw UnsupportedOperationException("Command provider only.")

    companion object {
        // Separate from the storage lock: recovery may wait for a main-looper
        // snapshot while its notification persistence runs on a worker.
        private val commandLock = Any()
    }
}
