package com.staituned.aura.paymentdetection.ipc

import android.os.Bundle
import android.os.Process
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.staituned.aura.paymentdetection.data.CandidateNotFoundException
import com.staituned.aura.paymentdetection.data.CandidateStatus
import com.staituned.aura.paymentdetection.data.CandidateTokenException
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettings
import com.staituned.aura.paymentdetection.service.PaymentDetectionNativeEndpoint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PaymentDetectorNativeIpcInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val authority = "${context.packageName}.payment_detector_ipc_probe"
    private val process = "${context.packageName}:payment_detector_ipc_probe"
    private val native: PaymentDetectionNativeEndpoint = PaymentDetectionNativeIpcClient(context, authority, process)

    private fun request(method: String, args: Bundle = Bundle().apply { putInt("version", 1) }): Bundle =
        checkNotNull(context.contentResolver.acquireUnstableContentProviderClient(authority)).use {
            checkNotNull(it.call(method, null, args))
        }

    @Test
    fun fullTypedEndpointPreservesSyntheticOwnerSettingsAndAcceptance() {
        try {
            native.purge(NativePurgeReason.LOCAL_RESET)
            native.initialize()
            assertThrows(DetectorNativeUnavailableException::class.java) { native.getSettings() }
            native.registerOwner("detector-ipc-probe-owner")
            assertNotEquals(Process.myPid(), request("status").getInt("pid"))
            assertEquals(PaymentDetectionSettings(false, emptySet()), native.getSettings())
            val selected = setOf("com.staituned.aura.syntheticnotifications")
            assertEquals(PaymentDetectionSettings(true, selected), native.updateSettings(true, selected))
            assertEquals(native.getSettings(), native.getStatusSettings())
            assertEquals(16_384, native.listCandidates().size)
            assertTrue(native.listSupportedApps().any { it.app.packageName in selected })
            assertFalse(native.hasCurrentGrant())
            assertFalse(native.repairNotificationListener())
            val access = native.accessSnapshot()
            assertFalse(access.listenerConnected)
            assertEquals(null, access.androidFrameworkV2Approved)
            assertTrue(native.diagnostics().recoveryAttempts >= 0)
            assertTrue(native.processEvidence().currentProcessAge.isNotBlank())

            assertEquals("OK", request("prepareAcceptanceRecovery").getString("status"))
            val returned = native.recoverAcceptance(emptySet()).returnedToPendingCandidateIds
            assertEquals(2, returned.size)
            val first = returned.first()
            val second = returned.last()
            assertEquals(CandidateStatus.PENDING, native.getCandidate(first).status)
            val reservation = native.beginAcceptance(first)
            assertEquals(CandidateStatus.ACCEPTING, reservation.candidate.status)
            val wrongToken = if (reservation.acceptanceToken.startsWith("A")) "B".repeat(43) else "A".repeat(43)
            assertThrows(CandidateTokenException::class.java) { native.completeAcceptance(first, wrongToken, false) }
            native.completeAcceptance(first, reservation.acceptanceToken, false)
            native.ignoreCandidate(second)
            assertThrows(CandidateNotFoundException::class.java) { native.getCandidate("z".repeat(24)) }
            assertTrue(native.deleteAllCandidates() >= 0)
            native.registerOwner("detector-ipc-probe-other-owner")
            assertEquals(PaymentDetectionSettings(false, emptySet()), native.getSettings())
            assertThrows(CandidateNotFoundException::class.java) { native.getCandidate(first) }
        } finally {
            native.purge(NativePurgeReason.LOCAL_RESET)
        }
    }

    @Test
    fun invalidRequestsAreRejectedBeforeMutationAndTransportFailureIsNotAnEmptyResult() {
        try {
            native.registerOwner("detector-ipc-probe-owner")
            native.updateSettings(false, emptySet())
            val wrong = request("nativeUpdateSettings", Bundle().apply {
                putInt("version", 1)
                putString("requestedEnabled", "true")
                putStringArrayList("selectedPackages", arrayListOf())
            })
            assertEquals("INVALID_REQUEST", wrong.getString("status"))
            assertFalse(native.getSettings().requestedEnabled)
            val extra = request("nativePurge", Bundle().apply {
                putInt("version", 1)
                putString("reason", "local_reset")
                putString("extra", "synthetic")
            })
            assertEquals("INVALID_REQUEST", extra.getString("status"))
            assertFalse(native.getSettings().requestedEnabled)
            val missing = PaymentDetectionNativeIpcClient(context, "$authority.missing", process)
            assertThrows(DetectorNativeUnavailableException::class.java) { missing.getSettings() }
            assertThrows(DetectorNativeUnavailableException::class.java) { missing.initialize() }
        } finally {
            native.purge(NativePurgeReason.LOCAL_RESET)
        }
    }
}
