package com.staituned.aura.paymentdetection.service

import android.content.Context
import com.staituned.aura.paymentdetection.data.PaymentCandidateRepository
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore

internal enum class CandidateCleanupOutcome {
    COMPLETED,
    UNAVAILABLE,
    FAILED,
}

/**
 * Local detector maintenance endpoint. WorkManager adapters must not open
 * detector storage or inspect process-local listener endpoints themselves.
 * Today these commands still execute in the default owning process; a future
 * private IPC implementation must preserve these exact outcomes, and leave
 * the WorkManager scheduler in its existing process.
 */
internal interface PaymentDetectorMaintenanceEndpoint {
    fun recoveryScheduling(): RecoverySchedulingDecision
    fun recoverListener(): PaymentListenerRecoveryResult
    fun cleanupCandidates(): CandidateCleanupOutcome
}

internal class PaymentDetectorMaintenanceCommands(context: Context) : PaymentDetectorMaintenanceEndpoint {
    private val context = context.applicationContext

    override fun recoveryScheduling(): RecoverySchedulingDecision {
        val enabled = try {
            val privacyStore = PaymentDetectionPrivacyStore(context)
            privacyStore.hasActiveOwner() &&
                PaymentDetectionSettingsStore(context, privacyStore).getSettings().requestedEnabled
        } catch (_: RuntimeException) {
            // An unavailable owner/settings read is not an explicit opt-out.
            null
        }
        return recoverySchedulingDecision(enabled)
    }

    override fun recoverListener(): PaymentListenerRecoveryResult =
        PaymentListenerRecoveryCoordinator(context).recoverNow()

    override fun cleanupCandidates(): CandidateCleanupOutcome {
        val privacyStore = try {
            PaymentDetectionPrivacyStore(context).also {
                if (!it.hasActiveOwner()) return CandidateCleanupOutcome.COMPLETED
            }
        } catch (_: RuntimeException) {
            return CandidateCleanupOutcome.UNAVAILABLE
        }
        return try {
            PaymentCandidateRepository(context = context, privacyStore = privacyStore).cleanup()
            CandidateCleanupOutcome.COMPLETED
        } catch (_: RuntimeException) {
            // Preserve the existing cleanup failure policy without exposing data.
            CandidateCleanupOutcome.FAILED
        }
    }
}
