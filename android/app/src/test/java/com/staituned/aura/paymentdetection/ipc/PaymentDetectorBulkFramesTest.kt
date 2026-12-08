package com.staituned.aura.paymentdetection.ipc

import com.staituned.aura.paymentdetection.data.AcceptanceRecoveryResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream

class PaymentDetectorBulkFramesTest {
    @Test
    fun recoveryBeyondPreviousSizeAndCountLimitsIsComplete() {
        val expected = AcceptanceRecoveryResult(
            (0 until 100_001).mapTo(linkedSetOf()) { it.toString(16).padStart(24, '0') },
            (100_001 until 180_000).mapTo(linkedSetOf()) { it.toString(16).padStart(24, '0') },
        )
        val bytes = ByteArrayOutputStream().also {
            PaymentDetectorBulkFrames.writeRecovery(DataOutputStream(it), expected)
        }.toByteArray()
        assertTrue(bytes.size > 4 * 1024 * 1024)
        assertEquals(expected, PaymentDetectorBulkFrames.readRecovery(DataInputStream(ByteArrayInputStream(bytes))))
        assertThrows(Exception::class.java) {
            PaymentDetectorBulkFrames.readRecovery(DataInputStream(ByteArrayInputStream(bytes.copyOf(bytes.size - 1))))
        }
        assertThrows(IllegalArgumentException::class.java) {
            PaymentDetectorBulkFrames.readRecovery(DataInputStream(ByteArrayInputStream(bytes + byteArrayOf(0))))
        }
    }

    @Test
    fun emptyCandidateStreamAndUntrustedCountFailClosed() {
        val bytes = ByteArrayOutputStream().also {
            PaymentDetectorBulkFrames.writeCandidates(DataOutputStream(it), emptyList())
        }.toByteArray()
        assertEquals(emptyList<Any>(), PaymentDetectorBulkFrames.readCandidates(DataInputStream(ByteArrayInputStream(bytes))))
        val forged = bytes.copyOf().apply { this[4] = 0x7f; this[5] = -1; this[6] = -1; this[7] = -1 }
        assertThrows(Exception::class.java) {
            PaymentDetectorBulkFrames.readCandidates(DataInputStream(ByteArrayInputStream(forged)))
        }
    }
}
