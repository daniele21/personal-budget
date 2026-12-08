package com.staituned.aura.paymentdetection.ipc

import android.content.ContentProviderClient
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.os.Process
import android.os.SharedMemory
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.staituned.aura.paymentdetection.security.SecureOpaqueId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PaymentDetectorIpcProbeInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val authority = "${context.packageName}.payment_detector_ipc_probe"

    private fun connect(): ContentProviderClient =
        checkNotNull(context.contentResolver.acquireUnstableContentProviderClient(authority))

    private fun request(
        client: ContentProviderClient,
        method: String,
        version: Int = 1,
        extraField: Boolean = false,
    ): Bundle = checkNotNull(
        client.call(method, null, Bundle().apply {
            putInt("version", version)
            if (extraField) putBoolean("unexpected", true)
        }),
    )

    private fun request(method: String): Bundle =
        connect().use { request(it, method) }

    private fun assertStatus(reply: Bundle, owner: Boolean, enabled: Boolean) {
        assertEquals(1, reply.getInt("version"))
        assertEquals("OK", reply.getString("status"))
        assertTrue(reply.containsKey("ownerActive"))
        assertTrue(reply.containsKey("enabled"))
        assertTrue(reply.containsKey("syntheticSelected"))
        assertEquals(owner, reply.getBoolean("ownerActive"))
        assertEquals(enabled, reply.getBoolean("enabled"))
        assertEquals(enabled, reply.getBoolean("syntheticSelected"))
    }

    private fun validateRemote(payload: SharedMemory, version: Int = 1): Bundle =
        connect().use { client ->
            checkNotNull(client.call("validateRecoveryIds", null, Bundle().apply {
                putInt("version", version)
                putParcelable("payload", payload)
            }))
        }

    @Test
    fun productionStorageRejectsActualSecondProcessWithoutReadingOrDeletingData() {
        val result = request("checkProductionStorageBoundary")
        assertEquals("OK", result.getString("status"))
        assertTrue(result.getInt("pid") > 0)
        assertNotEquals(Process.myPid(), result.getInt("pid"))
        for (field in listOf("ownerDenied", "settingsDenied", "databaseDenied")) {
            assertTrue(result.containsKey(field))
            assertTrue("Wrong process must be rejected: $field", result.getBoolean(field))
        }
    }

    @Test
    fun fullRecoveryIdLimitFitsPrivateDescriptorAndRejectsMalformedRequests() {
        val ids = List(10_000) { index ->
            "00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}"
        }
        PaymentRecoveryIpcPayload.encode(ids).use { memory ->
            assertEquals(160_008, memory.size)
            assertEquals(ids.toSet(), PaymentRecoveryIpcPayload.decode(memory))
            // A sender created by the codec cannot create new writable maps.
            assertThrows(android.system.ErrnoException::class.java) {
                val mapping = memory.mapReadWrite()
                SharedMemory.unmap(mapping)
            }
            val result = validateRemote(memory)
            assertEquals("OK", result.getString("status"))
            assertNotEquals(Process.myPid(), result.getInt("pid"))
            assertEquals(10_000, result.getInt("validatedCount"))
            assertEquals("INVALID_REQUEST", validateRemote(memory, version = 2).getString("status"))
        }
        PaymentRecoveryIpcPayload.encode(emptyList()).use { memory ->
            val result = validateRemote(memory)
            assertEquals("OK", result.getString("status"))
            assertEquals(0, result.getInt("validatedCount"))
        }
        val id = "123e4567-e89b-42d3-a456-426614174000"
        PaymentRecoveryIpcPayload.encode(listOf(id.uppercase(), id)).use { memory ->
            assertEquals(setOf(id), PaymentRecoveryIpcPayload.decode(memory))
            assertEquals(1, validateRemote(memory).getInt("validatedCount"))
        }
        assertThrows(IllegalArgumentException::class.java) {
            PaymentRecoveryIpcPayload.encode(ids + id)
        }
        assertThrows(IllegalArgumentException::class.java) {
            PaymentRecoveryIpcPayload.encode(listOf("invalid-id"))
        }
        for (size in listOf(4, 8, 24, 160_024)) {
            SharedMemory.create("aura-invalid-probe", size).use { memory ->
                val buffer = memory.mapReadWrite()
                try {
                    // Correct magic but a declared count that cannot fit.
                    buffer.putInt(0x41555231)
                    if (size >= 8) buffer.putInt(10_001)
                } finally {
                    SharedMemory.unmap(buffer)
                }
                assertEquals("INVALID_REQUEST", validateRemote(memory).getString("status"))
            }
        }
        SharedMemory.create("aura-invalid-uuid-probe", 24).use { memory ->
            val buffer = memory.mapReadWrite()
            try {
                buffer.putInt(0x41555231)
                buffer.putInt(1)
                buffer.putLong(0L)
                buffer.putLong(0L)
            } finally {
                SharedMemory.unmap(buffer)
            }
            assertEquals("INVALID_REQUEST", validateRemote(memory).getString("status"))
        }
    }

    @Test
    fun completeRecoveryPayloadReconcilesSyntheticRepositoryAtomically() {
        fun recover(payload: SharedMemory, version: Int = 1): Bundle =
            connect().use { client ->
                checkNotNull(client.call("recoverSyntheticAcceptance", null, Bundle().apply {
                    putInt("version", version)
                    putParcelable("payload", payload)
                }))
            }

        fun assertCounts(accepting: Int, accepted: Int, pending: Int) {
            val state = request("acceptanceRecoveryState")
            assertEquals("OK", state.getString("status"))
            assertNotEquals(Process.myPid(), state.getInt("pid"))
            assertEquals(accepting, state.getInt("accepting"))
            assertEquals(accepted, state.getInt("accepted"))
            assertEquals(pending, state.getInt("pending"))
        }

        try {
            assertEquals("OK", request("purge").getString("status"))
            PaymentRecoveryIpcPayload.encode(emptyList()).use {
                assertEquals("OWNER_REQUIRED", recover(it).getString("status"))
            }
            val fixture = request("prepareAcceptanceRecovery")
            assertEquals("OK", fixture.getString("status"))
            assertNotEquals(Process.myPid(), fixture.getInt("pid"))
            val reserved = checkNotNull(fixture.getString("syntheticReservedId"))
            assertCounts(accepting = 2, accepted = 0, pending = 0)

            PaymentRecoveryIpcPayload.encode(emptyList()).use {
                assertEquals("INVALID_REQUEST", recover(it, version = 2).getString("status"))
            }
            SharedMemory.create("aura-invalid-recovery", 8).use {
                val mapping = it.mapReadWrite()
                try {
                    mapping.putInt(0x41555231)
                    mapping.putInt(10_001)
                } finally {
                    SharedMemory.unmap(mapping)
                }
                assertEquals("INVALID_REQUEST", recover(it).getString("status"))
            }
            assertCounts(accepting = 2, accepted = 0, pending = 0)

            // Put the one matching UUID last, so truncation would fail the test.
            val ids = List(9_999) { index ->
                "00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}"
            } + reserved
            PaymentRecoveryIpcPayload.encode(ids).use {
                assertEquals(160_008, it.size)
                val result = recover(it)
                assertEquals("OK", result.getString("status"))
                assertEquals(1, result.getInt("completedCount"))
                assertEquals(1, result.getInt("returnedCount"))
            }
            // Fresh client reads durable state, rather than replaying mutation.
            assertCounts(accepting = 0, accepted = 1, pending = 1)
        } finally {
            assertEquals("OK", request("purge").getString("status"))
        }
    }

    @Test
    fun privateRemoteCommandsRejectInvalidInputAndRecoverAfterRemoteDeath() {
        val info = checkNotNull(context.packageManager.resolveContentProvider(authority, 0))
        assertFalse(info.exported)
        assertFalse(info.grantUriPermissions)
        assertEquals("${context.packageName}:payment_detector_ipc_probe", info.processName)
        assertEquals(context.applicationInfo.uid, info.applicationInfo.uid)

        // Existing instrumentation CI uses a dedicated debug API36 emulator.
        // Never signal a process on a physical handset.
        val qemu = InstrumentationRegistry.getInstrumentation().uiAutomation
            .executeShellCommand("getprop ro.kernel.qemu")
            .let { fd ->
                ParcelFileDescriptor.AutoCloseInputStream(fd).bufferedReader().use {
                    it.readText().trim()
                }
            }
        assertEquals("1", qemu)

        val registrationId = SecureOpaqueId.create()
        var registeredSession: String? = null
        fun typedRequest(client: ContentProviderClient, method: String, arguments: Bundle): Bundle =
            checkNotNull(client.call(method, null, PaymentDetectorNativeProtocol.request(arguments)))
        fun readRegistration(): Bundle = connect().use { client ->
            typedRequest(client, "nativeReconcileRegister", Bundle().apply {
                putString("operationId", registrationId)
            })
        }

        try {
            assertStatus(request("purge"), owner = false, enabled = false)
            val oldPid = connect().use { client ->
                val empty = request(client, "status")
                assertStatus(empty, owner = false, enabled = false)
                val remotePid = empty.getInt("pid")
                assertTrue(remotePid > 0)
                assertNotEquals(Process.myPid(), remotePid)
                assertEquals("OWNER_REQUIRED", request(client, "enable").getString("status"))
                assertEquals("INVALID_REQUEST", request(client, "register", version = 2).getString("status"))
                assertEquals("INVALID_REQUEST", request(client, "register", extraField = true).getString("status"))
                assertEquals("INVALID_REQUEST", request(client, "unknown").getString("status"))
                assertStatus(request(client, "status"), owner = false, enabled = false)

                assertStatus(request(client, "register"), owner = true, enabled = false)
                assertStatus(request(client, "enable"), owner = true, enabled = true)
                val registration = typedRequest(client, "nativeRegisterOwner", Bundle().apply {
                    putString("uid", "detector-ipc-probe-owner")
                    putString("operationId", registrationId)
                })
                assertEquals("OK", registration.getString("status"))
                registeredSession = checkNotNull(registration.getBundle("value")?.getString("session"))

                // Only the verified synthetic provider process is killed.
                // Holding an unstable rather than stable client prevents the
                // caller from inheriting a fatal provider dependency.
                assertEquals(remotePid, request(client, "status").getInt("pid"))
                Process.killProcess(remotePid)
                remotePid
            }

            // Reacquire for read-only reconciliation; never blindly replay an
            // operation whose response may have been lost during remote death.
            val deadline = SystemClock.elapsedRealtime() + 15_000L
            var restored: Bundle? = null
            while (SystemClock.elapsedRealtime() < deadline) {
                val current = runCatching { request("status") }.getOrNull()
                if (
                    current != null &&
                    current.getString("status") == "OK" &&
                    current.getInt("pid") > 0 &&
                    current.getInt("pid") != oldPid
                ) {
                    restored = current
                    break
                }
                SystemClock.sleep(200L)
            }
            val fresh = checkNotNull(restored) { "IPC provider did not restart." }
            assertNotEquals(Process.myPid(), fresh.getInt("pid"))
            assertStatus(fresh, owner = true, enabled = true)
            // No owner registration is replayed after the remote PID changes.
            val proof = readRegistration()
            assertEquals("OK", proof.getString("status"))
            assertEquals(checkNotNull(registeredSession), proof.getBundle("value")?.getString("session"))
            assertStatus(request("disable"), owner = true, enabled = false)
            assertStatus(request("purge"), owner = false, enabled = false)
            assertEquals("LIFECYCLE_OUTCOME_UNKNOWN", readRegistration().getString("status"))
            assertEquals("OWNER_REQUIRED", request("enable").getString("status"))
            assertStatus(request("register"), owner = true, enabled = false)
            assertEquals("LIFECYCLE_OUTCOME_UNKNOWN", readRegistration().getString("status"))
        } finally {
            assertStatus(request("purge"), owner = false, enabled = false)
        }
    }
}
