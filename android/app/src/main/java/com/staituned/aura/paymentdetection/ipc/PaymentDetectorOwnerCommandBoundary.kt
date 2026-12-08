package com.staituned.aura.paymentdetection.ipc

import com.staituned.aura.paymentdetection.data.PaymentDetectorCommandArguments
import com.staituned.aura.paymentdetection.data.DetectorRegistrationReceiptStore

internal class DetectorOwnerSessionChangedException : IllegalStateException("Detector owner changed.")
internal class DetectorLifecycleOutcomeUnknownException : IllegalStateException("Detector lifecycle outcome unknown.")

internal enum class DetectorLifecycleKind { REGISTER, PURGE }

/**
 * The provider supplies its single owner-command lock and an authoritative
 * session read. Validation and the endpoint invocation share that lock.
 * Never hold it while writing a bulk response pipe or waiting for the UI.
 */
internal class PaymentDetectorOwnerCommandBoundary(
    private val lock: Any,
    private val registrationReceipts: DetectorRegistrationReceiptStore? = null,
    private val currentSession: () -> String?,
) {
    private data class LifecycleReceipt(
        val operationId: String,
        val kind: DetectorLifecycleKind,
        val session: String?,
    )

    // One bounded, process-local receipt (purge never survives process death).
    // For real providers, registration proof is owned by the active owner's
    // existing private preferences. Not an idempotency key or a second journal.
    private var lifecycleReceipt: LifecycleReceipt? = null

    fun <T> run(action: () -> T): T = synchronized(lock, action)

    fun invalidateLifecycleReceipt() {
        check(Thread.holdsLock(lock))
        lifecycleReceipt = null
        registrationReceipts?.clearCompletedRegistration()
    }

    /** Called only after the complete endpoint operation has returned. */
    fun recordLifecycle(operationId: String, kind: DetectorLifecycleKind): String? {
        check(Thread.holdsLock(lock))
        val session = when (kind) {
            DetectorLifecycleKind.REGISTER -> registeredSession()
            DetectorLifecycleKind.PURGE -> {
                check(currentSession() == null)
                null
            }
        }
        if (kind == DetectorLifecycleKind.REGISTER && registrationReceipts != null) {
            registrationReceipts.recordCompletedRegistration(operationId, checkNotNull(session))
        } else {
            lifecycleReceipt = LifecycleReceipt(operationId, kind, session)
        }
        return session
    }

    /** Read-only evidence of this exact completed operation in the current lifetime. */
    fun reconcileLifecycle(operationId: String, kind: DetectorLifecycleKind): String? {
        check(Thread.holdsLock(lock))
        if (kind == DetectorLifecycleKind.REGISTER && registrationReceipts != null) {
            val session = registrationReceipts.readCompletedRegistration(operationId)
                ?: throw DetectorLifecycleOutcomeUnknownException()
            if (session != currentSession()) throw DetectorLifecycleOutcomeUnknownException()
            return session
        }
        val receipt = lifecycleReceipt
            ?: throw DetectorLifecycleOutcomeUnknownException()
        if (receipt.operationId != operationId || receipt.kind != kind ||
            receipt.session != currentSession()
        ) throw DetectorLifecycleOutcomeUnknownException()
        return receipt.session
    }

    fun requireCurrent(expected: String) {
        check(Thread.holdsLock(lock))
        if (currentSession() != expected) throw DetectorOwnerSessionChangedException()
    }

    fun registeredSession(): String {
        check(Thread.holdsLock(lock))
        return PaymentDetectorCommandArguments.ownerSession(currentSession())
    }

    fun requirePurgeExpectation(expected: String?) {
        check(Thread.holdsLock(lock))
        val current = currentSession()
        // Explicit cold lifecycle purge is permitted as before. Once a client
        // has observed a session (or an empty owner), it may not clear a newer
        // owner. An empty session alone is not proof of completed purge.
        if (expected != null && current != null && expected != current) {
            throw DetectorOwnerSessionChangedException()
        }
    }

    companion object {
        const val NO_OWNER = "NO_OWNER"

        fun validatePurgeExpectation(value: String?): String? =
            value?.let {
                if (it == NO_OWNER) it else PaymentDetectorCommandArguments.ownerSession(it)
            }
    }
}
