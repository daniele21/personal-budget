package com.staituned.aura.paymentdetection.service

import java.util.concurrent.Executor
import java.util.concurrent.RejectedExecutionException

/**
 * One asynchronous settings-read lane with at most one replaceable pending
 * request. A newer sync or explicit cancellation invalidates older reads.
 * Read outside the lock; apply only while the request is still current.
 * WorkManager commands are serialized with cancellation, never with IPC reads.
 */
internal class RecoveryScheduleReconciler(private val executor: Executor) {
    private data class Request(
        val generation: Long,
        val read: () -> RecoverySchedulingDecision,
        val apply: (RecoverySchedulingDecision) -> Unit,
    )

    private val lock = Any()
    private var generation = 0L
    private var pending: Request? = null
    private var draining = false

    fun request(
        read: () -> RecoverySchedulingDecision,
        apply: (RecoverySchedulingDecision) -> Unit,
    ) {
        synchronized(lock) {
            pending = Request(++generation, read, apply)
            if (draining) return
            draining = true
            try {
                executor.execute(::drain)
            } catch (_: RejectedExecutionException) {
                pending = null
                draining = false
            }
        }
    }

    fun invalidateAndRun(action: () -> Unit) {
        synchronized(lock) {
            generation++
            pending = null
            action()
        }
    }

    fun runSerialized(action: () -> Unit) {
        synchronized(lock) { action() }
    }

    private fun drain() {
        while (true) {
            val request = synchronized(lock) {
                val next = pending
                if (next == null) {
                    draining = false
                    return
                }
                pending = null
                next
            }
            val decision = try {
                request.read()
            } catch (_: RuntimeException) {
                RecoverySchedulingDecision.PRESERVE_EXISTING
            }
            synchronized(lock) {
                if (request.generation == generation) {
                    try {
                        request.apply(decision)
                    } catch (_: RuntimeException) {
                        // A later sync can reconcile transient scheduler failure.
                        // Do not let a failed apply strand the asynchronous lane.
                    }
                }
            }
        }
    }
}
