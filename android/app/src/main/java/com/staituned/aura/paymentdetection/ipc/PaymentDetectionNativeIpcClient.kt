package com.staituned.aura.paymentdetection.ipc

import android.content.Context
import android.os.Bundle
import com.staituned.aura.paymentdetection.data.CandidateNotFoundException
import com.staituned.aura.paymentdetection.data.CandidatePayloadUnavailableException
import com.staituned.aura.paymentdetection.data.CandidateStateException
import com.staituned.aura.paymentdetection.data.CandidateTokenException
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentDetectorCommandArguments
import com.staituned.aura.paymentdetection.security.SecureOpaqueId
import com.staituned.aura.paymentdetection.service.PaymentDetectionNativeEndpoint
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettings
import com.staituned.aura.paymentdetection.service.PaymentDetectorBulkEndpoint
import com.staituned.aura.paymentdetection.ipc.PaymentDetectorSmallValues.exact
import com.staituned.aura.paymentdetection.ipc.PaymentDetectorSmallValues.string

internal class DetectorNativeUnavailableException(
    val ownerSessionStale: Boolean = false,
) : IllegalStateException("Detector command unavailable.")

/**
 * Perform a mutation once. Only an uncertain transport/endpoint result permits
 * one bounded readback, never a second mutation. A definitive stale-owner
 * rejection is preserved. Missing proof stays unavailable.
 */
internal fun <T : Any> executeLifecycleWithReadback(
    mutation: () -> T,
    readback: () -> T,
): T = try {
    mutation()
} catch (failure: DetectorNativeUnavailableException) {
    if (failure.ownerSessionStale) throw failure
    try {
        readback()
    } catch (_: DetectorNativeUnavailableException) {
        throw failure
    }
}

