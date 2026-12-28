package com.staituned.aura.paymentdetection.ipc

import android.os.Binder
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.os.Process
import android.os.SharedMemory
import android.os.SystemClock
import androidx.core.os.BundleCompat
import com.staituned.aura.paymentdetection.data.CandidatePayloadUnavailableException
import com.staituned.aura.paymentdetection.data.PaymentDetectorCommandArguments
import com.staituned.aura.paymentdetection.service.PaymentDetectorBulkEndpoint
import java.io.BufferedOutputStream
import java.io.DataOutputStream
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Semaphore
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

/**
 * Production bulk wire contract. The caller supplies only an anonymous pipe
 * writer and, for recovery, the validated shared-memory ID frame. Reserve
 * the sole writer before invoking an operation; never retry a mutation to
 * resize a response. Repository snapshot/transaction returns before pipe I/O.
 */
internal object PaymentDetectorBulkProtocol {
    const val VERSION = 2
    const val LIST = "bulkListCandidates"
    const val RECOVER = "bulkRecoverAcceptance"
    const val PIPE_DEADLINE_MS = 25_000L
    private val slot = Semaphore(1)
    private val writer = ThreadPoolExecutor(
        1, 1, 30L, TimeUnit.SECONDS, ArrayBlockingQueue<Runnable>(1),
        { work -> Thread(work, "aura-detector-bulk-writer").apply { isDaemon = true } },
        ThreadPoolExecutor.AbortPolicy(),
    ).apply { allowCoreThreadTimeOut(true) }

    fun recognizes(method: String) = method == LIST || method == RECOVER

    fun respond(
        method: String,
        arg: String?,
        extras: Bundle?,
        ownerBoundary: PaymentDetectorOwnerCommandBoundary,
        endpoint: () -> PaymentDetectorBulkEndpoint,
    ): Bundle {
        if (Binder.getCallingUid() != Process.myUid()) throw SecurityException("Private detector IPC.")
        var pipe: ParcelFileDescriptor? = null
        var payload: SharedMemory? = null
        var reserved = false
        var transferred = false
        val deadline = SystemClock.elapsedRealtime() + PIPE_DEADLINE_MS
        try {
            pipe = extras?.let { BundleCompat.getParcelable(it, "response", ParcelFileDescriptor::class.java) }
            payload = extras?.let { BundleCompat.getParcelable(it, "payload", SharedMemory::class.java) }
            val keys = if (method == RECOVER) setOf("version", "session", "response", "payload")
                else setOf("version", "session", "response")
            if (!recognizes(method) || arg != null || extras == null ||
                extras.keySet() != keys || extras.getInt("version", -1) != VERSION ||
                pipe == null || (method == RECOVER && payload == null)
            ) return reply("INVALID_REQUEST")
            val session = PaymentDetectorCommandArguments.ownerSession(extras.getString("session"))
            val destination = pipe
            val output = DeadlineDetectorPipe(destination.fileDescriptor, deadline, writing = true)
            val ids = payload?.let(PaymentRecoveryIpcPayload::decode) ?: emptySet()
            if (!slot.tryAcquire()) return reply("BUSY")
            reserved = true

            val identity = Binder.clearCallingIdentity()
            val write: (DataOutputStream) -> Unit = try {
                ownerBoundary.run {
                    ownerBoundary.requireCurrent(session)
                    val owner = endpoint()
                    if (method == LIST) {
                        val records = owner.listCandidates()
                        val emit: (DataOutputStream) -> Unit = { PaymentDetectorBulkFrames.writeCandidates(it, records) }
                        emit
                    } else {
                        val result = owner.recoverAcceptance(ids)
                        val emit: (DataOutputStream) -> Unit = { PaymentDetectorBulkFrames.writeRecovery(it, result) }
                        emit
                    }
                }
            } finally {
                Binder.restoreCallingIdentity(identity)
            }
            writer.execute {
                try {
                    destination.use {
                        try {
                            val stream = DataOutputStream(BufferedOutputStream(output.output(), 16 * 1024))
                            write(stream)
                            stream.flush()
                        } finally {
                            // Make admission available before EOF is observed.
                            // The old response has finished writing; no new
                            // operation can race a still-active write.
                            slot.release()
                        }
                    }
                } catch (_: Exception) {
                    // Incomplete stream fails closed on the client. A delivered
                    // mutation may already be committed; no automatic replay.
                }
            }
            transferred = true
            return reply("OK")
        } catch (_: DetectorOwnerSessionChangedException) {
            return reply("OWNER_SESSION_STALE")
        } catch (_: CandidatePayloadUnavailableException) {
            return reply("STORAGE_UNAVAILABLE")
        } catch (_: IllegalArgumentException) {
            return reply("INVALID_REQUEST")
        } catch (_: Exception) {
            return reply("UNAVAILABLE")
        } finally {
            runCatching { payload?.close() }
            if (!transferred) {
                try {
                    runCatching { pipe?.close() }
                } finally {
                    if (reserved) slot.release()
                }
            }
        }
    }

    private fun reply(status: String) = Bundle().apply {
        putInt("version", VERSION)
        putString("status", status)
    }
}
