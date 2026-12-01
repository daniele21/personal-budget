package com.staituned.aura.paymentdetection.ipc

import android.content.ContentProviderClient
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.os.Process
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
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
            assertStatus(request("disable"), owner = true, enabled = false)
            assertStatus(request("purge"), owner = false, enabled = false)
            assertEquals("OWNER_REQUIRED", request("enable").getString("status"))
            assertStatus(request("register"), owner = true, enabled = false)
        } finally {
            assertStatus(request("purge"), owner = false, enabled = false)
        }
    }
}
