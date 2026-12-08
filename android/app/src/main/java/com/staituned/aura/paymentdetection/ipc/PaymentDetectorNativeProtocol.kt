package com.staituned.aura.paymentdetection.ipc

import android.os.Binder
import android.os.Bundle
import android.os.Process
import com.staituned.aura.paymentdetection.data.CandidateNotFoundException
import com.staituned.aura.paymentdetection.data.CandidatePayloadUnavailableException
import com.staituned.aura.paymentdetection.data.CandidateStateException
import com.staituned.aura.paymentdetection.data.CandidateTokenException
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentDetectorCommandArguments
import com.staituned.aura.paymentdetection.service.PaymentDetectionNativeEndpoint
import com.staituned.aura.paymentdetection.ipc.PaymentDetectorSmallValues.exact
import com.staituned.aura.paymentdetection.ipc.PaymentDetectorSmallValues.integer
import com.staituned.aura.paymentdetection.ipc.PaymentDetectorSmallValues.string

internal enum class DetectorNativeMethod(val wire: String, vararg val keys: String) {
    INITIALIZE("nativeInitialize"),
    REGISTER("nativeRegisterOwner", "uid"),
    PURGE("nativePurge", "reason"),
    SETTINGS("nativeGetSettings"),
    STATUS_SETTINGS("nativeGetStatusSettings"),
    UPDATE("nativeUpdateSettings", "requestedEnabled", "selectedPackages"),
    APPS("nativeListSupportedApps"),
    GRANT("nativeHasCurrentGrant"),
    REPAIR("nativeRepairListener"),
    ACCESS("nativeAccessSnapshot"),
    DIAGNOSTICS("nativeDiagnostics"),
    PROCESS("nativeProcessEvidence"),
    GET("nativeGetCandidate", "id"),
    IGNORE("nativeIgnoreCandidate", "id"),
    BEGIN("nativeBeginAcceptance", "id"),
    COMPLETE("nativeCompleteAcceptance", "id", "token", "edited"),
    DELETE("nativeDeleteAllCandidates"),
}

/** Validate complete arguments before constructing a detector-owned endpoint. */
internal object PaymentDetectorNativeProtocol {
    private const val VERSION = 1

    fun recognizes(method: String) = DetectorNativeMethod.entries.any { it.wire == method }
    fun request(arguments: Bundle = Bundle()) = Bundle(arguments).apply { putInt("version", VERSION) }

    fun respond(
        method: String,
        arg: String?,
        extras: Bundle?,
        endpoint: () -> PaymentDetectionNativeEndpoint,
    ): Bundle {
        if (Binder.getCallingUid() != Process.myUid()) throw SecurityException("Private detector IPC.")
        val operation = try {
            val command = requireNotNull(DetectorNativeMethod.entries.firstOrNull { it.wire == method })
            require(arg == null)
            val args = requireNotNull(extras).exact("version", *command.keys)
            require(args.integer("version") == VERSION)
            prepare(command, args)
        } catch (_: RuntimeException) {
            return reply("INVALID_REQUEST")
        }
        val identity = Binder.clearCallingIdentity()
        try {
            return reply("OK", operation(endpoint()))
        } catch (_: CandidateNotFoundException) {
            return reply("CANDIDATE_NOT_FOUND")
        } catch (_: CandidateTokenException) {
            return reply("ACCEPTANCE_TOKEN_INVALID")
        } catch (_: CandidateStateException) {
            return reply("CANDIDATE_STATE_INVALID")
        } catch (_: CandidatePayloadUnavailableException) {
            return reply("CANDIDATE_STORAGE_UNAVAILABLE")
        } catch (_: IllegalArgumentException) {
            return reply("ARGUMENT_INVALID")
        } catch (_: Exception) {
            return reply("UNAVAILABLE")
        } finally {
            Binder.restoreCallingIdentity(identity)
        }
    }

