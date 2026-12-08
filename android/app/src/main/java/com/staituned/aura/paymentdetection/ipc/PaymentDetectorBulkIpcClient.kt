package com.staituned.aura.paymentdetection.ipc

import android.content.Context
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import com.staituned.aura.paymentdetection.data.AcceptanceRecoveryResult
import com.staituned.aura.paymentdetection.data.CandidatePayloadUnavailableException
import com.staituned.aura.paymentdetection.data.PaymentCandidateRecord
import com.staituned.aura.paymentdetection.data.PaymentRecoveryTransactionIds
import com.staituned.aura.paymentdetection.service.PaymentDetectorBulkEndpoint
import java.io.BufferedInputStream
import java.io.DataInputStream

internal enum class DetectorBulkFailure {
    NO_SESSION,
    TRANSPORT,
    SERVER_BUSY,
    OWNER_SESSION_STALE,
    MALFORMED_RESPONSE,
    STALE_CLIENT,
    SERVER_UNAVAILABLE,
}

internal class DetectorBulkUnavailableException(
    val failure: DetectorBulkFailure = DetectorBulkFailure.SERVER_UNAVAILABLE,
) : IllegalStateException("Detector bulk response unavailable.")

/** Same local contract as the production controller, no partial result or local fallback. */
internal class PaymentDetectorBulkIpcClient(
    context: Context,
    authority: String,
    detectorProcess: String,
    private val sessions: DetectorOwnerSessionGate,
) : PaymentDetectorBulkEndpoint {
    private val connection = PrivateDetectorConnection(context, authority, detectorProcess, BoundedDetectorCall(30_000L))

    private data class Response<T>(val status: String, val value: T? = null)

    override fun listCandidates(): List<PaymentCandidateRecord> =
        call(PaymentDetectorBulkProtocol.LIST, null, PaymentDetectorBulkFrames::readCandidates)

    override fun recoverAcceptance(persistedTransactionIds: Set<String>): AcceptanceRecoveryResult =
        call(
            PaymentDetectorBulkProtocol.RECOVER,
            PaymentRecoveryTransactionIds.normalize(persistedTransactionIds),
            PaymentDetectorBulkFrames::readRecovery,
        )

    private fun <T : Any> call(
        method: String,
        ids: Set<String>?,
        decode: (DataInputStream) -> T,
    ): T {
        val ticket = sessions.capture() ?: throw DetectorBulkUnavailableException(DetectorBulkFailure.NO_SESSION)
        val result = connection.call operation@{ remote ->
            val deadline = SystemClock.elapsedRealtime() + PaymentDetectorBulkProtocol.PIPE_DEADLINE_MS
            val (reader, writer) = ParcelFileDescriptor.createPipe()
            reader.use { readEnd ->
                val reply = writer.use { writeEnd ->
                    val payload = ids?.let(PaymentRecoveryIpcPayload::encode)
                    try {
                        remote.call(method, null, Bundle().apply {
                            putInt("version", PaymentDetectorBulkProtocol.VERSION)
                            putString("session", ticket.session)
                            putParcelable("response", writeEnd)
                            payload?.let { putParcelable("payload", it) }
                        })
                    } finally {
                        payload?.close()
                    }
                }
                if (reply == null || reply.keySet() != setOf("version", "status") ||
                    reply.getInt("version", -1) != PaymentDetectorBulkProtocol.VERSION
                ) return@operation Response<T>("MALFORMED_RESPONSE")
                val status = reply.getString("status") ?: "UNAVAILABLE"
                if (status != "OK") return@operation Response<T>(status)
                val pipe = DeadlineDetectorPipe(readEnd.fileDescriptor, deadline, writing = false)
                val stream = DataInputStream(BufferedInputStream(pipe.input(), 16 * 1024))
                val value = try {
                    decode(stream)
                } catch (_: Exception) {
                    return@operation Response<T>("MALFORMED_RESPONSE")
                }
                // The snapshot is detached while it is streamed. Recheck
                // the server owner before exposing any of the decoded data.
                val verified = remote.call(
                    DetectorNativeMethod.VERIFY_SESSION.wire,
                    null,
                    PaymentDetectorNativeProtocol.request(Bundle().apply {
                        putString("session", ticket.session)
                    }),
                )?.let(PaymentDetectorNativeProtocol::readReply)
                if (verified?.first != "OK") return@operation Response<T>(
                    if (verified?.first == "OWNER_SESSION_STALE") "OWNER_SESSION_STALE" else "UNAVAILABLE",
                )
                Response("OK", value)
            }
        } ?: throw DetectorBulkUnavailableException(DetectorBulkFailure.TRANSPORT)
        if (result.status == "OWNER_SESSION_STALE") {
            sessions.invalidate(ticket)
            throw DetectorBulkUnavailableException(DetectorBulkFailure.OWNER_SESSION_STALE)
        }
        if (!sessions.isCurrent(ticket)) throw DetectorBulkUnavailableException(DetectorBulkFailure.STALE_CLIENT)
        return when (result.status) {
            "OK" -> result.value ?: throw DetectorBulkUnavailableException(DetectorBulkFailure.MALFORMED_RESPONSE)
            "BUSY" -> throw DetectorBulkUnavailableException(DetectorBulkFailure.SERVER_BUSY)
            "MALFORMED_RESPONSE" -> throw DetectorBulkUnavailableException(DetectorBulkFailure.MALFORMED_RESPONSE)
            "STORAGE_UNAVAILABLE" -> throw CandidatePayloadUnavailableException()
            "INVALID_REQUEST" -> throw IllegalArgumentException("Invalid detector bulk request.")
            else -> throw DetectorBulkUnavailableException(DetectorBulkFailure.SERVER_UNAVAILABLE)
        }
    }
}
