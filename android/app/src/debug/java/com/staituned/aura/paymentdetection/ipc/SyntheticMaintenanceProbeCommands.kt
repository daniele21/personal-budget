package com.staituned.aura.paymentdetection.ipc

import android.content.Context
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
import com.staituned.aura.paymentdetection.service.CandidateCleanupOutcome
import com.staituned.aura.paymentdetection.service.PaymentDetectorMaintenanceEndpoint
import com.staituned.aura.paymentdetection.service.PaymentListenerRecoveryResult
import com.staituned.aura.paymentdetection.service.RecoverySchedulingDecision
import com.staituned.aura.paymentdetection.service.recoverySchedulingDecision

/**
 * Debug-only typed endpoint. Reads the existing synthetic owner's opt-in;
 * recovery and cleanup outcomes are fixtures, not real system bind/Room work.
 */
internal class SyntheticMaintenanceProbeCommands(context: Context) : PaymentDetectorMaintenanceEndpoint {
    private val owner = PaymentDetectionPrivacyStore(
        context, namespace = PaymentDetectorIsolatedProbeState.NAMESPACE,
    )
    private val settings = PaymentDetectionSettingsStore(
        context, owner, PaymentDetectorIsolatedProbeState.NAMESPACE,
    )

    override fun recoveryScheduling(): RecoverySchedulingDecision =
        recoverySchedulingDecision(owner.hasActiveOwner() && settings.getSettings().requestedEnabled)

    override fun recoverListener(): PaymentListenerRecoveryResult =
        if (recoveryScheduling() == RecoverySchedulingDecision.ENABLE) {
            PaymentListenerRecoveryResult.BIND_WAITING
        } else {
            PaymentListenerRecoveryResult.DISABLED
        }

    override fun cleanupCandidates(): CandidateCleanupOutcome = CandidateCleanupOutcome.COMPLETED
}
