package com.staituned.aura.paymentdetection.service

import com.staituned.aura.paymentdetection.data.AcceptanceRecoveryResult
import com.staituned.aura.paymentdetection.data.AcceptanceReservation
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentCandidateRecord
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettings
import com.staituned.aura.paymentdetection.data.SupportedPaymentAppAvailability
import com.staituned.aura.paymentdetection.listener.AppProcessLifecycleEvidence
import com.staituned.aura.paymentdetection.listener.PaymentListenerDiagnosticsSnapshot

/**
 * Detector-owned command boundary consumed by the Capacitor adapter.
 * No Activity/Intent/Capacitor types or UI permission launches. The local
 * controller is the current implementation; a remote implementation must
 * preserve all results and error semantics, including uncertain mutations.
 */
internal interface PaymentDetectionNativeEndpoint {
    fun initialize()

    fun registerOwner(firebaseUid: String)

    fun purge(reason: NativePurgeReason)

    fun getSettings(): PaymentDetectionSettings

    fun getStatusSettings(): PaymentDetectionSettings

    fun updateSettings(
        requestedEnabled: Boolean,
        selectedPackages: Set<String>,
    ): PaymentDetectionSettings

    fun listSupportedApps(): List<SupportedPaymentAppAvailability>

    fun hasCurrentGrant(): Boolean

    fun repairNotificationListener(): Boolean

    fun accessSnapshot(): PaymentDetectionAccessSnapshot

    fun diagnostics(): PaymentListenerDiagnosticsSnapshot

    fun processEvidence(): AppProcessLifecycleEvidence

    fun listCandidates(): List<PaymentCandidateRecord>

    fun getCandidate(candidateId: String): PaymentCandidateRecord

    fun ignoreCandidate(candidateId: String)

    fun beginAcceptance(candidateId: String): AcceptanceReservation

    fun completeAcceptance(candidateId: String, acceptanceToken: String, edited: Boolean)

    fun recoverAcceptance(persistedTransactionIds: Set<String>): AcceptanceRecoveryResult

    fun deleteAllCandidates(): Int
}
