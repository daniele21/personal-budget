package com.staituned.aura.paymentdetection.ipc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Test

class DetectorLifecycleReceiptTest {
    private val session = "a".repeat(24)
    private val operation = "b".repeat(24)
    private val nextOperation = "c".repeat(24)

    @Test
    fun exactReceiptRequiresMatchingOperationKindAndCurrentSession() {
        var current: String? = session
        val boundary = PaymentDetectorOwnerCommandBoundary(Any()) { current }
        boundary.run {
            assertThrows(DetectorLifecycleOutcomeUnknownException::class.java) {
                boundary.reconcileLifecycle(operation, DetectorLifecycleKind.REGISTER)
            }
            assertEquals(session, boundary.recordLifecycle(operation, DetectorLifecycleKind.REGISTER))
            assertEquals(session, boundary.reconcileLifecycle(operation, DetectorLifecycleKind.REGISTER))
            assertThrows(DetectorLifecycleOutcomeUnknownException::class.java) {
                boundary.reconcileLifecycle(nextOperation, DetectorLifecycleKind.REGISTER)
            }
            assertThrows(DetectorLifecycleOutcomeUnknownException::class.java) {
                boundary.reconcileLifecycle(operation, DetectorLifecycleKind.PURGE)
            }
            current = "d".repeat(24)
            assertThrows(DetectorLifecycleOutcomeUnknownException::class.java) {
                boundary.reconcileLifecycle(operation, DetectorLifecycleKind.REGISTER)
            }
        }
    }

    @Test
    fun noOwnerIsNotPurgeProofAndRestartOrNewAttemptDiscardsReceipt() {
        val lock = Any()
        val boundary = PaymentDetectorOwnerCommandBoundary(lock) { null }
        boundary.run {
            assertThrows(DetectorLifecycleOutcomeUnknownException::class.java) {
                boundary.reconcileLifecycle(operation, DetectorLifecycleKind.PURGE)
            }
            assertNull(boundary.recordLifecycle(operation, DetectorLifecycleKind.PURGE))
            assertNull(boundary.reconcileLifecycle(operation, DetectorLifecycleKind.PURGE))
            val restarted = PaymentDetectorOwnerCommandBoundary(Any()) { null }
            restarted.run {
                assertThrows(DetectorLifecycleOutcomeUnknownException::class.java) {
                    restarted.reconcileLifecycle(operation, DetectorLifecycleKind.PURGE)
                }
            }
            boundary.invalidateLifecycleReceipt()
            assertThrows(DetectorLifecycleOutcomeUnknownException::class.java) {
                boundary.reconcileLifecycle(operation, DetectorLifecycleKind.PURGE)
            }
        }
    }

    @Test
    fun uncertainMutationIsExecutedOnceAndCanBeConfirmedByOneRead() {
        var mutations = 0
        var reads = 0
        val result = executeLifecycleWithReadback(
            mutation = { mutations++; throw DetectorNativeUnavailableException() },
            readback = { reads++; session },
        )
        assertEquals(session, result)
        assertEquals(1, mutations)
        assertEquals(1, reads)
    }

    @Test
    fun absentProofPreservesFailureAndStaleRejectionDoesNotReadBack() {
        val uncertain = DetectorNativeUnavailableException()
        val stale = DetectorNativeUnavailableException(ownerSessionStale = true)
        var reads = 0
        assertSame(uncertain, assertThrows(DetectorNativeUnavailableException::class.java) {
            executeLifecycleWithReadback(
                mutation = { throw uncertain },
                readback = { reads++; throw DetectorNativeUnavailableException() },
            )
        })
        assertSame(stale, assertThrows(DetectorNativeUnavailableException::class.java) {
            executeLifecycleWithReadback(
                mutation = { throw stale },
                readback = { reads++; Unit },
            )
        })
        assertEquals(1, reads)
    }
}
