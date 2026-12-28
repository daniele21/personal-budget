package com.staituned.aura

import android.content.Context
import android.os.Bundle
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
import com.staituned.aura.paymentdetection.domain.PaymentMatchTier
import com.staituned.aura.paymentdetection.listener.PaymentDetectionListenerRuntime
import com.staituned.aura.paymentdetection.listener.PaymentListenerGeneration
import com.staituned.aura.paymentdetection.notification.PaymentCandidateNotifier

/** Shared fixed-input test operations, independent of any Activity lifecycle. */
internal class SyntheticRecoveryHarness(private val context: Context) {
    fun execute(mode: String) {
        val privacyStore = PaymentDetectionPrivacyStore(context)
        val settingsStore = PaymentDetectionSettingsStore(context, privacyStore)
        val harnessPreferences = context.getSharedPreferences(HARNESS_PREFERENCES, Context.MODE_PRIVATE)
        when (mode) {
            "isolated-prepare" -> callIsolatedProbe("prepareListener")
            "isolated-cleanup" -> callIsolatedProbe("purge")
            MODE_CLEANUP -> {
                PaymentCandidateNotifier(context).cancelAll()
                if (harnessPreferences.getBoolean(CREATED_SYNTHETIC_OWNER, false)) {
                    privacyStore.purge(NativePurgeReason.LOCAL_RESET)
                } else if (privacyStore.hasActiveOwner()) {
                    settingsStore.updateSettings(false, emptySet())
                }
                context.deleteFile(PROBE_FILE)
                check(harnessPreferences.edit().clear().commit())
            }
            MODE_PROBE -> writeRedactedProbe()
            "seed" -> {
                if (!privacyStore.hasActiveOwner()) {
                    privacyStore.registerOwner(SYNTHETIC_OWNER)
                    check(harnessPreferences.edit().putBoolean(CREATED_SYNTHETIC_OWNER, true).commit())
                }
                settingsStore.updateSettings(
                    requestedEnabled = true, selectedPackages = setOf(SYNTHETIC_PACKAGE),
                )
            }
            else -> throw IllegalArgumentException("Unknown synthetic recovery mode.")
        }
    }

    private fun callIsolatedProbe(method: String) {
        val authority = "${context.packageName}.payment_detector_ipc_probe"
        checkNotNull(context.contentResolver.acquireUnstableContentProviderClient(authority)).use { client ->
            val result = client.call(method, null, Bundle().apply { putInt("version", 1) })
            check(result?.getString("status") == "OK")
        }
    }

    private fun writeRedactedProbe() {
        val values = listOf(
            "connected=${PaymentDetectionListenerRuntime.isConnected()}",
            "currentConnected=${
                PaymentDetectionListenerRuntime.isConnected(
                    PaymentListenerGeneration.CURRENT,
                )
            }",
            "legacyConnected=${
                PaymentDetectionListenerRuntime.isConnected(
                    PaymentListenerGeneration.LEGACY,
                )
            }",
            "accepted=${PaymentDetectionListenerRuntime.acceptedEnvelopeCount()}",
            "selectedCallbacks=${PaymentDetectionListenerRuntime.diagnosticsSnapshot().selectedCallbacks}",
            "exact=${
                PaymentDetectionListenerRuntime.detectedCount(PaymentMatchTier.EXACT)
            }",
            "review=${
                PaymentDetectionListenerRuntime.detectedCount(PaymentMatchTier.REVIEW)
            }",
            "ignored=${
                PaymentDetectionListenerRuntime.detectedCount(PaymentMatchTier.IGNORED)
            }",
            "persisted=${PaymentDetectionListenerRuntime.persistedCandidateCount()}",
            "persistenceFailures=${
                PaymentDetectionListenerRuntime.persistenceFailureCount()
            }",
        )
        context.openFileOutput(PROBE_FILE, Context.MODE_PRIVATE).bufferedWriter().use {
            it.write(values.joinToString("\n"))
        }
    }


    companion object {
        const val MODE_CLEANUP = "cleanup"
        const val MODE_PROBE = "probe"
        private const val PROBE_FILE = "aura_payment_detection_probe.txt"
        private const val HARNESS_PREFERENCES = "aura_payment_detection_simulation_harness"
        private const val CREATED_SYNTHETIC_OWNER = "created_synthetic_owner"
        private const val SYNTHETIC_OWNER = "aura-wallet-simulation-owner"
        const val SYNTHETIC_PACKAGE = "com.staituned.aura.syntheticnotifications"
    }
}
