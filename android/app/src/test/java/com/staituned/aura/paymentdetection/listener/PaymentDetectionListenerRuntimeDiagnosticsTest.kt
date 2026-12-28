package com.staituned.aura.paymentdetection.listener

import com.staituned.aura.paymentdetection.domain.PaymentDetectionResult
import com.staituned.aura.paymentdetection.domain.PaymentIgnoredReason
import org.junit.Assert.assertEquals
import org.junit.Test

class PaymentDetectionListenerRuntimeDiagnosticsTest {
    @Test
    fun supportedAppBeforeGateAndSnapshotCountersDoNotImplyPaymentProcessing() {
        PaymentDetectionListenerRuntime.resetDiagnostics()
        try {
            PaymentDetectionListenerRuntime.markSupportedCallbackObserved()
            PaymentDetectionListenerRuntime.markCallbackRejectedWrongGeneration()
            PaymentDetectionListenerRuntime.markSupportedCallbackObserved()
            PaymentDetectionListenerRuntime.markCallbackRejectedBySettings()
            PaymentDetectionListenerRuntime.markActiveSnapshotRead(
                supportedCount = 2,
                selectedCount = 1,
            )
            PaymentDetectionListenerRuntime.markActiveSnapshotFailure()

            val snapshot = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
            assertEquals(2, snapshot.supportedCallbacksObserved)
            assertEquals(1, snapshot.callbacksRejectedWrongGeneration)
            assertEquals(1, snapshot.callbacksRejectedBySettings)
            assertEquals(1, snapshot.activeSnapshotReads)
            assertEquals(1, snapshot.activeSnapshotFailures)
            assertEquals(2, snapshot.activeSupportedNotifications)
            assertEquals(1, snapshot.activeSelectedNotifications)
            assertEquals(0, snapshot.selectedCallbacks)
            assertEquals(0, snapshot.processedEnvelopes)
            assertEquals(0, snapshot.createdCandidates)
        } finally {
            PaymentDetectionListenerRuntime.resetDiagnostics()
        }
    }

    @Test
    fun latestSnapshotCountsAreNotCumulativeAndResetAtOwnerBoundary() {
        PaymentDetectionListenerRuntime.resetDiagnostics()
        try {
            PaymentDetectionListenerRuntime.markActiveSnapshotRead(3, 2, 1)
            PaymentDetectionListenerRuntime.markActiveSnapshotRead(2, 1, 0)
            val snapshot = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
            assertEquals(5, snapshot.activeSupportedNotifications)
            assertEquals(2, snapshot.lastSnapshotSupported)
            assertEquals(1, snapshot.lastSnapshotEligible)
            assertEquals(0, snapshot.lastSnapshotReplaySelected)
            assertEquals(0, snapshot.processedEnvelopes)
        } finally {
            PaymentDetectionListenerRuntime.resetDiagnostics()
        }
        val cleared = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
        assertEquals(0, cleared.lastSnapshotSupported)
        assertEquals(0, cleared.lastSnapshotEligible)
        assertEquals(0, cleared.lastSnapshotReplaySelected)
    }

    @Test
    fun recoveryOutcomeDoesNotInventSuccessfulSnapshotReads() {
        PaymentDetectionListenerRuntime.resetDiagnostics()
        try {
            PaymentDetectionListenerRuntime.markRecoveryResult("SETTINGS_FAILURE")
            var snapshot = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
            assertEquals(1, snapshot.recoveryAttempts)
            assertEquals("SETTINGS_FAILURE", snapshot.lastRecoveryResult)
            assertEquals(0, snapshot.activeSnapshotReads)

            PaymentDetectionListenerRuntime.markRecoveryResult("DISABLED")
            snapshot = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
            assertEquals(2, snapshot.recoveryAttempts)
            assertEquals("DISABLED", snapshot.lastRecoveryResult)
            assertEquals(0, snapshot.activeSnapshotReads)

            PaymentDetectionListenerRuntime.markActiveSnapshotRead(0, 0)
            PaymentDetectionListenerRuntime.markRecoveryResult("RECONCILED")
            snapshot = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
            assertEquals(3, snapshot.recoveryAttempts)
            assertEquals("RECONCILED", snapshot.lastRecoveryResult)
            assertEquals(1, snapshot.activeSnapshotReads)
        } finally {
            PaymentDetectionListenerRuntime.resetDiagnostics()
        }
        val reset = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
        assertEquals(0, reset.recoveryAttempts)
        assertEquals("NOT_RUN", reset.lastRecoveryResult)
    }

    @Test
    fun submittedAndDeferredBindingsAreIndependentOfRecoveryPollsAndConnections() {
        PaymentDetectionListenerRuntime.resetDiagnostics()
        try {
            PaymentDetectionListenerRuntime.markRecoveryBindSubmitted()
            repeat(24) {
                PaymentDetectionListenerRuntime.markRecoveryBindDeferred()
                PaymentDetectionListenerRuntime.markRecoveryResult("BIND_WAITING")
            }
            val snapshot = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
            assertEquals(1, snapshot.recoveryBindRequestsSubmitted)
            assertEquals(24, snapshot.recoveryBindRequestsDeferred)
            assertEquals(24, snapshot.recoveryAttempts)
            assertEquals("BIND_WAITING", snapshot.lastRecoveryResult)
            assertEquals(0, snapshot.currentListenerServiceStarts)
            assertEquals(0, snapshot.currentListenerConnections)
            assertEquals(0, snapshot.activeSnapshotReads)
        } finally {
            PaymentDetectionListenerRuntime.resetDiagnostics()
        }
        val reset = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
        assertEquals(0, reset.recoveryBindRequestsSubmitted)
        assertEquals(0, reset.recoveryBindRequestsDeferred)
    }

