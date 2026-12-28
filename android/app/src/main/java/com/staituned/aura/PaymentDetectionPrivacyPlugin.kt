package com.staituned.aura

import android.Manifest
import android.os.Build
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentDetectorCommandArguments
import com.staituned.aura.paymentdetection.data.CandidateNotFoundException
import com.staituned.aura.paymentdetection.data.CandidatePayloadUnavailableException
import com.staituned.aura.paymentdetection.data.CandidateStateException
import com.staituned.aura.paymentdetection.data.CandidateTokenException
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettings
import com.staituned.aura.paymentdetection.bridge.PaymentDetectionBridgeMapper
import com.staituned.aura.paymentdetection.bridge.PaymentDetectionBridgeValidator
import com.staituned.aura.paymentdetection.events.PaymentCandidateChange
import com.staituned.aura.paymentdetection.events.PaymentCandidateEventBus
import com.staituned.aura.paymentdetection.events.PaymentCandidateInvalidation
import com.staituned.aura.paymentdetection.service.DetectorEndpointStartup
import com.staituned.aura.paymentdetection.service.PaymentDetectionNativeRoute
import com.staituned.aura.paymentdetection.service.PaymentDetectionNativeEndpoint
import com.staituned.aura.paymentdetection.service.PaymentDetectionSettingsUi

@CapacitorPlugin(
    name = "PaymentDetection",
    permissions = [
        Permission(
            alias = "postNotifications",
            strings = [Manifest.permission.POST_NOTIFICATIONS],
        ),
    ],
)
class PaymentDetectionPrivacyPlugin : Plugin() {
    private lateinit var nativeStartup: DetectorEndpointStartup<PaymentDetectionNativeEndpoint>
    private val native: PaymentDetectionNativeEndpoint
        get() = nativeStartup.get()
    private lateinit var settingsUi: PaymentDetectionSettingsUi
    private val bridgeMapper = PaymentDetectionBridgeMapper()
    private var invalidationSubscription: AutoCloseable? = null
    private val candidateChangeListener: (PaymentCandidateChange) -> Unit = { change ->
        notifyListeners(
            CANDIDATE_CHANGED_EVENT,
            JSObject().apply {
                put("reason", change.reason.bridgeValue)
                change.candidateId?.let { put("candidateId", it) }
            },
        )
    }

    override fun load() {
        super.load()
        settingsUi = PaymentDetectionSettingsUi(context)
        val app = context.applicationContext
        nativeStartup = DetectorEndpointStartup(
            create = { PaymentDetectionNativeRoute.endpoint(app) },
            initialize = PaymentDetectionNativeEndpoint::initialize,
            requireWorker = PaymentDetectionNativeRoute::requireWorkerThread,
        )
        PaymentCandidateEventBus.addListener(candidateChangeListener)
        invalidationSubscription = PaymentCandidateInvalidation.subscribe(context) {
            // The JS subscriber already treats every event as a full re-read.
            // Never fabricate a candidate ID for a remote invalidation.
            notifyListeners(CANDIDATE_CHANGED_EVENT, JSObject().put("reason", "updated"))
        }
        // Capacitor 8.4.2 executes this on the same serial task handler as
        // plugin methods. Keep load() free of synchronous detector/IPC work.
        execute { runCatching { native } }
    }

    override fun handleOnDestroy() {
        nativeStartup.close()
        invalidationSubscription?.close()
        invalidationSubscription = null
        PaymentCandidateEventBus.removeListener(candidateChangeListener)
        super.handleOnDestroy()
    }

    @PluginMethod
    fun registerOwner(call: PluginCall) {
        val firebaseUid = try {
            PaymentDetectorCommandArguments.ownerUid(call.getString("firebaseUid"))
        } catch (_: IllegalArgumentException) {
            call.reject("Unable to register the native owner.", "OWNER_INVALID")
            return
        }
        try {
            native.registerOwner(firebaseUid)
            call.resolve()
        } catch (_: Exception) {
            call.reject(
                "Unable to prepare secure native storage.",
                "OWNER_REGISTRATION_FAILED",
            )
        }
    }

