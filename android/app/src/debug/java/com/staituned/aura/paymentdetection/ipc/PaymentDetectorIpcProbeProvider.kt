package com.staituned.aura.paymentdetection.ipc

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import android.os.Process
import android.os.SharedMemory
import com.staituned.aura.paymentdetection.data.CandidateStatus
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentCandidateRepository
import com.staituned.aura.paymentdetection.domain.PaymentDetectionResult
import com.staituned.aura.paymentdetection.domain.PaymentMatchTier
import com.staituned.aura.paymentdetection.data.PaymentCandidateDatabaseProvider
import com.staituned.aura.paymentdetection.data.WrongPaymentDetectorStorageProcessException
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore

/**
 * Debug-only experiment for the private detector command transport.
 *
 * The production listener, controller, workers and storage remain in their
 * original process. Only this process may touch its synthetic namespace.
 * No caller-supplied owner ID, package, notification or candidate data.
 * Bounded recovery IDs may be applied only to the separate synthetic repository.
 */
class PaymentDetectorIpcProbeProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        if (Binder.getCallingUid() != Process.myUid()) {
            throw SecurityException("Private detector IPC.")
        }
        // The large recovery payload probe is read-only and never accesses
        // storage. It returns only a count, not the transferred identifiers.
        if (method == "validateRecoveryIds") {
            return validateRecoveryIds(arg, extras)
        }
        if (method == "recoverSyntheticAcceptance") {
            return recoverSyntheticAcceptance(arg, extras)
        }

        // Synthetic state commands accept only a fixed version field.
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
            return synchronized(PaymentDetectorIsolatedProbeState.lock) {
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

    private fun validateRecoveryIds(arg: String?, extras: Bundle?): Bundle {
        // The received descriptor is always closed, including invalid requests.
        return try {
            if (extras == null) return reply("INVALID_REQUEST")
            val payload = extras.getParcelable("payload", SharedMemory::class.java)
                ?: return reply("INVALID_REQUEST")
            payload.use { memory ->
                if (
                    arg != null ||
                    extras.keySet() != setOf("version", "payload") ||
                    extras.getInt("version", -1) != VERSION
                ) {
                    return reply("INVALID_REQUEST")
                }
                val ids = PaymentRecoveryIpcPayload.decode(memory)
                reply("OK").apply { putInt("validatedCount", ids.size) }
            }
        } catch (_: Exception) {
            reply("INVALID_REQUEST")
        }
    }

    // Validate the complete descriptor before opening the synthetic repository.
    // Once delivered, a mutation is never automatically replayed by the caller.
    private fun recoverSyntheticAcceptance(arg: String?, extras: Bundle?): Bundle {
        val ids = try {
            val payload = extras?.getParcelable("payload", SharedMemory::class.java)
                ?: return reply("INVALID_REQUEST")
            payload.use { memory ->
                if (
                    arg != null ||
                    extras.keySet() != setOf("version", "payload") ||
                    extras.getInt("version", -1) != VERSION
                ) {
                    return reply("INVALID_REQUEST")
                }
                PaymentRecoveryIpcPayload.decode(memory)
            }
        } catch (_: Exception) {
            return reply("INVALID_REQUEST")
        }
        val identity = Binder.clearCallingIdentity()
        try {
            return synchronized(PaymentDetectorIsolatedProbeState.lock) {
                try {
                    val appContext = checkNotNull(context).applicationContext
                    val owner = PaymentDetectionPrivacyStore(appContext, namespace = NAMESPACE)
                    if (!owner.hasActiveOwner()) return@synchronized reply("OWNER_REQUIRED")
                    val repository = PaymentCandidateRepository(
                        appContext, owner, databaseName = owner.candidateDatabaseName,
                    )
                    val recovery = repository.recoverAccepting(ids)
                    reply("OK").apply {
                        putInt("completedCount", recovery.completedCandidateIds.size)
                        putInt("returnedCount", recovery.returnedToPendingCandidateIds.size)
                    }
                } catch (_: RuntimeException) {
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
            "checkProductionStorageBoundary" -> {
                // Constructors and lazy DB provider acquisition only; no
                // real owner read, database query, mutation or purge.
                return reply("OK").apply {
                    putBoolean("ownerDenied", denied { PaymentDetectionPrivacyStore(appContext) })
                    putBoolean("settingsDenied", denied {
                        PaymentDetectionSettingsStore(appContext, owner)
                    })
                    putBoolean("databaseDenied", denied {
                        PaymentCandidateDatabaseProvider.get(appContext)
                    })
                }
            }
            "prepareAcceptanceRecovery" -> {
                // A fixed synthetic fixture; no real source, alert or database.
                owner.purge(NativePurgeReason.LOCAL_RESET)
                PaymentDetectorIsolatedProbeState.clearReceipt(appContext)
                owner.registerOwner(SYNTHETIC_OWNER)
                val repository = PaymentCandidateRepository(
                    appContext, owner, databaseName = owner.candidateDatabaseName,
                )
                val first = repository.persist(syntheticCandidate(1234L), "ipc-recovery-first")
                val second = repository.persist(syntheticCandidate(4321L), "ipc-recovery-second")
                val reservation = repository.beginAcceptance(first.candidateId)
                repository.beginAcceptance(second.candidateId)
                return reply("OK").apply {
                    // This is a generated synthetic UUID, not a financial identifier.
                    putString("syntheticReservedId", reservation.reservedTransactionId)
                }
            }
            "acceptanceRecoveryState" -> {
                if (!owner.hasActiveOwner()) return reply("OWNER_REQUIRED")
                val repository = PaymentCandidateRepository(
                    appContext, owner, databaseName = owner.candidateDatabaseName,
                )
                val entities = repository.entitiesForActiveOwner()
                return reply("OK").apply {
                    putInt("accepting", entities.count { it.status == CandidateStatus.ACCEPTING.storageValue })
                    putInt("accepted", entities.count { it.status == CandidateStatus.ACCEPTED.storageValue })
                    putInt("pending", entities.count { it.status == CandidateStatus.PENDING.storageValue })
                }
            }
            "register" -> owner.registerOwner(SYNTHETIC_OWNER)
            "purge" -> {
                owner.purge(NativePurgeReason.LOCAL_RESET)
                PaymentDetectorIsolatedProbeState.clearReceipt(appContext)
            }
            "prepareListener" -> {
                owner.purge(NativePurgeReason.LOCAL_RESET)
                PaymentDetectorIsolatedProbeState.clearReceipt(appContext)
                owner.registerOwner(SYNTHETIC_OWNER)
                PaymentDetectionSettingsStore(appContext, owner, NAMESPACE).updateSettings(
                    true,
                    setOf(SYNTHETIC_SOURCE),
                )
            }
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

    private fun syntheticCandidate(amount: Long) = PaymentDetectionResult.Candidate(
        tier = PaymentMatchTier.EXACT,
        sourceAppId = "aura-synthetic-source",
        operationType = "card_payment",
        amountMinorUnits = amount,
        currency = "EUR",
        merchant = null,
        occurredAtEpochMillis = System.currentTimeMillis(),
        matchedRuleId = "synthetic-wallet-card-payment-v1",
        ruleVersion = "synthetic-wallet-v1",
    )

    private fun denied(operation: () -> Unit): Boolean =
        try {
            operation()
            false
        } catch (_: WrongPaymentDetectorStorageProcessException) {
            true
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
        private const val NAMESPACE = PaymentDetectorIsolatedProbeState.NAMESPACE
        private const val SYNTHETIC_OWNER = "detector-ipc-probe-owner"
        private const val SYNTHETIC_SOURCE = PaymentDetectorIsolatedProbeState.SYNTHETIC_SOURCE
        private val COMMANDS = setOf(
            "status", "register", "enable", "disable", "purge",
            "prepareListener", "checkProductionStorageBoundary",
            "prepareAcceptanceRecovery", "acceptanceRecoveryState",
        )
    }
}
