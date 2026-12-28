package com.staituned.aura.paymentdetection.ipc

import android.os.Bundle
import com.staituned.aura.paymentdetection.data.AcceptanceReservation
import com.staituned.aura.paymentdetection.data.CandidatePayloadCodec
import com.staituned.aura.paymentdetection.data.CandidateStatus
import com.staituned.aura.paymentdetection.data.PaymentCandidateRecord
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettings
import com.staituned.aura.paymentdetection.data.PaymentDetectorCommandArguments
import com.staituned.aura.paymentdetection.data.PaymentRecoveryTransactionIds
import com.staituned.aura.paymentdetection.data.SupportedPaymentAppAvailability
import com.staituned.aura.paymentdetection.data.SupportedPaymentAppCatalog
import com.staituned.aura.paymentdetection.domain.PaymentMatchTier
import com.staituned.aura.paymentdetection.listener.AppProcessLifecycleEvidence
import com.staituned.aura.paymentdetection.listener.PaymentListenerDiagnosticsSnapshot
import com.staituned.aura.paymentdetection.service.PaymentDetectionAccessSnapshot

/** Explicit bounded fields; never serialize repository entities or exceptions. */
@Suppress("DEPRECATION")
internal object PaymentDetectorSmallValues {
    fun Bundle.exact(vararg keys: String): Bundle = apply { require(keySet() == keys.toSet()) }
    fun Bundle.string(key: String): String = get(key) as? String ?: throw IllegalArgumentException()
    fun Bundle.nullableString(key: String): String? = get(key)?.let { require(it is String); it }
    fun Bundle.bool(key: String): Boolean = get(key) as? Boolean ?: throw IllegalArgumentException()
    fun Bundle.nullableBool(key: String): Boolean? = get(key)?.let { require(it is Boolean); it }
    fun Bundle.integer(key: String): Int = get(key) as? Int ?: throw IllegalArgumentException()
    fun Bundle.long(key: String): Long = get(key) as? Long ?: throw IllegalArgumentException()
    fun Bundle.bundle(key: String): Bundle = get(key) as? Bundle ?: throw IllegalArgumentException()

    fun Bundle.packages(key: String): Set<String> {
        val catalog = SupportedPaymentAppCatalog.packageNames()
        val values = get(key) as? ArrayList<*> ?: throw IllegalArgumentException()
        require(values.size <= catalog.size)
        val result = values.map { require(it is String && it in catalog); it }.toSet()
        require(result.size == values.size)
        return result
    }

    fun settings(value: PaymentDetectionSettings) = Bundle().apply {
        putBoolean("requestedEnabled", value.requestedEnabled)
        putStringArrayList("selectedPackages", ArrayList(value.selectedPackages.sorted()))
    }
    fun readSettings(value: Bundle): PaymentDetectionSettings = with(value.exact("requestedEnabled", "selectedPackages")) {
        PaymentDetectionSettings(bool("requestedEnabled"), packages("selectedPackages"))
    }
    fun apps(values: List<SupportedPaymentAppAvailability>) = Bundle().apply {
        val catalog = SupportedPaymentAppCatalog.packageNames()
        require(values.size == catalog.size && values.map { it.app.packageName }.toSet() == catalog)
        putStringArrayList("installed", ArrayList(values.filter { it.installed }.map { it.app.packageName }))
    }
    fun readApps(value: Bundle): List<SupportedPaymentAppAvailability> {
        val installed = value.exact("installed").packages("installed")
        return SupportedPaymentAppCatalog.packageNames().map { name ->
            SupportedPaymentAppAvailability(checkNotNull(SupportedPaymentAppCatalog.findByPackageName(name)), name in installed)
        }
    }

