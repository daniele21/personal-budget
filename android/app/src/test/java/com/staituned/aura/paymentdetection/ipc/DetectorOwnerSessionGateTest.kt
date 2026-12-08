package com.staituned.aura.paymentdetection.ipc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class DetectorOwnerSessionGateTest {
    @Test
    fun invalidateBeforeRegistrationAndNeverExposeLatePreviousOwnerResult() {
        val gate = DetectorOwnerSessionGate()
        gate.register { "a".repeat(24) }
        val old = checkNotNull(gate.capture())
        gate.register {
            assertNull(gate.capture())
            assertFalse(gate.isCurrent(old))
            "b".repeat(24)
        }
        val current = checkNotNull(gate.capture())
        gate.invalidate(old)
        assertTrue(gate.isCurrent(current))
    }

    @Test
    fun uncertainTransitionStaysClosedAndPurgeKeepsKnownExpectation() {
        val gate = DetectorOwnerSessionGate()
        val token = "a".repeat(24)
        gate.register { token }
        assertThrows(IllegalStateException::class.java) { gate.register { error("synthetic lost reply") } }
        assertNull(gate.capture())
        gate.purge { assertEquals(token, it) }
        gate.purge { assertEquals(token, it) }
        assertNull(gate.capture())
    }

    @Test
    fun uncertainColdRegistrationCannotAuthorizeAnUnconditionalPurge() {
        val gate = DetectorOwnerSessionGate()
        assertThrows(IllegalStateException::class.java) {
            gate.register { error("lost first registration reply") }
        }
        assertThrows(IllegalStateException::class.java) {
            gate.purge { throw AssertionError("unconditional purge must not run") }
        }
        assertNull(gate.capture())
        val token = "b".repeat(24)
        gate.register { token }
        gate.purge { assertEquals(token, it) }
    }

    @Test
    fun uncertainColdPurgeCannotBecomeUnconditionalAgain() {
        val gate = DetectorOwnerSessionGate()
        assertThrows(IllegalStateException::class.java) {
            gate.purge { assertNull(it); error("lost first purge reply") }
        }
        assertThrows(IllegalStateException::class.java) {
            gate.purge { throw AssertionError("unconditional purge must not run") }
        }
    }

    @Test
    fun coldPurgeDoesNotBecomeUnconditionalAgain() {
        val gate = DetectorOwnerSessionGate()
        gate.purge { assertNull(it) }
        gate.purge { assertEquals(PaymentDetectorOwnerCommandBoundary.NO_OWNER, it) }
    }
}
