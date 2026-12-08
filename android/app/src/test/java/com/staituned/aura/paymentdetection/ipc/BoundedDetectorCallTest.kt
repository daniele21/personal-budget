package com.staituned.aura.paymentdetection.ipc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class BoundedDetectorCallTest {
    @Test
    fun successfulOperationRunsOnceAndExceptionsFailClosed() {
        val calls = AtomicInteger()
        val lane = BoundedDetectorCall()
        assertEquals(7, lane.execute { calls.incrementAndGet(); 7 })
        assertNull(lane.execute<Int> { throw IllegalStateException("synthetic") })
        assertEquals(1, calls.get())
    }

    @Test
    fun stalledCallDoesNotReplayOrAllowTimedOutQueuedCallToRun() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val finished = CountDownLatch(1)
        val calls = AtomicInteger()
        val lane = BoundedDetectorCall(200)
        try {
            assertNull(lane.execute {
                calls.incrementAndGet()
                entered.countDown()
                try {
                    // Simulate Binder ignoring interruption after delivery.
                    while (true) {
                        try {
                            if (release.await(10, TimeUnit.SECONDS)) break
                        } catch (_: InterruptedException) {
                            // Deliberately keep the original delivered call alive.
                        }
                    }
                    1
                } finally {
                    finished.countDown()
                }
            })
            assertTrue(entered.await(1, TimeUnit.SECONDS))
            assertNull(lane.execute { calls.incrementAndGet(); 2 })
            assertEquals(1, calls.get())
        } finally {
            release.countDown()
            assertTrue(finished.await(2, TimeUnit.SECONDS))
        }
        assertEquals(3, BoundedDetectorCall().execute { 3 })
        assertEquals(1, calls.get())
    }
}
