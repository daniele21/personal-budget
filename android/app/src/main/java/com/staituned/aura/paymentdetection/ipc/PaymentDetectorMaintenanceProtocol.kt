package com.staituned.aura.paymentdetection.ipc

import android.os.Binder
import android.os.Bundle
import android.os.Process
import com.staituned.aura.paymentdetection.service.PaymentDetectorMaintenanceEndpoint

internal enum class DetectorMaintenanceMethod(val wireName: String) {
    SCHEDULING("maintenanceScheduling"),
    RECOVER("maintenanceRecover"),
    CLEANUP("maintenanceCleanup"),
}

/**
 * Small fixed, versioned command protocol. The endpoint owns its storage and
 * recovery decisions. No owner, candidate or arbitrary arguments are accepted.
 */
internal object PaymentDetectorMaintenanceProtocol {
    private const val VERSION = 1

    fun recognizes(method: String): Boolean =
        DetectorMaintenanceMethod.entries.any { it.wireName == method }

    fun request(): Bundle = Bundle().apply { putInt("version", VERSION) }

    fun respond(
        method: String,
        arg: String?,
        extras: Bundle?,
        endpoint: () -> PaymentDetectorMaintenanceEndpoint,
    ): Bundle {
        if (Binder.getCallingUid() != Process.myUid()) {
            throw SecurityException("Private detector IPC.")
        }
        val command = DetectorMaintenanceMethod.entries.firstOrNull { it.wireName == method }
        if (command == null || arg != null || extras == null ||
            extras.keySet() != setOf("version") || extras.getInt("version", -1) != VERSION
        ) return reply("INVALID_REQUEST")

        val identity = Binder.clearCallingIdentity()
        try {
            val owner = endpoint()
            val outcome = when (command) {
                DetectorMaintenanceMethod.SCHEDULING -> owner.recoveryScheduling().name
                DetectorMaintenanceMethod.RECOVER -> owner.recoverListener().name
                DetectorMaintenanceMethod.CLEANUP -> owner.cleanupCandidates().name
            }
            return reply(outcome)
        } catch (_: RuntimeException) {
            return reply("TRANSPORT_UNAVAILABLE")
        } finally {
            Binder.restoreCallingIdentity(identity)
        }
    }

    fun outcome(reply: Bundle?): String? {
        if (reply == null || reply.keySet() != setOf("version", "outcome") ||
            reply.getInt("version", -1) != VERSION
        ) return null
        return reply.getString("outcome")
    }

    private fun reply(outcome: String): Bundle = Bundle().apply {
        putInt("version", VERSION)
        putString("outcome", outcome)
    }
}
