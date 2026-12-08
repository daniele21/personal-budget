package com.staituned.aura.paymentdetection.service

/**
 * One adapter-owned endpoint, confined to its existing serial worker lane.
 * Initialization may be retried after failure; user commands are never replayed.
 * Destruction can invalidate queued startup without waiting for a blocked call.
 */
internal class DetectorEndpointStartup<T : Any>(
    private val create: () -> T,
    private val initialize: (T) -> Unit,
    private val requireWorker: () -> Unit,
) : AutoCloseable {
    @Volatile
    private var closed = false
    private var endpoint: T? = null
    private var initialized = false

    fun get(): T {
        requireWorker()
        check(!closed) { "Detector adapter closed." }
        val value = endpoint ?: create().also {
            check(!closed) { "Detector adapter closed." }
            endpoint = it
        }
        if (!initialized) {
            initialize(value)
            check(!closed) { "Detector adapter closed." }
            initialized = true
        }
        check(!closed) { "Detector adapter closed." }
        return value
    }

    override fun close() {
        closed = true
    }
}
