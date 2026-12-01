package com.staituned.aura.paymentdetection.ipc

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import android.os.Process
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore

/**
 * Debug-only experiment for the private detector command transport.
 *
 * The production listener, controller, workers and storage remain in their
 * original process. Only this process may touch its synthetic namespace.
 * No caller-supplied owner ID, package, notification, candidate or file.
 */
class PaymentDetectorIpcProbeProvider : ContentProvider() {
    private val commandLock = Any()

    override fun onCreate(): Boolean = true

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        if (Binder.getCallingUid() != Process.myUid()) {
            throw SecurityException("Private detector IPC.")
        }
        // Only a fixed version field is accepted. Commands carry no arbitrary
        // text, package name, identifier, or serialized object from the caller.
        if (
            arg != null ||
            extras == null ||
            extras.keySet() != setOf("version") ||
            extras.getInt("version", -1) != VERSION ||
            method !in COMMANDS
        ) {
            return reply("INVALID_REQUEST")
        }
        val identity = Binder.clearCallingIdentity()
        try {
            return synchronized(commandLock) {
                try {
                    execute(method)
                } catch (_: RuntimeException) {
                    // Do not leak exception messages or partially successful
                    // operations. The client must reconcile before mutation.
                    reply("FAILED")
                }
            }
        } finally {
            Binder.restoreCallingIdentity(identity)
        }
    }

    private fun execute(method: String): Bundle {
        val appContext = checkNotNull(context).applicationContext
        val owner = PaymentDetectionPrivacyStore(
            context = appContext,
            namespace = NAMESPACE,
        )
        when (method) {
            "register" -> owner.registerOwner(SYNTHETIC_OWNER)
            "purge" -> owner.purge(NativePurgeReason.LOCAL_RESET)
            "enable", "disable" -> {
                if (!owner.hasActiveOwner()) return reply("OWNER_REQUIRED")
                val settings = PaymentDetectionSettingsStore(appContext, owner, NAMESPACE)
                settings.updateSettings(
                    requestedEnabled = method == "enable",
                    selectedPackages = if (method == "enable") setOf(SYNTHETIC_SOURCE) else emptySet(),
                )
            }
        }

        val active = owner.hasActiveOwner()
        val settings = if (active) {
            PaymentDetectionSettingsStore(appContext, owner, NAMESPACE).getSettings()
        } else {
            null
        }
        return reply("OK").apply {
            putBoolean("ownerActive", active)
            putBoolean("enabled", settings?.requestedEnabled == true)
            putBoolean("syntheticSelected", settings?.selectedPackages == setOf(SYNTHETIC_SOURCE))
        }
    }

    // PID is strictly a local debug assertion, never a production DTO or log.
    private fun reply(status: String) = Bundle().apply {
        putInt("version", VERSION)
        putString("status", status)
        putInt("pid", Process.myPid())
    }

    override fun getType(uri: Uri): String? = null

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?,
    ): Cursor? = throw UnsupportedOperationException()

    override fun insert(uri: Uri, values: ContentValues?): Uri? =
        throw UnsupportedOperationException()

    override fun update(
        uri: Uri,
        values: ContentValues?,
        selection: String?,
        selectionArgs: Array<out String>?,
    ): Int = throw UnsupportedOperationException()

    override fun delete(
        uri: Uri,
        selection: String?,
        selectionArgs: Array<out String>?,
    ): Int = throw UnsupportedOperationException()

    companion object {
        private const val VERSION = 1
        private const val NAMESPACE = "payment_detector_ipc_probe"
        private const val SYNTHETIC_OWNER = "detector-ipc-probe-owner"
        private const val SYNTHETIC_SOURCE = "com.staituned.aura.syntheticnotifications"
        private val COMMANDS = setOf("status", "register", "enable", "disable", "purge")
    }
}