    @PluginMethod
    fun purgeForLogoutOrReset(call: PluginCall) {
        val reason = NativePurgeReason.fromBridgeValue(call.getString("reason"))
        if (reason == null) {
            call.reject("Invalid native purge reason.", "PURGE_REASON_INVALID")
            return
        }
        try {
            native.purge(reason)
            call.resolve()
        } catch (_: Exception) {
            call.reject("Unable to clear secure native storage.", "PURGE_FAILED")
        }
    }

    @PluginMethod
    fun isSupported(call: PluginCall) {
        call.resolve(JSObject().put("supported", true))
    }

    @PluginMethod
    fun getNotificationAccessStatus(call: PluginCall) {
        try {
            call.resolve(notificationAccessJson())
        } catch (_: Exception) {
            call.reject("Notification access status unavailable.", "ACCESS_STATUS_UNAVAILABLE")
        }
    }

    @PluginMethod
    fun getSettings(call: PluginCall) {
        try {
            call.resolve(settingsJson(native.getSettings()))
        } catch (_: Exception) {
            call.reject("No active secure owner.", "OWNER_REQUIRED")
        }
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        try {
            call.resolve(statusJson(native.getStatusSettings()))
        } catch (_: Exception) {
            call.reject("No active secure owner.", "OWNER_REQUIRED")
        }
    }

    @PluginMethod
    fun listSupportedApps(call: PluginCall) {
        try {
            val apps = native.listSupportedApps().map { availability ->
                val app = availability.app
                JSObject().apply {
                    put("id", app.id)
                    put("packageName", app.packageName)
                    put("displayName", app.displayName)
                    put("syntheticOnly", app.syntheticOnly)
                    put("installed", availability.installed)
                }
            }
            call.resolve(JSObject().put("apps", JSArray(apps)))
        } catch (_: Exception) {
            call.reject("Supported payment apps unavailable.", "SUPPORTED_APPS_UNAVAILABLE")
        }
    }

    @PluginMethod
    fun updateSettings(call: PluginCall) {
        val requestedEnabled = call.getBoolean("requestedEnabled")
        val selectedArray = call.getArray("selectedPackages")
        if (requestedEnabled == null || selectedArray == null) {
            call.reject("Invalid payment-detection settings.", "SETTINGS_INVALID")
            return
        }
        try {
            val selectedPackages = selectedArray.toList<String>().toSet()
            val settings = native.updateSettings(requestedEnabled, selectedPackages)
            call.resolve(statusJson(settings))
        } catch (_: Exception) {
            call.reject("Unable to update payment-detection settings.", "SETTINGS_REJECTED")
        }
    }

    @PluginMethod
    fun openNotificationAccessSettings(call: PluginCall) {
        if (settingsUi.openNotificationAccessSettings()) {
            call.resolve()
        } else {
            call.reject("Notification access settings unavailable.", "SETTINGS_UNAVAILABLE")
        }
    }

    @PluginMethod
    fun repairNotificationListener(call: PluginCall) {
        try {
            if (!native.hasCurrentGrant()) {
                if (settingsUi.openNotificationAccessSettings()) {
                    call.resolve(notificationAccessJson())
                } else {
                    call.reject(
                        "Notification access settings unavailable.",
                        "SETTINGS_UNAVAILABLE",
                    )
                }
                return
            }

            if (!native.repairNotificationListener()) {
                call.reject("Notification listener repair failed.", "LISTENER_REPAIR_FAILED")
                return
            }
            call.resolve(notificationAccessJson())
        } catch (_: Exception) {
            call.reject("Notification listener repair failed.", "LISTENER_REPAIR_FAILED")
        }
    }

    @PluginMethod
    fun openPaymentAlertSettings(call: PluginCall) {
        if (settingsUi.openPaymentAlertSettings()) {
            call.resolve()
        } else {
            call.reject("Payment alert settings unavailable.", "SETTINGS_UNAVAILABLE")
        }
    }

