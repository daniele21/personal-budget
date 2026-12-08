package com.staituned.aura.paymentdetection.ipc

import android.content.Context
import com.staituned.aura.paymentdetection.service.CandidateCleanupOutcome
import com.staituned.aura.paymentdetection.service.PaymentDetectorMaintenanceEndpoint
import com.staituned.aura.paymentdetection.service.PaymentListenerRecoveryResult
import com.staituned.aura.paymentdetection.service.RecoverySchedulingDecision

/**
 * Remote implementation of the same maintenance endpoint used by WorkManager.
 * Until the production owner migration, only debug instrumentation connects
 * this client. Never fall back to a local repository on transport failure.
 */
internal class PaymentDetectorMaintenanceIpcClient(
    context: Context,
    authority: String,
    detectorProcess: String,
    bounded: BoundedDetectorCall = BoundedDetectorCall(lane = BoundedDetectorCall.Lane.MAINTENANCE),
) : PaymentDetectorMaintenanceEndpoint {
    private val connection = PrivateDetectorConnection(context, authority, detectorProcess, bounded)

    override fun recoveryScheduling(): RecoverySchedulingDecision {
        val outcome = callOutcome(DetectorMaintenanceMethod.SCHEDULING)
        return RecoverySchedulingDecision.entries.firstOrNull { it.name == outcome }
            ?: RecoverySchedulingDecision.PRESERVE_EXISTING
    }

    override fun recoverListener(): PaymentListenerRecoveryResult {
        val outcome = callOutcome(DetectorMaintenanceMethod.RECOVER)
        return PaymentListenerRecoveryResult.entries.firstOrNull { it.name == outcome }
            ?: PaymentListenerRecoveryResult.FAILED
    }

    override fun cleanupCandidates(): CandidateCleanupOutcome {
        val outcome = callOutcome(DetectorMaintenanceMethod.CLEANUP)
        return CandidateCleanupOutcome.entries.firstOrNull { it.name == outcome }
            ?: CandidateCleanupOutcome.UNAVAILABLE
    }

    private fun callOutcome(method: DetectorMaintenanceMethod): String? =
        connection.call { remote ->
            PaymentDetectorMaintenanceProtocol.outcome(
                remote.call(method.wireName, null, PaymentDetectorMaintenanceProtocol.request()),
            )
        }
}