/** Complete remote implementation. No automatic replay, no local storage fallback. */
internal class PaymentDetectionNativeIpcClient(
    context: Context,
    authority: String,
    detectorProcess: String,
    private val sessions: DetectorOwnerSessionGate = DetectorOwnerSessionGate(),
) : PaymentDetectionNativeEndpoint,
    PaymentDetectorBulkEndpoint by PaymentDetectorBulkIpcClient(context, authority, detectorProcess, sessions) {
    private val connection = PrivateDetectorConnection(context, authority, detectorProcess, BoundedDetectorCall())

    override fun initialize() =
        unit(DetectorNativeMethod.INITIALIZE)

    override fun registerOwner(firebaseUid: String) {
        val uid = PaymentDetectorCommandArguments.ownerUid(firebaseUid)
        sessions.register {
            val operationId = SecureOpaqueId.create()
            executeLifecycleWithReadback(
                mutation = {
                    call(DetectorNativeMethod.REGISTER, lifecycleArguments(operationId).apply {
                        putString("uid", uid)
                    }, decode = ::readRegisteredSession)
                },
                readback = {
                    call(DetectorNativeMethod.RECONCILE_REGISTER, lifecycleArguments(operationId), decode = ::readRegisteredSession)
                },
            )
        }
    }

    override fun purge(reason: NativePurgeReason) {
        sessions.purge { expected ->
            val operationId = SecureOpaqueId.create()
            executeLifecycleWithReadback(
                mutation = {
                    unit(DetectorNativeMethod.PURGE, lifecycleArguments(operationId).apply {
                        putString("reason", reason.bridgeValue)
                        putString("session", expected)
                    })
                },
                readback = { unit(DetectorNativeMethod.RECONCILE_PURGE, lifecycleArguments(operationId)) },
            )
        }
    }

    override fun getSettings() =
        call(DetectorNativeMethod.SETTINGS, decode = PaymentDetectorSmallValues::readSettings)

    override fun getStatusSettings() =
        call(DetectorNativeMethod.STATUS_SETTINGS, decode = PaymentDetectorSmallValues::readSettings)

    override fun updateSettings(requestedEnabled: Boolean, selectedPackages: Set<String>) =
        call(DetectorNativeMethod.UPDATE, PaymentDetectorSmallValues.settings(PaymentDetectionSettings(requestedEnabled, selectedPackages)), decode = PaymentDetectorSmallValues::readSettings)

    override fun listSupportedApps() =
        call(DetectorNativeMethod.APPS, decode = PaymentDetectorSmallValues::readApps)

    override fun hasCurrentGrant() =
        call(DetectorNativeMethod.GRANT, decode = PaymentDetectorSmallValues::readBoolean)

    override fun repairNotificationListener() =
        call(DetectorNativeMethod.REPAIR, decode = PaymentDetectorSmallValues::readBoolean)

    override fun accessSnapshot() =
        call(DetectorNativeMethod.ACCESS, decode = PaymentDetectorSmallValues::readAccess)

    override fun diagnostics() =
        call(DetectorNativeMethod.DIAGNOSTICS, decode = PaymentDetectorSmallValues::readDiagnostics)

    override fun processEvidence() =
        call(DetectorNativeMethod.PROCESS, decode = PaymentDetectorSmallValues::readProcess)

    override fun getCandidate(candidateId: String) =
        call(DetectorNativeMethod.GET, id(candidateId), decode = PaymentDetectorSmallValues::readCandidate)

    override fun ignoreCandidate(candidateId: String) =
        unit(DetectorNativeMethod.IGNORE, id(candidateId))

    override fun beginAcceptance(candidateId: String) =
        call(DetectorNativeMethod.BEGIN, id(candidateId), decode = PaymentDetectorSmallValues::readReservation)

    override fun completeAcceptance(candidateId: String, acceptanceToken: String, edited: Boolean) =
        unit(DetectorNativeMethod.COMPLETE, id(candidateId).apply { putString("token", PaymentDetectorCommandArguments.acceptanceToken(acceptanceToken)); putBoolean("edited", edited) })

    override fun deleteAllCandidates() =
        call(DetectorNativeMethod.DELETE, decode = PaymentDetectorSmallValues::readCount)

    private fun lifecycleArguments(operationId: String) = Bundle().apply {
        putString("operationId", operationId)
    }

    private fun readRegisteredSession(value: Bundle) =
        PaymentDetectorCommandArguments.ownerSession(value.exact("session").string("session"))

    private fun id(candidateId: String) = Bundle().apply {
        putString("id", PaymentDetectorCommandArguments.candidateId(candidateId))
    }
    private fun unit(method: DetectorNativeMethod, args: Bundle = Bundle()) =
        call(method, args) { it.exact(); Unit }

    private fun <T : Any> call(
        method: DetectorNativeMethod,
        args: Bundle = Bundle(),
        decode: (Bundle) -> T,
    ): T {
        val ticket = if (method.requiresOwner) sessions.capture() ?: throw DetectorNativeUnavailableException() else null
        val request = PaymentDetectorNativeProtocol.request(args).apply {
            ticket?.let { putString("session", it.session) }
        }
        val (status, value) = connection.call { remote ->
            remote.call(method.wire, null, request)?.let(PaymentDetectorNativeProtocol::readReply)
        } ?: throw DetectorNativeUnavailableException()
        if (status == "OWNER_SESSION_STALE") {
            ticket?.let(sessions::invalidate)
            throw DetectorNativeUnavailableException(ownerSessionStale = true)
        }
        if (ticket != null && !sessions.isCurrent(ticket)) throw DetectorNativeUnavailableException()
        val result = when (status) {
            "OK" -> try {
                decode(value ?: throw DetectorNativeUnavailableException())
            } catch (_: RuntimeException) {
                throw DetectorNativeUnavailableException()
            }
            "CANDIDATE_NOT_FOUND" -> throw CandidateNotFoundException()
            "ACCEPTANCE_TOKEN_INVALID" -> throw CandidateTokenException()
            "CANDIDATE_STATE_INVALID" -> throw CandidateStateException()
            "CANDIDATE_STORAGE_UNAVAILABLE" -> throw CandidatePayloadUnavailableException()
            "ARGUMENT_INVALID", "INVALID_REQUEST" -> throw IllegalArgumentException("Invalid detector command.")
            else -> throw DetectorNativeUnavailableException()
        }
        if (ticket != null && !sessions.isCurrent(ticket)) throw DetectorNativeUnavailableException()
        return result
    }
}
