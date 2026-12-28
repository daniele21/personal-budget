package com.staituned.aura.paymentdetection.listener

import com.staituned.aura.paymentdetection.data.CandidatePersistenceResult
import com.staituned.aura.paymentdetection.domain.PaymentDetectionResult
import com.staituned.aura.paymentdetection.domain.PaymentIgnoredReason
import com.staituned.aura.paymentdetection.domain.PaymentMatchTier
import java.lang.ref.WeakReference
import java.util.concurrent.atomic.AtomicInteger

enum class PaymentListenerGeneration {
    LEGACY,
    CURRENT,
}

enum class PaymentListenerEndpointProbeResult {
    HEALTHY,
    MISSED_CALLBACK_RECOVERED,
    SKIPPED_DISABLED,
    SETTINGS_FAILURE,
    FAILED,
}

/**
 * Process-local, content-free counters. No package, merchant, payment amount,
 * timestamp, notification key, or notification text crosses this bridge.
 */
internal data class PaymentListenerDiagnosticsSnapshot(
    val recoveryAttempts: Int,
    val recoveryBindRequestsSubmitted: Int,
    val recoveryBindRequestsDeferred: Int,
    val lastRecoveryResult: String,
    val currentListenerConnections: Int,
    val legacyListenerConnections: Int,
    val currentListenerServiceStarts: Int,
    val legacyListenerServiceStarts: Int,
    val currentListenerServiceStops: Int,
    val legacyListenerServiceStops: Int,
    val supportedCallbacksObserved: Int,
    val callbacksRejectedWrongGeneration: Int,
    val callbacksRejectedBySettings: Int,
    val activeSnapshotReads: Int,
    val activeSnapshotFailures: Int,
    val activeSupportedNotifications: Int,
    val activeSelectedNotifications: Int,
    val lastSnapshotSupported: Int,
    val lastSnapshotEligible: Int,
    val lastSnapshotReplaySelected: Int,
    val selectedCallbacks: Int,
    val activeNotificationReplays: Int,
    val processedEnvelopes: Int,
    val exactMatches: Int,
    val reviewMatches: Int,
    val ignoredMatches: Int,
    val ignoredNegativeSignals: Int,
    val ignoredNoApprovedPattern: Int,
    val ignoredOtherReasons: Int,
    val createdCandidates: Int,
    val updatedCandidates: Int,
    val suppressedDuplicates: Int,
    val postedAlerts: Int,
    val failedAlerts: Int,
    val processingFailures: Int,
)

interface PaymentListenerHealthEndpoint {
    /**
     * Verifies that NotificationManager operations still work and replays a
     * bounded active-notification snapshot through the normal privacy gate.
     */
    fun probeAndReconcile(): PaymentListenerEndpointProbeResult
    fun armHealthHeartbeat()
    fun retireBinding()
    /** API 30–33: synchronous instance unbind on an actually registered endpoint. */
    fun requestInstanceUnbind(): Boolean = false
}

internal enum class PaymentListenerProbeResult {
    HEALTHY,
    MISSED_CALLBACK_RECOVERED,
    SKIPPED_DISABLED,
    SETTINGS_FAILURE,
    UNAVAILABLE,
    FAILED,
}

internal object PaymentDetectionListenerRuntime {
    private val endpoints = mutableMapOf<
        PaymentListenerGeneration,
        WeakReference<PaymentListenerHealthEndpoint>,
    >()
    private val legacyConnectionEpoch = AtomicInteger(0)
    private val currentConnectionEpoch = AtomicInteger(0)
    private val connectionStartedAt = mutableMapOf<PaymentListenerGeneration, Long>()
    private val latestSelectedCallbackPostTime =
        mutableMapOf<PaymentListenerGeneration, Long>()
    private val processedNotificationVersions =
        mutableMapOf<PaymentListenerGeneration, LinkedHashMap<String, Long>>()
    private val suppressedPostedCallbacksForTest = AtomicInteger(0)