    fun access(value: PaymentDetectionAccessSnapshot) = Bundle().apply {
        putBoolean("osPermissionGranted", value.osPermissionGranted)
        value.androidFrameworkV2Approved?.let { putBoolean("androidFrameworkV2Approved", it) } ?: putString("androidFrameworkV2Approved", null)
        value.androidV2ComponentEnabled?.let { putBoolean("androidV2ComponentEnabled", it) } ?: putString("androidV2ComponentEnabled", null)
        value.androidBackgroundRestricted?.let { putBoolean("androidBackgroundRestricted", it) } ?: putString("androidBackgroundRestricted", null)
        putBoolean("listenerConnected", value.listenerConnected)
        putBoolean("listenerAccessUpgradeRequired", value.listenerAccessUpgradeRequired)
        putBoolean("auraNotificationPermissionGranted", value.auraNotificationPermissionGranted)
        putBoolean("candidateNotificationsEnabled", value.candidateNotificationsEnabled)
    }

    fun readAccess(value: Bundle): PaymentDetectionAccessSnapshot = with(value.exact(
        "osPermissionGranted",
        "androidFrameworkV2Approved",
        "androidV2ComponentEnabled",
        "androidBackgroundRestricted",
        "listenerConnected",
        "listenerAccessUpgradeRequired",
        "auraNotificationPermissionGranted",
        "candidateNotificationsEnabled",
    )) {
        PaymentDetectionAccessSnapshot(
            osPermissionGranted = bool("osPermissionGranted"),
            androidFrameworkV2Approved = nullableBool("androidFrameworkV2Approved"),
            androidV2ComponentEnabled = nullableBool("androidV2ComponentEnabled"),
            androidBackgroundRestricted = nullableBool("androidBackgroundRestricted"),
            listenerConnected = bool("listenerConnected"),
            listenerAccessUpgradeRequired = bool("listenerAccessUpgradeRequired"),
            auraNotificationPermissionGranted = bool("auraNotificationPermissionGranted"),
            candidateNotificationsEnabled = bool("candidateNotificationsEnabled"),
        )
    }

    fun diagnostics(value: PaymentListenerDiagnosticsSnapshot) = Bundle().apply {
        putInt("recoveryAttempts", value.recoveryAttempts)
        putInt("recoveryBindRequestsSubmitted", value.recoveryBindRequestsSubmitted)
        putInt("recoveryBindRequestsDeferred", value.recoveryBindRequestsDeferred)
        putString("lastRecoveryResult", value.lastRecoveryResult)
        putInt("currentListenerConnections", value.currentListenerConnections)
        putInt("legacyListenerConnections", value.legacyListenerConnections)
        putInt("currentListenerServiceStarts", value.currentListenerServiceStarts)
        putInt("legacyListenerServiceStarts", value.legacyListenerServiceStarts)
        putInt("currentListenerServiceStops", value.currentListenerServiceStops)
        putInt("legacyListenerServiceStops", value.legacyListenerServiceStops)
        putInt("supportedCallbacksObserved", value.supportedCallbacksObserved)
        putInt("callbacksRejectedWrongGeneration", value.callbacksRejectedWrongGeneration)
        putInt("callbacksRejectedBySettings", value.callbacksRejectedBySettings)
        putInt("activeSnapshotReads", value.activeSnapshotReads)
        putInt("activeSnapshotFailures", value.activeSnapshotFailures)
        putInt("activeSupportedNotifications", value.activeSupportedNotifications)
        putInt("activeSelectedNotifications", value.activeSelectedNotifications)
        putInt("lastSnapshotSupported", value.lastSnapshotSupported)
        putInt("lastSnapshotEligible", value.lastSnapshotEligible)
        putInt("lastSnapshotReplaySelected", value.lastSnapshotReplaySelected)
        putInt("selectedCallbacks", value.selectedCallbacks)
        putInt("activeNotificationReplays", value.activeNotificationReplays)
        putInt("processedEnvelopes", value.processedEnvelopes)
        putInt("exactMatches", value.exactMatches)
        putInt("reviewMatches", value.reviewMatches)
        putInt("ignoredMatches", value.ignoredMatches)
        putInt("ignoredNegativeSignals", value.ignoredNegativeSignals)
        putInt("ignoredNoApprovedPattern", value.ignoredNoApprovedPattern)
        putInt("ignoredOtherReasons", value.ignoredOtherReasons)
        putInt("createdCandidates", value.createdCandidates)
        putInt("updatedCandidates", value.updatedCandidates)
        putInt("suppressedDuplicates", value.suppressedDuplicates)
        putInt("postedAlerts", value.postedAlerts)
        putInt("failedAlerts", value.failedAlerts)
        putInt("processingFailures", value.processingFailures)
    }

