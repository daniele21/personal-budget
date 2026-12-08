package com.staituned.aura.paymentdetection.service

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentCandidateRepository
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettings
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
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
internal class PaymentDetectionNativeController(context: Context) {
    private val context = context.applicationContext
    private val privacyStore = PaymentDetectionPrivacyStore(this.context)
    private val settingsStore = PaymentDetectionSettingsStore(this.context, privacyStore)
    private val accessController = NotificationAccessController(this.context)
    private val candidateRepository = PaymentCandidateRepository(this.context, privacyStore)
    private val candidateNotifier = PaymentCandidateNotifier(this.context)

    fun initialize() {
        accessController.synchronizeComponentLifecycle()
        try {
            privacyStore.recoverInterruptedPurge()
        } catch (_: RuntimeException) {
            // The durable journal blocks owner access until recovery succeeds.
        }
    }

    fun registerOwner(firebaseUid: String) {
        val ownerChanged = privacyStore.registerOwner(firebaseUid) {
            candidateNotifier.cancelAll()
        }
        if (ownerChanged) {
            PaymentDetectionListenerRuntime.resetDiagnostics()
        }
        PaymentListenerRecoveryScheduler.sync(context)
    }

    fun purge(reason: NativePurgeReason) {
        candidateNotifier.cancelAll()
        privacyStore.purge(reason)
        PaymentDetectionListenerRuntime.resetDiagnostics()
        PaymentListenerRecoveryScheduler.cancel(context)
    }

    fun getSettings() = settingsStore.getSettings()

    fun getStatusSettings(): PaymentDetectionSettings {
        val settings = settingsStore.getSettings()
        recoverNotificationListenerIfNeeded(settings)
        return settings
    }

    fun updateSettings(
        requestedEnabled: Boolean,
        selectedPackages: Set<String>,
    ): PaymentDetectionSettings {
        val settings = settingsStore.updateSettings(requestedEnabled, selectedPackages)
        if (settings.requestedEnabled) {
            PaymentListenerRecoveryScheduler.sync(context)
            recoverNotificationListenerIfNeeded(settings)
        } else {
            PaymentListenerRecoveryScheduler.cancel(context)
            candidateNotifier.cancelAll()
        }
        return settings
    }

    fun listSupportedApps() = SupportedPaymentAppCatalog.supportedApps(context)

    fun hasCurrentGrant(): Boolean = accessController.state().currentGranted

    fun openNotificationAccessSettings(): Boolean = accessController.openSettings()

    fun openPaymentAlertSettings(): Boolean = candidateNotifier.openCandidateAlertSettings()

    fun repairNotificationListener(): Boolean {
        if (!accessController.repairListenerIfGranted()) return false
        PaymentListenerRecoveryScheduler.runSoon(context)
        return true
    }

    fun accessSnapshot(): PaymentDetectionAccessSnapshot {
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

    fun diagnostics() = PaymentDetectionListenerRuntime.diagnosticsSnapshot()

    fun processEvidence() = AppProcessLifecycleDiagnostics.read(context)

    fun listCandidates() = candidateRepository.listPending()

    fun getCandidate(candidateId: String) = candidateRepository.get(candidateId)

    fun ignoreCandidate(candidateId: String) {
        candidateRepository.ignore(candidateId)
        candidateNotifier.cancel(candidateId)
        PaymentCandidateEventBus.publish(
            context,
            PaymentCandidateChange(PaymentCandidateChangeReason.IGNORED, candidateId),
        )
    }

    fun beginAcceptance(candidateId: String) = candidateRepository.beginAcceptance(candidateId)

    fun completeAcceptance(candidateId: String, acceptanceToken: String, edited: Boolean) {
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

    fun recoverAcceptance(persistedTransactionIds: Set<String>) =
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

    fun deleteAllCandidates(): Int {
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
        PaymentListenerRecoveryScheduler.sync(context)
    }
}
