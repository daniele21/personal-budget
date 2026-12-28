package com.staituned.aura

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.util.AtomicFile
import java.io.File
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
import com.staituned.aura.paymentdetection.domain.PaymentMatchTier
import com.staituned.aura.paymentdetection.listener.PaymentDetectionListenerRuntime
import com.staituned.aura.paymentdetection.listener.PaymentListenerGeneration
import com.staituned.aura.paymentdetection.notification.PaymentCandidateNotifier

/**
 * Debug-only, fixed-input harness for the host-side Wallet simulation script.
 * It cannot accept notification content or a caller-supplied package.
 */
class SyntheticPaymentDetectionSetupActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val privacyStore = PaymentDetectionPrivacyStore(applicationContext)
        val settingsStore = PaymentDetectionSettingsStore(
            applicationContext,
            privacyStore,
        )
        val harnessPreferences = getSharedPreferences(
            HARNESS_PREFERENCES,
            MODE_PRIVATE,
        )

        val request = intent.getStringExtra("recovery_request")
            ?.takeIf { it.matches(Regex("[0-9a-f]{32}")) }
        try {
            when (intent.getStringExtra(MODE_EXTRA)) {
                "isolated-prepare" -> callIsolatedProbe("prepareListener")
                "isolated-cleanup" -> callIsolatedProbe("purge")
                MODE_CLEANUP -> {
                    PaymentCandidateNotifier(applicationContext).cancelAll()
                    if (harnessPreferences.getBoolean(CREATED_SYNTHETIC_OWNER, false)) {
                        privacyStore.purge(NativePurgeReason.LOCAL_RESET)
                    } else if (privacyStore.hasActiveOwner()) {
                        settingsStore.updateSettings(false, emptySet())
                    }
                    deleteFile(PROBE_FILE)
                    harnessPreferences.edit().clear().commit()
                }
                MODE_PROBE -> writeRedactedProbe()
                MODE_POST -> postSyntheticNotification()
                else -> {
                    if (!privacyStore.hasActiveOwner()) {
                        privacyStore.registerOwner(SYNTHETIC_OWNER)
                        check(
                            harnessPreferences.edit()
                                .putBoolean(CREATED_SYNTHETIC_OWNER, true)
                                .commit(),
                        )
                    }
                    settingsStore.updateSettings(
                        requestedEnabled = true,
                        selectedPackages = setOf(SYNTHETIC_PACKAGE),
                    )
                    postSyntheticNotification()
                }
            }
            // A NoDisplay Activity need not report visibility to ActivityManager.
            // Acknowledge only after its synchronous work (including probe write)
            // succeeds, using a fresh host nonce. No financial payload is emitted.
            if (request != null) {
                val receipt = AtomicFile(File(filesDir, "aura_recovery_receipt.txt"))
                val stream = receipt.startWrite()
                try {
                    stream.write("$request:OK\n".toByteArray(Charsets.UTF_8))
                    receipt.finishWrite(stream)
                } catch (error: Exception) {
                    receipt.failWrite(stream)
                    throw error
                }
            }
        } finally {
            finish()
        }
    }

    private fun callIsolatedProbe(method: String) {
        val authority = "${packageName}.payment_detector_ipc_probe"
        checkNotNull(contentResolver.acquireUnstableContentProviderClient(authority)).use { client ->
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
        openFileOutput(PROBE_FILE, MODE_PRIVATE).bufferedWriter().use {
            it.write(values.joinToString("\n"))
        }
    }

    private fun postSyntheticNotification() {
        startActivity(
            Intent().setComponent(
                ComponentName(
                    SYNTHETIC_PACKAGE,
                    SYNTHETIC_ACTIVITY,
                ),
            ),
        )
    }

    companion object {
        private const val MODE_EXTRA = "mode"
        private const val MODE_CLEANUP = "cleanup"
        private const val MODE_PROBE = "probe"
        private const val MODE_POST = "post"
        private const val PROBE_FILE = "aura_payment_detection_probe.txt"
        private const val HARNESS_PREFERENCES =
            "aura_payment_detection_simulation_harness"
        private const val CREATED_SYNTHETIC_OWNER = "created_synthetic_owner"
        private const val SYNTHETIC_OWNER = "aura-wallet-simulation-owner"
        private const val SYNTHETIC_PACKAGE =
            "com.staituned.aura.syntheticnotifications"
        private const val SYNTHETIC_ACTIVITY =
            "com.staituned.aura.testsource.SyntheticNotificationActivity"
    }
}
