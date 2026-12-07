package com.staituned.aura.paymentdetection.service

import android.content.Context
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
import com.staituned.aura.paymentdetection.listener.ListenerBindingAction
import com.staituned.aura.paymentdetection.listener.NotificationAccessController
import com.staituned.aura.paymentdetection.listener.PaymentDetectionListenerRuntime
import com.staituned.aura.paymentdetection.listener.PaymentListenerGeneration
import com.staituned.aura.paymentdetection.listener.PaymentListenerProbeResult

internal enum class PaymentListenerRecoveryResult {
    DISABLED,
    NO_ACCESS,
    RECONCILED,
    RECONCILED_AND_REBIND_REQUESTED,
    /** No listener endpoint exists. A bind was requested, not confirmed. */
    BIND_REQUESTED,
    /** No new OS request was sent: a recent missing-endpoint request is settling. */
    BIND_WAITING,
    /** An existing but unresponsive endpoint was explicitly cycled. */
    REBIND_REQUESTED,
    SETTINGS_FAILURE,
    FAILED,
}

/**
 * A missing endpoint is not an unresponsive bound endpoint. This selection is
 * intentionally unit-testable so a future recovery refactor cannot resume
 * unbinding a listener while Android is still trying to connect it.
 */
internal fun listenerBindingActionForProbe(
    probe: PaymentListenerProbeResult,
): ListenerBindingAction? = when (probe) {
    PaymentListenerProbeResult.UNAVAILABLE -> ListenerBindingAction.REQUEST_BIND
    PaymentListenerProbeResult.FAILED -> ListenerBindingAction.CYCLE_CONNECTED
    else -> null
}

/**
 * Single owner for listener health decisions. Unlike the 1.0.15 watchdog, a
 * "connected" bit is not enough: every recovery pass probes the live service
 * and reconciles a bounded active-notification snapshot. A missing endpoint
 * requests bind-only; a failed probe of an existing endpoint requests a cycle.
 */
internal class PaymentListenerRecoveryCoordinator(
    context: Context,
) {
    private val appContext = context.applicationContext

    fun recoverNow(): PaymentListenerRecoveryResult {
        val result = try {
            recoverOnce()
        } catch (_: RuntimeException) {
            PaymentListenerRecoveryResult.FAILED
        }
        PaymentDetectionListenerRuntime.markRecoveryResult(result.name)
        return result
    }

    private fun recoverOnce(): PaymentListenerRecoveryResult {
        val privacyStore = PaymentDetectionPrivacyStore(appContext)
        if (!privacyStore.hasActiveOwner()) {
            PaymentDetectionListenerRuntime.resetMissingEndpointBindAttempts()
            return PaymentListenerRecoveryResult.DISABLED
        }

        return try {
            val settings = PaymentDetectionSettingsStore(
                appContext,
                privacyStore,
            ).getSettings()
            if (!settings.requestedEnabled) {
                PaymentDetectionListenerRuntime.resetMissingEndpointBindAttempts()
                return PaymentListenerRecoveryResult.DISABLED
            }

            val accessController = NotificationAccessController(appContext)
            val access = accessController.synchronizeComponentLifecycle()
            if (access.currentGrantObservedBefore) {
                PaymentDetectionListenerRuntime.retireBinding(
                    PaymentListenerGeneration.LEGACY,
                )
            }
            val generation = access.effectiveGeneration ?: run {
                PaymentDetectionListenerRuntime.resetMissingEndpointBindAttempts()
                return PaymentListenerRecoveryResult.NO_ACCESS
            }

            PaymentDetectionListenerRuntime.armHealthHeartbeat(generation)
            val probe = PaymentDetectionListenerRuntime.probeAndReconcile(generation)
            when (probe) {
                PaymentListenerProbeResult.HEALTHY -> {
                    PaymentDetectionListenerRuntime.resetMissingEndpointBindAttempts()
                    PaymentListenerRecoveryResult.RECONCILED
                }
                PaymentListenerProbeResult.SKIPPED_DISABLED -> {
                    PaymentDetectionListenerRuntime.resetMissingEndpointBindAttempts()
                    PaymentListenerRecoveryResult.DISABLED
                }
                PaymentListenerProbeResult.SETTINGS_FAILURE ->
                    PaymentListenerRecoveryResult.SETTINGS_FAILURE
                PaymentListenerProbeResult.MISSED_CALLBACK_RECOVERED -> {
                    if (accessController.forceRebindIfGranted()) {
                        PaymentListenerRecoveryResult.RECONCILED_AND_REBIND_REQUESTED
                    } else {
                        PaymentListenerRecoveryResult.FAILED
                    }
                }
                PaymentListenerProbeResult.UNAVAILABLE,
                PaymentListenerProbeResult.FAILED -> {
                    val action = checkNotNull(listenerBindingActionForProbe(probe))
                    if (
                        action == ListenerBindingAction.REQUEST_BIND &&
                        !PaymentDetectionListenerRuntime.reserveMissingEndpointBind(generation)
                    ) {
                        // WorkManager and foreground/status reads can overlap
                        // while Android has not yet delivered onListenerConnected.
                        PaymentDetectionListenerRuntime.markRecoveryBindDeferred()
                        PaymentListenerRecoveryResult.BIND_WAITING
                    } else {
                        val requested = when (action) {
                            ListenerBindingAction.REQUEST_BIND ->
                                accessController.requestRebindIfGranted()
                            ListenerBindingAction.CYCLE_CONNECTED ->
                                accessController.forceRebindIfGranted()
                        }
                        if (action == ListenerBindingAction.REQUEST_BIND) {
                            if (requested) {
                                PaymentDetectionListenerRuntime.markRecoveryBindSubmitted()
                            } else {
                                // A rejected request is not pending. Preserve
                                // the worker's normal retry/backoff path.
                                PaymentDetectionListenerRuntime.clearFailedMissingEndpointBind(
                                    generation,
                                )
                            }
                        }
                        when {
                            !requested -> PaymentListenerRecoveryResult.FAILED
                            action == ListenerBindingAction.REQUEST_BIND ->
                                PaymentListenerRecoveryResult.BIND_REQUESTED
                            else -> PaymentListenerRecoveryResult.REBIND_REQUESTED
                        }
                    }
                }
            }
        } catch (_: RuntimeException) {
            PaymentListenerRecoveryResult.FAILED
        }
    }
}
