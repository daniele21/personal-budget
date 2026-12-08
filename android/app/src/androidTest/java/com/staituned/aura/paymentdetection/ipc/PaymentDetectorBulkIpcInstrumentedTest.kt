package com.staituned.aura.paymentdetection.ipc

import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.os.Process
import android.os.SystemClock
import com.staituned.aura.paymentdetection.security.SecureOpaqueId
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.DataInputStream
import java.io.InterruptedIOException
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class PaymentDetectorBulkIpcInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val authority = "${context.packageName}.payment_detector_ipc_probe"
    private val process = "${context.packageName}:payment_detector_ipc_probe"
    private val client = PaymentDetectionNativeIpcClient(context, authority, process)

    private fun request(method: String): Bundle =
        checkNotNull(context.contentResolver.acquireUnstableContentProviderClient(authority)).use {
            checkNotNull(it.call(method, null, Bundle().apply { putInt("version", 1) }))
        }

    @Test
    fun completeListBeyondOldAllocationLimitAndActualAtomicRecovery() {
        try {
            client.registerOwner("detector-ipc-probe-owner")
            assertNotEquals(Process.myPid(), request("status").getInt("pid"))
            val expected = PaymentDetectorResponseProbe.candidateFixture(16_384)
            val actual = client.listCandidates()
            assertEquals(expected, actual)
            val reservation = checkNotNull(request("prepareAcceptanceRecovery").getString("syntheticReservedId"))
            client.registerOwner("detector-ipc-probe-owner")
            val ids = (0 until 9_999).mapTo(linkedSetOf()) {
                UUID(0x0000000000004000L, Long.MIN_VALUE or it.toLong()).toString()
            }
            ids.add(reservation)
            assertEquals(10_000, ids.size)
            val recovery = client.recoverAcceptance(ids)
            assertEquals(1, recovery.completedCandidateIds.size)
            assertEquals(1, recovery.returnedToPendingCandidateIds.size)
            assertTrue(recovery.completedCandidateIds.intersect(recovery.returnedToPendingCandidateIds).isEmpty())
            val state = request("acceptanceRecoveryState")
            assertEquals(0, state.getInt("accepting"))
            assertEquals(1, state.getInt("accepted"))
            assertEquals(1, state.getInt("pending"))
            val sessions = DetectorOwnerSessionGate().apply { register { "a".repeat(24) } }
            val missing = PaymentDetectorBulkIpcClient(context, "$authority.missing", process, sessions)
            assertThrows(DetectorBulkUnavailableException::class.java) { missing.listCandidates() }
        } finally {
            assertEquals("OK", request("purge").getString("status"))
        }
    }

    @Test
    fun abandonedRecoveryResponseDoesNotUndoOrReplayCommittedMutation() {
        try {
            val reservation = checkNotNull(request("prepareAcceptanceRecovery").getString("syntheticReservedId"))
            val registered = checkNotNull(context.contentResolver.acquireUnstableContentProviderClient(authority)).use {
                checkNotNull(it.call("nativeRegisterOwner", null, PaymentDetectorNativeProtocol.request(Bundle().apply {
                    putString("uid", "detector-ipc-probe-owner")
                    putString("operationId", SecureOpaqueId.create())
                })))
            }
            assertEquals("OK", registered.getString("status"))
            val session = checkNotNull(registered.getBundle("value")?.getString("session"))
            val (reader, writer) = ParcelFileDescriptor.createPipe()
            reader.use {
                val reply = writer.use { writeEnd ->
                    PaymentRecoveryIpcPayload.encode(setOf(reservation)).use { payload ->
                        checkNotNull(context.contentResolver.acquireUnstableContentProviderClient(authority)).use {
                            checkNotNull(it.call(PaymentDetectorBulkProtocol.RECOVER, null, Bundle().apply {
                                putInt("version", PaymentDetectorBulkProtocol.VERSION)
                                putString("session", session)
                                putParcelable("response", writeEnd)
                                putParcelable("payload", payload)
                            }))
                        }
                    }
                }
                assertEquals("OK", reply.getString("status"))
                // Deliberately discard the response without reading a single byte.
            }
            val state = request("acceptanceRecoveryState")
            assertEquals(0, state.getInt("accepting"))
            assertEquals(1, state.getInt("accepted"))
            assertEquals(1, state.getInt("pending"))
            // Reconcile state; never call recoverAcceptance again here.
        } finally {
            assertEquals("OK", request("purge").getString("status"))
        }
    }

    @Test
    fun pipeReadAndWriteDeadlinesBoundAnUnresponsivePeer() {
        val (reader, writer) = ParcelFileDescriptor.createPipe()
        reader.use { readEnd ->
            writer.use { writeEnd ->
                val blockedRead = DeadlineDetectorPipe(
                    readEnd.fileDescriptor, SystemClock.elapsedRealtime() + 150L, false,
                )
                assertThrows(InterruptedIOException::class.java) { blockedRead.input().read() }
                val blockedWrite = DeadlineDetectorPipe(
                    writeEnd.fileDescriptor, SystemClock.elapsedRealtime() + 150L, true,
                )
                assertThrows(InterruptedIOException::class.java) {
                    blockedWrite.output().write(ByteArray(2 * 1024 * 1024))
                }
            }
        }
    }

    @Test
    fun malformedVersionAndMissingRecoveryPayloadNeverMutate() {
        try {
            assertEquals("OK", request("prepareAcceptanceRecovery").getString("status"))
            val (reader, writer) = ParcelFileDescriptor.createPipe()
            reader.use { readEnd ->
                val reply = writer.use { writeEnd ->
                    checkNotNull(context.contentResolver.acquireUnstableContentProviderClient(authority)).use {
                        checkNotNull(it.call(PaymentDetectorBulkProtocol.RECOVER, null, Bundle().apply {
                            putInt("version", PaymentDetectorBulkProtocol.VERSION + 1)
                            putParcelable("response", writeEnd)
                        }))
                    }
                }
                assertEquals("INVALID_REQUEST", reply.getString("status"))
                val stream = DataInputStream(DeadlineDetectorPipe(
                    readEnd.fileDescriptor, android.os.SystemClock.elapsedRealtime() + 2_000L, false,
                ).input())
                assertEquals(-1, stream.read())
            }
            assertEquals(2, request("acceptanceRecoveryState").getInt("accepting"))
        } finally {
            assertEquals("OK", request("purge").getString("status"))
        }
    }
}