    @Test
    fun ignoredParserReasonCountersNeverContainContentAndReset() {
        PaymentDetectionListenerRuntime.resetDiagnostics()
        try {
            listOf(
                PaymentIgnoredReason.NEGATIVE_SIGNAL,
                PaymentIgnoredReason.NO_APPROVED_PATTERN,
                PaymentIgnoredReason.MISSING_AMOUNT,
            ).forEach { reason ->
                PaymentDetectionListenerRuntime.markDetectionResult(
                    PaymentDetectionResult.Ignored(reason),
                )
            }
            val state = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
            assertEquals(3, state.ignoredMatches)
            assertEquals(1, state.ignoredNegativeSignals)
            assertEquals(1, state.ignoredNoApprovedPattern)
            assertEquals(1, state.ignoredOtherReasons)
        } finally {
            PaymentDetectionListenerRuntime.resetDiagnostics()
        }
        val cleared = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
        assertEquals(0, cleared.ignoredMatches)
        assertEquals(0, cleared.ignoredNegativeSignals)
        assertEquals(0, cleared.ignoredNoApprovedPattern)
        assertEquals(0, cleared.ignoredOtherReasons)
    }

    @Test
    fun listenerConnectionCallbacksAreDistinctFromRebindRequests() {
        PaymentDetectionListenerRuntime.resetDiagnostics()
        val current = object : PaymentListenerHealthEndpoint {
            override fun probeAndReconcile() = PaymentListenerEndpointProbeResult.HEALTHY
            override fun armHealthHeartbeat() = Unit
            override fun retireBinding() = Unit
        }
        val legacy = object : PaymentListenerHealthEndpoint {
            override fun probeAndReconcile() = PaymentListenerEndpointProbeResult.HEALTHY
            override fun armHealthHeartbeat() = Unit
            override fun retireBinding() = Unit
        }
        try {
            PaymentDetectionListenerRuntime.markRecoveryResult("REBIND_REQUESTED")
            var snapshot = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
            assertEquals(1, snapshot.recoveryAttempts)
            assertEquals(0, snapshot.currentListenerConnections)
            assertEquals(0, snapshot.legacyListenerConnections)
            assertEquals(0, snapshot.activeSnapshotReads)

            PaymentDetectionListenerRuntime.register(PaymentListenerGeneration.CURRENT, current)
            PaymentDetectionListenerRuntime.register(PaymentListenerGeneration.LEGACY, legacy)
            snapshot = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
            assertEquals(1, snapshot.currentListenerConnections)
            assertEquals(1, snapshot.legacyListenerConnections)
            assertEquals(0, snapshot.activeSnapshotReads)
        } finally {
            PaymentDetectionListenerRuntime.unregister(PaymentListenerGeneration.CURRENT, current)
            PaymentDetectionListenerRuntime.unregister(PaymentListenerGeneration.LEGACY, legacy)
            PaymentDetectionListenerRuntime.resetDiagnostics()
        }
        assertEquals(0, PaymentDetectionListenerRuntime.diagnosticsSnapshot().currentListenerConnections)
        assertEquals(0, PaymentDetectionListenerRuntime.diagnosticsSnapshot().legacyListenerConnections)
    }

    @Test
    fun serviceCreationAndDestructionDoNotInventListenerConnections() {
        PaymentDetectionListenerRuntime.resetDiagnostics()
        try {
            PaymentDetectionListenerRuntime.markServiceCreated(PaymentListenerGeneration.CURRENT)
            PaymentDetectionListenerRuntime.markServiceCreated(PaymentListenerGeneration.LEGACY)
            PaymentDetectionListenerRuntime.markServiceDestroyed(PaymentListenerGeneration.LEGACY)
            val snapshot = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
            assertEquals(1, snapshot.currentListenerServiceStarts)
            assertEquals(1, snapshot.legacyListenerServiceStarts)
            assertEquals(0, snapshot.currentListenerServiceStops)
            assertEquals(1, snapshot.legacyListenerServiceStops)
            assertEquals(0, snapshot.currentListenerConnections)
            assertEquals(0, snapshot.legacyListenerConnections)
            assertEquals(0, snapshot.activeSnapshotReads)
        } finally {
            PaymentDetectionListenerRuntime.resetDiagnostics()
        }
        assertEquals(
            0,
            PaymentDetectionListenerRuntime.diagnosticsSnapshot().currentListenerServiceStarts,
        )
    }

    @Test
    fun nativeOwnerResetClearsAllPreGateCounters() {
        PaymentDetectionListenerRuntime.markSupportedCallbackObserved()
        PaymentDetectionListenerRuntime.markActiveSnapshotRead(1, 1)
        PaymentDetectionListenerRuntime.resetDiagnostics()
        val snapshot = PaymentDetectionListenerRuntime.diagnosticsSnapshot()
        assertEquals(0, snapshot.supportedCallbacksObserved)
        assertEquals(0, snapshot.activeSnapshotReads)
        assertEquals(0, snapshot.activeSupportedNotifications)
        assertEquals(0, snapshot.activeSelectedNotifications)
    }
}
