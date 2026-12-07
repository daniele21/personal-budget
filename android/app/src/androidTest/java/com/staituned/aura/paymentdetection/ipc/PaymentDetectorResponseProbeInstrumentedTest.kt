package com.staituned.aura.paymentdetection.ipc

import android.os.Bundle
import android.os.Process
import android.os.SharedMemory
import android.system.ErrnoException
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PaymentDetectorResponseProbeInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val authority = "${context.packageName}.payment_detector_ipc_probe"

    private fun response(method: String, memory: SharedMemory, version: Int = 1): Bundle =
        checkNotNull(context.contentResolver.acquireUnstableContentProviderClient(authority)).use {
            checkNotNull(it.call(method, null, Bundle().apply {
                putInt("version", version)
                putParcelable("payload", memory)
            }))
        }

    private fun readLargeResponse(method: String): ByteArray {
        SharedMemory.create("aura-small-response-probe", 8).use {
            val rejected = response(method, it)
            assertEquals("BUFFER_TOO_SMALL", rejected.getString("status"))
            assertTrue(rejected.getInt("requiredBytes") > 1024 * 1024)
            assertFalse(rejected.containsKey("responseBytes"))
            // A failed read-only request may be repeated with a larger buffer.
            SharedMemory.create("aura-response-probe", rejected.getInt("requiredBytes")).use { buffer ->
                val result = response(method, buffer)
                assertEquals("OK", result.getString("status"))
                assertNotEquals(Process.myPid(), result.getInt("pid"))
                assertEquals(rejected.getInt("requiredBytes"), result.getInt("responseBytes"))
                assertEquals(setOf("version", "status", "pid", "responseBytes"), result.keySet())
                assertThrows(ErrnoException::class.java) {
                    val writable = buffer.mapReadWrite()
                    SharedMemory.unmap(writable)
                }
                return PaymentDetectorResponseProbe.read(buffer, result.getInt("responseBytes"))
            }
        }
    }

    @Test
    fun fullCandidateListLargerThanBinderSurvivesActualRemoteTransport() {
        val bytes = readLargeResponse("candidateResponseProbe")
        assertTrue(bytes.size > 1024 * 1024)
        val expected = PaymentDetectorResponseProbe.candidateFixture()
        assertEquals(expected, PaymentDetectorResponseProbe.decodeCandidates(bytes))
        assertEquals(emptyList<Any>(), PaymentDetectorResponseProbe.decodeCandidates(
            PaymentDetectorResponseProbe.encodeCandidates(emptyList()),
        ))
        assertThrows(Exception::class.java) {
            PaymentDetectorResponseProbe.decodeCandidates(bytes.copyOf(bytes.size - 1))
        }
        assertThrows(IllegalArgumentException::class.java) {
            PaymentDetectorResponseProbe.decodeCandidates(bytes + byteArrayOf(0))
        }
        assertThrows(IllegalArgumentException::class.java) {
            PaymentDetectorResponseProbe.encodeCandidates(listOf(expected.first(), expected.first()))
        }
    }

    @Test
    fun completeRecoveryResultLargerThanBinderPreservesBothDisjointSets() {
        val bytes = readLargeResponse("recoveryResponseProbe")
        assertTrue(bytes.size > 1024 * 1024)
        val expected = PaymentDetectorResponseProbe.recoveryFixture()
        assertEquals(expected, PaymentDetectorResponseProbe.decodeRecovery(bytes))
        assertThrows(IllegalArgumentException::class.java) {
            PaymentDetectorResponseProbe.encodeRecovery(
                expected.copy(returnedToPendingCandidateIds = expected.completedCandidateIds),
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            PaymentDetectorResponseProbe.decodeRecovery(bytes + byteArrayOf(0))
        }
    }

    @Test
    fun invalidVersionAndOversizedAllocationFailWithoutResponse() {
        SharedMemory.create("aura-invalid-version", 8).use {
            val result = response("candidateResponseProbe", it, version = 2)
            assertEquals("INVALID_REQUEST", result.getString("status"))
            assertFalse(result.containsKey("responseBytes"))
        }
        SharedMemory.create("aura-oversized-response", PaymentDetectorResponseProbe.MAX_BYTES + 1).use {
            val result = response("recoveryResponseProbe", it)
            assertEquals("INVALID_REQUEST", result.getString("status"))
            assertFalse(result.containsKey("responseBytes"))
        }
    }
}
