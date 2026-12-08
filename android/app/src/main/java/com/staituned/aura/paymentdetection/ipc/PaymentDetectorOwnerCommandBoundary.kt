package com.staituned.aura.paymentdetection.ipc

import com.staituned.aura.paymentdetection.data.PaymentDetectorCommandArguments

internal class DetectorOwnerSessionChangedException : IllegalStateException("Detector owner changed.")

/**
 * The provider supplies its single owner-command lock and an authoritative
 * session read. Validation and the endpoint invocation share that lock.
 * Never hold it while writing a bulk response pipe or waiting for the UI.
 */
internal class PaymentDetectorOwnerCommandBoundary(
    private val lock: Any,
    private val currentSession: () -> String?,
) {
    fun <T> run(action: () -> T): T = synchronized(lock, action)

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
        // owner. A lost purge response may be reconciled against no owner.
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
