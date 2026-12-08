package com.staituned.aura.paymentdetection.ipc

import android.os.Bundle
import android.os.Process
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.staituned.aura.paymentdetection.service.CandidateCleanupOutcome
import com.staituned.aura.paymentdetection.service.PaymentListenerRecoveryResult
import com.staituned.aura.paymentdetection.service.RecoverySchedulingDecision
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PaymentDetectorMaintenanceIpcInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val authority = "${context.packageName}.payment_detector_ipc_probe"
    private val process = "${context.packageName}:payment_detector_ipc_probe"

    private fun request(method: String, extra: Boolean = false): Bundle =
        checkNotNull(context.contentResolver.acquireUnstableContentProviderClient(authority)).use {
            checkNotNull(it.call(method, null, Bundle().apply {
                putInt("version", 1)
                if (extra) putBoolean("unexpected", true)
            }))
        }

    @Test
    fun typedClientReadsRemoteSyntheticStateAndDoesNotInterpretUnavailableAsDisabled() {
        val client = PaymentDetectorMaintenanceIpcClient(context, authority, process)
        try {
            assertEquals("OK", request("purge").getString("status"))
            assertNotEquals(Process.myPid(), request("status").getInt("pid"))
            assertEquals(RecoverySchedulingDecision.DISABLE, client.recoveryScheduling())
            assertEquals(PaymentListenerRecoveryResult.DISABLED, client.recoverListener())
            assertEquals(CandidateCleanupOutcome.COMPLETED, client.cleanupCandidates())
            assertEquals("OK", request("register").getString("status"))
            assertEquals("OK", request("enable").getString("status"))
            assertEquals(RecoverySchedulingDecision.ENABLE, client.recoveryScheduling())
            // Fixture returns waiting, never a fake reconciled binding.
            assertEquals(PaymentListenerRecoveryResult.BIND_WAITING, client.recoverListener())
            assertEquals("INVALID_REQUEST", request("maintenanceCleanup", extra = true).getString("outcome"))

            val missing = PaymentDetectorMaintenanceIpcClient(context, "$authority.missing", process)
            val wrongProcess = PaymentDetectorMaintenanceIpcClient(context, authority, context.packageName)
            for (unavailable in listOf(missing, wrongProcess)) {
                assertEquals(RecoverySchedulingDecision.PRESERVE_EXISTING, unavailable.recoveryScheduling())
                assertEquals(PaymentListenerRecoveryResult.FAILED, unavailable.recoverListener())
                assertEquals(CandidateCleanupOutcome.UNAVAILABLE, unavailable.cleanupCandidates())
            }
            var onMain: RecoverySchedulingDecision? = null
            instrumentation.runOnMainSync { onMain = client.recoveryScheduling() }
            assertEquals(RecoverySchedulingDecision.PRESERVE_EXISTING, onMain)
        } finally {
            assertEquals("OK", request("purge").getString("status"))
        }
    }
}
