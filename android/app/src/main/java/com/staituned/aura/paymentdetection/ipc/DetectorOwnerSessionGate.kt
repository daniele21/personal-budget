package com.staituned.aura.paymentdetection.ipc

import java.util.concurrent.locks.ReentrantLock

/**
 * Client-local admission fence. Invalidate outstanding results before an
 * owner transition, and never automatically replay an uncertain transition.
 * A distinct lock prevents concurrent lifecycle transitions without blocking
 * a caller behind another IPC operation.
 */
internal class DetectorOwnerSessionGate {
    internal data class Ticket(val generation: Long, val session: String)

    private val lock = Any()
    private val transition = ReentrantLock()
    private var generation = 0L
    private var active: Ticket? = null
    private var purgeExpectation: String? = null

    fun capture(): Ticket? = synchronized(lock) { active }

    fun isCurrent(ticket: Ticket): Boolean = synchronized(lock) { active == ticket }

    fun invalidate(ticket: Ticket) {
        synchronized(lock) {
            if (active == ticket) {
                generation++
                active = null
            }
        }
    }

    fun register(operation: () -> String) = transition {
        invalidateAll()
        val session = operation()
        synchronized(lock) {
            purgeExpectation = session
            active = Ticket(generation, session)
        }
    }

    fun purge(operation: (String?) -> Unit) = transition {
        invalidateAll()
        val expected = synchronized(lock) { purgeExpectation }
        operation(expected)
        synchronized(lock) {
            // Keep the old expectation, even after success, so a delayed
            // duplicate purge cannot remove an account registered elsewhere.
            purgeExpectation = expected ?: PaymentDetectorOwnerCommandBoundary.NO_OWNER
        }
    }

    private fun invalidateAll() = synchronized(lock) {
        generation++
        active = null
    }

    private fun <T> transition(operation: () -> T): T {
        check(transition.tryLock()) { "Detector owner transition already in progress." }
        try {
            return operation()
        } finally {
            transition.unlock()
        }
    }
}
