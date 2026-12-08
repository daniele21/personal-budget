package com.staituned.aura.paymentdetection.ipc

import android.app.Application
import android.content.Context
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentCandidateRepository
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
import com.staituned.aura.paymentdetection.data.SupportedPaymentAppCatalog
import com.staituned.aura.paymentdetection.listener.AppProcessLifecycleDiagnostics
import com.staituned.aura.paymentdetection.listener.PaymentDetectionListenerRuntime
import com.staituned.aura.paymentdetection.service.PaymentDetectionAccessSnapshot
import com.staituned.aura.paymentdetection.service.PaymentDetectionNativeEndpoint
import com.staituned.aura.paymentdetection.service.PaymentDetectorBulkEndpoint

/** Debug-only real synthetic storage commands. Never access production owner or listener. */
internal class SyntheticNativeEndpoint(context: Context) : PaymentDetectionNativeEndpoint,
    PaymentDetectorBulkEndpoint by SyntheticAcceptanceRecoveryCommands(context) {
    private val app = context.applicationContext

    init {
        check(Application.getProcessName() == "${app.packageName}:payment_detector_ipc_probe")
    }

    private val owner = PaymentDetectionPrivacyStore(app, namespace = PaymentDetectorIsolatedProbeState.NAMESPACE)
    private val settings = PaymentDetectionSettingsStore(app, owner, PaymentDetectorIsolatedProbeState.NAMESPACE)
    private val repository = PaymentCandidateRepository(app, owner, databaseName = owner.candidateDatabaseName)

    override fun initialize() { owner.recoverInterruptedPurge() }
    override fun registerOwner(firebaseUid: String) {
        require(firebaseUid in setOf("detector-ipc-probe-owner", "detector-ipc-probe-other-owner"))
        owner.registerOwner(firebaseUid)
    }
    override fun purge(reason: NativePurgeReason) {
        require(reason == NativePurgeReason.LOGOUT || reason == NativePurgeReason.LOCAL_RESET || reason == NativePurgeReason.ACCOUNT_CHANGE)
        owner.purge(reason)
    }
    override fun getSettings() = settings.getSettings()
    override fun getStatusSettings() = settings.getSettings()
    override fun updateSettings(requestedEnabled: Boolean, selectedPackages: Set<String>) =
        settings.updateSettings(requestedEnabled, selectedPackages.also {
            require(it.all { source -> source == PaymentDetectorIsolatedProbeState.SYNTHETIC_SOURCE })
        })
    override fun listSupportedApps() = SupportedPaymentAppCatalog.supportedApps(app)
    // Deliberately never repair or claim a production listener connection.
    override fun hasCurrentGrant() = false
    override fun repairNotificationListener() = false
    override fun accessSnapshot() = PaymentDetectionAccessSnapshot(false, null, null, null, false, false, false, false)
    override fun diagnostics() = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
    override fun processEvidence() = AppProcessLifecycleDiagnostics.read(app)
    override fun getCandidate(candidateId: String) = repository.get(candidateId)
    override fun ignoreCandidate(candidateId: String) = repository.ignore(candidateId)
    override fun beginAcceptance(candidateId: String) = repository.beginAcceptance(candidateId)
    override fun completeAcceptance(candidateId: String, acceptanceToken: String, edited: Boolean) =
        repository.completeAcceptance(candidateId, acceptanceToken, edited)
    override fun deleteAllCandidates() = repository.deleteAllForOwner()
}
