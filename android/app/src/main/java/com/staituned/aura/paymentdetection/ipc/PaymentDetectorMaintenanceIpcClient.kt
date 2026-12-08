package com.staituned.aura.paymentdetection.ipc

import android.content.Context
import android.os.Looper
import com.staituned.aura.paymentdetection.service.CandidateCleanupOutcome
import com.staituned.aura.paymentdetection.service.PaymentDetectorMaintenanceEndpoint
import com.staituned.aura.paymentdetection.service.PaymentListenerRecoveryResult
import com.staituned.aura.paymentdetection.service.RecoverySchedulingDecision

/**
 * Remote implementation of the same maintenance endpoint used by WorkManager.
 * Until the production owner migration, only debug instrumentation connects
 * this client. Never fall back to a local repository on transport failure.
 */
internal class PaymentDetectorMaintenanceIpcClient(
    context: Context,
    private val authority: String,
    private val detectorProcess: String,
    private val bounded: BoundedDetectorCall = BoundedDetectorCall(),
) : PaymentDetectorMaintenanceEndpoint {
    private val app = context.applicationContext

    override fun recoveryScheduling(): RecoverySchedulingDecision {
        val outcome = callOutcome(DetectorMaintenanceMethod.SCHEDULING)
        return RecoverySchedulingDecision.entries.firstOrNull { it.name == outcome }
            ?: RecoverySchedulingDecision.PRESERVE_EXISTING
    }

    override fun recoverListener(): PaymentListenerRecoveryResult {
        val outcome = callOutcome(DetectorMaintenanceMethod.RECOVER)
        return PaymentListenerRecoveryResult.entries.firstOrNull { it.name == outcome }
            ?: PaymentListenerRecoveryResult.FAILED
    }

    override fun cleanupCandidates(): CandidateCleanupOutcome {
        val outcome = callOutcome(DetectorMaintenanceMethod.CLEANUP)
        return CandidateCleanupOutcome.entries.firstOrNull { it.name == outcome }
            ?: CandidateCleanupOutcome.UNAVAILABLE
    }

    private fun callOutcome(method: DetectorMaintenanceMethod): String? {
        // A caller on the UI looper must schedule a background read instead.
        if (Looper.myLooper() == Looper.getMainLooper()) return null
        return bounded.execute {
            val provider = app.packageManager.resolveContentProvider(authority, 0)
                ?: return@execute null
            if (provider.packageName != app.packageName ||
                provider.applicationInfo.uid != app.applicationInfo.uid ||
                provider.exported || provider.grantUriPermissions ||
                provider.processName != detectorProcess || detectorProcess == app.packageName
            ) return@execute null

            app.contentResolver.acquireUnstableContentProviderClient(authority)?.use { remote ->
                PaymentDetectorMaintenanceProtocol.outcome(
                    remote.call(method.wireName, null, PaymentDetectorMaintenanceProtocol.request()),
                )
            }
        }
    }
}