    private val currentListenerConnections = AtomicInteger(0)
    private val legacyListenerConnections = AtomicInteger(0)
    private val currentListenerServiceStarts = AtomicInteger(0)
    private val legacyListenerServiceStarts = AtomicInteger(0)
    private val currentListenerServiceStops = AtomicInteger(0)
    private val legacyListenerServiceStops = AtomicInteger(0)
    private val recoveryAttempts = AtomicInteger(0)
    private val recoveryBindRequestsSubmitted = AtomicInteger(0)
    private val recoveryBindRequestsDeferred = AtomicInteger(0)
    private val missingEndpointBindLimiter = ListenerBindRequestLimiter()
    @Volatile private var lastRecoveryResult = "NOT_RUN"
    private val supportedCallbacksObserved = AtomicInteger(0)
    private val callbacksRejectedWrongGeneration = AtomicInteger(0)
    private val callbacksRejectedBySettings = AtomicInteger(0)
    private val activeSnapshotReads = AtomicInteger(0)
    private val activeSnapshotFailures = AtomicInteger(0)
    private val activeSupportedNotifications = AtomicInteger(0)
    private val activeSelectedNotifications = AtomicInteger(0)
    private var lastSnapshotSupported = 0
    private var lastSnapshotEligible = 0
    private var lastSnapshotReplaySelected = 0
    private val selectedCallbacks = AtomicInteger(0)
    private val activeNotificationReplays = AtomicInteger(0)
    private val updatedCandidates = AtomicInteger(0)
    private val suppressedDuplicates = AtomicInteger(0)
    private val postedAlerts = AtomicInteger(0)
    private val failedAlerts = AtomicInteger(0)
    private val acceptedEnvelopes = AtomicInteger(0)
    private val exactMatches = AtomicInteger(0)
    private val reviewMatches = AtomicInteger(0)
    private val ignoredMatches = AtomicInteger(0)
    private val ignoredNegativeSignals = AtomicInteger(0)
    private val ignoredNoApprovedPattern = AtomicInteger(0)
    private val ignoredOtherReasons = AtomicInteger(0)
    private val persistedCandidates = AtomicInteger(0)
    private val persistenceFailures = AtomicInteger(0)

    /** Service creation does not prove completion of the listener binding. */
    fun markServiceCreated(generation: PaymentListenerGeneration) {
        when (generation) {
            PaymentListenerGeneration.CURRENT -> currentListenerServiceStarts.incrementAndGet()
            PaymentListenerGeneration.LEGACY -> legacyListenerServiceStarts.incrementAndGet()
        }
    }

    fun markServiceDestroyed(generation: PaymentListenerGeneration) {
        when (generation) {
            PaymentListenerGeneration.CURRENT -> currentListenerServiceStops.incrementAndGet()
            PaymentListenerGeneration.LEGACY -> legacyListenerServiceStops.incrementAndGet()
        }
    }

    @Synchronized
    fun register(
        generation: PaymentListenerGeneration,
        endpoint: PaymentListenerHealthEndpoint,
    ) {
        endpoints[generation] = WeakReference(endpoint)
        // An observed OS binding completes the pending-request phase.
        missingEndpointBindLimiter.clear(generation)
        connectionStartedAt[generation] = System.currentTimeMillis()
        latestSelectedCallbackPostTime[generation] = 0L
        processedNotificationVersions[generation] = linkedMapOf()
        connectionCounter(generation).incrementAndGet()
        when (generation) {
            PaymentListenerGeneration.CURRENT -> currentListenerConnections.incrementAndGet()
            PaymentListenerGeneration.LEGACY -> legacyListenerConnections.incrementAndGet()
        }
    }

    @Synchronized
    fun unregister(
        generation: PaymentListenerGeneration,
        endpoint: PaymentListenerHealthEndpoint,
    ) {
        val registered = endpoints[generation]?.get()
        if (registered == null || registered === endpoint) {
            endpoints.remove(generation)
            connectionStartedAt.remove(generation)
            latestSelectedCallbackPostTime.remove(generation)
        }
    }

    @Synchronized
    fun isConnected(generation: PaymentListenerGeneration): Boolean {
        val endpoint = endpoints[generation]?.get()
        if (endpoint == null) {
            endpoints.remove(generation)
            return false
        }
        return true
    }

    fun isConnected(): Boolean =
        isConnected(PaymentListenerGeneration.CURRENT) ||
            isConnected(PaymentListenerGeneration.LEGACY)

    fun connectionEpoch(generation: PaymentListenerGeneration): Int =
        connectionCounter(generation).get()

    fun armHealthHeartbeat(generation: PaymentListenerGeneration) {
        val endpoint = synchronized(this) {
            endpoints[generation]?.get().also {
                if (it == null) endpoints.remove(generation)
            }
        } ?: return
        endpoint.armHealthHeartbeat()
    }

