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
import com.staituned.aura.paymentdetection.security.SecureOpaqueId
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

    private fun registerSession(uid: String = "detector-ipc-probe-owner"): String {
        val reply = request("nativeRegisterOwner", PaymentDetectorNativeProtocol.request(Bundle().apply {
            putString("uid", uid)
            putString("operationId", SecureOpaqueId.create())
        }))
        assertEquals("OK", reply.getString("status"))
        return checkNotNull(reply.getBundle("value")?.getString("session"))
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
            // The fixture purges the namespace and creates a new owner lifetime.
            native.registerOwner("detector-ipc-probe-owner")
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
    fun staleOwnerCannotMutateReadOrPurgeAfterAccountTransition() {
        val old = PaymentDetectionNativeIpcClient(context, authority, process)
        val oldBulk = PaymentDetectionNativeIpcClient(context, authority, process)
        val current = PaymentDetectionNativeIpcClient(context, authority, process)
        try {
            old.registerOwner("detector-ipc-probe-owner")
            oldBulk.registerOwner("detector-ipc-probe-owner")
            val first = registerSession()
            assertEquals(first, registerSession())
            old.updateSettings(true, setOf("com.staituned.aura.syntheticnotifications"))
            current.registerOwner("detector-ipc-probe-other-owner")
            assertFalse(current.getSettings().requestedEnabled)
            assertTrue(assertThrows(DetectorNativeUnavailableException::class.java) {
                old.updateSettings(true, setOf("com.staituned.aura.syntheticnotifications"))
            }.ownerSessionStale)
            assertEquals(DetectorBulkFailure.OWNER_SESSION_STALE,
                assertThrows(DetectorBulkUnavailableException::class.java) {
                    oldBulk.recoverAcceptance(emptySet())
                }.failure)

            assertThrows(DetectorNativeUnavailableException::class.java) { old.getSettings() }
            assertThrows(DetectorBulkUnavailableException::class.java) { oldBulk.listCandidates() }
            assertTrue(assertThrows(DetectorNativeUnavailableException::class.java) {
                old.purge(NativePurgeReason.LOGOUT)
            }.ownerSessionStale)
            assertFalse(current.getSettings().requestedEnabled)
            current.registerOwner("detector-ipc-probe-owner")
            val second = registerSession()
            assertNotEquals(first, second)
            val stale = request("nativeDeleteAllCandidates", PaymentDetectorNativeProtocol.request(Bundle().apply {
                putString("session", first)
            }))
            assertEquals("OWNER_SESSION_STALE", stale.getString("status"))
            assertThrows(DetectorNativeUnavailableException::class.java) { old.deleteAllCandidates() }
            assertFalse(current.getSettings().requestedEnabled)
        } finally {
            // Debug fixture cleanup only, independent of client session.
            assertEquals("OK", request("purge").getString("status"))
        }
    }

    @Test
    fun lostLifecycleRepliesAreReadBackWithoutReplayingMutation() {
        fun readback(method: String, operationId: String): Bundle =
            request(method, PaymentDetectorNativeProtocol.request(Bundle().apply {
                putString("operationId", operationId)
            }))

        try {
            assertEquals("OK", request("purge").getString("status"))
            val registerId = SecureOpaqueId.create()
            val registerReply = request("nativeRegisterOwner", PaymentDetectorNativeProtocol.request(Bundle().apply {
                putString("uid", "detector-ipc-probe-owner")
                putString("operationId", registerId)
            }))
            assertEquals("OK", registerReply.getString("status"))
            // Deliberately discard the returned owner session and read back.
            val recovered = readback("nativeReconcileRegister", registerId)
            assertEquals("OK", recovered.getString("status"))
            val session = checkNotNull(recovered.getBundle("value")?.getString("session"))
            assertEquals(registerReply.getBundle("value")?.getString("session"), session)
            assertEquals("LIFECYCLE_OUTCOME_UNKNOWN", readback("nativeReconcilePurge", registerId).getString("status"))
            assertEquals("LIFECYCLE_OUTCOME_UNKNOWN", readback("nativeReconcileRegister", SecureOpaqueId.create()).getString("status"))
            assertEquals("INVALID_REQUEST", readback("nativeReconcileRegister", "invalid").getString("status"))

            // A later registration of the same UID supersedes the old operation
            // even though the persisted owner lifetime itself is unchanged.
            assertEquals(session, registerSession())
            assertEquals("LIFECYCLE_OUTCOME_UNKNOWN", readback("nativeReconcileRegister", registerId).getString("status"))

            val purgeId = SecureOpaqueId.create()
            val purgeReply = request("nativePurge", PaymentDetectorNativeProtocol.request(Bundle().apply {
                putString("reason", "logout")
                putString("session", session)
                putString("operationId", purgeId)
            }))
            assertEquals("OK", purgeReply.getString("status"))
            val purgeProof = readback("nativeReconcilePurge", purgeId)
            assertEquals("OK", purgeProof.getString("status"))
            assertTrue(checkNotNull(purgeProof.getBundle("value")).isEmpty)
            assertFalse(request("status").getBoolean("ownerActive"))

            // No owner alone is not proof of an arbitrary/older purge.
            assertEquals("LIFECYCLE_OUTCOME_UNKNOWN", readback("nativeReconcilePurge", SecureOpaqueId.create()).getString("status"))
            registerSession("detector-ipc-probe-other-owner")
            assertEquals("LIFECYCLE_OUTCOME_UNKNOWN", readback("nativeReconcilePurge", purgeId).getString("status"))
            assertTrue(request("status").getBoolean("ownerActive"))
        } finally {
            assertEquals("OK", request("purge").getString("status"))
        }
    }

    @Test
    fun invalidRequestsAreRejectedBeforeMutationAndTransportFailureIsNotAnEmptyResult() {
        try {
            native.registerOwner("detector-ipc-probe-owner")
            native.updateSettings(false, emptySet())
            val session = registerSession()
            val wrong = request("nativeUpdateSettings", Bundle().apply {
                putInt("version", PaymentDetectorNativeProtocol.VERSION)
                putString("session", session)
                putString("requestedEnabled", "true")
                putStringArrayList("selectedPackages", arrayListOf())
            })
            assertEquals("INVALID_REQUEST", wrong.getString("status"))
            assertFalse(native.getSettings().requestedEnabled)
            val extra = request("nativePurge", Bundle().apply {
                putInt("version", PaymentDetectorNativeProtocol.VERSION)
                putString("session", session)
                putString("reason", "local_reset")
                putString("operationId", SecureOpaqueId.create())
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