    fun readDiagnostics(value: Bundle): PaymentListenerDiagnosticsSnapshot = with(value.exact(
        "recoveryAttempts",
        "recoveryBindRequestsSubmitted",
        "recoveryBindRequestsDeferred",
        "lastRecoveryResult",
        "currentListenerConnections",
        "legacyListenerConnections",
        "currentListenerServiceStarts",
        "legacyListenerServiceStarts",
        "currentListenerServiceStops",
        "legacyListenerServiceStops",
        "supportedCallbacksObserved",
        "callbacksRejectedWrongGeneration",
        "callbacksRejectedBySettings",
        "activeSnapshotReads",
        "activeSnapshotFailures",
        "activeSupportedNotifications",
        "activeSelectedNotifications",
        "lastSnapshotSupported",
        "lastSnapshotEligible",
        "lastSnapshotReplaySelected",
        "selectedCallbacks",
        "activeNotificationReplays",
        "processedEnvelopes",
        "exactMatches",
        "reviewMatches",
        "ignoredMatches",
        "ignoredNegativeSignals",
        "ignoredNoApprovedPattern",
        "ignoredOtherReasons",
        "createdCandidates",
        "updatedCandidates",
        "suppressedDuplicates",
        "postedAlerts",
        "failedAlerts",
        "processingFailures",
    )) {
        PaymentListenerDiagnosticsSnapshot(
            recoveryAttempts = integer("recoveryAttempts").also { require(it >= 0) },
            recoveryBindRequestsSubmitted = integer("recoveryBindRequestsSubmitted").also { require(it >= 0) },
            recoveryBindRequestsDeferred = integer("recoveryBindRequestsDeferred").also { require(it >= 0) },
            lastRecoveryResult = string("lastRecoveryResult").also { require(it.length in 1..64) },
            currentListenerConnections = integer("currentListenerConnections").also { require(it >= 0) },
            legacyListenerConnections = integer("legacyListenerConnections").also { require(it >= 0) },
            currentListenerServiceStarts = integer("currentListenerServiceStarts").also { require(it >= 0) },
            legacyListenerServiceStarts = integer("legacyListenerServiceStarts").also { require(it >= 0) },
            currentListenerServiceStops = integer("currentListenerServiceStops").also { require(it >= 0) },
            legacyListenerServiceStops = integer("legacyListenerServiceStops").also { require(it >= 0) },
            supportedCallbacksObserved = integer("supportedCallbacksObserved").also { require(it >= 0) },
            callbacksRejectedWrongGeneration = integer("callbacksRejectedWrongGeneration").also { require(it >= 0) },
            callbacksRejectedBySettings = integer("callbacksRejectedBySettings").also { require(it >= 0) },
            activeSnapshotReads = integer("activeSnapshotReads").also { require(it >= 0) },
            activeSnapshotFailures = integer("activeSnapshotFailures").also { require(it >= 0) },
            activeSupportedNotifications = integer("activeSupportedNotifications").also { require(it >= 0) },
            activeSelectedNotifications = integer("activeSelectedNotifications").also { require(it >= 0) },
            lastSnapshotSupported = integer("lastSnapshotSupported").also { require(it >= 0) },
            lastSnapshotEligible = integer("lastSnapshotEligible").also { require(it >= 0) },
            lastSnapshotReplaySelected = integer("lastSnapshotReplaySelected").also { require(it >= 0) },
            selectedCallbacks = integer("selectedCallbacks").also { require(it >= 0) },
            activeNotificationReplays = integer("activeNotificationReplays").also { require(it >= 0) },
            processedEnvelopes = integer("processedEnvelopes").also { require(it >= 0) },
            exactMatches = integer("exactMatches").also { require(it >= 0) },
            reviewMatches = integer("reviewMatches").also { require(it >= 0) },
            ignoredMatches = integer("ignoredMatches").also { require(it >= 0) },
            ignoredNegativeSignals = integer("ignoredNegativeSignals").also { require(it >= 0) },
            ignoredNoApprovedPattern = integer("ignoredNoApprovedPattern").also { require(it >= 0) },
            ignoredOtherReasons = integer("ignoredOtherReasons").also { require(it >= 0) },
            createdCandidates = integer("createdCandidates").also { require(it >= 0) },
            updatedCandidates = integer("updatedCandidates").also { require(it >= 0) },
            suppressedDuplicates = integer("suppressedDuplicates").also { require(it >= 0) },
            postedAlerts = integer("postedAlerts").also { require(it >= 0) },
            failedAlerts = integer("failedAlerts").also { require(it >= 0) },
            processingFailures = integer("processingFailures").also { require(it >= 0) },
        )
    }

