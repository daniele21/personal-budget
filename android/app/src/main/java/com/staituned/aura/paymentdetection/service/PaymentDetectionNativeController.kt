package com.staituned.aura.paymentdetection.service

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentCandidateRepository
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettings
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
import com.staituned.aura.paymentdetection.data.PaymentDetectorStorageSerial
import com.staituned.aura.paymentdetection.data.SupportedPaymentAppCatalog
import com.staituned.aura.paymentdetection.events.PaymentCandidateChange
import com.staituned.aura.paymentdetection.events.PaymentCandidateChangeReason
import com.staituned.aura.paymentdetection.events.PaymentCandidateEventBus
import com.staituned.aura.paymentdetection.listener.AppProcessLifecycleDiagnostics
import com.staituned.aura.paymentdetection.listener.NotificationAccessController
import com.staituned.aura.paymentdetection.listener.PaymentDetectionListenerRuntime
import com.staituned.aura.paymentdetection.notification.PaymentCandidateNotifier

internal data class PaymentDetectionAccessSnapshot(
    val osPermissionGranted: Boolean,
    val androidFrameworkV2Approved: Boolean?,
    val androidV2ComponentEnabled: Boolean?,
    val androidBackgroundRestricted: Boolean?,
    val listenerConnected: Boolean,
    val listenerAccessUpgradeRequired: Boolean,
    val auraNotificationPermissionGranted: Boolean,
    val candidateNotificationsEnabled: Boolean,
)

/**
 * Native command boundary for the UI adapter. Does not depend on Capacitor
 * or retain an Activity. The listener, workers and this controller still
 * share the default app process and the existing owner/storage invariants.
 * Moving it across a process boundary requires an explicit IPC contract.
 */
internal class PaymentDetectionNativeController(context: Context) : PaymentDetectionNativeEndpoint {
    private val context = context.applicationContext
    private val privacyStore = PaymentDetectionPrivacyStore(this.context)
    private val settingsStore = PaymentDetectionSettingsStore(this.context, privacyStore)
    private val accessController = NotificationAccessController(this.context)
    private val candidateRepository = PaymentCandidateRepository(this.context, privacyStore)
    private val candidateNotifier = PaymentCandidateNotifier(this.context)

    override fun initialize() {
        accessController.synchronizeComponentLifecycle()
        try {
            privacyStore.recoverInterruptedPurge()
        } catch (_: RuntimeException) {
            // The durable journal blocks owner access until recovery succeeds.
        }
    }

    override fun registerOwner(firebaseUid: String) = PaymentDetectorStorageSerial.run {
        val ownerChanged = privacyStore.registerOwner(firebaseUid) {
            candidateNotifier.cancelAll()
        }
        if (ownerChanged) {
            PaymentDetectionListenerRuntime.resetDiagnostics()
        }
        PaymentDetectorScheduleSignals.reconcile(context)
    }

    override fun purge(reason: NativePurgeReason) = PaymentDetectorStorageSerial.run {
        candidateNotifier.cancelAll()
        privacyStore.purge(reason)
        PaymentDetectionListenerRuntime.resetDiagnostics()
        PaymentDetectorScheduleSignals.cancel(context)
    }

    override fun getSettings() = settingsStore.getSettings()

    override fun getStatusSettings(): PaymentDetectionSettings {
        val settings = settingsStore.getSettings()
        recoverNotificationListenerIfNeeded(settings)
        return settings
    }

    override fun updateSettings(
        requestedEnabled: Boolean,
        selectedPackages: Set<String>,
    ): PaymentDetectionSettings {
        val settings = PaymentDetectorStorageSerial.run {
            settingsStore.updateSettings(requestedEnabled, selectedPackages).also {
                if (it.requestedEnabled) {
                    PaymentDetectorScheduleSignals.reconcile(context)
                } else {
                    PaymentDetectorScheduleSignals.cancel(context)
                    candidateNotifier.cancelAll()
                }
            }
        }
        // Never hold the storage lock across a main-looper health probe.
        recoverNotificationListenerIfNeeded(settings)
        return settings
    }

    override fun listSupportedApps() = SupportedPaymentAppCatalog.supportedApps(context)

    override fun hasCurrentGrant(): Boolean = accessController.state().currentGranted

    override fun repairNotificationListener(): Boolean {
        if (!accessController.repairListenerIfGranted()) return false
        PaymentDetectorScheduleSignals.repair(context)
        return true
    }

    override fun accessSnapshot(): PaymentDetectionAccessSnapshot {
        val granted = accessController.isGranted()
        val system = accessController.systemEvidence()
        return PaymentDetectionAccessSnapshot(
            osPermissionGranted = granted,
            androidFrameworkV2Approved = system.frameworkV2Approved,
            androidV2ComponentEnabled = system.v2ComponentEnabled,
            androidBackgroundRestricted = system.backgroundRestricted,
            listenerConnected = accessController.isEffectiveListenerConnected(),
            listenerAccessUpgradeRequired = accessController.migrationRequired(),
            auraNotificationPermissionGranted =
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                    PackageManager.PERMISSION_GRANTED,
            candidateNotificationsEnabled = candidateNotifier.areCandidateAlertsEnabled(),
        )
    }

    override fun diagnostics() = PaymentDetectionListenerRuntime.diagnosticsSnapshot()

    override fun processEvidence() = AppProcessLifecycleDiagnostics.read(context)

    override fun listCandidates() = candidateRepository.listPending()

    override fun getCandidate(candidateId: String) = candidateRepository.get(candidateId)

    override fun ignoreCandidate(candidateId: String) {
        candidateRepository.ignore(candidateId)
        candidateNotifier.cancel(candidateId)
        PaymentCandidateEventBus.publish(
            context,
            PaymentCandidateChange(PaymentCandidateChangeReason.IGNORED, candidateId),
        )
    }

    override fun beginAcceptance(candidateId: String) = candidateRepository.beginAcceptance(candidateId)

    override fun completeAcceptance(candidateId: String, acceptanceToken: String, edited: Boolean) {
        candidateRepository.completeAcceptance(
            candidateId = candidateId,
            acceptanceToken = acceptanceToken,
            edited = edited,
        )
        candidateNotifier.cancel(candidateId)
        PaymentCandidateEventBus.publish(
            context,
            PaymentCandidateChange(PaymentCandidateChangeReason.DELETED, candidateId),
        )
    }

    override fun recoverAcceptance(persistedTransactionIds: Set<String>) =
        candidateRepository.recoverAccepting(persistedTransactionIds).also { recovery ->
            recovery.completedCandidateIds.forEach { candidateId ->
                candidateNotifier.cancel(candidateId)
                PaymentCandidateEventBus.publish(
                    context,
                    PaymentCandidateChange(PaymentCandidateChangeReason.DELETED, candidateId),
                )
            }
            recovery.returnedToPendingCandidateIds.forEach { candidateId ->
                PaymentCandidateEventBus.publish(
                    context,
                    PaymentCandidateChange(PaymentCandidateChangeReason.UPDATED, candidateId),
                )
            }
        }

    override fun deleteAllCandidates(): Int {
        val deletedCount = candidateRepository.deleteAllForOwner()
        candidateNotifier.cancelAll()
        PaymentCandidateEventBus.publish(
            context,
            PaymentCandidateChange(PaymentCandidateChangeReason.DELETED, null),
        )
        return deletedCount
    }

    private fun recoverNotificationListenerIfNeeded(settings: PaymentDetectionSettings) {
        if (!settings.requestedEnabled) return
        PaymentListenerRecoveryCoordinator(context).recoverNow()
        PaymentDetectorScheduleSignals.reconcile(context)
    }
}
