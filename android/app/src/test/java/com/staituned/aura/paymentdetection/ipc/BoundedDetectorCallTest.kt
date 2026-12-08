package com.staituned.aura.paymentdetection.ipc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.FutureTask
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
    fun saturatedMaintenanceLaneCannotRejectOrOccupyCommandLane() {
        val maintenance = BoundedDetectorCall(5_000L, BoundedDetectorCall.Lane.MAINTENANCE)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val queuedRan = CountDownLatch(1)
        val first = FutureTask {
            maintenance.execute {
                entered.countDown()
                check(release.await(5, TimeUnit.SECONDS))
                1
            }
        }
        val second = FutureTask {
            maintenance.execute {
                queuedRan.countDown()
                2
            }
        }
        val firstCaller = Thread(first)
        val secondCaller = Thread(second)
        try {
            firstCaller.start()
            assertTrue(entered.await(2, TimeUnit.SECONDS))
            secondCaller.start()
            // The queued caller waits in Future.get while the first operation
            // owns the maintenance worker. No sleep-based admission assumption.
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)
            while (secondCaller.state != Thread.State.TIMED_WAITING &&
                secondCaller.isAlive && System.nanoTime() < deadline
            ) Thread.yield()
            assertEquals(Thread.State.TIMED_WAITING, secondCaller.state)
            assertFalse(queuedRan.await(0, TimeUnit.MILLISECONDS))
            val rejectedCalls = AtomicInteger()
            assertNull(maintenance.execute { rejectedCalls.incrementAndGet(); 9 })
            assertEquals(0, rejectedCalls.get())
            assertEquals(7, BoundedDetectorCall(500).execute { 7 })
            assertFalse(queuedRan.await(0, TimeUnit.MILLISECONDS))
            assertEquals(0, rejectedCalls.get())
            release.countDown()
            assertEquals(1, first.get(2, TimeUnit.SECONDS))
            assertEquals(2, second.get(2, TimeUnit.SECONDS))
            assertEquals(0, rejectedCalls.get())
        } finally {
            release.countDown()
            firstCaller.join(5_000)
            secondCaller.join(5_000)
        }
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