    @PluginMethod
    fun requestAuraNotificationPermission(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            // No runtime permission exists on these versions. The app/channel
            // notification switches remain visible in candidateNotificationsEnabled.
            call.resolve(JSObject().put("granted", true))
            return
        }
        if (getPermissionState(POST_NOTIFICATIONS_ALIAS) == PermissionState.GRANTED) {
            call.resolve(JSObject().put("granted", true))
            return
        }
        requestPermissionForAlias(
            POST_NOTIFICATIONS_ALIAS,
            call,
            "notificationPermissionCallback",
        )
    }

    @PermissionCallback
    private fun notificationPermissionCallback(call: PluginCall) {
        call.resolve(
            JSObject().put(
                "granted",
                getPermissionState(POST_NOTIFICATIONS_ALIAS) == PermissionState.GRANTED,
            ),
        )
    }

    @PluginMethod
    fun listCandidates(call: PluginCall) {
        resolveCandidateCall(call) {
            JSObject().put(
                "candidates",
                JSArray(native.listCandidates().map(bridgeMapper::candidate)),
            )
        }
    }

    @PluginMethod
    fun getCandidate(call: PluginCall) {
        resolveCandidateCall(call) {
            val candidateId = PaymentDetectionBridgeValidator.requireCandidateId(
                call.getString("candidateId"),
            )
            bridgeMapper.candidate(native.getCandidate(candidateId))
        }
    }

    @PluginMethod
    fun ignoreCandidate(call: PluginCall) {
        resolveCandidateCall(call) {
            val candidateId = PaymentDetectionBridgeValidator.requireCandidateId(
                call.getString("candidateId"),
            )
            native.ignoreCandidate(candidateId)
            JSObject()
        }
    }

    @PluginMethod
    fun beginAcceptance(call: PluginCall) {
        resolveCandidateCall(call) {
            val candidateId = PaymentDetectionBridgeValidator.requireCandidateId(
                call.getString("candidateId"),
            )
            bridgeMapper.reservation(
                native.beginAcceptance(candidateId),
            )
        }
    }

    @PluginMethod
    fun completeAcceptance(call: PluginCall) {
        resolveCandidateCall(call) {
            val candidateId = PaymentDetectionBridgeValidator.requireCandidateId(
                call.getString("candidateId"),
            )
            val acceptanceToken =
                PaymentDetectionBridgeValidator.requireAcceptanceToken(
                    call.getString("acceptanceToken"),
                )
            val edited = requireNotNull(call.getBoolean("edited"))
            native.completeAcceptance(candidateId, acceptanceToken, edited)
            JSObject()
        }
    }

    @PluginMethod
    fun recoverAcceptance(call: PluginCall) {
        resolveCandidateCall(call) {
            val persistedTransactionIds =
                PaymentDetectionBridgeValidator.requireTransactionIds(
                    call.getArray("persistedTransactionIds"),
                )
            val recovery = native.recoverAcceptance(persistedTransactionIds)
            bridgeMapper.recovery(recovery)
        }
    }

    @PluginMethod
    fun deleteAllCandidates(call: PluginCall) {
        resolveCandidateCall(call) {
            val deletedCount = native.deleteAllCandidates()
            JSObject().put("deletedCount", deletedCount)
        }
    }

    private fun notificationAccessJson(): JSObject =
        JSObject().apply { putNotificationAccess() }

    private fun JSObject.putNotificationAccess() {
        val access = native.accessSnapshot()
        put("osPermissionGranted", access.osPermissionGranted)
        put("androidFrameworkV2Approved", access.androidFrameworkV2Approved)
        put("androidV2ComponentEnabled", access.androidV2ComponentEnabled)
        put("androidBackgroundRestricted", access.androidBackgroundRestricted)
        put("listenerConnected", access.listenerConnected)
        put("listenerAccessUpgradeRequired", access.listenerAccessUpgradeRequired)
        put("auraNotificationPermissionGranted", access.auraNotificationPermissionGranted)
        put("candidateNotificationsEnabled", access.candidateNotificationsEnabled)
    }

    private fun diagnosticsJson(): JSObject {
        val snapshot = native.diagnostics()
        val process = native.processEvidence()
        return JSObject().apply {
            put("currentProcessAge", process.currentProcessAge)
            put("previousProcessExitReason", process.previousProcessExitReason)
            put("previousProcessExitAge", process.previousProcessExitAge)
            put("recoveryAttempts", snapshot.recoveryAttempts)
            put("recoveryBindRequestsSubmitted", snapshot.recoveryBindRequestsSubmitted)
            put("recoveryBindRequestsDeferred", snapshot.recoveryBindRequestsDeferred)
            put("lastRecoveryResult", snapshot.lastRecoveryResult)
            put("currentListenerConnections", snapshot.currentListenerConnections)
            put("legacyListenerConnections", snapshot.legacyListenerConnections)
            put("currentListenerServiceStarts", snapshot.currentListenerServiceStarts)
            put("legacyListenerServiceStarts", snapshot.legacyListenerServiceStarts)
            put("currentListenerServiceStops", snapshot.currentListenerServiceStops)
            put("legacyListenerServiceStops", snapshot.legacyListenerServiceStops)
            put("supportedCallbacksObserved", snapshot.supportedCallbacksObserved)
            put("callbacksRejectedWrongGeneration", snapshot.callbacksRejectedWrongGeneration)
            put("callbacksRejectedBySettings", snapshot.callbacksRejectedBySettings)
            put("activeSnapshotReads", snapshot.activeSnapshotReads)
            put("activeSnapshotFailures", snapshot.activeSnapshotFailures)
            put("activeSupportedNotifications", snapshot.activeSupportedNotifications)
            put("activeSelectedNotifications", snapshot.activeSelectedNotifications)
            put("lastSnapshotSupported", snapshot.lastSnapshotSupported)
            put("lastSnapshotEligible", snapshot.lastSnapshotEligible)
            put("lastSnapshotReplaySelected", snapshot.lastSnapshotReplaySelected)
            put("selectedCallbacks", snapshot.selectedCallbacks)
            put("activeNotificationReplays", snapshot.activeNotificationReplays)
            put("processedEnvelopes", snapshot.processedEnvelopes)
            put("exactMatches", snapshot.exactMatches)
            put("reviewMatches", snapshot.reviewMatches)
            put("ignoredMatches", snapshot.ignoredMatches)
            put("ignoredNegativeSignals", snapshot.ignoredNegativeSignals)
            put("ignoredNoApprovedPattern", snapshot.ignoredNoApprovedPattern)
            put("ignoredOtherReasons", snapshot.ignoredOtherReasons)
            put("createdCandidates", snapshot.createdCandidates)
            put("updatedCandidates", snapshot.updatedCandidates)
            put("suppressedDuplicates", snapshot.suppressedDuplicates)
            put("postedAlerts", snapshot.postedAlerts)
            put("failedAlerts", snapshot.failedAlerts)
            put("processingFailures", snapshot.processingFailures)
        }
    }

    private fun settingsJson(settings: PaymentDetectionSettings): JSObject =
        JSObject().apply {
            put("requestedEnabled", settings.requestedEnabled)
            put("selectedPackages", JSArray(settings.selectedPackages.sorted()))
        }

    private fun statusJson(settings: PaymentDetectionSettings): JSObject =
        settingsJson(settings).apply {
            put("supported", true)
            put("diagnostics", diagnosticsJson())
            putNotificationAccess()
        }

    private inline fun resolveCandidateCall(
        call: PluginCall,
        operation: () -> JSObject,
    ) {
        try {
            call.resolve(operation())
        } catch (_: CandidateNotFoundException) {
            call.reject("Payment candidate unavailable.", "CANDIDATE_NOT_FOUND")
        } catch (_: CandidateTokenException) {
            call.reject("Acceptance token rejected.", "ACCEPTANCE_TOKEN_INVALID")
        } catch (_: CandidateStateException) {
            call.reject("Payment candidate state changed.", "CANDIDATE_STATE_INVALID")
        } catch (_: CandidatePayloadUnavailableException) {
            call.reject(
                "Secure candidate storage is unavailable.",
                "CANDIDATE_STORAGE_UNAVAILABLE",
            )
        } catch (_: IllegalArgumentException) {
            call.reject("Invalid payment candidate request.", "ARGUMENT_INVALID")
        } catch (_: Exception) {
            call.reject(
                "Payment candidate operation failed.",
                "CANDIDATE_OPERATION_FAILED",
            )
        }
    }

    companion object {
        private const val POST_NOTIFICATIONS_ALIAS = "postNotifications"
        private const val CANDIDATE_CHANGED_EVENT = "candidateChanged"
    }
}