    private fun prepare(command: DetectorNativeMethod, args: Bundle): (PaymentDetectionNativeEndpoint) -> Bundle =
        with(PaymentDetectorSmallValues) {
            when (command) {
                DetectorNativeMethod.INITIALIZE -> { owner -> owner.initialize(); Bundle() }
                DetectorNativeMethod.REGISTER -> {
                    val uid = PaymentDetectorCommandArguments.ownerUid(args.string("uid"))
                    val run: (PaymentDetectionNativeEndpoint) -> Bundle = { owner -> owner.registerOwner(uid); Bundle() }
                    run
                }
                DetectorNativeMethod.PURGE -> {
                    val reason = requireNotNull(NativePurgeReason.fromBridgeValue(args.string("reason")))
                    val run: (PaymentDetectionNativeEndpoint) -> Bundle = { owner -> owner.purge(reason); Bundle() }
                    run
                }
                DetectorNativeMethod.SETTINGS -> { owner -> settings(owner.getSettings()) }
                DetectorNativeMethod.STATUS_SETTINGS -> { owner -> settings(owner.getStatusSettings()) }
                DetectorNativeMethod.UPDATE -> {
                    val enabled = args.bool("requestedEnabled")
                    val selected = args.packages("selectedPackages")
                    val run: (PaymentDetectionNativeEndpoint) -> Bundle = { owner -> settings(owner.updateSettings(enabled, selected)) }
                    run
                }
                DetectorNativeMethod.APPS -> { owner -> apps(owner.listSupportedApps()) }
                DetectorNativeMethod.GRANT -> { owner -> boolean(owner.hasCurrentGrant()) }
                DetectorNativeMethod.REPAIR -> { owner -> boolean(owner.repairNotificationListener()) }
                DetectorNativeMethod.ACCESS -> { owner -> access(owner.accessSnapshot()) }
                DetectorNativeMethod.DIAGNOSTICS -> { owner -> diagnostics(owner.diagnostics()) }
                DetectorNativeMethod.PROCESS -> { owner -> process(owner.processEvidence()) }
                DetectorNativeMethod.GET -> {
                    val id = PaymentDetectorCommandArguments.candidateId(args.string("id"))
                    val run: (PaymentDetectionNativeEndpoint) -> Bundle = { owner -> candidate(owner.getCandidate(id)) }
                    run
                }
                DetectorNativeMethod.IGNORE -> {
                    val id = PaymentDetectorCommandArguments.candidateId(args.string("id"))
                    val run: (PaymentDetectionNativeEndpoint) -> Bundle = { owner -> owner.ignoreCandidate(id); Bundle() }
                    run
                }
                DetectorNativeMethod.BEGIN -> {
                    val id = PaymentDetectorCommandArguments.candidateId(args.string("id"))
                    val run: (PaymentDetectionNativeEndpoint) -> Bundle = { owner -> reservation(owner.beginAcceptance(id)) }
                    run
                }
                DetectorNativeMethod.COMPLETE -> {
                    val id = PaymentDetectorCommandArguments.candidateId(args.string("id"))
                    val token = PaymentDetectorCommandArguments.acceptanceToken(args.string("token"))
                    val edited = args.bool("edited")
                    val run: (PaymentDetectionNativeEndpoint) -> Bundle = { owner -> owner.completeAcceptance(id, token, edited); Bundle() }
                    run
                }
                DetectorNativeMethod.DELETE -> { owner -> count(owner.deleteAllCandidates()) }
            }
        }

    private fun reply(status: String, value: Bundle? = null) = Bundle().apply {
        putInt("version", VERSION)
        putString("status", status)
        value?.let { putBundle("value", it) }
    }

    fun readReply(reply: Bundle): Pair<String, Bundle?> = with(PaymentDetectorSmallValues) {
        require(reply.integer("version") == VERSION)
        val status = reply.string("status")
        if (status == "OK") {
            reply.exact("version", "status", "value")
            status to reply.bundle("value")
        } else {
            reply.exact("version", "status")
            status to null
        }
    }
}