    fun process(value: AppProcessLifecycleEvidence) = Bundle().apply {
        putString("currentProcessAge", value.currentProcessAge)
        putString("previousProcessExitReason", value.previousProcessExitReason)
        putString("previousProcessExitAge", value.previousProcessExitAge)
    }

    fun readProcess(value: Bundle): AppProcessLifecycleEvidence = with(value.exact(
        "currentProcessAge",
        "previousProcessExitReason",
        "previousProcessExitAge",
    )) {
        AppProcessLifecycleEvidence(
            currentProcessAge = string("currentProcessAge").also { require(it.length in 1..64) },
            previousProcessExitReason = string("previousProcessExitReason").also { require(it.length in 1..64) },
            previousProcessExitAge = string("previousProcessExitAge").also { require(it.length in 1..64) },
        )
    }


    fun candidate(value: PaymentCandidateRecord) = Bundle().apply {
        putString("id", value.id)
        putString("source", value.sourceAppId)
        putByteArray("payload", CandidatePayloadCodec.encode(value.payload))
        putLong("detected", value.detectedAt)
        putLong("expires", value.expiresAt)
        putString("tier", value.matchTier.name)
        putString("state", value.status.name)
    }
    fun readCandidate(value: Bundle): PaymentCandidateRecord = with(value.exact(
        "id", "source", "payload", "detected", "expires", "tier", "state",
    )) {
        val bytes = get("payload") as? ByteArray ?: throw IllegalArgumentException()
        require(bytes.size in 1..1024)
        PaymentCandidateRecord(
            id = PaymentDetectorCommandArguments.candidateId(string("id")),
            sourceAppId = string("source").also { require(it.isNotBlank() && it.length <= 128) },
            payload = CandidatePayloadCodec.decode(bytes),
            detectedAt = long("detected").also { require(it > 0) },
            matchTier = PaymentMatchTier.valueOf(string("tier")).also {
                require(it == PaymentMatchTier.EXACT || it == PaymentMatchTier.REVIEW)
            },
            status = CandidateStatus.valueOf(string("state")).also {
                require(it == CandidateStatus.PENDING || it == CandidateStatus.ACCEPTING)
            },
            expiresAt = long("expires").also { require(it >= long("detected")) },
        )
    }

    fun reservation(value: AcceptanceReservation) = Bundle().apply {
        putBundle("candidate", candidate(value.candidate))
        putString("token", value.acceptanceToken)
        putString("transaction", value.reservedTransactionId)
    }
    fun readReservation(value: Bundle): AcceptanceReservation = with(value.exact("candidate", "token", "transaction")) {
        AcceptanceReservation(
            readCandidate(bundle("candidate")).also { require(it.status == CandidateStatus.ACCEPTING) },
            PaymentDetectorCommandArguments.acceptanceToken(string("token")),
            PaymentRecoveryTransactionIds.normalize(listOf(string("transaction"))).single(),
        )
    }
    fun boolean(value: Boolean) = Bundle().apply { putBoolean("value", value) }
    fun readBoolean(value: Bundle): Boolean = value.exact("value").bool("value")
    fun count(value: Int) = Bundle().apply { putInt("value", value) }
    fun readCount(value: Bundle): Int = value.exact("value").integer("value").also { require(it >= 0) }
}