    fun retireBinding(generation: PaymentListenerGeneration) {
        val endpoint = synchronized(this) {
            endpoints[generation]?.get().also {
                if (it == null) endpoints.remove(generation)
            }
        } ?: return
        endpoint.retireBinding()
    }

    @Synchronized
    fun isRegistered(generation: PaymentListenerGeneration, endpoint: PaymentListenerHealthEndpoint): Boolean =
        endpoints[generation]?.get() === endpoint

    fun requestInstanceUnbind(generation: PaymentListenerGeneration): Boolean {
        val endpoint = synchronized(this) {
            endpoints[generation]?.get()
        } ?: return false
        return try {
            endpoint.requestInstanceUnbind()
        } catch (_: RuntimeException) {
            false
        }
    }

    fun probeAndReconcile(
        generation: PaymentListenerGeneration,
    ): PaymentListenerProbeResult {
        val endpoint = synchronized(this) {
            endpoints[generation]?.get().also {
                if (it == null) endpoints.remove(generation)
            }
        } ?: return PaymentListenerProbeResult.UNAVAILABLE

        return try {
            when (endpoint.probeAndReconcile()) {
                PaymentListenerEndpointProbeResult.HEALTHY ->
                    PaymentListenerProbeResult.HEALTHY
                PaymentListenerEndpointProbeResult.MISSED_CALLBACK_RECOVERED ->
                    PaymentListenerProbeResult.MISSED_CALLBACK_RECOVERED
                PaymentListenerEndpointProbeResult.SKIPPED_DISABLED ->
                    PaymentListenerProbeResult.SKIPPED_DISABLED
                PaymentListenerEndpointProbeResult.SETTINGS_FAILURE ->
                    PaymentListenerProbeResult.SETTINGS_FAILURE
                PaymentListenerEndpointProbeResult.FAILED ->
                    PaymentListenerProbeResult.FAILED
            }
        } catch (_: RuntimeException) {
            PaymentListenerProbeResult.FAILED
        }
    }

    /** Only coordinator requests for a missing endpoint use this limiter. */
    fun reserveMissingEndpointBind(generation: PaymentListenerGeneration): Boolean =
        missingEndpointBindLimiter.reserve(generation)

    fun resetMissingEndpointBindAttempts() {
        missingEndpointBindLimiter.clearAll()
    }

    /** A rejected OS bind request must remain eligible for WorkManager retry. */
    fun clearFailedMissingEndpointBind(generation: PaymentListenerGeneration) {
        missingEndpointBindLimiter.clear(generation)
    }

    fun markRecoveryBindSubmitted() {
        recoveryBindRequestsSubmitted.incrementAndGet()
    }

    fun markRecoveryBindDeferred() {
        recoveryBindRequestsDeferred.incrementAndGet()
    }

    fun markRecoveryResult(result: String) {
        // Finite coordinator status only, never payment content or identifiers.
        lastRecoveryResult = result
        recoveryAttempts.incrementAndGet()
    }

    /** Count allowlisted app package metadata only; never access notification extras. */
    fun markSupportedCallbackObserved() {
        supportedCallbacksObserved.incrementAndGet()
    }

    fun markCallbackRejectedWrongGeneration() {
        callbacksRejectedWrongGeneration.incrementAndGet()
    }

    fun markCallbackRejectedBySettings() {
        callbacksRejectedBySettings.incrementAndGet()
    }

    /** Successful active snapshots cannot prove delivery of posted callbacks. */
    @Synchronized
    fun markActiveSnapshotRead(supportedCount: Int, selectedCount: Int, replaySelectedCount: Int = 0) {
        lastSnapshotSupported = supportedCount
        lastSnapshotEligible = selectedCount
        lastSnapshotReplaySelected = replaySelectedCount
        activeSnapshotReads.incrementAndGet()
        activeSupportedNotifications.addAndGet(supportedCount)
        activeSelectedNotifications.addAndGet(selectedCount)
    }

    fun markActiveSnapshotFailure() {
        activeSnapshotFailures.incrementAndGet()
    }

    @Synchronized
    fun markSelectedPostedCallback(
        generation: PaymentListenerGeneration,
        postedAtEpochMillis: Long,
    ) {
        selectedCallbacks.incrementAndGet()
        val current = latestSelectedCallbackPostTime[generation] ?: 0L
        if (postedAtEpochMillis > current) {
            latestSelectedCallbackPostTime[generation] = postedAtEpochMillis
        }
    }

    @Synchronized
    fun hasEvidenceOfMissedSelectedCallback(
        generation: PaymentListenerGeneration,
        newestActivePostTime: Long,
    ): Boolean {
        val connectedAt = connectionStartedAt[generation] ?: return false
        val latestCallback = latestSelectedCallbackPostTime[generation] ?: 0L
        return newestActivePostTime > connectedAt &&
            newestActivePostTime > latestCallback
    }

    @Synchronized
    fun wasNotificationProcessed(
        generation: PaymentListenerGeneration,
        notificationKey: String,
        postedAtEpochMillis: Long,
    ): Boolean =
        (processedNotificationVersions[generation]?.get(notificationKey) ?: Long.MIN_VALUE) >=
            postedAtEpochMillis

    @Synchronized
    fun markNotificationProcessed(
        generation: PaymentListenerGeneration,
        notificationKey: String,
        postedAtEpochMillis: Long,
    ) {
        val versions = processedNotificationVersions.getOrPut(generation) {
            linkedMapOf()
        }
        val previous = versions.remove(notificationKey) ?: Long.MIN_VALUE
        versions[notificationKey] = maxOf(previous, postedAtEpochMillis)
        while (versions.size > MAX_TRACKED_NOTIFICATION_KEYS) {
            val oldest = versions.keys.firstOrNull() ?: break
            versions.remove(oldest)
        }
    }

    /**
     * Instrumentation can emulate the real-device failure mode where the
     * listener remains connected but one posted callback is never delivered.
     * This hook is internal, has no bridge/intent surface, and is unused by
     * production code; release shrinking removes it when unreachable.
     */
    fun suppressNextPostedCallbackForTest() {
        suppressedPostedCallbacksForTest.incrementAndGet()
    }

    fun consumeSuppressedPostedCallbackForTest(): Boolean {
        while (true) {
            val current = suppressedPostedCallbacksForTest.get()
            if (current <= 0) return false
            if (
                suppressedPostedCallbacksForTest.compareAndSet(
                    current,
                    current - 1,
                )
            ) {
                return true
            }
        }
    }

    fun acceptedEnvelopeCount(): Int = acceptedEnvelopes.get()

    fun markEnvelopeAccepted() {
        acceptedEnvelopes.incrementAndGet()
    }

    fun detectedCount(tier: PaymentMatchTier): Int =
        when (tier) {
            PaymentMatchTier.EXACT -> exactMatches.get()
            PaymentMatchTier.REVIEW -> reviewMatches.get()
            PaymentMatchTier.IGNORED -> ignoredMatches.get()
        }

    fun markDetectionResult(result: PaymentDetectionResult) {
        when (result.tier) {
            PaymentMatchTier.EXACT -> exactMatches.incrementAndGet()
            PaymentMatchTier.REVIEW -> reviewMatches.incrementAndGet()
            PaymentMatchTier.IGNORED -> {
                ignoredMatches.incrementAndGet()
                when ((result as PaymentDetectionResult.Ignored).reason) {
                    PaymentIgnoredReason.NEGATIVE_SIGNAL ->
                        ignoredNegativeSignals.incrementAndGet()
                    PaymentIgnoredReason.NO_APPROVED_PATTERN ->
                        ignoredNoApprovedPattern.incrementAndGet()
                    else -> ignoredOtherReasons.incrementAndGet()
                }
            }
        }
    }

    fun markPersistenceResult(result: CandidatePersistenceResult) {
        when (result) {
            is CandidatePersistenceResult.Created -> persistedCandidates.incrementAndGet()
            is CandidatePersistenceResult.Updated -> updatedCandidates.incrementAndGet()
            is CandidatePersistenceResult.Duplicate -> suppressedDuplicates.incrementAndGet()
        }
    }

    fun markActiveNotificationReplays(count: Int) {
        if (count > 0) activeNotificationReplays.addAndGet(count)
    }

    fun markAlertResult(posted: Boolean) {
        if (posted) postedAlerts.incrementAndGet() else failedAlerts.incrementAndGet()
    }

    @Synchronized
    fun diagnosticsSnapshot() = PaymentListenerDiagnosticsSnapshot(
        recoveryAttempts = recoveryAttempts.get(),
        recoveryBindRequestsSubmitted = recoveryBindRequestsSubmitted.get(),
        recoveryBindRequestsDeferred = recoveryBindRequestsDeferred.get(),
        lastRecoveryResult = lastRecoveryResult,
        currentListenerConnections = currentListenerConnections.get(),
        legacyListenerConnections = legacyListenerConnections.get(),
        currentListenerServiceStarts = currentListenerServiceStarts.get(),
        legacyListenerServiceStarts = legacyListenerServiceStarts.get(),
        currentListenerServiceStops = currentListenerServiceStops.get(),
        legacyListenerServiceStops = legacyListenerServiceStops.get(),
        supportedCallbacksObserved = supportedCallbacksObserved.get(),
        callbacksRejectedWrongGeneration = callbacksRejectedWrongGeneration.get(),
        callbacksRejectedBySettings = callbacksRejectedBySettings.get(),
        activeSnapshotReads = activeSnapshotReads.get(),
        activeSnapshotFailures = activeSnapshotFailures.get(),
        activeSupportedNotifications = activeSupportedNotifications.get(),
        activeSelectedNotifications = activeSelectedNotifications.get(),
        lastSnapshotSupported = lastSnapshotSupported,
        lastSnapshotEligible = lastSnapshotEligible,
        lastSnapshotReplaySelected = lastSnapshotReplaySelected,
        selectedCallbacks = selectedCallbacks.get(),
        activeNotificationReplays = activeNotificationReplays.get(),
        processedEnvelopes = acceptedEnvelopes.get(),
        exactMatches = exactMatches.get(),
        reviewMatches = reviewMatches.get(),
        ignoredMatches = ignoredMatches.get(),
        ignoredNegativeSignals = ignoredNegativeSignals.get(),
        ignoredNoApprovedPattern = ignoredNoApprovedPattern.get(),
        ignoredOtherReasons = ignoredOtherReasons.get(),
        createdCandidates = persistedCandidates.get(),
        updatedCandidates = updatedCandidates.get(),
        suppressedDuplicates = suppressedDuplicates.get(),
        postedAlerts = postedAlerts.get(),
        failedAlerts = failedAlerts.get(),
        processingFailures = persistenceFailures.get(),
    )

    fun persistedCandidateCount(): Int = persistedCandidates.get()

    fun markPersistenceFailure() {
        persistenceFailures.incrementAndGet()
    }

    fun persistenceFailureCount(): Int = persistenceFailures.get()

    /** Also called at account boundaries so counters cannot span two owners. */
    @Synchronized
    fun resetDiagnostics() {
        // Owner/process diagnostic boundaries cannot inherit a pending bind.
        missingEndpointBindLimiter.clearAll()
        recoveryBindRequestsSubmitted.set(0)
        recoveryBindRequestsDeferred.set(0)
        recoveryAttempts.set(0)
        lastRecoveryResult = "NOT_RUN"
        currentListenerConnections.set(0)
        legacyListenerConnections.set(0)
        currentListenerServiceStarts.set(0)
        legacyListenerServiceStarts.set(0)
        currentListenerServiceStops.set(0)
        legacyListenerServiceStops.set(0)
        supportedCallbacksObserved.set(0)
        callbacksRejectedWrongGeneration.set(0)
        callbacksRejectedBySettings.set(0)
        activeSnapshotReads.set(0)
        activeSnapshotFailures.set(0)
        activeSupportedNotifications.set(0)
        activeSelectedNotifications.set(0)
        lastSnapshotSupported = 0
        lastSnapshotEligible = 0
        lastSnapshotReplaySelected = 0
        selectedCallbacks.set(0)
        activeNotificationReplays.set(0)
        acceptedEnvelopes.set(0)
        exactMatches.set(0)
        reviewMatches.set(0)
        ignoredMatches.set(0)
        ignoredNegativeSignals.set(0)
        ignoredNoApprovedPattern.set(0)
        ignoredOtherReasons.set(0)
        persistedCandidates.set(0)
        updatedCandidates.set(0)
        suppressedDuplicates.set(0)
        postedAlerts.set(0)
        failedAlerts.set(0)
        persistenceFailures.set(0)
    }

    fun resetAcceptedEnvelopeCount() {
        resetDiagnostics()
        suppressedPostedCallbacksForTest.set(0)
    }

    private const val MAX_TRACKED_NOTIFICATION_KEYS = 512

    private fun connectionCounter(
        generation: PaymentListenerGeneration,
    ): AtomicInteger =
        when (generation) {
            PaymentListenerGeneration.LEGACY -> legacyConnectionEpoch
            PaymentListenerGeneration.CURRENT -> currentConnectionEpoch
        }
}
